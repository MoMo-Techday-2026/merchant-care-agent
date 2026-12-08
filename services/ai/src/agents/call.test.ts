import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import Anthropic from "@anthropic-ai/sdk";
import { OPENING, addressOf, runCallTurn, splitSentences, spokenAddress, VERIFIED_NOTE, type CallEvent } from "./call.js";
import type { Llm, TurnMsg, TurnResult } from "../llm.js";
import { makeMerchant } from "../../../../shared/src/testing.js";

function fakeLlm(turns: { text: string; result: TurnResult }[], seen: { system: unknown[]; effort: string; messages: unknown[] }[] = []): Llm {
  let i = 0;
  return {
    async streamTurn(p, onText) { seen.push({ system: p.system, effort: p.effort, messages: structuredClone(p.messages) }); const t = turns[i++]; for (const ch of t.text.match(/.{1,7}/g) ?? []) onText(ch); return t.result; },
    async parse() { throw new Error("n/a"); }, async text() { return ""; },
  };
}
const throwingLlm = (e: unknown): Llm => ({ async streamTurn() { throw e; }, async parse() { throw e; }, async text() { throw e; } });
const merchant = makeMerchant({ idLast4: "1234", device: { soundboxOnline: false, offlineSinceDays: 2, simExpiresInDays: 30, batteryPct: 50 } });
// askedMore: these cases test the closing itself, as if "còn cần hỗ trợ gì thêm" was already asked (the question has its own describe below)
const req = (utt: string | null) => ({ merchant, direction: "outbound" as const, trigger: "Loa offline 2 ngày", llmMessages: [], merchantUtterance: utt, verified: false, misunderstandCount: 0, guards: { askedMore: true } });
const run = async (llm: Llm, utt: string | null) => { const ev: CallEvent[] = []; await runCallTurn(llm, [], req(utt), e => ev.push(e)); return ev; };

describe("splitSentences", () => {
  it("tách câu hoàn chỉnh", () => { expect(splitSentences("Chào chị. Em gọi từ MoMo! Chị")).toEqual({ done: ["Chào chị.", "Em gọi từ MoMo!"], rest: "Chị" }); });
  it("không cắt sau số thập phân/giờ", () => {
    expect(splitSentences("Dạ 3.5. Chị")).toEqual({ done: ["Dạ 3.5."], rest: "Chị" });
    expect(splitSentences("Dạ lúc 11:50 ạ. Anh")).toEqual({ done: ["Dạ lúc 11:50 ạ."], rest: "Anh" });
  });
  it("không cắt giữa số tiền", () => { expect(splitSentences("Chị nhận 200.000 đồng")).toEqual({ done: [], rest: "Chị nhận 200.000 đồng" }); });
  it("không mất đầu câu khi câu có số tiền", () => { expect(splitSentences("Dạ khoản 200.000 đồng đã về. Chị")).toEqual({ done: ["Dạ khoản 200.000 đồng đã về."], rest: "Chị" }); });
});

