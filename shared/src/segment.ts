import { ABC_MODEL, scoreAbc } from "./abc.js";
import { CONFIG, type RuleConfig } from "./config.js";
import type { MerchantProfile, SegmentResult } from "./types.js";

/** R42: the team's v13 model (shared/src/abc.ts) is the only A/B/C engine. `now`/`cfg` kept for callers; the model has no time or config input (c = 1). */
export function segment(m: MerchantProfile, _now: Date = new Date(), _cfg: RuleConfig = CONFIG): SegmentResult {
  const r = scoreAbc(m.master);
  const base: SegmentResult = { group: r.label, rule: r.rule, reasons: r.reasons, confidence: Math.round(r.coverage / (r.coverage + ABC_MODEL.K) * 100) / 100,
    insufficientData: r.provisional, provisional: r.provisional, score: r.score, coverage: r.coverage, coverage12: r.coverage12, ...(r.band ? { band: r.band } : {}) };
  const o = m.groupOverride; // FR-04: a Care-lead override wins until removed; the model's reasons stay visible under it
  return o ? { ...base, group: o.group, band: undefined, provisional: false, insufficientData: false, confidence: 1, reasons: [`Care lead sửa nhóm: ${o.reason}`, ...base.reasons] } : base;
}
