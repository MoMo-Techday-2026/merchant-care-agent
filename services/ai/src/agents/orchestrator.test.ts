import { describe, it, expect } from "vitest";
import { CONFIG, demoNow, scoreUrgency, thresholdRationale, type CallRegroup, type IncidentPlan, type ThresholdAgentInput, type UrgencyChange } from "@mca/shared";
import { makeMerchant } from "../../../../shared/src/testing.js";
import { checkRegroupNote, handleSignal, IncidentDraftLimits, incidentTools, orchestrate, orchestrateAfterCall, orchestrateIncident, orchestrateThreshold, orchestrateUrgency, OrchestratorError, regroupTools, ROLE, thresholdStats, urgencyTools } from "./orchestrator.js";
import type { AgentContext } from "../dataPort.js";
import type { Llm, TurnMsg } from "../llm.js";

// New merchant, not mapped, Sale-registered, no master data → engine: B leaning C, confidence "Thấp" → route "call".
const NOW = demoNow();
const ctx: AgentContext = { profile: makeMerchant({ lifecycle: { purchasedAt: NOW.toISOString(), deliveredAt: undefined } }), plan: null, rules: CONFIG, now: NOW.toISOString() };
const use = (name: string) => ({ id: `tu-${name}`, name, input: {} });
/** Scripted model: each step is either tool names to call or the final text. Records what it was sent. */
function scripted(steps: (string[] | string)[]) {
  const seen: TurnMsg[][] = [];
  const llm: Llm = {
    async streamTurn(p) {
      seen.push(structuredClone(p.messages));
      const s = steps.shift()!;
      if (typeof s === "string") return { stopReason: "end_turn", content: [{ type: "text", text: s }], toolUses: [] };
      const uses = s.map(use);
      return { stopReason: "tool_use", content: uses.map(u => ({ type: "tool_use", ...u })), toolUses: uses };
    },
    async parse() { throw new Error("unused"); }, async text() { throw new Error("unused"); },
  };
  return { llm, seen };
}
const results = (msgs: TurnMsg[]) => (msgs.at(-1)!.content as { tool_use_id: string; content: string }[]).map(r => ({ id: r.tool_use_id, ...JSON.parse(r.content) }));

describe("Agent Điều phối, tín hiệu merchant_registered", () => {
  it("gọi engine chấm điểm và quy tắc điều phối làm công cụ, rồi trả ghi chú cho nhân viên", async () => {
    const { llm, seen } = scripted([["phan_loai"], ["dieu_phoi"], "**Cần hướng dẫn, nghiêng cần làm giúp**, độ tin cậy Thấp vì mới đăng ký.\nLượt đầu: AI gọi hướng dẫn."]);
    expect(await orchestrate(llm, ctx)).toBe("Cần hướng dẫn, nghiêng cần làm giúp, độ tin cậy Thấp vì mới đăng ký. Lượt đầu: AI gọi hướng dẫn.");
    expect(results(seen[1]!)).toMatchObject([{ id: "tu-phan_loai", group: "B", lean: "C", confidence: { level: "Thấp", pct: 50 }, careLabel: "Cần hướng dẫn", nhan: "Cần hướng dẫn, nghiêng cần làm giúp" }]);
    expect(results(seen[2]!)).toMatchObject([{ id: "tu-dieu_phoi", route: "call", action: expect.stringContaining("cuộc gọi hướng dẫn") }]);
  });

  it("tối đa 2 câu, không mã merchant hay khu vực trong đầu vào lẫn ghi chú; tín hiệu kèm giá trị thật", async () => {
    const sale = { ...ctx, profile: makeMerchant({ id: "M4B-2EC3C9134B", lifecycle: { purchasedAt: NOW.toISOString(), deliveredAt: NOW.toISOString() },
      master: { source: "Đăng ký từ form" as const, profile: {}, stores: [{ code: "X", data: { purchaseChannel: "Qua Sale" } }] } }) };
    const { llm, seen } = scripted([["phan_loai", "dieu_phoi"], "Merchant Tiệm QC (M4B-2EC3C9134B, Q.1, TP.HCM) cần hướng dẫn, nghiêng cần làm giúp vì mua loa qua Sale. Lượt đầu: AI gọi hướng dẫn. Gọi trong khung 8:00–21:00. Nếu chưa xong chuyển Sale/FO."]);
    expect(await orchestrate(llm, sale)).toBe("Merchant Tiệm QC cần hướng dẫn, nghiêng cần làm giúp vì mua loa qua Sale. Lượt đầu: AI gọi hướng dẫn.");
    expect(JSON.stringify(seen[0])).not.toMatch(/M4B-|Q\.1|TP\.HCM/);
    expect(results(seen[1]!)[0]).toMatchObject({ signals: ["Mua loa: Qua Sale (điểm trừ)"], hasSpeaker: true });
  });
  it("không gọi engine → không nhận ghi chú (không được tự đặt nhãn)", async () => {
    await expect(orchestrate(scripted([["dieu_phoi"], "Nhóm B."]).llm, ctx)).rejects.toThrow(OrchestratorError);
  });

  it("ghi chú nêu nhóm khác engine → loại", async () => {
    await expect(orchestrate(scripted([["phan_loai", "dieu_phoi"], "Merchant thuộc nhóm A, gửi in-app."]).llm, ctx)).rejects.toThrow("bad_note");
  });
  it("model v2: ghi chú nêu sai nghiêng, viết nhãn bằng chữ cái A/B/C (nay là mức khẩn), hoặc dùng cách gọi cũ B+ / B− / tạm tính → loại", async () => {
    for (const note of ["Merchant nhóm B nghiêng A vì mới đăng ký.", "Merchant nhóm B nghiêng C vì mới đăng ký.", "Merchant cần hướng dẫn, nghiêng tự làm được vì mới đăng ký.", "Merchant nhóm B+ vì mới đăng ký.", "Merchant nhóm B− vì mới đăng ký.", "Merchant nhóm B, tạm tính vì mới đăng ký."])
      await expect(orchestrate(scripted([["phan_loai", "dieu_phoi"], note]).llm, ctx), note).rejects.toThrow("bad_note");
    expect(await orchestrate(scripted([["phan_loai", "dieu_phoi"], "Merchant cần hướng dẫn, nghiêng cần làm giúp, độ tin cậy Thấp vì chưa có dữ liệu."]).llm, ctx)).toBe("Merchant cần hướng dẫn, nghiêng cần làm giúp, độ tin cậy Thấp vì chưa có dữ liệu.");
  });

  it("vòng công cụ không dừng → loại sau 4 lượt", async () => {
    await expect(orchestrate(scripted([["phan_loai"], ["dieu_phoi"], ["phan_loai"], ["dieu_phoi"]]).llm, ctx)).rejects.toThrow("too_many_rounds");
  });
});

