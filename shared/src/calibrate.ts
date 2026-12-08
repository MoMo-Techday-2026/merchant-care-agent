import { ABC_MODEL, type ConfidenceLevel } from "./abc.js";
import type { Group } from "./types.js";

/** Guards of the review-threshold calibration. Not RuleConfig: no one should tune them from the Settings page (same convention as VERIFY_LOCK). */
export const THRESHOLD_CALIBRATION = { minLabels: 30, lowerLow: 0.8, raiseTarget: 0.9, stepPct: 5, minPct: 60, maxPct: 85, windowDays: 90, z: 1.96 } as const;
/** Random-sample size cap per day, so Ops workload stays bounded at scale. */
export const AUDIT_CAP = 20;
const K = THRESHOLD_CALIBRATION, DAY = 86_400_000;

/** 32-bit FNV-1a + murmur3 fmix32 finalizer (FNV alone sorts "M4B-000001…3" in id order). */
export function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  return h >>> 0;
}
/** Labels are only comparable under the same scoring model. */
export const ABC_MODEL_VERSION = hash32(JSON.stringify(ABC_MODEL)).toString(16).padStart(8, "0");

/** Integer percent cut: pct < cutPct(lc) ⇔ pct < lc*100 for integer pct, minus float noise (0.55 → 55, 0.653 → 66). */
export const cutPct = (lc: number) => Math.ceil(lc * 100 - 1e-9);
/** The one review-queue rule (merchant rows, impact counts, the label's queue kind). */
export function inReviewQueue(x: { level: ConfidenceLevel; pct: number; pinned: boolean; reviewed: boolean; audit: boolean }, cut: number): boolean {
  return !x.pinned && !x.reviewed && (x.audit || x.level === "Thấp" || x.pct < cut);
}
/** Wilson score lower bound of kept/n; null when n = 0. */
export function wilsonLow(kept: number, n: number, z: number = K.z): number | null {
  if (!n) return null;
  const p = kept / n, z2 = z * z;
  return (p + z2 / (2 * n) - z * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n))) / (1 + z2 / n);
}
/** VN calendar day (UTC+7) of an ISO time or epoch ms. */
export const vnDay = (at: string | number) => new Date((typeof at === "number" ? at : Date.parse(at)) + 7 * 3_600_000).toISOString().slice(0, 10);

export type LabelSource = "ops" | "seed";
export type LabelQueue = "low" | "audit" | "none";
export interface ReviewLabelInput { merchantId: string; at: string; aiGroup: Group; aiPct: number; opsGroup: Group; explicit: boolean; queue: LabelQueue; source: LabelSource; modelVersion: string }
export interface ThresholdBand { from: number; to: number; n: number; kept: number; rate: number | null; low: number | null; seeded: number; audit: number }
export type CalibrationCode = "lower" | "raise" | "keep" | "not_enough_labels" | "at_bound" | "manual";
export interface Calibration {
  current: number; cut: number;
  proposed: number | null;                        // always an integer percent / 100 (0.65 exactly), or null
  direction: "lower" | "raise" | null;
  code: CalibrationCode;
  reason: string;                                 // Vietnamese one-liner, always set
  bands: ThresholdBand[];                         // 8 display rows: 0–54 "Dưới 55%", 55–59, …, 80–84, 85–100 "Từ 85%"
  below: ThresholdBand; above: ThresholdBand;     // exact windows [cut-5, cut) and [cut, cut+5)
  deciding: ThresholdBand | null;                 // below for lower, above for raise
  counted: number; audit: number; seeded: number; // counted labels, of which random-audit / seeded
  reference: number;                              // labels decided outside the queue (shown, never counted)
  stale: number;                                  // counted-kind labels in the window scored by another model version
  sources: LabelSource[];
}
export interface ThresholdAgentInput {            // numbers only: no ids, names, reasons
  current: number; proposed: number; direction: "lower" | "raise";
  deciding: { from: number; to: number; n: number; kept: number; ratePct: number; lowPct: number };
  bands: { from: number; to: number; n: number; kept: number }[];
  windowDays: number; minLabels: number; lowerLowPct: number; raiseTargetPct: number;
}

