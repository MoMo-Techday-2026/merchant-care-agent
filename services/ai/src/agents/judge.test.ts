import { describe, it, expect, vi } from "vitest";
import { JudgeSchema, cleanReason, judgeCall } from "./judge.js";
import { finishCall, judgeFinished, type CallDeps } from "../callService.js";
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

  it("lý do viết chữ nghiệp vụ: không 'transcript', không mã nhóm; cuộc gọi lịch sử bỏ câu 'không có nhật ký công cụ'", () => {
    expect(cleanReason("Transcript không thấy AI gọi thừa; tạo yêu cầu nhóm RISK theo transcript.")).toBe("Nội dung cuộc gọi không thấy AI gọi thừa; tạo yêu cầu nhóm rủi ro theo nội dung cuộc gọi.");
    expect(cleanReason("Chuyển RISK đúng việc.")).toBe("Chuyển nhóm rủi ro đúng việc.");
    expect(cleanReason("Hỏi xin phép trước khi khởi động lại. Không thấy nhật ký công cụ, nên không kiểm chứng được thứ tự gọi.", true)).toBe("Hỏi xin phép trước khi khởi động lại.");
    expect(cleanReason("Không có nhật ký công cụ; transcript không thấy gọi thừa, cuộc gọi không cần công cụ.", true)).toBe("Nội dung cuộc gọi không thấy gọi thừa, cuộc gọi không cần công cụ.");
    expect(cleanReason("Không thấy gọi công cụ; nhật ký không lưu nên không trừ điểm, nhưng không có bước chuyển nhóm.", true)).toBe("Không thấy gọi công cụ; không có bước chuyển nhóm.");
    expect(cleanReason("Không thấy nhật ký công cụ trong cuộc gọi lịch sử, nên không kiểm chứng được.", true)).toBe("Chấm theo các bước AI làm trong cuộc gọi.");
    expect(cleanReason("Không có nhật ký công cụ để đối chiếu.")).toBe("Không có nhật ký công cụ để đối chiếu."); // live call: kept as the model wrote it
  });

  it("cuộc gọi nền tự động không chấm; cuộc gọi trực tiếp và theo lịch thì có", async () => {
    const enrichOut = { issue: "none", actionTaken: "", selfResolved: false, selfServiceOutcome: "not_attempted", needsHuman: false, summary: "Hỏi thăm.", sentiment: "neutral", satisfaction1to5: null,
      doNotCallRequested: false, listener: "owner", stepsDone: null, stepsTotal: null, helpPhrase: null, issueDescription: null, deviceConfirmation: null, shopClosed: null, answers: null, voiceShift: null,
      quality: { outcome: "resolved", handling: 5, communication: 5, rating: 5, sentimentStart: "neutral", topic: "check_in", insight: "" } };
    const llm = fake(async p => p.schema.parse((p.schema as unknown) === JudgeSchema ? out : enrichOut));
    const run = async (background: boolean) => {
      const saveJudge = vi.fn(async () => {}), waits: Promise<unknown>[] = [];
      const port = { saveJudge, getCall: async () => ({ merchantId: "M-H00001", direction: "inbound", reason: "r", agentState: {} }), transcript: async () => ({ ...call }),
        context: async () => ({ profile: makeMerchant() }), finish: async () => ({}) } as unknown as DataPort;
      await finishCall({ port, llm, kb: [], judgeLlm: llm, background, waitUntil: (p: Promise<unknown>) => { waits.push(p); } } as unknown as CallDeps, "c1");
      await Promise.all(waits);
      return saveJudge.mock.calls.length;
    };
    expect(await run(true)).toBe(0);
    expect(await run(false)).toBe(1);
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