/** CONTRACT example: the state after the live label (70% → 65% on 49/51). */
const THRESHOLD_INPUT: ThresholdAgentInput = { current: 0.7, proposed: 0.65, direction: "lower", deciding: { from: 65, to: 69, n: 51, kept: 49, ratePct: 96, lowPct: 87 },
  bands: [[0, 54, 18, 12], [55, 59, 14, 10], [60, 64, 33, 28], [65, 69, 51, 49], [70, 74, 31, 30], [75, 79, 18, 18], [80, 84, 6, 6], [85, 100, 4, 4]].map(([from, to, n, kept]) => ({ from: from!, to: to!, n: n!, kept: kept! })),
  windowDays: 90, minLabels: 30, lowerLowPct: 80, raiseTargetPct: 90 };
const GOOD = "Trong 90 ngày gần đây, ở độ tin cậy 65–69% Ops giữ nguyên nhãn AI 49/51 lượt duyệt (96%, cận dưới 95% là 87%). Hạ ngưỡng từ 70% xuống 65% thì merchant có độ tin cậy 65–69% không cần Ops duyệt khả năng tự xử lý nữa.";
type Call = { name: string; input?: unknown };
const stats: Call = { name: "thong_ke_nhan" }, propose = (rationale = GOOD, value: unknown = 65): Call => ({ name: "de_xuat_nguong", input: { value, rationale } });
/** Scripted model for threshold mode: each step is the tool calls of one round, or a final text. */
function scriptedT(steps: (Call[] | string)[]) {
  const seen: TurnMsg[][] = [];
  const llm: Llm = {
    async streamTurn(p) {
      seen.push(structuredClone(p.messages));
      const s = steps.shift()!;
      if (typeof s === "string") return { stopReason: "end_turn", content: [{ type: "text", text: s }], toolUses: [] };
      const uses = s.map((c, i) => ({ id: `tu-${i}-${c.name}`, name: c.name, input: c.input ?? {} }));
      return { stopReason: "tool_use", content: uses.map(u => ({ type: "tool_use", ...u })), toolUses: uses };
    },
    async parse() { throw new Error("unused"); }, async text() { throw new Error("unused"); },
  };
  return { llm, seen };
}
const replies = (msgs: TurnMsg[]) => msgs.at(-1)!.content as { tool_use_id: string; content: string; is_error: boolean }[];

