import { cutPct, inReviewQueue } from "./calibrate.js";
import type { RuleConfig } from "./config.js";
import { routeFor, type OrchestrationRoute } from "./orchestrate.js";
import { labelText, segment } from "./segment.js";
import type { ConfidenceLevel } from "./abc.js";
import type { MerchantProfile, SegmentResult } from "./types.js";

/** One side of the after-call compare: what the rules say about the merchant (label, confidence band, review queue, care route). */
export interface RegroupSide { label: string; level: ConfidenceLevel; pct: number; queued: boolean; route: OrchestrationRoute }
export type RegroupChange = "group" | "band" | "queue" | "route";
/** Signal call_regrouped: the rules re-scored the merchant when the call result was written and something that matters changed.
 * `template`: the rule-written sentence used when the agent does not run (budget reserve, model error). */
export interface CallRegroup { before: RegroupSide; after: RegroupSide; changed: RegroupChange[]; threshold: number; signals: string[]; template: string }

export const ROUTE_WORDS: Record<OrchestrationRoute, string> = { notify: "gửi thông báo hướng dẫn trước, chưa xong mới gọi", call: "AI gọi hướng dẫn" };
const sideText = (s: RegroupSide) => `${s.label} (${s.level} ${s.pct}%)`;

function side(p: MerchantProfile, seg: SegmentResult, cut: number): RegroupSide {
  const reviewed = !!p.groupReview && !p.groupOverride && p.groupReview.group === seg.group; // same rule as the review queue (services/data merchants.ts reviewedOf)
  return { label: labelText(seg), level: seg.confidence.level, pct: seg.confidence.pct, route: routeFor(p, seg),
    queued: inReviewQueue({ level: seg.confidence.level, pct: seg.confidence.pct, pinned: !!p.groupOverride, reviewed, audit: false }, cut) };
}

/** Before/after compare after a call (pure, no model). A change = the group, the confidence band, entering or leaving the review queue, or the care route.
 * Not a change: the B lean alone, a few points inside the same band, or the next planned touch (almost every solved call moves it).
 * null = nothing worth explaining: the orchestrator is not called. */
export function callRegroup(before: MerchantProfile, after: MerchantProfile, now: Date, cfg: RuleConfig): CallRegroup | null {
  const sb = before.segment ?? segment(before, now, cfg), sa = after.segment ?? segment(after, now, cfg), cut = cutPct(cfg.lowConfidence);
  const b = side(before, sb, cut), a = side(after, sa, cut);
  const changed = ([[sb.group !== sa.group, "group"], [b.level !== a.level, "band"], [b.queued !== a.queued, "queue"], [b.route !== a.route, "route"]] as const)
    .filter(([on]) => on).map(([, k]) => k as RegroupChange);
  if (!changed.length) return null;
  const old = new Set(sb.reasons);
  const signals = sa.reasons.filter(r => !old.has(r)).slice(0, 4).map(r => { const t = sa.top.find(x => x.text === r); return t ? `${r} (${t.s >= 0 ? "điểm cộng" : "điểm trừ"})` : r; });
  const template = [`Sau cuộc gọi, luật chấm lại: ${sideText(b)} → ${sideText(a)} về khả năng tự xử lý.`, // the old label; "nhóm" now means urgency
    changed.includes("queue") ? (a.queued ? "Merchant vào hàng chờ Ops duyệt khả năng tự xử lý." : "Merchant ra khỏi hàng chờ Ops duyệt khả năng tự xử lý.") : "",
    changed.includes("route") ? `Kênh chăm sóc: ${ROUTE_WORDS[a.route]}.` : ""].filter(Boolean).join(" ");
  return { before: b, after: a, changed, threshold: cut, signals, template };
}
