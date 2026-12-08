/** Điểm khẩn (urgency score): how much harm waiting does, 0–100, and the group it puts the merchant in (plan "Công thức phân nhóm").
 *   1. r = min(100, p × w × k × m) per signal   2. F = max r within a signal type
 *   3. S = max(Sàn, min(100, F_max + 0.25 × Σ other F))   4. A if S ≥ 60 · B if 30 ≤ S < 60 · C if S < 30
 *   Sàn = 35 only while a muted signal would, unmuted, reach B on its own (min(100, p × w × k) ≥ 30); else 0. A fix never raises the score.
 * Thresholds compare the unrounded S; the Hub shows Math.round(S). Ties at 100 sort by `uncapped` (the same sum without the two caps).
 * Pure: the caller reads the predictions, mute markers and tickets and passes them in; nothing here reads the DB or the clock.
 * The capability label (A Tự làm được · B Cần hướng dẫn · C Cần làm giúp, shared/src/abc.ts) only sets k. */
import { CONFIG, type RuleConfig } from "./config.js";
import { MISMATCH_PAUSE_DAYS } from "./journey.js";
import type { HandoffResult, HandoffTeam } from "./api.js";
import type { Group, MerchantProfile, UrgencyChange, UrgencySide } from "./types.js";

/** L4 (repeat calls, same fault) is off: the count only grows (applyEnrich.ts), so a merchant would stay at A for good. */
export type UrgencyCode = "M1" | "M2" | "L1" | "L2" | "L3" | "L5" | "L6" | "L7" | "S1" | "S2" | "S3";
export type UrgencyType = "Thiết bị" | "Hỗ trợ" | "Gắn bó" | "Làm quen" | "Theo dõi";
/** The two ML signals: M1 churn in 30 days, M2 battery dies in 48 h. */
export type MlCode = "M1" | "M2";
/** Signals withdrawn by a mute (m = 0) after a fix the data cannot confirm yet: both ML signals and battery ≤ 20%. */
export type MutableCode = MlCode | "L3";
/** `p`: "model" = the prediction's probability; a number = how often the rule is right. `k`: multiplied by the capability k (merchant-fixable signals only). */
export interface UrgencySignalSpec { name: string; type: UrgencyType; p: number | "model"; w: number; k: boolean }

export interface UrgencyConfig {
  /** Kill switch: false → urgencyOf returns null and callers keep the old behaviour. */
  enabled: boolean;
  thresholds: { A: number; B: number };
  /** Weight of every type other than the heaviest one. */
  others: number;
  /** Sàn = thresholds.B + floorAboveB while a muted signal (m = 0) would, unmuted, reach B on its own (min(cap, p × w × k) ≥ thresholds.B); else 0. */
  floorAboveB: number;
  cap: number;
  /** Capability label → k (A Tự làm được · B Cần hướng dẫn · C Cần làm giúp). */
  k: Record<Group, number>;
  /** How long a mute lasts; an ML mute also needs a prediction scored at or after its end. */
  muteHours: Record<MutableCode, number>;
  /** L1: a successful sale within this many days. L7: no successful sale for this many days. */
  sellingDays: number;
  stoppedDays: number;
  signals: Record<UrgencyCode, UrgencySignalSpec>;
}

/** Every tunable of the urgency score. The rule cut-offs shared with the care journey (SIM 7 days, battery 20%, map 2 days, first txn 3 days,
 * follow-up 72 h) stay in RuleConfig (config.ts) so a signal and its journey touch fire on the same data. */