describe("Agent Điều phối, chế độ hiệu chỉnh ngưỡng", () => {
  it("gọi thống kê rồi đề xuất ở lượt sau → trả đúng giá trị hệ thống tính và lý do (2 lượt gọi model)", async () => {
    const { llm, seen } = scriptedT([[stats], [propose()]]);
    expect(await orchestrateThreshold(llm, THRESHOLD_INPUT)).toEqual({ value: 0.65, rationale: GOOD });
    expect(seen).toHaveLength(2);
    expect(JSON.parse(replies(seen[1]!)[0]!.content)).toMatchObject({ nguong_hien_tai: "70%", gia_tri_de_xuat: "65%", huong: "hạ",
      dai_quyet_dinh: { do_tin_cay: "65–69%", so_luot_duyet: 51, giu_nhom_AI: 49, ti_le: "96%", can_duoi_95: "87%" }, bat_buoc_co: ["49/51", "70%", "65%", "hạ"] });
  });
  it("thống kê chỉ có số: không mã, tên hay lý do của Ops; đầu vào của model cũng vậy", async () => {
    const { llm, seen } = scriptedT([[stats], [propose()]]);
    await orchestrateThreshold(llm, THRESHOLD_INPUT);
    const all = JSON.stringify(seen) + JSON.stringify(thresholdStats(THRESHOLD_INPUT));
    expect(all).not.toMatch(/M4B-|M-H|"by"|reason|storeName|merchantId/);
    expect(thresholdStats({ ...THRESHOLD_INPUT, direction: "raise", current: 0.7, proposed: 0.75 })).toMatchObject({ huong: "nâng", bat_buoc_co: ["49/51", "70%", "75%", "nâng"] });
  });
  it("gọi thống kê và đề xuất cùng một lượt → bị trả lại, đề xuất lại ở lượt sau thì nhận", async () => {
    const { llm, seen } = scriptedT([[stats, propose()], [propose()]]);
    expect(await orchestrateThreshold(llm, THRESHOLD_INPUT)).toEqual({ value: 0.65, rationale: GOOD });
    expect(replies(seen[1]!)).toMatchObject([{ is_error: false }, { is_error: true, content: expect.stringContaining("thong_ke_nhan trước") }]);
  });
  it("đề xuất trước khi đọc thống kê → bị trả lại", async () => {
    const { llm, seen } = scriptedT([[propose()], [stats], [propose()]]);
    expect((await orchestrateThreshold(llm, THRESHOLD_INPUT)).value).toBe(0.65);
    expect(replies(seen[1]!)[0]).toMatchObject({ is_error: true });
  });
  it("giá trị khác hệ thống tính → bị trả lại kèm giá trị đúng; sai mãi → value_mismatch", async () => {
    const { llm, seen } = scriptedT([[stats], [propose(GOOD, 0.6)], [propose(GOOD, "0,65")]]); // the stored 0–1 form is the same value as 65
    expect(await orchestrateThreshold(llm, THRESHOLD_INPUT)).toEqual({ value: 0.65, rationale: GOOD });
    expect(replies(seen[2]!)[0]).toMatchObject({ is_error: true, content: expect.stringContaining("65%") });
    expect(await orchestrateThreshold(scriptedT([[stats], [propose(GOOD, 65)]]).llm, THRESHOLD_INPUT)).toEqual({ value: 0.65, rationale: GOOD });
    await expect(orchestrateThreshold(scriptedT([[stats], [propose(GOOD, 0.7)], [propose(GOOD, 66)], [propose(GOOD, null)]]).llm, THRESHOLD_INPUT)).rejects.toThrow("value_mismatch");
  });
  it("lý do sai hướng, lộ mã hay tên công cụ, sai số → bị trả lại; sai mãi → bad_note sau 4 lượt", async () => {
    const wrong = GOOD.replace("Hạ ngưỡng từ 70% xuống 65%", "Nâng ngưỡng từ 70% xuống 65%");
    const { llm, seen } = scriptedT([[stats], [propose(wrong)], [propose(`${GOOD.slice(0, -1)} (M4B-5B1E7C20A4).`)], [propose(GOOD.replace("96%", "97%"))]]);
    await expect(orchestrateThreshold(llm, THRESHOLD_INPUT)).rejects.toThrow("bad_note");
    expect(seen.slice(2).map(m => replies(m)[0]!.content)).toEqual([expect.stringMatching(/^Từ chỉ hướng sai\. Lý do phải có 49\/51, 70% và 65%, dùng từ "hạ"/), expect.stringMatching(/^Không nhắc mã merchant/)]);
    const fixed = scriptedT([[stats], [propose(GOOD.replace("96%", "97%"))], [propose()]]);
    expect(await orchestrateThreshold(fixed.llm, THRESHOLD_INPUT)).toEqual({ value: 0.65, rationale: GOOD });
    expect(replies(fixed.seen[2]!)[0]!.content).toMatch(/^Có số không nằm/);
  });
  it("lý do được chuẩn hoá (NFC, bỏ markdown, xuống dòng) trước khi kiểm", async () => {
    const messy = `**${GOOD.replace(" Hạ ngưỡng", "\nHạ ngưỡng")}**`.normalize("NFD");
    expect(await orchestrateThreshold(scriptedT([[stats], [propose(messy)]]).llm, THRESHOLD_INPUT)).toEqual({ value: 0.65, rationale: GOOD });
  });
  it("mẫu của hệ thống cũng qua được bước kiểm của công cụ (nâng và hạ)", async () => {
    expect((await orchestrateThreshold(scriptedT([[stats], [propose(thresholdRationale(THRESHOLD_INPUT))]]).llm, THRESHOLD_INPUT)).rationale).toBe(thresholdRationale(THRESHOLD_INPUT));
    const raise: ThresholdAgentInput = { ...THRESHOLD_INPUT, direction: "raise", proposed: 0.75, deciding: { from: 70, to: 74, n: 31, kept: 25, ratePct: 81, lowPct: 63 } };
    expect(await orchestrateThreshold(scriptedT([[stats], [propose(thresholdRationale(raise), 75)]]).llm, raise)).toEqual({ value: 0.75, rationale: thresholdRationale(raise) });
  });
  it("không gọi công cụ đề xuất → skipped_tools; vòng không dừng → too_many_rounds", async () => {
    await expect(orchestrateThreshold(scriptedT([[stats], "Nên hạ ngưỡng."]).llm, THRESHOLD_INPUT)).rejects.toThrow(OrchestratorError);
    await expect(orchestrateThreshold(scriptedT([[stats], "Nên hạ ngưỡng."]).llm, THRESHOLD_INPUT)).rejects.toThrow("skipped_tools");
    await expect(orchestrateThreshold(scriptedT([[stats], [stats], [stats], [stats]]).llm, THRESHOLD_INPUT)).rejects.toThrow("too_many_rounds");
  });
});