describe("runCallTurn", () => {
  it("stream câu nói, chạy tool, rồi kết thúc lượt", async () => {
    const seen: { system: unknown[]; effort: string; messages: unknown[] }[] = [];
    const echoed = [{ type: "tool_use", id: "t1", name: "get_device_status", input: {} }];
    const llm = fakeLlm([
      { text: "", result: { stopReason: "tool_use", content: echoed, toolUses: [{ id: "t1", name: "get_device_status", input: {} }] } },
      { text: "Dạ em chào chị Ba. Loa nhà mình đang offline ạ.", result: { stopReason: "end_turn", content: [{ type: "text", text: "..." }], toolUses: [] } },
    ], seen);
    const ev: CallEvent[] = []; await runCallTurn(llm, [], req(null), e => ev.push(e));
    expect(ev.filter(e => e.type === "say").map(e => (e as { text: string }).text)).toEqual(["Dạ em chào chị Ba.", "Loa nhà mình đang mất mạng ạ."]); // "offline" is said as "mất mạng"; no wait line on the first turn, the disclosure comes first
    expect(ev.find(e => e.type === "tool")).toMatchObject({ name: "get_device_status", isError: false });
    const end = ev.at(-1) as Extract<CallEvent, { type: "end" }>;
    expect(end.type).toBe("end"); expect(end.llmMessages.length).toBe(4); // user, assistant(tool_use), user(tool_result), assistant
    expect(end.llmMessages[1]!.content).toBe(echoed); // echo đúng content đã lọc từ streamTurn
    expect(seen.every(c => c.effort === "low")).toBe(true);
    expect(seen[0]!.system[0]).toMatchObject({ cache_control: { type: "ephemeral" } });
    expect(seen[0]!.system[1]).not.toHaveProperty("cache_control");
  });
  it("escalation deterministic: xin gặp người → handoff, không gọi LLM", async () => {
    const seen: { system: unknown[]; effort: string; messages: unknown[] }[] = [];
    const ev = await run(fakeLlm([], seen), "cho tôi gặp nhân viên");
    expect(seen.length).toBe(0); expect(ev.some(e => e.type === "error")).toBe(false);
    expect(ev.some(e => e.type === "handoff")).toBe(true);
    expect((ev.at(-1) as Extract<CallEvent, { type: "end" }>).ended).toBe(true);
  });
  it("nghi gian lận → MỘT ticket RISK urgent (hồ sơ) + câu ghi nhận 15 phút + kết thúc, không gọi LLM", async () => {
    const seen: { system: unknown[]; effort: string; messages: unknown[] }[] = [];
    const ev = await run(fakeLlm([], seen), "có ai dán đè mã QR của tôi");
    expect(seen.length).toBe(0);
    expect(ev.some(e => e.type === "tool")).toBe(false); // the handoff is the ticket: no second RISK row
    expect(ev.find(e => e.type === "handoff")).toMatchObject({ handoff: { to: "RISK", priority: "urgent", slaMinutes: 15,
      dossier: { issue: 'Merchant nói: "có ai dán đè mã QR của tôi"', tried: [expect.stringMatching(/không bao giờ hỏi mã OTP/)], whyFailed: "Nghi gian lận", nextStep: expect.any(String) } } });
    const says = ev.filter(e => e.type === "say").map(e => (e as { text: string }).text);
    expect(says[0]).toBe("Dạ tiền của anh chị vẫn an toàn, MoMo không bao giờ hỏi mã OTP, anh chị đừng đọc mã OTP cho ai nha."); // always said before the ticket line
    expect(says[1]).toMatch(/^Dạ em đã ghi nhận, bên kiểm soát giao dịch sẽ liên hệ .+ trong 15 phút ạ\. Em cảm ơn/);
    expect((ev.at(-1) as Extract<CallEvent, { type: "end" }>).ended).toBe(true);
  });
  it("ticket RISK luôn có câu an toàn cố định của hệ thống (kể cả khi model đã nói một phần); hồ sơ chỉ ghi điều đã nói", async () => {
    const use = { id: "r1", name: "create_ticket", input: { team: "RISK", category: "fraud", summary: "Người lạ đòi mã OTP", tried: ["Nhắc MoMo không bao giờ hỏi mã OTP"] } };
    const round = (text: string) => ({ text, result: { stopReason: "tool_use", content: [{ type: "tool_use", ...use }], toolUses: [use] } });
    const skipped: CallEvent[] = [];
    await runCallTurn(fakeLlm([round("")]), [], req("có người lạ xưng MoMo gọi lúc sáng"), e => skipped.push(e));
    const s1 = skipped.filter(e => e.type === "say").map(e => (e as { text: string }).text);
    expect(s1[0]).toMatch(/đừng đọc mã OTP cho ai/); expect(s1).toHaveLength(2);
    const d1 = (skipped.find(e => e.type === "tool") as Extract<CallEvent, { type: "tool" }>).write as { dossier: { tried: string[] } };
    expect(d1.dossier.tried.filter(t => /OTP/.test(t))).toEqual(["Nhắc merchant: tiền vẫn an toàn, MoMo không bao giờ hỏi mã OTP, đừng đọc mã OTP cho ai"]);
    const said: CallEvent[] = [];
    await runCallTurn(fakeLlm([round("Dạ MoMo không bao giờ hỏi mã OTP qua điện thoại ạ. ")]), [], req("có người lạ xưng MoMo gọi lúc sáng"), e => said.push(e));
    const s2 = said.filter(e => e.type === "say").map(e => (e as { text: string }).text);
    expect(s2[0]).toBe("Dạ MoMo không bao giờ hỏi mã OTP qua điện thoại ạ.");
    expect(s2[1]).toBe("Dạ tiền của anh chị vẫn an toàn, MoMo không bao giờ hỏi mã OTP, anh chị đừng đọc mã OTP cho ai nha."); // fixed line even after a partial one
    expect(s2[2]).toMatch(/^Dạ em đã ghi nhận, bên kiểm soát giao dịch/);
    // a non-fraud ticket never claims an OTP reminder that was not said
    const cs = { id: "c1", name: "create_ticket", input: { team: "CS", category: "complaint", summary: "Khiếu nại", tried: ["Nhắc MoMo không bao giờ hỏi mã OTP", "Xin lỗi merchant"] } };
    const csEv: CallEvent[] = [];
    await runCallTurn(fakeLlm([{ text: "", result: { stopReason: "tool_use", content: [{ type: "tool_use", ...cs }], toolUses: [cs] } }]), [], req("tôi muốn phản ánh"), e => csEv.push(e));
    expect(((csEv.find(e => e.type === "tool") as Extract<CallEvent, { type: "tool" }>).write as { dossier: { tried: string[] } }).dossier.tried).toEqual(["Xin lỗi merchant"]);
  });
  it("cuộc gọi đến không nói 'em đang gọi về cửa hàng'", async () => {
    const t = "Dạ em chào anh Trâm, em đang gọi về cửa hàng Trà sữa Nhà Mình ạ.";
    const ev: CallEvent[] = [];
    await runCallTurn(fakeLlm([{ text: t, result: { stopReason: "end_turn", content: [{ type: "text", text: t }], toolUses: [] } }]), [], { ...req(null), direction: "inbound" }, e => ev.push(e));
    expect(ev.filter(e => e.type === "say").map(e => (e as { text: string }).text)).toEqual(["Dạ em chào anh Trâm, em đang hỗ trợ cửa hàng Trà sữa Nhà Mình ạ."]);
  });
  it("lời model không có Telesale, reset, offline/online", async () => {
    const t = "Reset xong rồi, loa đã online lại. Em nhờ nhân viên Telesale MoMo gọi chị, lúc nãy loa offline nên em reset lại.";
    const ev: CallEvent[] = [];
    await runCallTurn(fakeLlm([{ text: t, result: { stopReason: "end_turn", content: [{ type: "text", text: t }], toolUses: [] } }]), [], req("alo"), e => ev.push(e));
    expect(ev.filter(e => e.type === "say").map(e => (e as { text: string }).text)).toEqual(["Khởi động lại xong rồi, loa đã có mạng lại.", "Em nhờ bộ phận chăm sóc khách hàng gọi chị, lúc nãy loa mất mạng nên em khởi động lại."]);
  });
  it("mọi từ khóa cần người → ticket đúng team + kết thúc (không còn giữ cuộc gọi cho khiếu nại)", async () => {
    for (const [utt, to, priority] of [["tôi muốn khiếu nại", "CS", "normal"], ["tôi khiếu nại, cho tôi gặp nhân viên", "CS", "normal"], ["có người dán đè mã QR, cho tôi gặp nhân viên", "RISK", "urgent"],
      ["tôi muốn khiếu nại, không dùng loa momo nữa", "RETENTION", "normal"], ["tôi khiếu nại vì bị trừ 2 triệu", "CS_PAYMENT", "normal"], ["tôi bị mất tiền rồi em", "CS_PAYMENT", "urgent"]] as const) {
      const seen: { system: unknown[]; effort: string; messages: unknown[] }[] = [];
      const ev = await run(fakeLlm([], seen), utt);
      expect(seen.length, utt).toBe(0);
      expect(ev.find(e => e.type === "handoff"), utt).toMatchObject({ handoff: { to, priority } });
      expect(ev.some(e => e.type === "tool"), utt).toBe(false);
      expect((ev.at(-1) as Extract<CallEvent, { type: "end" }>).ended, utt).toBe(true);
    }
  });
  it("cờ nghi gian lận → riskHold mang qua lượt", async () => {
    const ok = { text: "Dạ.", result: { stopReason: "end_turn", content: [{ type: "text", text: "Dạ." }], toolUses: [] } };
    const flagged: CallEvent[] = [];
    await runCallTurn(fakeLlm([ok]), [], { ...req("alo"), merchant: { ...merchant, flags: { ...merchant.flags, suspectedFraud: true } } }, e => flagged.push(e));
    expect((flagged.at(-1) as Extract<CallEvent, { type: "end" }>).guards.riskHold).toBe(true);
  });
  it("câu ghi nhận nói rõ bên nào liên hệ và khi nào, theo xưng hô của merchant", async () => {
    const ev: CallEvent[] = [];
    await runCallTurn(fakeLlm([]), [], { ...req("cho tôi gặp nhân viên"), merchant: { ...merchant, salutation: "chị Ba" } }, e => ev.push(e));
    expect((ev.find(e => e.type === "say") as { text: string }).text).toBe("Dạ em đã ghi nhận, bên hỗ trợ khách hàng sẽ liên hệ chị Ba trong 2 giờ ạ. Em cảm ơn chị Ba, em chào chị Ba ạ.");
  });
  it("deadline hủy stream đang chạy và chốt lượt mà không phát lời đến sau", async () => {
    const ac = new AbortController();
    const llm: Llm = {
      ...throwingLlm(new Error("unexpected model call")),
      async streamTurn({ signal }, onText) {
        expect(signal).toBe(ac.signal);
        ac.abort();
        onText("Câu trả lời đến sau deadline. ");
        signal?.throwIfAborted();
        throw new Error("deadline not propagated");
      },
    };
    const events: CallEvent[] = [];
    await runCallTurn(llm, [], { ...req("alo"), signal: ac.signal }, e => events.push(e));
    expect(events.filter(e => e.type === "say")).toMatchObject([{ text: expect.stringContaining("hết thời gian") }]);
    expect(events.at(-1)).toMatchObject({ type: "end", ended: true });
  });
  it("refusal → câu xin lỗi + chuyển người, không chạy tool", async () => {
    const llm = fakeLlm([{ text: "", result: { stopReason: "refusal", content: [], toolUses: [{ id: "t1", name: "end_call", input: { outcome: "x" } }] } }]);
    const ev = await run(llm, "abc");
    expect(ev.some(e => e.type === "handoff")).toBe(true);
    expect(ev.some(e => e.type === "tool")).toBe(false);
    expect(ev).toContainEqual({ type: "error", code: "refusal" });
  });
  it("RateLimitError → busy, không chuyển người", async () => {
    const ev = await run(throwingLlm(new Anthropic.RateLimitError(429, undefined, "slow down", new Headers())), "abc");
    expect(ev).toContainEqual({ type: "error", code: "busy", retry: "resend previous llmMessages" });
    expect(ev.some(e => e.type === "handoff")).toBe(false);
    expect(ev.at(-1)!.type).toBe("end");
  });
  it("APIError khác (kể cả message có chữ rate limit) → câu xin lỗi + chuyển người + api", async () => {
    const ev = await run(throwingLlm(new Anthropic.InternalServerError(500, undefined, "rate limit", new Headers())), "abc");
    expect(ev.some(e => e.type === "handoff")).toBe(true);
    expect(ev).toContainEqual({ type: "error", code: "api" });
    expect((ev.at(-1) as Extract<CallEvent, { type: "end" }>).ended).toBe(true);
  });
  it("model gọi handoff_human → câu nói rõ ai gọi lại + khi nào, không có lượt chào tự do", async () => {
    const use = { id: "h1", name: "handoff_human", input: { to: "CS_PAYMENT", reason: "tiền chưa về", summary: "x" } };
    const seen: { system: unknown[]; effort: string; messages: unknown[] }[] = [];
    const ev = await run(fakeLlm([{ text: "", result: { stopReason: "tool_use", content: [{ type: "tool_use", ...use }], toolUses: [use] } }], seen), "khoản hôm qua kiểm tra giúp chị");
    expect(seen.length).toBe(1);
    const say = (ev.find(e => e.type === "say") as { text: string }).text;
    expect(say).toContain("bên hỗ trợ thanh toán"); expect(say).toContain("trong 30 phút");
    expect(ev.filter(e => e.type === "handoff").length).toBe(1);
  });
  it("model create_ticket (ngoài phạm vi) → câu ghi nhận theo thời hạn tool trả + kết thúc, không thêm lượt model", async () => {
    const use = { id: "c1", name: "create_ticket", input: { team: "CS", category: "out_of_scope", summary: "Hỏi vay vốn kinh doanh" } };
    const seen: { system: unknown[]; effort: string; messages: unknown[] }[] = [];
    const ev = await run(fakeLlm([{ text: "Dạ để em ghi lại yêu cầu này ạ. ", result: { stopReason: "tool_use", content: [{ type: "tool_use", ...use }], toolUses: [use] } }], seen), "cho em vay vốn được không");
    expect(seen.length).toBe(1);
    expect(ev.find(e => e.type === "tool")).toMatchObject({ name: "create_ticket", write: { kind: "ticket", to: "CS", reason: "Yêu cầu ngoài phạm vi trợ lý", priority: "normal" } });
    expect(ev.filter(e => e.type === "say").map(e => (e as { text: string }).text)).toEqual(["Dạ để em ghi lại yêu cầu này ạ.",
      "Dạ em đã ghi nhận, bên hỗ trợ khách hàng sẽ liên hệ anh chị trong 2 giờ ạ. Em cảm ơn anh chị, em chào anh chị ạ."]);
    expect(ev.some(e => e.type === "handoff")).toBe(false);
    expect((ev.at(-1) as Extract<CallEvent, { type: "end" }>).ended).toBe(true);
  });
  it("C giúp từ xa không xong → schedule_fo; hồ sơ có việc đã thử ở lượt trước", async () => {
    const prior = [{ role: "user", content: "loa không kêu" }, { role: "assistant", content: [{ type: "tool_use", id: "r0", name: "remote_reset_device", input: { consentConfirmed: true } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "r0", content: "{}" }] }, { role: "assistant", content: [{ type: "text", text: "Dạ." }] }];
    const use = { id: "f1", name: "schedule_fo", input: { reason: "Loa không kết nối sau reset", preferredTime: "chiều mai", whyFailed: "Reset từ xa xong loa vẫn mất mạng" } };
    const ev: CallEvent[] = [];
    await runCallTurn(fakeLlm([{ text: "", result: { stopReason: "tool_use", content: [{ type: "tool_use", ...use }], toolUses: [use] } }]), [], { ...req("vẫn không kêu em ơi"), llmMessages: prior as never }, e => ev.push(e));
    expect(ev.find(e => e.type === "tool")).toMatchObject({ write: { to: "FO", dossier: { tried: ["Reset loa từ xa"], whyFailed: "Reset từ xa xong loa vẫn mất mạng" } } });
    expect(ev.filter(e => e.type === "say").at(-1)).toMatchObject({ text: expect.stringMatching(/^Dạ em đã ghi nhận, bên nhân viên MoMo khu vực sẽ liên hệ .+ trong 48 giờ ạ\. Nhân viên sẽ gọi trước khi đến, khung giờ chiều mai\./) });
    expect((ev.at(-1) as Extract<CallEvent, { type: "end" }>).ended).toBe(true);
  });
  it("verifyFails=3 giữ qua lượt: verify đúng mã vẫn bị khóa, end mang verifyFails", async () => {
    const use = { id: "v1", name: "verify_caller", input: { idLast4: "1234" } };
    const llm = fakeLlm([
      { text: "", result: { stopReason: "tool_use", content: [{ type: "tool_use", ...use }], toolUses: [use] } },
      { text: "Dạ.", result: { stopReason: "end_turn", content: [{ type: "text", text: "Dạ." }], toolUses: [] } },
    ]);
    const ev: CallEvent[] = []; await runCallTurn(llm, [], { ...req("1234"), verifyFails: 3 }, e => ev.push(e));
    expect(ev.find(e => e.type === "tool")).toMatchObject({ isError: true });
    expect(ev.at(-1)).toMatchObject({ type: "end", verified: false, verifyFails: 3 });
  });
  it("hết 6 vòng tool → xin lỗi + chuyển người", async () => {
    const use = { id: "t", name: "get_open_incident", input: {} };
    const turn = { text: "", result: { stopReason: "tool_use", content: [{ type: "tool_use", ...use }], toolUses: [use] } };
    const ev = await run(fakeLlm(Array(7).fill(turn)), "abc");
    expect(ev.filter(e => e.type === "tool").length).toBe(6);
    expect(ev.some(e => e.type === "handoff")).toBe(true);
  });
  it("lỗi API ở lượt chào cuối không mở handoff thứ hai", async () => {
    const use = { id: "e", name: "end_call", input: { outcome: "ok" } };
    let n = 0;
    const llm: Llm = { async streamTurn() { if (n++ === 0) return { stopReason: "tool_use", content: [{ type: "tool_use", ...use }], toolUses: [use] }; throw new Anthropic.InternalServerError(500, undefined, "x", new Headers()); }, async parse() { throw 0; }, async text() { throw 0; } };
    const ev = await run(llm, "abc");
    expect(ev.some(e => e.type === "handoff")).toBe(false);
  });
  it("không hiểu 2 lượt liên tiếp (search_kb rỗng) → end mang misunderstandCount, lượt sau chuyển CS", async () => {
    const kbTurn = () => fakeLlm([
      { text: "", result: { stopReason: "tool_use", content: [{ type: "tool_use", id: "k", name: "search_kb", input: { query: "xyz" } }], toolUses: [{ id: "k", name: "search_kb", input: { query: "xyz" } }] } },
      { text: "Dạ chị nói lại giúp em ạ.", result: { stopReason: "end_turn", content: [{ type: "text", text: "." }], toolUses: [] } },
    ]);
    let count = 0;
    for (let i = 0; i < 2; i++) {
      const ev: CallEvent[] = []; await runCallTurn(kbTurn(), [], { ...req("abc"), misunderstandCount: count }, e => ev.push(e));
      count = (ev.at(-1) as Extract<CallEvent, { type: "end" }>).misunderstandCount;
    }
    expect(count).toBe(2);
    const ev: CallEvent[] = []; await runCallTurn(throwingLlm(new Error("no llm")), [], { ...req("abc"), misunderstandCount: count }, e => ev.push(e));
    expect(ev.find(e => e.type === "handoff")).toMatchObject({ handoff: { to: "CS", reason: expect.stringMatching(/không hiểu/) } });
  });

  it("end_call: lời chào cuối kể lể việc đã làm bị thay bằng câu chào cố định", async () => {
    const tu = { id: "t1", name: "end_call", input: { outcome: "x" } };
    const llm = fakeLlm([
      { text: "", result: { stopReason: "tool_use", content: [{ type: "tool_use", ...tu }], toolUses: [tu] } },
      { text: "Mình đã thêm cửa hàng vào danh sách không gọi.\n\nCâu em nói với anh/chị: \"Dạ em chào ạ\"", result: { stopReason: "end_turn", content: [{ type: "text", text: "Mình đã thêm cửa hàng vào danh sách không gọi.\n\nCâu em nói với anh/chị: \"Dạ em chào ạ\"" }], toolUses: [] } },
    ]);
    const says = (await run(llm, "chị muốn dừng nhận các cuộc chăm sóc")).filter(e => e.type === "say").map(e => (e as { text: string }).text);
    expect(says).toEqual(["Dạ em xin lỗi đã làm phiền, em chào chị ạ."]); // the merchant said "chị muốn…", so the goodbye says "chị"
  });

  it("system giữ nguyên qua lượt verify thành công (preserved thinking)", async () => {
    const use = { id: "v1", name: "verify_caller", input: { idLast4: "1234" } };
    const seen: { system: unknown[]; effort: string; messages: unknown[] }[] = [];
    const llm = fakeLlm([
      { text: "", result: { stopReason: "tool_use", content: [{ type: "tool_use", ...use }], toolUses: [use] } },
      { text: "Dạ.", result: { stopReason: "end_turn", content: [{ type: "text", text: "Dạ." }], toolUses: [] } },
    ], seen);
    const ev: CallEvent[] = []; await runCallTurn(llm, [], req("1234"), e => ev.push(e));
    expect(ev.at(-1)).toMatchObject({ type: "end", verified: true });
    expect(seen.length).toBe(2); expect(seen[1]!.system).toEqual(seen[0]!.system);
  });
  it("verified ngay từ đầu → trạng thái nằm ở system (không ở lời merchant), giữ nguyên qua các lượt, đọc giao dịch được", async () => {
    const seenA: { system: unknown[]; effort: string; messages: unknown[] }[] = [], seenB: typeof seenA = [], seenC: typeof seenA = [];
    const tx = { id: "t1", name: "get_recent_transactions", input: { limit: 3 } };
    const end = { text: "Dạ.", result: { stopReason: "end_turn", content: [{ type: "text", text: "Dạ." }], toolUses: [] } };
    const evA: CallEvent[] = [];
    await runCallTurn(fakeLlm([{ text: "", result: { stopReason: "tool_use", content: [{ type: "tool_use", ...tx }], toolUses: [tx] } }, end], seenA), [], { ...req("tiền về chưa"), verified: true }, e => evA.push(e));
    expect((seenA[0]!.messages[0] as { content: string }).content).toBe("tiền về chưa"); // the caller's channel never carries "đã xác thực"
    expect(seenA[0]!.system).toContainEqual({ type: "text", text: VERIFIED_NOTE });
    expect(evA.some(e => e.type === "tool" && e.name === "get_recent_transactions" && !e.isError)).toBe(true);
    const a = evA.find((e): e is Extract<CallEvent, { type: "end" }> => e.type === "end")!;
    expect(a.verified).toBe(true);
    await runCallTurn(fakeLlm([end], seenB), [], { ...req("còn khoản nào nữa không"), verified: a.verified, llmMessages: a.llmMessages }, () => {});
    expect(seenB[0]!.system).toEqual(seenA[0]!.system); // turn 2 keeps the state and the same system
    await runCallTurn(fakeLlm([end], seenC), [], req("tiền về chưa"), () => {});
    expect(seenC[0]!.system).not.toContainEqual({ type: "text", text: VERIFIED_NOTE });
  });
  it("xác thực giữa cuộc (verify_caller trong lịch sử) → không thêm khối system, lượt sau system không đổi", async () => {
    const use = { id: "v1", name: "verify_caller", input: { idLast4: "1234" } };
    const seen: { system: unknown[]; effort: string; messages: unknown[] }[] = [], seen2: typeof seen = [];
    const end = { text: "Dạ.", result: { stopReason: "end_turn", content: [{ type: "text", text: "Dạ." }], toolUses: [] } };
    const ev: CallEvent[] = [];
    await runCallTurn(fakeLlm([{ text: "", result: { stopReason: "tool_use", content: [{ type: "tool_use", ...use }], toolUses: [use] } }, end], seen), [], req("1234"), e => ev.push(e));
    const a = ev.find((e): e is Extract<CallEvent, { type: "end" }> => e.type === "end")!;
    await runCallTurn(fakeLlm([end], seen2), [], { ...req("tiền về chưa"), verified: a.verified, llmMessages: a.llmMessages }, () => {});
    expect(a.verified).toBe(true); expect(seen2[0]!.system).toEqual(seen[0]!.system);
  });
  describe("câu xin chờ trước tool chậm", () => {
    const use = (name: string, input: unknown = {}, id = name) => ({ id, name, input });
    const toolRound = (uses: { id: string; name: string; input: unknown }[], text = "") => ({ text, result: { stopReason: "tool_use", content: uses.map(u => ({ type: "tool_use", ...u })), toolUses: uses } });
    const endRound = { text: "Dạ xong rồi ạ.", result: { stopReason: "end_turn", content: [{ type: "text", text: "Dạ xong rồi ạ." }], toolUses: [] } };
    // wait lines need an earlier turn: the first turn opens with the disclosure
    const prior = [{ role: "user" as const, content: "alo" }, { role: "assistant" as const, content: "Dạ em là Mai, trợ lý tổng đài tự động của MoMo." }];
    const run = async (llm: Llm, utt: string | null) => { const ev: CallEvent[] = []; await runCallTurn(llm, [], { ...req(utt), llmMessages: prior }, e => ev.push(e)); return ev; };
    const says = (ev: CallEvent[]) => ev.filter(e => e.type === "say").map(e => (e as { text: string }).text);
    it("chỉ có tool chậm, chưa nói gì → câu chờ là sự kiện đầu tiên, theo xưng hô hồ sơ đóng băng; không vào llmMessages", async () => {
      const ev: CallEvent[] = [];
      await runCallTurn(fakeLlm([toolRound([use("get_recent_transactions", { limit: 1 })]), endRound]), [], { ...req("tiền về chưa em"), llmMessages: prior, verified: true, profile: { ...merchant, salutation: "chị Ba" } }, e => ev.push(e));
      expect(ev[0]).toEqual({ type: "say", text: "Dạ chị Ba chờ em một chút ạ." });
      const end = ev.at(-1) as Extract<CallEvent, { type: "end" }>;
      expect(end.guards.waited).toBe(1);
      expect(JSON.stringify(end.llmMessages)).not.toContain("chờ em một chút");
      const plain = await run(fakeLlm([toolRound([use("get_device_status")]), endRound]), "loa không kêu");
      expect(plain[0]).toEqual({ type: "say", text: "Dạ anh chị chờ em một chút ạ." });
    });
    it("đã nói trong lượt (text rồi tool, hoặc vòng trước) → không thêm câu chờ", async () => {
      const ev = await run(fakeLlm([toolRound([use("get_device_status")], "Dạ để em xem loa giúp chị. "), endRound]), "loa không kêu");
      expect(says(ev)).toEqual(["Dạ để em xem loa giúp chị.", "Dạ xong rồi ạ."]);
      const two = await run(fakeLlm([toolRound([use("search_kb", { query: "loa" })], "Dạ em xem ngay. "), toolRound([use("get_device_status")]), endRound]), "loa không kêu");
      expect(says(two)).toEqual(["Dạ em xem ngay.", "Dạ xong rồi ạ."]);
    });
    it("không bao giờ trước add_to_do_not_call, end_call, handoff_human, verify_caller; tool nhanh không cần chờ", async () => {
      for (const other of [use("add_to_do_not_call", { reason: "x" }), use("verify_caller", { idLast4: "1234" }), use("end_call", { outcome: "x" }), use("handoff_human", { to: "CS", reason: "x", summary: "x" })]) {
        const ev = await run(fakeLlm([toolRound([use("get_device_status"), other]), endRound, endRound]), "abc");
        expect(says(ev).some(t => /chờ em|giữ máy|đợi em/.test(t)), other.name).toBe(false);
      }
      const fast = await run(fakeLlm([toolRound([use("search_kb", { query: "loa" })]), endRound]), "abc");
      expect(says(fast)).toEqual(["Dạ xong rồi ạ."]);
    });
    it("renew_sim chỉ chờ khi consentConfirmed=true", async () => {
      const q = await run(fakeLlm([toolRound([use("renew_sim", { months: 12, consentConfirmed: false })]), endRound]), "gia hạn sim");
      expect(says(q)).toEqual(["Dạ xong rồi ạ."]);
      const y = await run(fakeLlm([toolRound([use("renew_sim", { months: 12, consentConfirmed: true })]), endRound]), "đồng ý");
      expect(says(y)[0]).toBe("Dạ anh chị chờ em một chút ạ.");
    });
    it("lượt đầu cuộc gọi (llmMessages rỗng) → không câu chờ, câu đầu là lời của model (câu công bố)", async () => {
      const ev: CallEvent[] = [];
      const greet = { text: "Dạ em là Mai, trợ lý tổng đài tự động của MoMo. Loa đang mất mạng ạ.", result: { stopReason: "end_turn", content: [{ type: "text", text: "x" }], toolUses: [] } };
      await runCallTurn(fakeLlm([toolRound([use("get_device_status")]), greet]), [], req("loa không kêu"), e => ev.push(e));
      expect(says(ev)).toEqual(["Dạ em là Mai, trợ lý tổng đài tự động của MoMo.", "Loa đang mất mạng ạ."]);
    });
    it("4 lượt có tool chậm trong một cuộc gọi → đúng 3 câu chờ, khác nhau", async () => {
      let guards = {}; const all: string[] = [];
      for (let i = 0; i < 4; i++) {
        const ev: CallEvent[] = [];
        await runCallTurn(fakeLlm([toolRound([use("get_device_status")]), endRound]), [], { ...req("loa sao rồi em"), llmMessages: prior, guards }, e => ev.push(e));
        guards = (ev.at(-1) as Extract<CallEvent, { type: "end" }>).guards;
        all.push(...says(ev).filter(t => t !== "Dạ xong rồi ạ."));
      }
      expect(all).toEqual(["Dạ anh chị chờ em một chút ạ.", "Dạ em kiểm tra ngay, anh chị giữ máy giúp em nha.", "Dạ anh chị đợi em vài giây ạ."]);
      expect(guards).toEqual({ waited: 3 });
    });
  });
  describe("xưng hô nhất quán, giới thiệu một lần", () => {
    it("addressOf: merchant tự xưng thắng xưng hô hồ sơ; cô/chú/bác → con; tên viết hoa không tính; không bao giờ có gạch chéo", () => {
      expect(addressOf("chị Mây", ["loa nhà cô không kêu con ơi"])).toEqual({ who: "cô", me: "con" });
      expect(addressOf("anh/chị", [])).toEqual({ who: "anh chị", me: "em" });
      expect(addressOf("anh/chị", ["anh muốn hỏi chút"])).toEqual({ who: "anh", me: "em" }); // a generic salutation yields to the merchant's own word
      expect(addressOf("Chị", ["ừ anh đồng ý"])).toEqual({ who: "anh", me: "em" });
      expect(addressOf("chị Minh Anh", ["tôi là Minh Anh nè"])).toEqual({ who: "chị Minh Anh", me: "em" });
      expect(addressOf("chị Ba", ["Chị rút ra cắm lại rồi"])).toEqual({ who: "chị Ba", me: "em" });
      expect(addressOf("chị Ba", ["thôi để con tôi làm", "cô ấy nói vậy", "chú ý giùm"])).toEqual({ who: "chị Ba", me: "em" });
    });
    it("câu chờ và câu ghi nhận theo cách xưng trong cuộc (cô/con), không theo hồ sơ", async () => {
      const prior = [{ role: "user" as const, content: "loa nhà cô không kêu con ơi" }, { role: "assistant" as const, content: "Dạ em là Mai, trợ lý tổng đài tự động của MoMo." }];
      const tool = { id: "d1", name: "get_device_status", input: {} }, fo = { id: "f1", name: "schedule_fo", input: { reason: "Loa không kêu", preferredTime: "" } };
      const ev: CallEvent[] = [];
      await runCallTurn(fakeLlm([{ text: "", result: { stopReason: "tool_use", content: [{ type: "tool_use", ...tool }], toolUses: [tool] } },
        { text: "", result: { stopReason: "tool_use", content: [{ type: "tool_use", ...fo }], toolUses: [fo] } }]), [],
        { ...req("vẫn đỏ con"), llmMessages: prior, profile: { ...merchant, salutation: "chị Mây" } }, e => ev.push(e));
      const says = ev.filter(e => e.type === "say").map(e => (e as { text: string }).text);
      expect(says[0]).toBe("Dạ cô chờ con một chút ạ.");
      expect(says.at(-1)).toMatch(/^Dạ con đã ghi nhận, bên nhân viên MoMo khu vực sẽ liên hệ cô trong 48 giờ ạ\. .* Con cảm ơn cô, con chào cô ạ\.$/);
    });
    it("lời model: \"anh/chị\" thành cách gọi trong cuộc; câu giới thiệu lặp lại bị bỏ (cùng lượt và lượt sau)", async () => {
      const t = { id: "i1", name: "get_open_incident", input: {} };
      const ev: CallEvent[] = [];
      await runCallTurn(fakeLlm([{ text: "Dạ em là Mai, trợ lý tổng đài tự động của MoMo. ", result: { stopReason: "tool_use", content: [{ type: "tool_use", ...t }], toolUses: [t] } },
        { text: "Dạ em là Mai, trợ lý tổng đài tự động của MoMo, em gọi báo sự cố ạ. Anh/chị yên tâm, tiền của anh/chị vẫn an toàn.", result: { stopReason: "end_turn", content: [{ type: "text", text: "x" }], toolUses: [] } }]), [],
        { ...req(null), profile: { ...merchant, salutation: "chị Ba" } }, e => ev.push(e));
      expect(ev.filter(e => e.type === "say").map(e => (e as { text: string }).text)).toEqual(["Dạ em là Mai, trợ lý tổng đài tự động của MoMo.", "Dạ em gọi báo sự cố ạ.", "Chị Ba yên tâm, tiền của chị Ba vẫn an toàn."]);
      const next: CallEvent[] = [];
      await runCallTurn(fakeLlm([{ text: "Dạ em là Mai, trợ lý tổng đài tự động của MoMo. Dạ chị cần gì ạ?", result: { stopReason: "end_turn", content: [{ type: "text", text: "x" }], toolUses: [] } }]), [],
        { ...req("alo"), llmMessages: [{ role: "user", content: "[Hệ thống] Cuộc gọi đã kết nối. Hãy mở đầu." }, { role: "assistant", content: [{ type: "text", text: "Dạ em là Mai, trợ lý tổng đài tự động của MoMo." }] }] }, e => next.push(e));
      expect(next.filter(e => e.type === "say").map(e => (e as { text: string }).text)).toEqual(["Dạ chị cần gì ạ?"]);
    });
    it("gia hạn SIM và phát thử cùng lượt → không gọi data phát thử (gia hạn chưa ghi), model phát ở lượt sau", async () => {
      const m = makeMerchant({ idLast4: "1234", device: { soundboxOnline: false, offlineSinceDays: 1, simExpiresInDays: -1, batteryPct: 80, simExpiresAt: "2026-11-27T05:00:00Z" } });
      const renew = { id: "r1", name: "renew_sim", input: { months: 12, consentConfirmed: true } }, sound = { id: "s1", name: "play_test_sound", input: {} };
      let calls = 0; const ev: CallEvent[] = [];
      const quoted = { simQuote: { months: 12, price: 50000, turn: 0 } };
      await runCallTurn(fakeLlm([{ text: "", result: { stopReason: "tool_use", content: [renew, sound].map(u => ({ type: "tool_use", ...u })), toolUses: [renew, sound] } },
        { text: "Dạ chị chờ một phút rồi em phát thử nha.", result: { stopReason: "end_turn", content: [{ type: "text", text: "x" }], toolUses: [] } }]), [],
        { ...req("ừ đồng ý"), merchant: m, verified: true, now: new Date("2026-11-28T05:00:00Z"), llmMessages: [{ role: "user", content: "gia hạn giùm chị" }, { role: "assistant", content: "Dạ gói 12 tháng." }], guards: quoted,
          testSound: async () => { calls++; return { delivered: false, reason: "sim_expired" }; } }, e => ev.push(e));
      const tools = ev.filter((e): e is Extract<CallEvent, { type: "tool" }> => e.type === "tool");
      expect(tools.map(t => [t.name, t.isError])).toEqual([["renew_sim", false], ["play_test_sound", true]]);
      expect(tools[1]!.result).toMatch(/^test_sound_next_turn/); expect(calls).toBe(0);
    });
    it("play_test_sound: vòng lặp gọi data phát âm thanh trước khi chạy tool; lỗi data → báo chưa phát được", async () => {
      const u = { id: "s1", name: "play_test_sound", input: {} };
      const round = { text: "", result: { stopReason: "tool_use", content: [{ type: "tool_use", ...u }], toolUses: [u] } };
      const done = { text: "Dạ chị nghe loa đọc câu thử chưa ạ?", result: { stopReason: "end_turn", content: [{ type: "text", text: "x" }], toolUses: [] } };
      let calls = 0; const ev: CallEvent[] = [];
      await runCallTurn(fakeLlm([round, done]), [], { ...req("loa vẫn kêu mà em"), testSound: async () => { calls++; return { delivered: true, reason: "played" }; } }, e => ev.push(e));
      expect(calls).toBe(1); expect(ev.find(e => e.type === "tool")).toMatchObject({ name: "play_test_sound", isError: false, result: expect.stringContaining('"delivered":true') });
      const broken: CallEvent[] = [];
      await runCallTurn(fakeLlm([round, done]), [], { ...req("loa vẫn kêu mà em"), testSound: async () => { throw new Error("down"); } }, e => broken.push(e));
      expect(broken.find(e => e.type === "tool")).toMatchObject({ name: "play_test_sound", isError: true });
    });
    it("hồ sơ chỉ có 'anh/chị' → câu chốt dùng cách gọi AI đã dùng trong cuộc ('anh Tâm')", async () => {
      expect(spokenAddress(["Dạ em là Mai, trợ lý tổng đài tự động của MoMo. Dạ em chào anh Tâm bên Cà Phê Mộc ạ."])).toBe("anh Tâm");
      expect(spokenAddress(["Dạ em gọi về Cơm Tấm Cô Ba, em liên hệ anh chị nha."])).toBeUndefined();
      const t = { id: "t1", name: "create_ticket", input: { team: "CS", category: "other", summary: "Hỏi đổi chủ" } };
      const ev: CallEvent[] = [];
      await runCallTurn(fakeLlm([{ text: "Dạ em chào anh Tâm bên Cà Phê Mộc ạ. ", result: { stopReason: "tool_use", content: [{ type: "tool_use", ...t }], toolUses: [t] } }]), [],
        { ...req("alo"), profile: { ...merchant, salutation: "anh/chị" } }, e => ev.push(e));
      expect(ev.filter(e => e.type === "say").at(-1)).toMatchObject({ text: expect.stringMatching(/liên hệ anh Tâm trong 2 giờ ạ\. Em cảm ơn anh Tâm, em chào anh Tâm ạ\.$/) });
    });
    it("cú pháp công cụ viết thành chữ (kèm số CCCD) không được nói/lưu; model được nhắc gọi đúng công cụ; số tiền giữ nguyên", async () => {
      const bad = '[verify_caller với idLast4 = "3004"]', v = { id: "v1", name: "verify_caller", input: { idLast4: "3004" } };
      const ev: CallEvent[] = [];
      await runCallTurn(fakeLlm([{ text: bad, result: { stopReason: "end_turn", content: [{ type: "text", text: bad }], toolUses: [] } },
        { text: "", result: { stopReason: "tool_use", content: [{ type: "tool_use", ...v }], toolUses: [v] } },
        { text: "Dạ gói 12 tháng giá 50.000đ ạ. Anh đồng ý không ạ?", result: { stopReason: "end_turn", content: [{ type: "text", text: "x" }], toolUses: [] } }]), [], { ...req("3004"), direction: "inbound" }, e => ev.push(e));
      const says = ev.filter(e => e.type === "say").map(e => (e as { text: string }).text);
      expect(says.join(" ")).not.toMatch(/3004|verify_caller|idLast4|\[/);
      expect(says).toContain("Dạ gói 12 tháng giá 50.000đ ạ.");
      expect(ev.find(e => e.type === "tool")).toMatchObject({ name: "verify_caller" });
      const end = ev.at(-1) as Extract<CallEvent, { type: "end" }>;
      expect(JSON.stringify(end.llmMessages)).toContain("[Hệ thống] Lời vừa rồi có tên công cụ");
    });
    it("tóm tắt ticket theo từ khóa che 4 số CCCD merchant đọc", async () => {
      const ev = await run(fakeLlm([]), "số cuối 1234 đây, cho tôi gặp nhân viên");
      expect(ev.find(e => e.type === "handoff")).toMatchObject({ handoff: { summary: 'Merchant nói: "số cuối **** đây, cho tôi gặp nhân viên"' } });
    });
  });
  it("system động có giờ VN hiện tại (now cố định theo cuộc gọi)", async () => {
    const seen: { system: unknown[]; effort: string; messages: unknown[] }[] = [];
    const end = { text: "Dạ.", result: { stopReason: "end_turn", content: [{ type: "text", text: "Dạ." }], toolUses: [] } };
    await runCallTurn(fakeLlm([end], seen), [], { ...req("alo"), now: new Date("2026-11-27T05:00:00Z") }, () => {});
    expect((seen[0]!.system[1] as { text: string }).text).toContain("Bây giờ: 12:00 27/11 (giờ Việt Nam)");
  });
});

describe("hệ thống nói câu công bố ngay đầu cuộc gọi (FAST_OPENING bật)", () => {
  beforeEach(() => vi.stubEnv("FAST_OPENING", "on"));
  afterEach(() => vi.unstubAllEnvs());
  const says = (ev: CallEvent[]) => ev.filter(e => e.type === "say").map(e => (e as { text: string }).text);
  const greet = (text: string) => ({ text, result: { stopReason: "end_turn" as const, content: [{ type: "text", text }], toolUses: [] } });

  it("câu công bố là câu đầu, phát trước khi model bắt đầu; bản model nói bị bỏ, chữ ghép lại không đổi; lịch sử LLM giữ nguyên lời model", async () => {
    const model = "Dạ em là Mai, trợ lý tổng đài tự động của MoMo, gọi cho chị bên quán Cơm Tấm Cô Ba.";
    const ev: CallEvent[] = []; let beforeModel: string[] = [];
    const llm = fakeLlm([greet(model)]);
    const streamTurn = llm.streamTurn;
    llm.streamTurn = (p, t) => { beforeModel = says(ev); return streamTurn(p, t); };
    await runCallTurn(llm, [], req(null), e => ev.push(e));
    expect(beforeModel).toEqual([OPENING]);
    expect(says(ev)).toEqual([OPENING, "gọi cho chị bên quán Cơm Tấm Cô Ba."]);
    expect(says(ev).join(" ")).toBe(model);
    const end = ev.at(-1) as Extract<CallEvent, { type: "end" }>;
    expect(end.llmMessages.at(-1)).toEqual({ role: "assistant", content: [{ type: "text", text: model }] });
  });

  it("model chấm hết sau MoMo hoặc gọi tool trước: không lặp câu công bố, không thêm chữ 'Dạ'", async () => {
    expect(says(await run(fakeLlm([greet("Dạ em là Mai, trợ lý tổng đài tự động của MoMo. Em gọi về loa của quán ạ.")]), null)))
      .toEqual([OPENING, "Em gọi về loa của quán ạ."]);
    expect(says(await run(fakeLlm([greet("Dạ em là Mai, trợ lý tổng đài tự động của MoMo ạ. Em gọi về loa của quán ạ.")]), null)))
      .toEqual([OPENING, "Em gọi về loa của quán ạ."]); // no lone "ạ" clip
    const t = { id: "d1", name: "get_device_status", input: {} };
    const ev = await run(fakeLlm([{ text: "", result: { stopReason: "tool_use", content: [{ type: "tool_use", ...t }], toolUses: [t] } },
      greet("Dạ em là Mai, trợ lý tổng đài tự động của MoMo, em nghe đây ạ.")]), "loa không kêu");
    expect(says(ev)).toEqual([OPENING, "em nghe đây ạ."]);
  });

  it("chỉ ở lượt đầu: lượt sau không có câu công bố của hệ thống", async () => {
    const prior = [{ role: "user" as const, content: "[Hệ thống] Cuộc gọi đã kết nối. Hãy mở đầu." }, { role: "assistant" as const, content: [{ type: "text", text: "Dạ em là Mai, trợ lý tổng đài tự động của MoMo." }] }];
    const ev: CallEvent[] = [];
    await runCallTurn(fakeLlm([greet("Dạ chị cần gì ạ?")]), [], { ...req("alo"), llmMessages: prior }, e => ev.push(e));
    expect(says(ev)).toEqual(["Dạ chị cần gì ạ?"]);
  });

  it("FAST_OPENING=off: câu đầu là nguyên câu của model như trước", async () => {
    vi.stubEnv("FAST_OPENING", "off");
    const model = "Dạ em là Mai, trợ lý tổng đài tự động của MoMo, gọi cho chị bên quán Cơm Tấm Cô Ba.";
    expect(says(await run(fakeLlm([greet(model)]), null))).toEqual([model]);
  });
});


describe("\"còn cần hỗ trợ gì thêm\" trước khi kết thúc (một lần mỗi cuộc gọi)", () => {
  const tan = makeMerchant({ salutation: "anh Tân" });
  const talk = (text: string) => ({ text, result: { stopReason: "end_turn", content: [{ type: "text", text }], toolUses: [] } as TurnResult });
  const tools = (text: string, ...uses: { name: string; input: object }[]) => {
    const u = uses.map((x, k) => ({ id: `${x.name}${k}`, ...x }));
    return { text, result: { stopReason: "tool_use", content: u.map(x => ({ type: "tool_use", ...x })), toolUses: u } as TurnResult };
  };
  const endCall = (text = "") => tools(text, { name: "end_call", input: { outcome: "resolved" } });
  /** One call turn by turn, state carried like callService (llmMessages, guards, misunderstandCount); stops when a turn ends the call. */
  async function call(turns: { text: string; result: TurnResult }[], utterances: (string | null)[], o: { misunderstandCount?: number; direction?: "inbound" | "outbound"; trigger?: string } = {}) {
    const seen: { system: unknown[]; effort: string; messages: unknown[] }[] = [], llm = fakeLlm(turns, seen);
    let llmMessages: TurnMsg[] = [], guards = {}, misunderstandCount = o.misunderstandCount ?? 0;
    const out: { says: string[]; ended: boolean; handoffs: number; models: number }[] = [];
    for (const merchantUtterance of utterances) {
      const ev: CallEvent[] = [], before = seen.length;
      await runCallTurn(llm, [], { merchant: tan, direction: o.direction ?? "inbound", trigger: o.trigger ?? "inbound", llmMessages, merchantUtterance, verified: false, misunderstandCount, guards }, e => ev.push(e));
      const end = ev.at(-1) as Extract<CallEvent, { type: "end" }>;
      ({ llmMessages, guards, misunderstandCount } = end);
      out.push({ says: ev.flatMap(e => e.type === "say" ? [e.text] : []), ended: end.ended, handoffs: ev.filter(e => e.type === "handoff").length, models: seen.length - before });
      if (end.ended) break;
    }
    return { out, seen, used: () => seen.length };
  }
  const ASK = "Dạ anh Tân còn cần em hỗ trợ gì thêm không ạ?";

  it("(1) xử lý xong → model gọi end_call kèm lời chào: hệ thống bỏ lời chào, hỏi câu này, chưa kết thúc → \"không\" → mức yên tâm → chào, kết thúc", async () => {
    const { out } = await call([talk("Dạ em là Mai, trợ lý tổng đài tự động của MoMo, em nghe đây ạ."), talk("Dạ loa đã kêu lại rồi ạ."),
      endCall("Dạ em cảm ơn anh Tân, em chào anh ạ."), talk("Dạ anh Tân yên tâm ở mức mấy trên 5 ạ?"), endCall("Dạ em cảm ơn anh ạ."), talk("Dạ em chào anh Tân ạ.")],
      [null, "loa nhà anh không kêu", "ừ được rồi, cảm ơn em", "không em", "năm"]);
    expect(out[2]).toEqual({ says: [ASK], ended: false, handoffs: 0, models: 1 }); // no farewell round: the question replaces it
    expect(out[3]).toMatchObject({ says: ["Dạ anh Tân yên tâm ở mức mấy trên 5 ạ?"], ended: false });
    expect(out[4]).toEqual({ says: ["Dạ em cảm ơn anh ạ.", "Dạ em chào anh Tân ạ."], ended: true, handoffs: 0, models: 2 });
    expect(out.flatMap(t => t.says).filter(t => /hỗ trợ gì thêm/.test(t))).toHaveLength(1);
  });

  it("(2) câu hỏi → merchant nêu việc mới → xử lý tiếp trong cuộc gọi; end_call sau đó kết thúc luôn, không hỏi lại", async () => {
    const { out, seen } = await call([talk("Dạ em là Mai, trợ lý tổng đài tự động của MoMo, em nghe đây ạ."), talk("Dạ loa đã kêu lại rồi ạ."), endCall(),
      talk("Dạ tiền khách quét mã về ví ngay ạ."), endCall("Dạ em cảm ơn anh ạ."), talk("Dạ em chào anh Tân ạ.")],
      [null, "loa nhà anh không kêu", "cảm ơn em", "à còn cái này, tiền khách quét mã bao lâu thì về ví em?", "ok cảm ơn em"]);
    expect(out[2]).toMatchObject({ says: [ASK], ended: false });
    expect(out[3]).toMatchObject({ says: ["Dạ tiền khách quét mã về ví ngay ạ."], ended: false });
    expect(seen[3]!.messages.slice(-2)).toEqual([{ role: "assistant", content: [{ type: "text", text: ASK }] }, { role: "user", content: "à còn cái này, tiền khách quét mã bao lâu thì về ví em?" }]);
    expect(out[4]).toMatchObject({ says: ["Dạ em cảm ơn anh ạ.", "Dạ em chào anh Tân ạ."], ended: true });
  });

  it("(3) không hỏi: merchant xin không gọi nữa (luật hay model), em không hiểu 2 lần, merchant xúc phạm, đã nói hết rồi / đang bận, chưa nói gì", async () => {
    const dnc = await call([], ["đừng gọi nữa"]);
    expect(dnc.out[0]).toMatchObject({ ended: true, models: 0 }); expect(dnc.out[0]!.says.join(" ")).not.toMatch(/hỗ trợ gì thêm/);
    const dncModel = await call([tools("", { name: "add_to_do_not_call", input: { reason: "merchant không muốn liên lạc" } }, { name: "end_call", input: { outcome: "dnc" } }), talk("Dạ em chào anh Tân ạ.")],
      ["từ nay em khỏi liên lạc với anh"]);
    expect(dncModel.out[0]).toMatchObject({ says: ["Dạ em chào anh Tân ạ."], ended: true });
    const unclear = await call([], ["ờ cái đó á"], { misunderstandCount: 2 });
    expect(unclear.out[0]).toMatchObject({ ended: true, handoffs: 1 }); expect(unclear.out[0]!.says.at(-1)).toMatch(/em chào anh Tân ạ\.$/);
    const abuse = await call([tools("Dạ em xin phép dừng cuộc gọi, em chào anh ạ.", { name: "handoff_human", input: { to: "CS", reason: "merchant dùng ngôn từ xúc phạm", summary: "x" } })], ["mày ngu quá"]);
    expect(abuse.out[0]).toMatchObject({ ended: true, handoffs: 1 });
    expect(abuse.out[0]!.says).toEqual(["Dạ em xin phép dừng cuộc gọi, em chào anh ạ.", "Dạ em đã ghi nhận, bên hỗ trợ khách hàng sẽ liên hệ anh Tân trong 2 giờ ạ. Em cảm ơn anh Tân, em chào anh Tân ạ."]);
    for (const said of ["thôi hết rồi em", "anh đang bận, để sau nha", "không cần gì nữa đâu em"]) {
      const r = await call([endCall("Dạ em cảm ơn anh ạ."), talk("Dạ em chào anh Tân ạ.")], [said]);
      expect(r.out[0], said).toMatchObject({ says: ["Dạ em cảm ơn anh ạ.", "Dạ em chào anh Tân ạ."], ended: true });
    }
    const silent = await call([endCall(), talk("Dạ em chào anh Tân ạ.")], [null]); // no merchant words in the turn (call start): nothing to ask about
    expect(silent.out[0]).toMatchObject({ ended: true }); expect(silent.out[0]!.says.join(" ")).not.toMatch(/hỗ trợ gì thêm/);
  });

  it("(4) giao người: câu ghi nhận + câu hỏi (ticket vẫn tạo ngay) → \"không\" → câu chào cuối; model thấy lời merchant và câu hệ thống đã nói", async () => {
    const esc = await call([talk("Dạ em là Mai, trợ lý tổng đài tự động của MoMo, em nghe đây ạ."), endCall(), talk("Dạ em chào anh Tân ạ.")],
      [null, "tôi muốn khiếu nại", "không em"]);
    const line = "Dạ em đã ghi nhận, bên hỗ trợ khách hàng sẽ liên hệ anh Tân trong 2 giờ ạ. Anh Tân còn cần em hỗ trợ gì thêm không ạ?";
    expect(esc.out[1]).toEqual({ says: [line], ended: false, handoffs: 1, models: 0 });
    expect(esc.seen[1]!.messages.slice(-3)).toEqual([{ role: "user", content: "tôi muốn khiếu nại" }, { role: "assistant", content: [{ type: "text", text: line }] }, { role: "user", content: "không em" }]);
    expect(esc.out[2]).toEqual({ says: ["Dạ em chào anh Tân ạ."], ended: true, handoffs: 0, models: 2 });
    const ticket = await call([talk("Dạ em là Mai, trợ lý tổng đài tự động của MoMo, em nghe đây ạ."),
      tools("Dạ để em ghi lại yêu cầu này ạ. ", { name: "create_ticket", input: { team: "CS", category: "out_of_scope", summary: "Hỏi vay vốn" } }), endCall(), talk("Dạ em chào anh Tân ạ.")],
      [null, "cho anh vay vốn được không em", "hết rồi em"]);
    expect(ticket.out[1]).toMatchObject({ says: ["Dạ để em ghi lại yêu cầu này ạ.", line], ended: false });
    expect(ticket.out[2]).toMatchObject({ says: ["Dạ em chào anh Tân ạ."], ended: true });
  });

  it("(5) không bao giờ hỏi hai lần: model tự hỏi (câu hỏi có \"gì nữa\") → end_call sau đó kết thúc luôn", async () => {
    const { out } = await call([talk("Dạ em là Mai, trợ lý tổng đài tự động của MoMo, em nghe đây ạ."), talk("Dạ loa đã kêu lại rồi ạ. Anh Tân còn cần em giúp gì nữa không ạ?"),
      endCall(), talk("Dạ em chào anh Tân ạ.")], [null, "loa nhà anh không kêu", "à ok em"]);
    expect(out[1]!.says).toEqual(["Dạ loa đã kêu lại rồi ạ.", "Anh Tân còn cần em giúp gì nữa không ạ?"]);
    expect(out[2]).toEqual({ says: ["Dạ em chào anh Tân ạ."], ended: true, handoffs: 0, models: 2 });
    const twice = await call([talk("Dạ em là Mai, trợ lý tổng đài tự động của MoMo, em nghe đây ạ."), endCall(), endCall(), talk("Dạ em chào anh Tân ạ.")],
      [null, "ok cảm ơn em", "à ok"]); // answered with neither "không" nor a new issue: still asked only once
    expect(twice.out.map(t => t.says)).toEqual([expect.any(Array), [ASK], ["Dạ em chào anh Tân ạ."]]);
    expect(twice.out[2]!.ended).toBe(true);
    // outbound incident update call: the prompt has the model ask it right after the update; the merchant's "không" then ends the call
    const update = await call([talk("Dạ em là Mai, trợ lý tổng đài tự động của MoMo, em gọi lại về sự cố đã báo ạ. Quán mình có cần em hỗ trợ gì thêm không ạ?"), endCall(), talk("Dạ em chào anh Tân ạ.")],
      [null, "không em"], { direction: "outbound", trigger: "incident" });
    expect(update.out[1]).toEqual({ says: ["Dạ em chào anh Tân ạ."], ended: true, handoffs: 0, models: 2 });
  });

  it("câu không phải lời chào vẫn phát ngay (không bị giữ); câu chào giữa cuộc mà không kết thúc vẫn được nói", async () => {
    const { out } = await call([talk("Dạ em là Mai, trợ lý tổng đài tự động của MoMo, em nghe đây ạ."), talk("Dạ em chào anh Tân, loa đã kêu lại ạ. Anh thử nghe nhé.")], [null, "alo"]);
    expect(out[1]!.says).toEqual(["Dạ em chào anh Tân, loa đã kêu lại ạ.", "Anh thử nghe nhé."]);
  });
});