export const URGENCY_CONFIG: UrgencyConfig = {
  enabled: true,
  thresholds: { A: 60, B: 30 },
  others: 0.25,
  floorAboveB: 5,
  cap: 100,
  k: { A: 0.8, B: 1, C: 1.25 },
  muteHours: { M1: 24, M2: 24, L3: 24 },
  sellingDays: 2,
  stoppedDays: 14,
  signals: {
    M1: { name: "Rời bỏ trong 30 ngày", type: "Gắn bó", p: "model", w: 80, k: false },
    M2: { name: "Pin cạn trong 48 giờ", type: "Thiết bị", p: "model", w: 70, k: true },
    L1: { name: "Loa offline mà vẫn có giao dịch trong 2 ngày", type: "Thiết bị", p: 0.95, w: 90, k: true },
    L2: { name: "SIM hết hạn trong 7 ngày", type: "Thiết bị", p: 1, w: 70, k: true },
    L3: { name: "Pin còn ≤ 20%", type: "Thiết bị", p: 1, w: 45, k: true },
    L5: { name: "Chưa map loa sau 2 ngày", type: "Làm quen", p: 1, w: 40, k: true },
    L6: { name: "Đã map 3 ngày mà chưa có giao dịch đầu", type: "Làm quen", p: 1, w: 40, k: true },
    L7: { name: "Ngừng giao dịch 14 ngày liền", type: "Gắn bó", p: 1, w: 40, k: false },
    S1: { name: "Sự cố hệ thống đang mở", type: "Thiết bị", p: 1, w: 100, k: false },
    S2: { name: "Ticket tiền, khiếu nại hoặc chưa xong", type: "Hỗ trợ", p: 1, w: 85, k: false },
    S3: { name: "Hỏi lại sau sự cố trong 72 giờ", type: "Theo dõi", p: 1, w: 40, k: false },
  },
};

/** One present signal. `muted`: withdrawn after a fix (m = 0) and not released yet. `text`: the evidence in plain words. */
export interface UrgencySignal { code: UrgencyCode; p: number; muted: boolean; text: string }
/** A signal in the sum: `uncapped` = p × w × k × m, `r` = min(cap, uncapped). */
export interface UrgencyPart { code: UrgencyCode; type: UrgencyType; p: number; w: number; k: number; m: 0 | 1; r: number; uncapped: number; text: string }
export interface UrgencyResult {
  /** Heaviest first. */
  parts: UrgencyPart[];
  /** F per type present. */
  byType: Partial<Record<UrgencyType, number>>;
  /** The heaviest signal still counted (r > 0): what an urgent call opens with; null when none. */
  lead: UrgencyCode | null;
  /** S without the two caps (floor still applies): the queue order among merchants at 100. */
  uncapped: number;
  /** S, unrounded: compare thresholds on this. */
  score: number;
  /** Math.round(score): what the Hub shows. */
  display: number;
  /** Sàn in force: thresholds.B + floorAboveB while a muted signal is strong enough on its own to reach B (urgencyFloorOf), else 0. */
  floor: number;
  /** The floor, not the signals, set the score. */
  floorApplied: boolean;
  group: Group;
}

const clean = (x: number) => Math.round(x * 1e9) / 1e9; // 0.85 × 80 lands on 68, not 68.00000000000001
/** F_max + others × Σ the rest. */
const combine = (fs: number[], others: number) => { const s = [...fs].sort((a, b) => b - a); return s.length ? s[0]! + others * s.slice(1).reduce((a, b) => a + b, 0) : 0; };
export const urgencyFloor = (cfg: UrgencyConfig = URGENCY_CONFIG) => cfg.thresholds.B + cfg.floorAboveB;
/** Sàn for these parts: keeps a merchant who was urgent in watch (B) after a fix, so only a muted signal that, unmuted, reaches B on its own
 * (min(cap, p × w × k) ≥ thresholds.B) holds it; a weak muted signal gives 0, so a fix never lifts a calm merchant. */
export const urgencyFloorOf = (parts: readonly Pick<UrgencyPart, "p" | "w" | "k" | "m">[], cfg: UrgencyConfig = URGENCY_CONFIG) =>
  parts.some(x => x.m === 0 && Math.min(cfg.cap, clean(x.p * x.w * x.k)) >= cfg.thresholds.B) ? urgencyFloor(cfg) : 0;
export const urgencyGroup = (score: number, cfg: UrgencyConfig = URGENCY_CONFIG): Group => (score >= cfg.thresholds.A ? "A" : score >= cfg.thresholds.B ? "B" : "C");
/** Merchant-fixable signals get the label's k; the rest k = 1. */
export const urgencyK = (code: UrgencyCode, label: Group, cfg: UrgencyConfig = URGENCY_CONFIG) => (cfg.signals[code].k ? cfg.k[label] : 1);