/** The seed's P1 "Gián đoạn thanh toán QR tại Hà Nội" plan (data service, incidents.test.ts). */
const ids = (p: string, n: number) => Array.from({ length: n }, (_, i) => `${p}${String(i + 1).padStart(6, "0")}`);
const PLAN: IncidentPlan = { severity: "P1", systemLabel: "Thanh toán QR", total: 14, byGroup: { A: 6, B: 4, C: 4 }, inApp: ids("M-", 14), speaker: ids("M-", 12), speakerOffline: 2, noContact: 0,
  call: { proposed: ["M-000017", "M-000013", "M4B-000006", "M4B-000005", "M4B-000023"], eligible: 7, held: 1, cap: 5, reason: null }, handoffP1: true };
const INC = { title: "Gián đoạn thanh toán QR tại Hà Nội", description: "Giao dịch quét mã QR đang chậm", etaText: "trước 14:00 hôm nay" };
const NOTE = "Sự cố ảnh hưởng 14 merchant: cả 14 merchant nhận thông báo trong ứng dụng và 12 loa đang kết nối sẽ đọc thông báo. Luật P1 đề xuất AI gọi 5 merchant trên 7 merchant nhóm B, C đủ điều kiện, ưu tiên nhóm C, và mở ca trực P1; danh sách do luật lập.";
const TEXTS = { speakerText: "MoMo thông báo: thanh toán quét mã đang chậm, dự kiến ổn định trước 14:00.", inAppTitle: "Thanh toán QR đang chậm",
  inAppBody: "Giao dịch không mất, tiền vào ví khi hệ thống ổn định, dự kiến trước 14:00.",
  callScript: "Thanh toán quét mã QR đang chậm do sự cố hệ thống. Giao dịch của anh chị không mất, tiền sẽ vào ví khi hệ thống ổn định. MoMo dự kiến khắc phục trước 14:00 hôm nay." };
const scope: Call = { name: "pham_vi_su_co" }, chan: Call = { name: "ke_hoach_kenh" }, submit = (o: Record<string, string> = {}): Call => ({ name: "soan_noi_dung", input: { ...TEXTS, note: NOTE, ...o } });

