import { CONFIG, type RuleConfig } from "./config.js";
import { noticeFirst, outboundExclusion, TELESALE_C_REASON } from "./journey.js";
import { segment } from "./segment.js";
import type { MerchantProfile, SegmentResult } from "./types.js";

/** Flow v2 "AI 2 · Center Agent" (voice guideline v2 §1): A → guidance notification (also a new form sign-up with little data leaning A); B → Agent Voice call (a Sale/FO
 * task with a dossier comes only from the call's own escalation when the bot cannot solve it); C → a CS (Telesale) task, never a proactive AI call (Tiến 29/11). */
export type OrchestrationRoute = "notify" | "call" | "telesale";
export const CARE_LABEL = { A: "Tự xử lý được", B: "Tự xử lý được nếu được hỗ trợ", C: "Không tự xử lý được" } as const;

export function routeFor(m: MerchantProfile, seg: SegmentResult): OrchestrationRoute {
  if (noticeFirst(m, seg, "welcome") || outboundExclusion(m)) return "notify"; // never queue a call or a CS task for DNC / holdout / fraud
  return seg.group === "C" ? "telesale" : "call";
}

/** What the orchestrator's tools return to the model; the data service executes the same route (the model never picks the action). */
export function routeText(route: OrchestrationRoute, m: MerchantProfile, seg: SegmentResult, cfg: RuleConfig = CONFIG): string {
  const speaker = m.lifecycle.deliveredAt ? "app MoMo và loa" : "app MoMo";
  const window = `${cfg.callWindow.startHour}:00–${cfg.callWindow.endHour}:00`;
  return route === "notify" ? `Gửi ngay thông báo hướng dẫn qua ${speaker}. Nếu merchant chưa làm xong, AI gọi hướng dẫn theo nhịp chăm sóc (sau ${cfg.lifecycle.mapReminderDays} ngày).`
    : route === "telesale" ? `Gửi tin chào mừng trong app ngay và chuyển CS gọi hỗ trợ trực tiếp (${TELESALE_C_REASON.toLowerCase()}); AI không gọi chủ động merchant nhóm C. Nếu CS chưa xử lý được, hệ thống chuyển Sale/FO kèm hồ sơ chi tiết.`
    : `Gửi tin chào mừng trong app ngay và xếp cuộc gọi hướng dẫn của AI, gọi trong khung giờ ${window}. Nếu cuộc gọi chưa xử lý được, hệ thống chuyển Sale/FO kèm hồ sơ chi tiết.`;
}

/** Tool result of "AI 1 · Phân loại": the team engine's label, nothing invented (SegmentResult fields, see types.ts). */
export function scoreFor(m: MerchantProfile, now: Date, cfg: RuleConfig = CONFIG) {
  const s = segment(m, now, cfg);
  return { group: s.group, lean: s.lean ?? null, confidence: s.confidence, careLabel: CARE_LABEL[s.group], probs: s.probs, reasons: s.reasons, askNext: s.askNext.map(a => a.question) };
}
