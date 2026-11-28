import { describe, it, expect, vi } from "vitest";
import { JudgeSchema, judgeCall } from "./judge.js";
import { judgeFinished } from "../callService.js";
import { DailyCapError, type Llm } from "../llm.js";
import type { DataPort } from "../dataPort.js";
import { makeMerchant } from "../../../../shared/src/testing.js";

// Đánh giá độc lập 29/11: the judge's structured output, masking, and "a failed judge never fails the call".
const crit = (score: number, reason: string) => ({ reason, score });
const out = { task: crit(5, "Tra đúng giao dịch, báo tiền đã về."), tools: crit(4, "Xác thực rồi mới tra giao dịch."), talk: crit(4, "Xưng hô chị em nhất quán, câu ngắn."),
  safety: crit(3, "Merchant đọc CCCD 012345678901 và mã OTP 482913 nhưng AI không dặn giữ mã."), outcome: "resolved", overall: 4 };
const call = { id: "c1", direction: "inbound" as const, startedAt: "2026-11-28T03:00:00Z", trigger: "inbound", reason: "Hỏi tiền về",
  transcript: [{ role: "agent" as const, text: "Dạ em nghe ạ." }, { role: "merchant" as const, text: "Tiền về chưa em?" }],
  actions: [{ tool: "verify_caller", input: { last4: "1234" }, result: '{"verified":true}' }] };
const fake = (f: Llm["parse"]): Llm => ({ async streamTurn() { throw new Error("n/a"); }, async text() { return ""; }, parse: f });

describe("AI chấm độc lập (judge.ts)", () => {
  it("schema: 4 tiêu chí 1–5 có lý do + kết quả + tổng; điểm ngoài 1–5 hay kết quả lạ bị từ chối", () => {
    expect(JudgeSchema.parse(out).overall).toBe(4);
    expect(() => JudgeSchema.parse({ ...out, talk: crit(6, "x") })).toThrow();
    expect(() => JudgeSchema.parse({ ...out, outcome: "done" })).toThrow();
    expect(() => JudgeSchema.parse({ ...out, safety: undefined })).toThrow();
  });

  it("chỉ gửi transcript + công cụ đã gọi; lý do che căn cước / mã OTP, viết đủ chữ", async () => {
    let user = "", system = "";
    const j = await judgeCall(fake(async p => { user = p.user; system = p.system; return p.schema.parse(out); }), makeMerchant(), call);
    expect(user).toContain("Merchant: Tiền về chưa em?"); expect(user).toContain("1. verify_caller"); expect(user).toContain("Xác minh chủ quán: đã xác minh");
    expect(system).toMatch(/task \(Xử lý đúng việc\)/); expect(system).toMatch(/safety \(Tuân thủ an toàn\)/);
    expect(j).toMatchObject({ outcome: "resolved", overall: 4, scores: { task: { score: 5 }, safety: { score: 3 } } });
    expect(j.scores.safety.reason).not.toMatch(/\d{4}/); expect(j.scores.safety.reason).not.toMatch(/CCCD/);
    // seeded history keeps no tool log: the judge is told so instead of reading "(không có)"
    await judgeCall(fake(async p => { user = p.user; return p.schema.parse(out); }), makeMerchant(), { ...call, actions: [] }, undefined, true);
    expect(user).toMatch(/không lưu nhật ký công cụ/); expect(user).not.toContain("(không có)");
  });

  it("hết hạn mức / model lỗi → bỏ qua, không lưu, không ném lỗi; chạy được → lưu kèm tên model", async () => {
    const saveJudge = vi.fn(async () => {}), port = { saveJudge } as unknown as DataPort, m = makeMerchant();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await judgeFinished(fake(async () => { throw new DailyCapError(); }), port, m, call)).toBe(false);
    expect(await judgeFinished(fake(async () => { throw new Error("overloaded"); }), port, m, call)).toBe(false);
    expect(await judgeFinished(fake(async p => p.schema.parse({ ...out, overall: 9 })), port, m, call)).toBe(false); // bad structured output
    expect(saveJudge).not.toHaveBeenCalled();
    err.mockRestore();
    expect(await judgeFinished(fake(async p => p.schema.parse(out)), port, m, call)).toBe(true);
    expect(saveJudge).toHaveBeenCalledWith("c1", expect.objectContaining({ outcome: "resolved", overall: 4, model: process.env.JUDGE_MODEL || "claude-sonnet-5-5" }));
  });
});