describe("Agent Điều phối, tín hiệu incident_created (vòng công cụ)", () => {
  it("đọc hai công cụ cùng lượt rồi nộp ở lượt sau: 2 lần gọi model, trả 4 trường và lời giải thích cho người duyệt", async () => {
    const { llm, seen } = scriptedT([[scope, chan], [submit()]]);
    expect(await orchestrateIncident(llm, INC, PLAN, 14)).toEqual({ ...TEXTS, note: NOTE });
    expect(seen).toHaveLength(2);
    const [r1, r2] = replies(seen[1]!).map(r => JSON.parse(r.content));
    expect(r1).toEqual({ muc_do: "P1", he_thong: "Thanh toán QR", tong_merchant: 14, theo_kha_nang_tu_xu_ly: { "Tự làm được": 6, "Cần hướng dẫn": 4, "Cần làm giúp": 4 }, co_loa_dang_ket_noi: 12, loa_mat_ket_noi: 2, khong_lien_he: 0 });
    expect(r2).toMatchObject({ thong_bao_trong_ung_dung: 14, loa_doc: 12, ai_goi: { de_xuat: 5, du_dieu_kien: 7, giu_lai: 1, tran: 5 }, mo_ca_truc_P1: true, bat_buoc_co: ["14 merchant", "5 merchant"] });
  });
  it("kết quả công cụ và tin nhắn đầu tiên không có mã merchant, mã sự cố hay tên quán", async () => {
    const { llm, seen } = scriptedT([[scope, chan], [submit()]]);
    await orchestrateIncident(llm, INC, PLAN, 14);
    expect(JSON.parse(seen[0]![0]!.content as string)).toEqual({ tieu_de: INC.title, mo_ta: INC.description, gio_du_kien: INC.etaText });
    expect(JSON.stringify(seen) + JSON.stringify(incidentTools(PLAN, 14).scope) + JSON.stringify(incidentTools(PLAN, 14).plan)).not.toMatch(/M4B-|M-0|INC-|storeName|merchantId/);
  });
  it("nộp trước khi đọc (hoặc cùng lượt) thì bị trả lại; nộp lại ở lượt sau thì được nhận", async () => {
    const { llm, seen } = scriptedT([[scope, chan, submit()], [submit()]]);
    expect((await orchestrateIncident(llm, INC, PLAN, 14)).note).toBe(NOTE);
    expect(replies(seen[1]!).map(r => r.is_error)).toEqual([false, false, true]);
    expect(replies(seen[1]!)[2]!.content).toMatch(/pham_vi_su_co và ke_hoach_kenh trước/);
    const only = scriptedT([[scope], [submit()], [chan], [submit()]]);
    expect((await orchestrateIncident(only.llm, INC, PLAN, 14)).note).toBe(NOTE); // both reads are needed before the submit
    expect(replies(only.seen[2]!)[0]).toMatchObject({ is_error: true });
  });
  it.each([
    ["leak", { inAppBody: "Merchant nhóm B được gọi trước, dự kiến trước 14:00." }, /không được nhắc mức độ/],
    ["leak", { callScript: "Sự cố P1 đang được xử lý. Tiền vẫn về ví. Dự kiến trước 14:00." }, /không được nhắc mức độ/],
    ["promise", { inAppBody: "MoMo sẽ hoàn tiền cho mọi giao dịch lỗi." }, /Không hứa bồi hoàn/],
    ["number", { speakerText: "MoMo thông báo: thanh toán chậm, ổn định sau 30 phút." }, /Chỉ dùng giờ và số có trong tiêu đề, mô tả hoặc giờ dự kiến: 14, 00/],
    ["note_number", { note: NOTE.replace("12 loa", "13 loa") }, /note chỉ dùng số/],
    ["note_missing", { note: NOTE.replace("5 merchant", "năm merchant") }, /note phải có: 14 merchant, 5 merchant/],
    ["note_shape", { note: `${NOTE} Câu thứ ba.` }, /note đúng 2 câu/],
    ["missing", { callScript: "  " }, /Thiếu kịch bản gọi/],
  ] as const)("%s → bị trả lại kèm gợi ý; sửa ở lượt sau thì nhận", async (_code, bad, hint) => {
    const { llm, seen } = scriptedT([[scope, chan], [submit(bad)], [submit()]]);
    expect(await orchestrateIncident(llm, INC, PLAN, 14)).toEqual({ ...TEXTS, note: NOTE });
    expect(replies(seen[2]!)[0]).toMatchObject({ is_error: true, content: expect.stringMatching(hint) });
  });
  it("sai mãi → OrchestratorError mang mã lỗi gần nhất sau 4 lượt; không gọi công cụ nộp → skipped_tools", async () => {
    const wrong = submit({ inAppBody: "MoMo sẽ đền bù cho anh chị." });
    await expect(orchestrateIncident(scriptedT([[scope, chan], [wrong], [wrong], [wrong]]).llm, INC, PLAN, 14)).rejects.toThrow(OrchestratorError);
    await expect(orchestrateIncident(scriptedT([[scope, chan], [wrong], [wrong], [wrong]]).llm, INC, PLAN, 14)).rejects.toThrow("promise");
    await expect(orchestrateIncident(scriptedT([[scope, chan], "Đây là bản nháp."]).llm, INC, PLAN, 14)).rejects.toThrow("skipped_tools");
  });
  it("trường quá dài thì bị cắt, không ném lỗi; chuỗi được chuẩn hoá (bỏ markdown, xuống dòng)", async () => {
    const long = submit({ speakerText: "Thanh toán chậm ".repeat(40), inAppTitle: "Thanh toán QR đang chậm ở nhiều nơi", inAppBody: "Tiền vẫn vào ví. ".repeat(20), callScript: "**Tiền vẫn vào ví.**\n".repeat(80) });
    const d = await orchestrateIncident(scriptedT([[scope, chan], [long]]).llm, INC, PLAN, 14);
    expect(IncidentDraftLimits.safeParse(d).success).toBe(true);
    expect(d.callScript).not.toMatch(/\*|\n/);
  });
  it("đường tương thích (không có kế hoạch): công cụ báo chua_co_pham_vi, note luôn null", async () => {
    const { llm, seen } = scriptedT([[scope, chan], [submit({ note: "" })]]);
    expect(await orchestrateIncident(llm, INC, null, 9)).toEqual({ ...TEXTS, note: null });
    expect(replies(seen[1]!).map(r => JSON.parse(r.content))).toEqual([{ tong_merchant: 9 }, { chua_co_pham_vi: true }]);
    expect((await orchestrateIncident(scriptedT([[scope, chan], [submit()]]).llm, INC, null, 9)).note).toBeNull();
  });
});

