import { ABC_MODEL, scoreAbc } from "./abc.js";
import { CONFIG, type RuleConfig } from "./config.js";
import type { MerchantProfile, SegmentResult } from "./types.js";

const DAY = 86_400_000;
// Same filters as applyEnrich.writeBack (not imported: applyEnrich imports this module): a speaker / HKD fault the merchant had to handle, not MoMo's outage
const MEASURED = ["soundbox", "account_hkd"], SYSTEM = ["incident", "recovery"];

/** Doc "Chặn sau khi xếp theo điểm": the newest C event in the last 30 days, from the dated call log (the only dated events a profile carries):
 * guidance on a speaker / HKD fault that did not finish, or a call that sent Sale/FO. Background traffic and incident calls never count.
 * shortcut: the master data's own C events (ticket "làm thay", FO visits) are undated counts, so they cannot trigger this; they feed the hard rules instead. */
export function recentCEvent(m: MerchantProfile, now: Date): string | undefined {
  const t = now.getTime();
  const hit = m.callLog.filter(c => !c.background && !SYSTEM.includes(c.trigger) && c.enrich && MEASURED.includes(c.enrich.issue)
    && (c.enrich.selfServiceOutcome === "failed" || c.handedOff?.to === "FO") && Date.parse(c.startedAt) <= t && t - Date.parse(c.startedAt) <= ABC_MODEL.recentDays * DAY)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
  return hit && (hit.handedOff?.to === "FO" ? "phải chuyển Sale/FO hỗ trợ" : "hướng dẫn chưa xong");
}

/** Nhãn khả năng tự xử lý in words (the old A/B/C grouping, renamed: the letters now name the urgency group only). */
export const CARE_LABEL = { A: "Tự làm được", B: "Cần hướng dẫn", C: "Cần làm giúp" } as const;
/** The label in words for logs and notes: "Tự làm được", "Cần hướng dẫn, nghiêng cần làm giúp" (never the letter, never "B+" / "B−"). */
export const labelText = (s: Pick<SegmentResult, "group" | "lean">) => (s.group === "B" && s.lean ? `${CARE_LABEL.B}, nghiêng ${CARE_LABEL[s.lean].toLowerCase()}` : CARE_LABEL[s.group]);
/** "độ tin cậy Cao 92%" */
export const confidenceText = (s: Pick<SegmentResult, "confidence">) => `độ tin cậy ${s.confidence.level} ${s.confidence.pct}%`;

/** Model v2 (shared/src/abc.ts) is the only A/B/C engine; see SegmentResult for the contract. `cfg` kept for callers (the model has no config input). */
export function segment(m: MerchantProfile, now: Date = new Date(), _cfg: RuleConfig = CONFIG): SegmentResult {
  const r = scoreAbc(m.master, { recentC: recentCEvent(m, now) });
  const base: SegmentResult = { group: r.label, rule: r.rule, probs: r.probs, confidence: r.confidence, ...(r.lean && { lean: r.lean }), M: r.M, E: r.E,
    reasons: r.reasons, top: r.top, askNext: r.askNext, stores: r.stores };
  const o = m.groupOverride; // a Care-lead override wins until removed; the model's probabilities and reasons stay visible under it
  if (!o) return base;
  const { lean: _, ...rest } = base;
  return { ...rest, group: o.group, confidence: { level: "Cao", pct: 100 }, askNext: [], stores: base.stores.filter(s => s.group !== o.group),
    ...(o.group === "B" && { lean: r.probs.A > r.probs.C ? "A" as const : "C" as const }), reasons: [`Care lead sửa nhóm: ${o.reason}`, ...base.reasons] };
}
