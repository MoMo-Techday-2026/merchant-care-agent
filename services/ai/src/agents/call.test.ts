import { describe, it, expect } from "vitest";
import Anthropic from "@anthropic-ai/sdk";
import { runCallTurn, splitSentences, type CallEvent } from "./call.js";
import type { Llm, TurnResult } from "../llm.js";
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
const req = (utt: string | null) => ({ merchant, direction: "outbound" as const, trigger: "Loa offline 2 ngày", llmMessages: [], merchantUtterance: utt, verified: false, misunderstandCount: 0 });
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
    expect(ev.filter(e => e.type === "say").map(e => (e as { text: string }).text)).toEqual(["Dạ em chào chị Ba.", "Loa nhà mình đang offline ạ."]);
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
  it("câu chuyển người nói rõ ai gọi lại và khi nào", async () => {
    const ev = await run(fakeLlm([]), "cho tôi gặp nhân viên");
    expect((ev.find(e => e.type === "say") as { text: string }).text).toMatch(/sẽ có người gọi lại/);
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
    const ev = await run(fakeLlm([{ text: "", result: { stopReason: "tool_use", content: [{ type: "tool_use", ...use }], toolUses: [use] } }], seen), "tiền chưa về");
    expect(seen.length).toBe(1);
    const say = (ev.find(e => e.type === "say") as { text: string }).text;
    expect(say).toContain("bộ phận hỗ trợ thanh toán"); expect(say).toContain("trong 30 phút");
    expect(ev.filter(e => e.type === "handoff").length).toBe(1);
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
    expect(says).toEqual(["Dạ em xin lỗi đã làm phiền, em chào anh chị ạ."]);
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
  it("verified ngay từ đầu (llmMessages rỗng) → thêm ghi chú hệ thống vào tin nhắn user, không đụng system", async () => {
    const seenA: { system: unknown[]; effort: string; messages: unknown[] }[] = [], seenB: typeof seenA = [];
    const end = { text: "Dạ.", result: { stopReason: "end_turn", content: [{ type: "text", text: "Dạ." }], toolUses: [] } };
    await runCallTurn(fakeLlm([end], seenA), [], { ...req("tiền về chưa"), verified: true }, () => {});
    await runCallTurn(fakeLlm([end], seenB), [], req("tiền về chưa"), () => {});
    expect((seenA[0]!.messages[0] as { content: string }).content).toBe("[Hệ thống] Người gọi ĐÃ được xác thực (verify_caller thành công): không hỏi lại 4 số cuối CCCD, làm ngay việc merchant nhờ.\ntiền về chưa");
    expect(seenA[0]!.system).toEqual(seenB[0]!.system);
  });
  it("CR-B#4: system động có giờ VN hiện tại (now cố định theo cuộc gọi)", async () => {
    const seen: { system: unknown[]; effort: string; messages: unknown[] }[] = [];
    const end = { text: "Dạ.", result: { stopReason: "end_turn", content: [{ type: "text", text: "Dạ." }], toolUses: [] } };
    await runCallTurn(fakeLlm([end], seen), [], { ...req("alo"), now: new Date("2026-11-27T05:00:00Z") }, () => {});
    expect((seen[0]!.system[1] as { text: string }).text).toContain("Bây giờ: 12:00 27/11 (giờ Việt Nam)");
  });
});
