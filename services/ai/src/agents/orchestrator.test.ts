import { describe, it, expect } from "vitest";
import { CONFIG, demoNow, thresholdRationale, type ThresholdAgentInput } from "@mca/shared";
import { makeMerchant } from "../../../../shared/src/testing.js";
import { orchestrate, orchestrateThreshold, OrchestratorError, thresholdStats } from "./orchestrator.js";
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

describe("orchestrator agent (AI 2)", () => {
  it("gọi engine chấm điểm và quy tắc điều phối làm công cụ, rồi trả ghi chú cho nhân viên", async () => {
    const { llm, seen } = scripted([["phan_loai"], ["dieu_phoi"], "**Nhóm B nghiêng C**, độ tin cậy Thấp vì mới đăng ký.\nLượt đầu: AI gọi hướng dẫn."]);
    expect(await orchestrate(llm, ctx)).toBe("Nhóm B nghiêng C, độ tin cậy Thấp vì mới đăng ký. Lượt đầu: AI gọi hướng dẫn.");
    expect(results(seen[1]!)).toMatchObject([{ id: "tu-phan_loai", group: "B", lean: "C", confidence: { level: "Thấp", pct: 50 }, careLabel: "Tự xử lý được nếu được hỗ trợ" }]);
    expect(results(seen[2]!)).toMatchObject([{ id: "tu-dieu_phoi", route: "call", action: expect.stringContaining("cuộc gọi hướng dẫn") }]);
  });

  it("tối đa 2 câu, không mã merchant hay khu vực trong đầu vào lẫn ghi chú; tín hiệu kèm giá trị thật", async () => {
    const sale = { ...ctx, profile: makeMerchant({ id: "M4B-2EC3C9134B", lifecycle: { purchasedAt: NOW.toISOString(), deliveredAt: NOW.toISOString() },
      master: { source: "Đăng ký từ form" as const, profile: {}, stores: [{ code: "X", data: { purchaseChannel: "Qua Sale" } }] } }) };
    const { llm, seen } = scripted([["phan_loai", "dieu_phoi"], "Merchant Tiệm QC (M4B-2EC3C9134B, Q.1, TP.HCM) nhóm B nghiêng C vì mua loa qua Sale. Lượt đầu: AI gọi hướng dẫn. Gọi trong khung 8:00–21:00. Nếu chưa xong chuyển Sale/FO."]);
    expect(await orchestrate(llm, sale)).toBe("Merchant Tiệm QC nhóm B nghiêng C vì mua loa qua Sale. Lượt đầu: AI gọi hướng dẫn.");
    expect(JSON.stringify(seen[0])).not.toMatch(/M4B-|Q\.1|TP\.HCM/);
    expect(results(seen[1]!)[0]).toMatchObject({ signals: ["Mua loa: Qua Sale (điểm trừ)"], hasSpeaker: true });
  });
  it("không gọi engine → không nhận ghi chú (không được tự đặt nhãn)", async () => {
    await expect(orchestrate(scripted([["dieu_phoi"], "Nhóm B."]).llm, ctx)).rejects.toThrow(OrchestratorError);
  });

  it("ghi chú nêu nhóm khác engine → loại", async () => {
    await expect(orchestrate(scripted([["phan_loai", "dieu_phoi"], "Merchant thuộc nhóm A, gửi in-app."]).llm, ctx)).rejects.toThrow("bad_note");
  });
  it("model v2: ghi chú nêu sai nghiêng, hoặc dùng cách gọi cũ B+ / B− / tạm tính → loại", async () => {
    for (const note of ["Merchant nhóm B nghiêng A vì mới đăng ký.", "Merchant nhóm B+ vì mới đăng ký.", "Merchant nhóm B− vì mới đăng ký.", "Merchant nhóm B, tạm tính vì mới đăng ký."])
      await expect(orchestrate(scripted([["phan_loai", "dieu_phoi"], note]).llm, ctx), note).rejects.toThrow("bad_note");
    expect(await orchestrate(scripted([["phan_loai", "dieu_phoi"], "Merchant nhóm B nghiêng C, độ tin cậy Thấp vì chưa có dữ liệu."]).llm, ctx)).toBe("Merchant nhóm B nghiêng C, độ tin cậy Thấp vì chưa có dữ liệu.");
  });

  it("vòng công cụ không dừng → loại sau 4 lượt", async () => {
    await expect(orchestrate(scripted([["phan_loai"], ["dieu_phoi"], ["phan_loai"], ["dieu_phoi"]]).llm, ctx)).rejects.toThrow("too_many_rounds");
  });
});

/** CONTRACT example: the state after the live label (70% → 65% on 49/51). */
const THRESHOLD_INPUT: ThresholdAgentInput = { current: 0.7, proposed: 0.65, direction: "lower", deciding: { from: 65, to: 69, n: 51, kept: 49, ratePct: 96, lowPct: 87 },
  bands: [[0, 54, 18, 12], [55, 59, 14, 10], [60, 64, 33, 28], [65, 69, 51, 49], [70, 74, 31, 30], [75, 79, 18, 18], [80, 84, 6, 6], [85, 100, 4, 4]].map(([from, to, n, kept]) => ({ from: from!, to: to!, n: n!, kept: kept! })),
  windowDays: 90, minLabels: 30, lowerLowPct: 80, raiseTargetPct: 90 };
const GOOD = "Trong 90 ngày gần đây, ở độ tin cậy 65–69% Ops giữ nguyên nhóm AI 49/51 lượt duyệt (96%, cận dưới 95% là 87%). Hạ ngưỡng từ 70% xuống 65% thì merchant có độ tin cậy 65–69% không cần Ops duyệt nhóm nữa.";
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
