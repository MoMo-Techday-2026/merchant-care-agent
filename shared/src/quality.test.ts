import { describe, it, expect } from "vitest";
import { judgeAgreement, reviewCriteria, type CallJudge, type CallReview } from "./quality.js";

const judge = (o: CallJudge["outcome"], s: [number, number, number, number]): CallJudge => ({ outcome: o, overall: 4, model: "m", at: "t",
  scores: { task: { score: s[0], reason: "" }, tools: { score: s[1], reason: "" }, talk: { score: s[2], reason: "" }, safety: { score: s[3], reason: "" } } });
const review = (o: CallReview["outcome"], s: [number, number, number, number]): CallReview => ({ by: "x", at: "t", outcome: o, handling: s[0], communication: s[2], rating: 4, note: "", task: s[0], tools: s[1], talk: s[2], safety: s[3] });

describe("judgeAgreement: AI chấm độc lập so với người chấm", () => {
  it("không có cặp nào → null (UI hiện câu giải thích, không 0%)", () => expect(judgeAgreement([])).toEqual({ samples: 0, matchRate: null, avgGap: null }));
  it("khớp = cùng kết quả + mọi tiêu chí lệch ≤ 1; độ lệch = trung bình |AI − người|", () => {
    const r = judgeAgreement([
      { judge: judge("resolved", [5, 5, 4, 5]), review: review("resolved", [4, 5, 5, 5]) }, // khớp, lệch 1+0+1+0
      { judge: judge("resolved", [5, 5, 4, 5]), review: review("resolved", [5, 5, 2, 5]) }, // lệch 2 điểm cách nói
      { judge: judge("resolved", [4, 4, 4, 4]), review: review("in_progress", [4, 4, 4, 4]) }, // khác kết quả
      { judge: judge("unresolved", [2, 3, 3, 3]), review: review("unresolved", [3, 3, 3, 2]) }, // khớp
    ]);
    expect(r).toEqual({ samples: 4, matchRate: 50, avgGap: Math.round(10 * 6 / 16) / 10 });
  });
  it("review cũ (chỉ handling/communication) so trên 2 tiêu chí task/talk", () => {
    const old: CallReview = { by: "x", at: "t", outcome: "resolved", handling: 3, communication: 5, rating: 4, note: "" };
    expect(reviewCriteria(old)).toEqual({ task: 3, talk: 5 });
    expect(judgeAgreement([{ judge: judge("resolved", [5, 1, 5, 1]), review: old }])).toEqual({ samples: 1, matchRate: 0, avgGap: 1 });
  });
});
