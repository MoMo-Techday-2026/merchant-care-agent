import { describe, it, expect } from "vitest";
import { enrichCall, noInventedRefusal, verificationState } from "./enrich.js";
import type { Llm } from "../llm.js";
import { makeMerchant } from "../../../../shared/src/testing.js";

// Peer review F02: the post-call record only states what happened (Production call cb13da88: "Merchant từ chối xác minh căn cước" with no verify attempt).
const NULLS = { listener: "unknown", stepsDone: null, stepsTotal: null, helpPhrase: null, issueDescription: null, deviceConfirmation: null, shopClosed: null, answers: null, voiceShift: null };
const out = { issue: "complaint", actionTaken: "Chuyển nhân viên", selfResolved: false, selfServiceOutcome: "not_attempted", needsHuman: true,
  summary: "Merchant từ chối xác minh căn cước, yêu cầu gặp nhân viên hỗ trợ ngay.", sentiment: "negative", satisfaction1to5: null, doNotCallRequested: false, ...NULLS,
  quality: { outcome: "in_progress", handling: 4, communication: 4, rating: 4, sentimentStart: "negative", topic: "complaint", insight: "Merchant từ chối xác minh căn cước, muốn gặp nhân viên." } }; // chất lượng 29/11: Enrich also scores the call
const call = (actions: { tool: string; input: unknown; result: unknown }[]) => ({ id: "c", direction: "inbound" as const, startedAt: "2026-11-28T12:24:00Z", trigger: "inbound",
  transcript: [{ role: "agent" as const, text: "Dạ chị đọc giúp em 4 số cuối căn cước công dân ạ." }, { role: "merchant" as const, text: "Tôi muốn gặp nhân viên hỗ trợ ngay." }], actions });

describe("Enrich chỉ ghi điều thật sự xảy ra", () => {
  it("trạng thái xác minh do code tính và nằm trong lời gửi model", async () => {
    expect(verificationState(call([]))).toMatch(/^chưa thực hiện/);
    expect(verificationState(call([{ tool: "verify_caller", input: {}, result: '{"verified":false}' }, { tool: "verify_caller", input: {}, result: '{"verified":false}' }]))).toBe("đọc sai 2 lần");
    expect(verificationState(call([{ tool: "verify_caller", input: {}, result: '{"verified":true}' }]))).toBe("đã xác minh");
    let user = "", system = "";
    const llm: Llm = { async streamTurn() { throw new Error("n/a"); }, async text() { return ""; }, async parse(p) { user = p.user; system = p.system; return p.schema.parse(out); } };
    const r = await enrichCall(llm, makeMerchant(), call([]));
    expect(user).toContain("Xác minh chủ quán: chưa thực hiện");
    expect(system).toMatch(/không viết merchant từ chối/);
    expect(r.summary).toBe("Merchant chưa xác minh căn cước, yêu cầu gặp nhân viên hỗ trợ ngay.");
  });
  it("lời bịa 'từ chối' bị thay, câu khác giữ nguyên", () => {
    expect(noInventedRefusal("Chủ quán không chịu đọc 4 số cuối căn cước công dân nên chưa tra được.")).toBe("Chủ quán chưa xác minh căn cước nên chưa tra được.");
    expect(noInventedRefusal("Merchant từ chối gia hạn SIM, hẹn tự làm sau.")).toBe("Merchant từ chối gia hạn SIM, hẹn tự làm sau.");
  });
});
