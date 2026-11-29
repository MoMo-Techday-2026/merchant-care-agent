import { describe, it, expect } from "vitest";
import { CONFIG, demoNow } from "@mca/shared";
import { makeMerchant } from "../../../../shared/src/testing.js";
import { orchestrate, OrchestratorError } from "./orchestrator.js";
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

  it("QC TC-127 / D32: tối đa 2 câu, không mã merchant hay khu vực trong đầu vào lẫn ghi chú; tín hiệu kèm giá trị thật", async () => {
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