/** The four steps on the present signals and the capability label. Signals with p ≤ 0 (or not a number) are left out; p is clamped to 1. */
export function scoreUrgency(signals: readonly UrgencySignal[], label: Group, cfg: UrgencyConfig = URGENCY_CONFIG): UrgencyResult {
  const parts: UrgencyPart[] = signals.filter(s => Number.isFinite(s.p) && s.p > 0).map(s => {
    const spec = cfg.signals[s.code], p = Math.min(1, s.p), k = urgencyK(s.code, label, cfg), m: 0 | 1 = s.muted ? 0 : 1;
    const uncapped = clean(p * spec.w * k * m);
    return { code: s.code, type: spec.type, p, w: spec.w, k, m, r: Math.min(cfg.cap, uncapped), uncapped, text: s.text };
  }).sort((a, b) => b.uncapped - a.uncapped);
  const byType: Partial<Record<UrgencyType, number>> = {}, byTypeU: Partial<Record<UrgencyType, number>> = {};
  for (const x of parts) { byType[x.type] = Math.max(byType[x.type] ?? 0, x.r); byTypeU[x.type] = Math.max(byTypeU[x.type] ?? 0, x.uncapped); }
  const floor = urgencyFloorOf(parts, cfg);
  const formula = clean(Math.min(cfg.cap, combine(Object.values(byType), cfg.others)));
  const score = Math.max(floor, formula), uncapped = Math.max(floor, clean(combine(Object.values(byTypeU), cfg.others)));
  return { parts, byType, lead: parts.find(x => x.r > 0)?.code ?? null, uncapped, score, display: Math.round(score), floor, floorApplied: floor > formula, group: urgencyGroup(score, cfg) };
}

/** Queue order: highest first; merchants at 100 by their uncapped value. Use with Array.prototype.sort. */
export const compareUrgency = (a: Pick<UrgencyResult, "uncapped">, b: Pick<UrgencyResult, "uncapped">) => b.uncapped - a.uncapped;

/** A model score: `p` probability, `scoredAt` ISO time it was scored. Absent = the merchant was not scored → no ML signal. */
export interface MlPrediction { p: number; scoredAt: string }
/** A mute marker written when a fix was done (plan table "Việc đã làm nối với tín hiệu nào"): `at` ISO time of the fix. */
export interface UrgencyMute { code: MutableCode; at: string }
/** The ticket fields S2 reads (a subset of HandoffRow). */
export interface UrgencyTicket { to: HandoffTeam; reason: string; createdAt: string; doneAt: string | null; doneResult: HandoffResult | null }
export interface UrgencyInput {
  merchant: Pick<MerchantProfile, "device" | "lifecycle" | "transactions" | "openIncident" | "lastIncidentClosedAt" | "lastRecoveryAt" | "deviceConfirmation" | "callLog">;
  /** Capability label (segment(m).group): sets k, and so the early-release level of a muted M2. */
  label: Group;
  now: Date;
  /** The merchant's tickets (HandoffRow fits). */
  tickets?: readonly UrgencyTicket[];
  /** The newest prediction per model. */
  predictions?: Partial<Record<MlCode, MlPrediction>>;
  mutes?: readonly UrgencyMute[];
}

const DAY = 86_400_000, HOUR = 3_600_000;
/** Ticket Điều phối opens after NO_ANSWER_TO_CS unanswered calls (handoffs.ts noAnswer): not a support signal. */
export const isNoAnswerTicket = (t: Pick<UrgencyTicket, "reason">) => /^Không liên lạc được/.test(t.reason);
/** Money or complaint: CS thanh toán / Risk, or the reason says so (create_ticket categories "Khiếu nại", "Hoàn tiền / trừ sai", "Nghi gian lận"). */
export const isMoneyTicket = (t: Pick<UrgencyTicket, "to" | "reason">) =>
  t.to === "CS_PAYMENT" || t.to === "RISK" || /khiếu nại|hoàn tiền|trừ sai|gian lận|mất tiền|tiền[^,.;]*chưa về/i.test(t.reason);