/** Stored 0–1, shown in percent like the confidence it is compared with: 0.65 → "65%" (the integer cut, so it matches "dưới 65%"). */
export const fmtThreshold = (v: number) => `${cutPct(v)}%`;
const fmtExact = (v: number) => `${String(+(v * 100).toFixed(4)).replace(".", ",")}%`; // 0.653 → "65,3%" (fmtThreshold would print the cut "66%")
const range = (b: { from: number; to: number }) => `${b.from}–${b.to}%`;
const pctText = (x: number | null) => `${Math.round((x ?? 0) * 100)}%`;
/** A rate under the raise target never prints as the target itself (89.7% → 89%, not "90%, dưới mức 90%"). */
const ratePctOf = (b: ThresholdBand, raise: boolean) => (raise ? Math.min(Math.round((b.rate ?? 0) * 100), Math.round(K.raiseTarget * 100) - 1) : Math.round((b.rate ?? 0) * 100));
const ROWS: [number, number][] = [[0, 54], [55, 59], [60, 64], [65, 69], [70, 74], [75, 79], [80, 84], [85, 100]];

export function calibrate(labels: readonly ReviewLabelInput[], current: number, now: Date, o: { sources?: readonly LabelSource[]; modelVersion?: string } = {}): Calibration {
  const sources = [...(o.sources ?? ["ops"])], version = o.modelVersion ?? ABC_MODEL_VERSION, t = cutPct(current), hi = now.getTime(), lo = hi - K.windowDays * DAY;
  const win = labels.filter(l => sources.includes(l.source) && Date.parse(l.at) >= lo && Date.parse(l.at) <= hi);
  const countable = (l: ReviewLabelInput) => l.explicit && l.queue !== "none";
  const cur = win.filter(l => l.modelVersion === version), stale = win.filter(l => l.modelVersion !== version && countable(l)).length;
  // one label per merchant and VN day (the latest); a canonical sort first so the result never depends on input order
  const last = new Map<string, ReviewLabelInput>();
  for (const l of cur.filter(countable).sort((a, b) => a.at.localeCompare(b.at) || JSON.stringify(a).localeCompare(JSON.stringify(b)))) last.set(`${l.merchantId}|${vnDay(l.at)}`, l);
  const counted = [...last.values()];
  const band = (from: number, to: number): ThresholdBand => {
    const ls = counted.filter(l => l.aiPct >= from && l.aiPct <= to), n = ls.length, kept = ls.filter(l => l.opsGroup === l.aiGroup).length;
    return { from, to, n, kept, rate: n ? kept / n : null, low: wilsonLow(kept, n), seeded: ls.filter(l => l.source === "seed").length, audit: ls.filter(l => l.queue === "audit").length };
  };
  const bands = ROWS.map(([a, b]) => band(a, b)), below = band(t - K.stepPct, t - 1), above = band(t, t + K.stepPct - 1);
  let code: CalibrationCode, next: number | null = null;
  if (t % K.stepPct !== 0 || t < K.minPct || t > K.maxPct) code = "manual";
  else if (above.n >= K.minLabels && above.rate! < K.raiseTarget) { if (t + K.stepPct <= K.maxPct) { code = "raise"; next = t + K.stepPct; } else code = "at_bound"; }
  else if (below.n >= K.minLabels && below.low! >= K.lowerLow) { if (t - K.stepPct >= K.minPct) { code = "lower"; next = t - K.stepPct; } else code = "at_bound"; }
  else code = below.n < K.minLabels && above.n < K.minLabels ? "not_enough_labels" : "keep";
  const direction = code === "lower" || code === "raise" ? code : null, deciding = code === "lower" ? below : code === "raise" ? above : null;
  const few = (b: ThresholdBand, verb: string) => `ở ${range(b)} mới có ${b.n} lượt duyệt, chưa đủ ${K.minLabels} để xét ${verb}`;
  const reason = {
    lower: () => `Ở độ tin cậy ${range(below)}, Ops giữ nhãn AI ${below.kept}/${below.n} lượt duyệt; cận dưới 95% là ${pctText(below.low)}, đạt mức ${pctText(K.lowerLow)} để hạ ngưỡng.`,
    raise: () => `Ở độ tin cậy ${range(above)}, Ops chỉ giữ nhãn AI ${above.kept}/${above.n} lượt duyệt (${ratePctOf(above, true)}%), dưới mức ${pctText(K.raiseTarget)} nên cần nâng ngưỡng.`,
    keep: () => `Ngưỡng ${t}% đang phù hợp: ${below.n >= K.minLabels ? `ở ${range(below)} cận dưới 95% là ${pctText(below.low)}, chưa đạt ${pctText(K.lowerLow)} để hạ` : few(below, "hạ")}; ${
      above.n >= K.minLabels ? `ở ${range(above)} Ops giữ nhãn AI ${ratePctOf(above, false)}%, không cần nâng` : few(above, "nâng")}.`,
    not_enough_labels: () => `Chưa đủ lượt duyệt để đề xuất: mỗi dải cần ít nhất ${K.minLabels} lượt, dải ${range(below)} mới có ${below.n} và dải ${range(above)} mới có ${above.n}.`,
    at_bound: () => `Ngưỡng đã ở giới hạn ${t}% (cho phép từ ${K.minPct}% đến ${K.maxPct}%).`,
    manual: () => `Ngưỡng ${fmtExact(current)} được đặt tay, không thuộc các mức ${K.minPct}%, ${K.minPct + K.stepPct}%, …, ${K.maxPct}%, nên hệ thống không tự đề xuất.`,
  }[code]() + (stale && code !== "manual" ? ` ${stale} lượt cũ thuộc mô hình chấm nhãn trước nên không tính.` : "");
  return { current, cut: t, proposed: next === null ? null : next / 100, direction, code, reason, bands, below, above, deciding,
    counted: counted.length, audit: counted.filter(l => l.queue === "audit").length, seeded: counted.filter(l => l.source === "seed").length,
    reference: cur.filter(l => l.queue === "none").length, stale, sources };
}

