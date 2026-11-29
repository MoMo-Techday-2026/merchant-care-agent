import type { Sentiment } from "./types.js";

/** Chất lượng 29/11: kết quả xử lý của một lượt chăm sóc (cuộc gọi, thông báo, ticket), cùng thang cho Nhật ký, Dashboard và Insight. */
export const CALL_OUTCOMES = ["resolved", "in_progress", "unresolved"] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];
/** Chủ đề cuộc gọi cho trang Insight (đếm được, không phải chữ tự do). */
export const CALL_TOPICS = ["speaker_offline", "sim_renewal", "payment_missing", "transaction_check", "incident", "business_account", "fraud", "complaint", "feature_question", "check_in", "stop_calls", "txn_drop"] as const;
export type CallTopic = (typeof CALL_TOPICS)[number];

/** AI chấm trong bước Enrich (không thêm lượt LLM). Điểm 1–5. */
export interface CallQuality { outcome: CallOutcome; handling: number; communication: number; rating: number; sentimentStart: Sentiment; topic: CallTopic; insight: string;
  /** Voice guideline v2 §9: the voice changed during the call (e.g. "B nghiêng C" → "làm thay"), to check label accuracy. Absent = no change. */
  voiceShift?: VoiceShift }
export interface VoiceShift { from: string; to: string; reason: string }
/** Người chấm lại trên Hub: thắng điểm AI khi hiển thị và khi tính số liệu. */
export interface CallReview { by: string; at: string; outcome: CallOutcome; handling: number; communication: number; rating: number; note: string;
  /** Đánh giá độc lập 29/11: cùng tiêu chí với AI chấm (handling = task, communication = talk); review cũ không có. */
  task?: number; tools?: number; talk?: number; safety?: number }
export type CallReviewBody = Omit<CallReview, "at">;

/** Thông báo (trong ứng dụng / loa) → kết quả. Thông báo sự cố chỉ cần tới được merchant: đã mở / loa đã phát = xong.
 * not_done / not_done_cs / done_by_agent đã chuyển sang kênh kế tiếp (gọi nhắc, CS gọi, AI/FO làm giúp): undefined = không tính ở kênh thông báo. */
export function noticeOutcome(outcome: string | null, incident: boolean): CallOutcome | undefined {
  if (outcome === "self_done") return "resolved";
  if (outcome === "not_done_no_call") return "unresolved";
  if (outcome === "not_done" || outcome === "not_done_cs" || outcome === "done_by_agent") return undefined;
  return incident && (outcome === "opened" || outcome === "played") ? "resolved" : "in_progress";
}
/** Ticket Telesale / Sale-FO: xong với kết quả khác "Chưa xong" = đã giải quyết. */
export const ticketOutcome = (status: string, result: string | null): CallOutcome => status !== "done" ? "in_progress" : result === "not_done" ? "unresolved" : "resolved";

/** Đánh giá độc lập 29/11: bộ tiêu chí chung cho AI chấm (model mạnh, sau Enrich) và người chấm lại, để so được từng tiêu chí.
 * task = xử lý đúng việc, tools = thao tác đúng, talk = cách nói chuyện, safety = tuân thủ an toàn. */
export const JUDGE_CRITERIA = ["task", "tools", "talk", "safety"] as const;
export type JudgeCriterion = (typeof JUDGE_CRITERIA)[number];
export interface CallJudge { outcome: CallOutcome; overall: number; scores: Record<JudgeCriterion, { score: number; reason: string }>; model: string; at: string }
/** Điểm người chấm theo tiêu chí; review cũ chỉ có handling/communication → task/talk. */
export const reviewCriteria = (r: CallReview): Partial<Record<JudgeCriterion, number>> => ({ task: r.task ?? r.handling, talk: r.talk ?? r.communication, ...(r.tools ? { tools: r.tools } : {}), ...(r.safety ? { safety: r.safety } : {}) });
export interface JudgeAgreement { samples: number; matchRate: number | null; avgGap: number | null }
/** Cuộc gọi có cả AI chấm và người chấm: khớp = cùng kết quả cuối và mỗi tiêu chí lệch ≤ 1 điểm; độ lệch = trung bình |AI − người| trên mọi tiêu chí hai bên cùng chấm. */
export function judgeAgreement(pairs: { judge: CallJudge; review: CallReview }[]): JudgeAgreement {
  let match = 0, gap = 0, n = 0;
  for (const { judge, review } of pairs) {
    const gaps = Object.entries(reviewCriteria(review)).map(([k, v]) => Math.abs(judge.scores[k as JudgeCriterion].score - v!));
    if (judge.outcome === review.outcome && gaps.every(g => g <= 1)) match++;
    gap += gaps.reduce((a, b) => a + b, 0); n += gaps.length;
  }
  return { samples: pairs.length, matchRate: pairs.length ? Math.round(100 * match / pairs.length) : null, avgGap: n ? Math.round(10 * gap / n) / 10 : null };
}