const answered = (c: MerchantProfile["callLog"][number]) => !c.background && c.transcript.some(l => l.role === "merchant");

/** Is a muted signal still muted? ML: until a prediction scored at/after the mute end exists (not on the clock alone), or earlier when a prediction scored
 * after the fix is too low to reach B on its own. L3: the device data is live, so the clock ends it (battery > 20% already drops the signal). */
function stillMuted(code: MutableCode, mutes: readonly UrgencyMute[], now: Date, cfg: UrgencyConfig, rawOf: (p: number) => number, pred?: MlPrediction): boolean {
  const at = mutes.filter(x => x.code === code).reduce((a, x) => Math.max(a, Date.parse(x.at) || -Infinity), -Infinity); // the newest fix
  if (!Number.isFinite(at)) return false;
  const until = at + cfg.muteHours[code] * HOUR;
  if (code === "L3") return now.getTime() < until;
  if (!pred) return false;
  const scored = Date.parse(pred.scoredAt);
  return !(scored >= until || (scored > at && rawOf(pred.p) < cfg.thresholds.B));
}

/** The present signals of one merchant. Rules read the profile (device, lifecycle, real transactions, incidents, call log) and the tickets;
 * ML signals come from `predictions`; `mutes` set m = 0. The rule cut-offs come from RuleConfig, the same ones the care journey uses. */
export function buildUrgencySignals(input: UrgencyInput, cfg: UrgencyConfig = URGENCY_CONFIG, rules: RuleConfig = CONFIG): UrgencySignal[] {
  const { merchant: m, now, label, tickets = [], predictions = {}, mutes = [] } = input;
  const t = now.getTime(), ageDays = (iso: string | undefined) => (iso ? (t - Date.parse(iso)) / DAY : Infinity);
  const sales = m.transactions.filter(x => x.status === "success").map(x => Date.parse(x.at)).filter(x => Number.isFinite(x) && x <= t);
  const lastSale = sales.reduce((a, x) => Math.max(a, x), m.lifecycle.firstTxnAt ? Date.parse(m.lifecycle.firstTxnAt) : -Infinity);
  const out: UrgencySignal[] = [];
  const rule = (code: Exclude<UrgencyCode, MlCode>, text: string) => {
    const p = cfg.signals[code].p;
    out.push({ code, p: p === "model" ? 0 : p, muted: code === "L3" && stillMuted("L3", mutes, now, cfg, () => 0), text });
  };

  // Thiết bị
  if (m.openIncident) rule("S1", `Sự cố đang mở: ${m.openIncident.title}`);
  const confirmedWorking = m.deviceConfirmation?.mismatch && ageDays(m.deviceConfirmation.at) < MISMATCH_PAUSE_DAYS; // same pause as the journey's offline touch
  if (!m.device.soundboxOnline && m.device.offlineSinceDays >= 1 && sales.some(x => (t - x) / DAY <= cfg.sellingDays) && !confirmedWorking)
    rule("L1", `Loa offline ${m.device.offlineSinceDays} ngày nhưng vẫn có giao dịch`);
  if (m.device.simExpiresInDays <= rules.anomaly.simExpiringDays)
    rule("L2", m.device.simExpiresInDays > 0 ? `SIM hết hạn sau ${m.device.simExpiresInDays} ngày` : "SIM đã hết hạn");
  if (m.device.batteryPct <= rules.anomaly.batteryLowPct) rule("L3", `Pin loa còn ${m.device.batteryPct}%`);

  // Làm quen
  const { purchasedAt, deliveredAt, mappedAt, firstTxnAt } = m.lifecycle, n = Math.floor(ageDays(purchasedAt));
  if (!mappedAt && ageDays(purchasedAt) >= rules.lifecycle.mapReminderDays) rule("L5", deliveredAt ? `Chưa map loa sau ${n} ngày` : `Chưa có loa sau ${n} ngày đăng ký`); // the care journey's wording
  if (mappedAt && !firstTxnAt && !sales.length && ageDays(mappedAt) >= rules.lifecycle.firstTxnCheckDays)
    rule("L6", `Đã map ${Math.floor(ageDays(mappedAt))} ngày mà chưa có giao dịch đầu`);

  // Gắn bó: the churn model only scores merchants who sold in the last stoppedDays; a merchant who stopped is L7 instead (no gap, no double count)
  const stopped = Number.isFinite(lastSale) && (t - lastSale) / DAY >= cfg.stoppedDays;
  if (stopped) rule("L7", `Không có giao dịch ${Math.floor((t - lastSale) / DAY)} ngày liền`);

  // Hỗ trợ: an open money / complaint ticket; or the newest ticket closed "Chưa xong" until a newer answered call or ticket. No-answer tickets never count.
  const counted = tickets.filter(x => !isNoAnswerTicket(x) && x.to !== "INCIDENT_P1");
  const openMoney = counted.find(x => !x.doneAt && isMoneyTicket(x));
  const newest = [...counted].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
  const notDone = newest?.doneAt && newest.doneResult === "not_done" && !m.callLog.some(c => answered(c) && Date.parse(c.startedAt) > Date.parse(newest.doneAt!)) ? newest : undefined;
  if (openMoney) rule("S2", `Ticket đang mở: ${openMoney.reason}`);
  else if (notDone) rule("S2", `Ticket gần nhất chưa xong: ${notDone.reason}`);

  // Theo dõi: one follow-up per resolved incident; a recovery touch after it was resolved ends the window (as the journey's "recovery" touch)
  const sinceClosed = ageDays(m.lastIncidentClosedAt) * 24;
  if (!m.openIncident && sinceClosed >= rules.recoveryWindowHours.min && sinceClosed <= rules.recoveryWindowHours.max
    && !(m.lastRecoveryAt && m.lastIncidentClosedAt && Date.parse(m.lastRecoveryAt) >= Date.parse(m.lastIncidentClosedAt)))
    rule("S3", "Hỏi lại sau sự cố");

  // ML (no prediction → no signal)
  for (const code of ["M1", "M2"] as const) {
    const pred = predictions[code];
    if (!pred || !(pred.p > 0) || (code === "M1" && (stopped || !Number.isFinite(lastSale)))) continue; // churn: only a merchant who sold in the last stoppedDays (never sold = no churn)
    const muted = stillMuted(code, mutes, now, cfg, p => p * cfg.signals[code].w * urgencyK(code, label, cfg), pred);
    const pct = Math.round(Math.min(1, pred.p) * 100);
    out.push({ code, p: pred.p, muted, text: `${cfg.signals[code].name}: model ${pct}%${muted ? " (tạm rút, chờ model chấm lại)" : ""}` });
  }
  return out;
}