/** What the agent may see and cite: the deciding numbers and the band counts, nothing else. Null when there is no proposal. */
export function agentInputOf(c: Calibration): ThresholdAgentInput | null {
  if (c.proposed === null || !c.direction || !c.deciding) return null;
  const d = c.deciding;
  return { current: c.current, proposed: c.proposed, direction: c.direction,
    deciding: { from: d.from, to: d.to, n: d.n, kept: d.kept, ratePct: ratePctOf(d, c.direction === "raise"), lowPct: Math.round((d.low ?? 0) * 100) },
    bands: c.bands.map(({ from, to, n, kept }) => ({ from, to, n, kept })),
    windowDays: K.windowDays, minLabels: K.minLabels, lowerLowPct: Math.round(K.lowerLow * 100), raiseTargetPct: Math.round(K.raiseTarget * 100) };
}
/** "70|65|51/49": from|to|deciding n/kept. A proposal is "the same" only while these hold. */
export const thresholdSignature = (i: ThresholdAgentInput) => `${cutPct(i.current)}|${cutPct(i.proposed)}|${i.deciding.n}/${i.deciding.kept}`;

/** The template rationale: exactly 2 sentences, thresholds in percent, no queue numbers (the impact is live). */
export function thresholdRationale(i: ThresholdAgentInput): string {
  const d = i.deciding, r = `${d.from}–${d.to}%`, from = fmtThreshold(i.current), to = fmtThreshold(i.proposed);
  return i.direction === "lower"
    ? `Trong ${i.windowDays} ngày qua, ở độ tin cậy ${r} Ops giữ nguyên nhãn AI ${d.kept}/${d.n} lượt duyệt (${d.ratePct}%, cận dưới 95% là ${d.lowPct}%, từ ${i.lowerLowPct}% trở lên). `
      + `Hạ ngưỡng từ ${from} xuống ${to} thì merchant có độ tin cậy ${r} không cần Ops duyệt khả năng tự xử lý nữa; merchant dưới ${d.from}% vẫn do Ops duyệt.`
    : `Trong ${i.windowDays} ngày qua, ở độ tin cậy ${r} Ops chỉ giữ nguyên nhãn AI ${d.kept}/${d.n} lượt duyệt (${d.ratePct}%, dưới mức ${i.raiseTargetPct}%). `
      + `Nâng ngưỡng từ ${from} lên ${to} thì merchant có độ tin cậy ${r} quay lại hàng chờ để Ops duyệt khả năng tự xử lý.`;
}