describe("Agent Điều phối nhận tín hiệu: một lối vào, mỗi loại tín hiệu một việc với bộ công cụ riêng", () => {
  it("merchant_registered, threshold_proposal, incident_created: mỗi việc chỉ thấy công cụ của mình; đoạn vai trò chung đứng đầu system của cả ba", async () => {
    const tools: string[][] = [], systems: unknown[][] = [];
    const spy = (base: Llm): Llm => ({ ...base, async streamTurn(p, t) { tools.push((p.tools as { name: string }[]).map(x => x.name)); systems.push(p.system); return base.streamTurn(p, t); } });
    expect(await handleSignal(spy(scripted([["phan_loai", "dieu_phoi"], "Cần hướng dẫn, nghiêng cần làm giúp, độ tin cậy Thấp vì mới đăng ký. Lượt đầu: AI gọi hướng dẫn."]).llm), { type: "merchant_registered", ctx }))
      .toBe("Cần hướng dẫn, nghiêng cần làm giúp, độ tin cậy Thấp vì mới đăng ký. Lượt đầu: AI gọi hướng dẫn.");
    expect(await handleSignal(spy(scriptedT([[stats], [propose()]]).llm), { type: "threshold_proposal", input: THRESHOLD_INPUT })).toEqual({ value: 0.65, rationale: GOOD });
    expect(await handleSignal(spy(scriptedT([[scope, chan], [submit()]]).llm), { type: "incident_created", incident: INC, plan: PLAN, affectedCount: 14 })).toEqual({ ...TEXTS, note: NOTE });
    expect(new Set(tools.map(t => t.join()))).toEqual(new Set(["phan_loai,dieu_phoi", "thong_ke_nhan,de_xuat_nguong", "pham_vi_su_co,ke_hoach_kenh,soan_noi_dung"]));
    for (const sys of systems) { expect(sys[0]).toEqual({ type: "text", text: ROLE }); expect(sys).toHaveLength(2); }
    expect(JSON.stringify(systems)).not.toMatch(/Bạn là trợ lý lên kế hoạch|Bạn là AI điều phối/);
  });
});

const REGROUP: CallRegroup = { before: { label: "Cần hướng dẫn, nghiêng tự làm được", level: "Cao", pct: 88, queued: false, route: "call" }, after: { label: "Tự làm được", level: "Trung bình", pct: 74, queued: false, route: "notify" },
  changed: ["group", "band", "route"], threshold: 70, signals: ["Gia hạn SIM: Tự trước hạn (điểm cộng)"], template: "Sau cuộc gọi, luật chấm lại: Cần hướng dẫn, nghiêng tự làm được (Cao 88%) → Tự làm được (Trung bình 74%)." };
const RNOTE = "Sau cuộc gọi merchant chuyển từ Cần hướng dẫn, nghiêng tự làm được sang Tự làm được, độ tin cậy 74%, vì tự gia hạn SIM trước hạn. Kênh chăm sóc mới là gửi thông báo hướng dẫn trước, chưa xong mới gọi.";
const score: Call = { name: "phan_loai" }, route: Call = { name: "dieu_phoi" }, write = (note = RNOTE): Call => ({ name: "ghi_ly_do", input: { note } });