/** Signals + score for one merchant; null when the kill switch is off. */
export function urgencyOf(input: UrgencyInput, cfg: UrgencyConfig = URGENCY_CONFIG, rules: RuleConfig = CONFIG): UrgencyResult | null {
  return cfg.enabled ? scoreUrgency(buildUrgencySignals(input, cfg, rules), input.label, cfg) : null;
}

/** One side of an UrgencyChange from a result; null (kill switch off) reads as 0 / C. */
export const urgencySide = (r: UrgencyResult | null | undefined): UrgencySide =>
  r ? { score: r.score, display: r.display, group: r.group, lead: r.lead } : { score: 0, display: 0, group: "C", lead: null };
/** The rule-written explanation, stored when Điều phối does not answer (no model, budget reserve, error). */
export function urgencyChangeTemplate(c: Pick<UrgencyChange, "before" | "after" | "withdrawn">, cfg: UrgencyConfig = URGENCY_CONFIG): string {
  const head = `Điểm khẩn ${c.before.display} → ${c.after.display} · Nhóm ${c.before.group} → ${c.after.group}.`;
  const out = c.withdrawn.length ? ` Rút khỏi phép tính: ${c.withdrawn.map(x => cfg.signals[x].name).join(", ")}.` : "";
  const lead = c.after.lead ? ` Tín hiệu nặng nhất còn lại: ${cfg.signals[c.after.lead].name}.` : "";
  return head + out + lead;
}