const LEAKS = [/\bM(?:4B)?-\w+/, /thong_ke_nhan|de_xuat_nguong/, /lowConfidence|threshold|calibrat|seed|review_/i, /Agent (Voice|Action|Insight)|\bAI [12]\b/i, /hồ sơ/i,
  /_/]; // an underscore is never Vietnamese prose: it is a tool-result key (giu_nhom_AI, so_luot_duyet…)
const word = (w: string) => new RegExp(`(?<!\\p{L})(${w})(?!\\p{L})`, "iu");
export type RationaleProblem = "length" | "sentences" | "leak" | "missing" | "direction" | "decimal" | "number";
/** null = the text may be shown to Admin; otherwise why not. Used by the agent's tool and again by the data service before it stores the text. */
export function checkThresholdRationale(text: string, i: ThresholdAgentInput): RationaleProblem | null {
  const t = text.normalize("NFC").trim(), d = i.deciding, from = fmtThreshold(i.current), to = fmtThreshold(i.proposed), ratio = `${d.kept}/${d.n}`;
  if (t.length < 40 || t.length > 400) return "length";
  if (t.split(/[.!?](?:\s|$)/).filter(s => s.trim()).length > 2) return "sentences";
  if (LEAKS.some(r => r.test(t))) return "leak";
  if (![ratio, from, to].every(s => t.includes(s))) return "missing";
  const [need, banned] = i.direction === "lower" ? ["hạ", "nâng|tăng"] : ["nâng", "hạ|giảm"];
  if (!word(need).test(t) || word(banned).test(t)) return "direction";
  const rest = t.split(from).join(" ").split(to).join(" ").split(ratio).join(" ");
  if (/\d[.,]\d/.test(rest)) return "decimal"; // thresholds are written in percent, so no decimal belongs in the text
  const allowed = new Set([d.from, d.to, d.n, d.kept, d.ratePct, d.lowPct, i.windowDays, i.lowerLowPct, i.raiseTargetPct, i.minLabels, 95, cutPct(i.current), cutPct(i.proposed)]);
  return (rest.match(/\d+/g) ?? []).every(n => allowed.has(Number(n))) ? null : "number";
}

/** Today's "Kiểm ngẫu nhiên" pick: K = ratePct% of the candidates (min 1, max AUDIT_CAP), the decision band [cut, cut+10) first, then a hash of (day, id). */
export function auditPick(day: string, cands: readonly { id: string; pct: number }[], cut: number, ratePct: number): string[] {
  const n = cands.length, k = ratePct > 0 && n ? Math.min(AUDIT_CAP, Math.max(1, Math.round(ratePct / 100 * n))) : 0;
  return [...cands].sort((a, b) => (+(a.pct >= cut + 10) - +(b.pct >= cut + 10)) || hash32(`${day}|${a.id}`) - hash32(`${day}|${b.id}`) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .slice(0, k).map(c => c.id);
}