describe("Agent Điều phối, tín hiệu call_regrouped (sau cuộc gọi)", () => {
  it("ghi chú được nêu số có trong tín hiệu (vd 12 phút), không được bịa số khác", () => {
    const g: CallRegroup = { ...REGROUP, signals: ["Thời gian xử lý sự cố: 12 phút (điểm cộng)"] }, t = regroupTools(g);
    const note = (n: number) => `Sau cuộc gọi merchant chuyển từ Cần hướng dẫn, nghiêng tự làm được sang Tự làm được, độ tin cậy 74%, vì sự cố được xử lý trong ${n} phút.`;
    expect(checkRegroupNote(note(12), g, t)).toBeNull();
    expect(checkRegroupNote(note(15), g, t)?.problem).toBe("number");
  });
  it("đọc hai công cụ rồi ghi ở lượt sau: 2 lần gọi model; công cụ chỉ có nhãn, phần trăm và tín hiệu bằng lời", async () => {
    const { llm, seen } = scriptedT([[score, route], [write()]]);
    expect(await orchestrateAfterCall(llm, REGROUP)).toBe(RNOTE);
    expect(seen).toHaveLength(2);
    expect(replies(seen[1]!).map(r => JSON.parse(r.content))).toEqual([
      { truoc: { kha_nang_tu_xu_ly: "Cần hướng dẫn, nghiêng tự làm được", do_tin_cay: "Cao 88%", cho_duyet: false }, sau: { kha_nang_tu_xu_ly: "Tự làm được", do_tin_cay: "Trung bình 74%", cho_duyet: false }, nguong_duyet: "70%", tin_hieu_doi: ["Gia hạn SIM: Tự trước hạn (điểm cộng)"] },
      { truoc: "AI gọi hướng dẫn", sau: "gửi thông báo hướng dẫn trước, chưa xong mới gọi", da_doi: ["khả năng tự xử lý", "độ tin cậy", "kênh"], bat_buoc_co: ["Cần hướng dẫn, nghiêng tự làm được", "Tự làm được"] }]);
    expect(JSON.stringify(seen)).not.toMatch(/M4B-|M-0|storeName|summary/);
  });
  it.each([
    ["missing", RNOTE.replace("Cần hướng dẫn, nghiêng tự làm được", "nhóm cũ"), /note phải có: Cần hướng dẫn, nghiêng tự làm được, Tự làm được/],
    ["group", `${RNOTE.slice(0, -1)}, khác nhóm C.`, /Nhóm A\/B\/C là mức khẩn/],
    ["number", RNOTE.replace("74%", "75%"), /Chỉ dùng số trong kết quả công cụ: 88, 74, 70/],
    ["leak", `${RNOTE.slice(0, -1)} (M4B-000010).`, /Không nêu mã merchant/],
    ["shape", `${RNOTE} Câu ba.`, /tối đa 2 câu/],
  ] as const)("%s → bị trả lại; sửa ở lượt sau thì nhận", async (_c, bad, hint) => {
    const { llm, seen } = scriptedT([[score, route], [write(bad)], [write()]]);
    expect(await orchestrateAfterCall(llm, REGROUP)).toBe(RNOTE);
    expect(replies(seen[2]!)[0]).toMatchObject({ is_error: true, content: expect.stringMatching(hint) });
  });
  it("nộp trước khi đọc bị trả lại; sai mãi → OrchestratorError sau 3 lượt; vào hàng chờ thì bắt buộc nói 'chờ Ops duyệt khả năng tự xử lý'", async () => {
    await expect(orchestrateAfterCall(scriptedT([[score, route, write()], [write("x")], [write("y")]]).llm, REGROUP)).rejects.toThrow(OrchestratorError);
    expect(regroupTools({ ...REGROUP, changed: ["queue"], after: { ...REGROUP.after, queued: true } }).required).toEqual(["Cần hướng dẫn, nghiêng tự làm được", "Tự làm được", "chờ Ops duyệt khả năng tự xử lý"]);
  });
  it("qua lối vào chung handleSignal, system có đoạn vai trò chung", async () => {
    const systems: unknown[][] = [];
    const base = scriptedT([[score, route], [write()]]).llm;
    const spy: Llm = { ...base, async streamTurn(p, t) { systems.push(p.system); return base.streamTurn(p, t); } };
    expect(await handleSignal(spy, { type: "call_regrouped", regroup: REGROUP })).toBe(RNOTE);
    expect(systems.every(sys => (sys[0] as { text: string }).text === ROLE)).toBe(true);
  });
});


/** Demo numbers (plan "Ví dụ", anh Tân): rescore 11 C → 70 A, then the call withdraws churn: 70 A → 35 B. Parts come from the real formula. */
const side = (r: ReturnType<typeof scoreUrgency>) => ({ score: r.score, display: r.display, group: r.group, lead: r.lead });
const sig = (code: "M1" | "M2", p: number, muted = false) => ({ code, p, muted, text: `${code === "M1" ? "Rời bỏ trong 30 ngày" : "Pin cạn trong 48 giờ"}: model ${Math.round(p * 100)}%` });
const at = NOW.toISOString();
const S11 = scoreUrgency([sig("M1", 0.12), sig("M2", 0.1)], "B"), S70 = scoreUrgency([sig("M1", 0.85), sig("M2", 0.1)], "B"), S35 = scoreUrgency([sig("M1", 0.85, true), sig("M2", 0.1)], "C");
const UP: UrgencyChange = { cause: "rescore", merchantId: "M-H00005", before: side(S11), after: side(S70), withdrawn: [], parts: S70.parts, at, scheduleId: 7 };
const DOWN: UrgencyChange = { cause: "call", merchantId: "M-H00005", before: side(S70), after: side(S35), withdrawn: ["M1"], parts: S35.parts, at };
const UNOTE = "Điểm khẩn 11 → 70, nhóm C → A, tín hiệu nặng nhất là Rời bỏ trong 30 ngày. Model chấm rời bỏ 85% nên tín hiệu này được 68 điểm, AI gọi khẩn cho quán ngay.";
const DNOTE = "Điểm khẩn 70 → 35, nhóm A → B, tín hiệu nặng nhất còn lại là Pin cạn trong 48 giờ. Rời bỏ trong 30 ngày tạm rút 24 giờ chờ model chấm lại nên quán giữ mức sàn 35, khả năng tự xử lý nay là Cần làm giúp.";
const readU: Call = { name: "diem_khan" }, writeU = (note: string): Call => ({ name: "ghi_ly_do", input: { note } });

describe("Agent Điều phối, tín hiệu urgency_changed (điểm khẩn đổi)", () => {
  it("demo: số đúng bảng ví dụ (11 → 70 → 35); đọc rồi ghi ở lượt sau, 2 lần gọi model; công cụ không có mã merchant", async () => {
    expect([S11.display, S70.display, S35.display, S70.group, S35.group]).toEqual([11, 70, 35, "A", "B"]);
    const { llm, seen } = scriptedT([[readU], [writeU(UNOTE)]]);
    expect(await orchestrateUrgency(llm, UP)).toBe(UNOTE);
    expect(seen).toHaveLength(2);
    expect(JSON.parse(replies(seen[1]!)[0]!.content)).toMatchObject({ su_kien: "model vừa chấm lại", truoc: { diem: 11, nhom: "C" }, sau: { diem: 70, nhom: "A" },
      tin_hieu_nang_nhat: "Rời bỏ trong 30 ngày", viec_tiep_theo: "AI gọi khẩn cho quán ngay", bat_buoc_co: ["11 → 70", "Rời bỏ trong 30 ngày"],
      phep_tinh: [{ tin_hieu: "Rời bỏ trong 30 ngày", bang_chung: "model rời bỏ chấm 85%", diem: 68 }, { tin_hieu: "Pin cạn trong 48 giờ", bang_chung: "model pin cạn chấm 10%", diem: 7 }] });
    expect(JSON.stringify(seen)).not.toMatch(/M-H0|merchantId|"M1"|"M2"/);
  });
  it("sau cuộc gọi: tín hiệu rút, mức sàn 35 và 24 giờ; khả năng tự xử lý đọc ra từ hệ số k (1,25 → Cần làm giúp)", async () => {
    const t = urgencyTools(DOWN);
    expect(t.out).toMatchObject({ rut_khoi_phep_tinh: ["Rời bỏ trong 30 ngày"], muc_san: 35, tam_rut_gio: 24, kha_nang_tu_xu_ly: "Cần làm giúp", tin_hieu_nang_nhat: "Pin cạn trong 48 giờ" });
    expect(t.out).not.toHaveProperty("viec_tiep_theo");
    const weak = scoreUrgency([sig("M1", 0.12, true), sig("M2", 0.1)], "C"); // a weak withdrawn signal holds no Sàn: no muc_san for the note
    expect(urgencyTools({ ...DOWN, before: side(S11), after: side(weak), parts: weak.parts }).out).toMatchObject({ tam_rut_gio: 24 });
    expect(urgencyTools({ ...DOWN, before: side(S11), after: side(weak), parts: weak.parts }).out).not.toHaveProperty("muc_san");
    expect(await handleSignal(scriptedT([[readU], [writeU(DNOTE)]]).llm, { type: "urgency_changed", change: DOWN })).toBe(DNOTE);
  });
  it.each([
    ["missing", UNOTE.replace("11 → 70", "từ 11 lên 70"), /note phải có: 11 → 70, Rời bỏ trong 30 ngày/],
    ["label", `${UNOTE.slice(0, -1)}, quán thuộc nhóm Cần hướng dẫn.`, /gọi là "khả năng tự xử lý"/],
    ["group", UNOTE.replace("nhóm C → A", "nhóm C → A (nhóm B cũ)"), /chỉ nêu nhóm trước \(C\) và nhóm sau \(A\)/],
    ["wording", UNOTE.replace("Model chấm rời bỏ 85%", "Model rời bỏ có độ tin cậy 85%"), /xác suất .*không gọi là độ tin cậy/],
    ["leak", UNOTE.replace("Model chấm rời bỏ", "Model M1 chấm rời bỏ"), /mã tín hiệu/],
    ["number", UNOTE.replace("85%", "90%"), /Chỉ dùng số trong kết quả công cụ/],
    ["shape", `${UNOTE} Câu ba.`, /đúng 2 câu/],
  ] as const)("%s → bị trả lại; sửa ở lượt sau thì nhận", async (_c, bad, hint) => {
    const { llm, seen } = scriptedT([[readU], [writeU(bad)], [writeU(UNOTE)]]);
    expect(await orchestrateUrgency(llm, UP)).toBe(UNOTE);
    expect(replies(seen[2]!)[0]).toMatchObject({ is_error: true, content: expect.stringMatching(hint) });
  });
  it("ghi trước khi đọc bị trả lại; sai mãi → OrchestratorError sau 3 lượt (người gọi lưu câu mẫu)", async () => {
    await expect(orchestrateUrgency(scriptedT([[readU, writeU(UNOTE)], [writeU("x")], [writeU("y")]]).llm, UP)).rejects.toThrow(OrchestratorError);
    await expect(orchestrateUrgency(scriptedT(["Điểm khẩn tăng."]).llm, UP)).rejects.toThrow("skipped_tools");
  });
});
