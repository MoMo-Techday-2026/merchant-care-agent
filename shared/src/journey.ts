import { CONFIG, type RuleConfig } from "./config.js";
import { segment } from "./segment.js";
import type { MerchantProfile, SegmentResult, Touch, TouchDecision, TouchTrigger, Channel } from "./types.js";
import type { UrgencyCode } from "./urgency.js";

const DAY = 86400000;
/** The care step an urgent call (group A) runs for its lead signal: sets the call window and the Callbot's reason (an urgent M1 / S2 call gets its own line, voiceCard URGENT_REASON). */
export const URGENT_TRIGGER: Record<UrgencyCode, TouchTrigger> = {
  M1: "txn_drop", M2: "battery_low", L1: "soundbox_offline_while_selling", L2: "sim_expiring", L3: "battery_low", L5: "map_reminder", L6: "first_txn_check",
  L7: "win_back", S1: "incident", S2: "nurturing", S3: "recovery",
};
const NOT_COUNTED: TouchTrigger[] = ["incident", "recovery"];
/** Lifecycle + nurturing: these wait for the merchant's own hours; urgent triggers call anyway and the call asks for 30 s at peak. */
const NON_URGENT: TouchTrigger[] = ["welcome", "map_reminder", "first_txn_check", "first_txn_followup", "nurturing", "win_back"];
/** A merchant-only "speaker still works" against offline telemetry pauses the offline trigger this long; still offline after MISMATCH_TICKET_DAYS → one technical ticket. */
export const MISMATCH_PAUSE_DAYS = 7, MISMATCH_TICKET_DAYS = 3;

export function proactiveCalls30d(m: MerchantProfile, now: Date): number {
  return m.proactiveCalls30d ?? m.callLog.filter(c => c.direction === "outbound" && !NOT_COUNTED.includes(c.trigger as TouchTrigger)
    && now.getTime() - new Date(c.startedAt).getTime() <= 30 * DAY).length;
}

function vnHour(now: Date) { return (now.getUTCHours() + 7) % 24; }
/** Override: env CALL_WINDOW=off allows outbound calls at any hour. Default keeps the window rule. */
export const callWindowOff = () => process.env.CALL_WINDOW === "off";
/** Check-ins ("hỏi thăm"), where the AI may suggest a feature, end at callWindow.careEndHour; incident, device and onboarding calls run until endHour. */
export const CARE_WINDOW_TRIGGERS: readonly string[] = ["nurturing", "txn_drop", "first_txn_followup", "win_back"]; // win_back (giữ chân) is a care call too
/** `trigger`: the call's purpose; omitted = the wider window (may any call run now). */
export const inCallWindow = (now: Date, cfg: RuleConfig = CONFIG, trigger?: string) => {
  if (callWindowOff()) return true;
  const h = vnHour(now), end = trigger && CARE_WINDOW_TRIGGERS.includes(trigger) ? cfg.callWindow.careEndHour : cfg.callWindow.endHour;
  return h >= cfg.callWindow.startHour && h < end;
};
/** A gets the in-app notice first (a call only if still not done after the wait); B and C are called (B's lean only sets the pacing;
 * C is called too: the call is how the label is learnt or confirmed, spoken at the C voice level).
 * Kept from the form flow: a self sign-up from the M4B form with little data (B leaning A, confidence "Thấp") also gets the onboarding notice first.
 * (Replaces v1 "B+ tries in-app first".) */
const ONBOARDING: readonly string[] = ["welcome", "map_reminder", "first_txn_check"];
export const noticeFirst = (m: MerchantProfile, seg: SegmentResult, trigger: string) => seg.group === "A"
  || (seg.group === "B" && seg.lean === "A" && seg.confidence.level === "Thấp" && m.master?.source === "Đăng ký từ form" && ONBOARDING.includes(trigger));
export function outboundExclusion({ flags }: MerchantProfile) {
  if (flags.suspectedFraud) return "suspected_fraud";
  if (flags.doNotCall) return "do_not_call";
  if (flags.holdout) return "holdout";
}
const days = (from: string | undefined, now: Date) => from ? (now.getTime() - new Date(from).getTime()) / DAY : Infinity;

/** "14:00–16:00, 18:00-19:00" → minute ranges; missing or unparseable → undefined (no limit). */
function ranges(v: unknown): [number, number][] | undefined {
  if (typeof v !== "string") return undefined;
  const ms = v.split(",").map(s => s.trim().match(/^(\d{1,2}):(\d{2})\s*[–-]\s*(\d{1,2}):(\d{2})$/));
  return ms.every(Boolean) ? ms.map(x => [+x![1] * 60 + +x![2], +x![3] * 60 + +x![4]]) : undefined;
}
const inRanges = (min: number, rs: [number, number][]) => rs.some(([a, b]) => (a <= b ? a <= min && min < b : min >= a || min < b)); // a > b wraps midnight
/** Master data group 9 bestCallTime (usual pickup window), group 6 peakHours (busy selling). */
function merchantWindowSkip(m: MerchantProfile, now: Date): string | undefined {
  // shortcut: first store's window; per-store windows when calls carry a store code
  const at = (k: "bestCallTime" | "peakHours") => ranges(m.master?.stores[0]?.data[k] ?? m.master?.profile[k]);
  const min = vnHour(now) * 60 + now.getUTCMinutes(), best = at("bestCallTime"), peak = at("peakHours");
  if (best && !inRanges(min, best)) return "outside_merchant_window";
  if (peak && inRanges(min, peak)) return "peak_hours";
}

export function txnDropped(m: MerchantProfile, now: Date, cfg: RuleConfig = CONFIG): boolean {
  const last7 = m.transactions.filter(t => t.status === "success" && days(t.at, now) <= 7).length;
  const last30 = m.transactions.filter(t => t.status === "success" && days(t.at, now) <= 30).length;
  return last30 >= 8 && last7 < (last30 / 30) * 7 * (1 - cfg.anomaly.txnDropPct / 100);
}

const cadenceFor = (m: MerchantProfile, cfg: RuleConfig) =>
  m.sentimentHistory === "negative" && m.lastNegativeAt && m.lastProactiveTouchAt && m.lastProactiveTouchAt > m.lastNegativeAt
    ? cfg.negativeRetryDays : cfg.cadenceDays[m.sentimentHistory];

function pickTrigger(m: MerchantProfile, now: Date, cfg: RuleConfig): { trigger: TouchTrigger; reason: string } | null {
  // an open incident holds the care route until it closes: told first (an answered incident call; a merchant not on its call list: the in-app notice),
  // then nothing else is planned (no check-in, no guidance) until it is resolved, when the recovery follow-up below takes over
  if (m.openIncident) return m.openIncident.notified ? null : { trigger: "incident", reason: `Sự cố đang mở: ${m.openIncident.title}` };
  const sinceClosed = days(m.lastIncidentClosedAt, now) * 24;
  // one follow-up per resolved incident (a recovery touch after it was resolved ends the window)
  if (sinceClosed >= cfg.recoveryWindowHours.min && sinceClosed <= cfg.recoveryWindowHours.max && !(m.lastRecoveryAt && m.lastRecoveryAt >= m.lastIncidentClosedAt!))
    return { trigger: "recovery", reason: "Hỏi lại sau sự cố" };
  const recentSale = m.transactions.some(t => t.status === "success" && days(t.at, now) <= 2);
  const confirmedWorking = m.deviceConfirmation?.mismatch && days(m.deviceConfirmation.at, now) < MISMATCH_PAUSE_DAYS;
  if (!m.device.soundboxOnline && m.device.offlineSinceDays >= 1 && recentSale && !confirmedWorking)
    return { trigger: "soundbox_offline_while_selling", reason: `Loa offline ${m.device.offlineSinceDays} ngày nhưng vẫn có giao dịch` };
  if (m.device.simExpiresInDays <= cfg.anomaly.simExpiringDays)
    return { trigger: "sim_expiring", reason: `SIM hết hạn sau ${m.device.simExpiresInDays} ngày` };
  if (m.device.batteryPct <= cfg.anomaly.batteryLowPct) return { trigger: "battery_low", reason: `Pin loa còn ≤ ${cfg.anomaly.batteryLowPct}%` };
  if (txnDropped(m, now, cfg)) return { trigger: "txn_drop", reason: `Giao dịch 7 ngày giảm ≥ ${cfg.anomaly.txnDropPct}% so với thói quen` };
  const { purchasedAt, deliveredAt, mappedAt, firstTxnAt } = m.lifecycle; // no deliveredAt = REGISTERED: same cadence, wording asks to get a speaker
  if (!mappedAt && days(purchasedAt, now) <= 1) return { trigger: "welcome", reason: deliveredAt ? "Vừa nhận loa" : "Mới đăng ký, chưa có loa" };
  if (!mappedAt && days(purchasedAt, now) >= cfg.lifecycle.mapReminderDays) return { trigger: "map_reminder", reason: deliveredAt ? "Chưa map loa sau 2 ngày" : "Chưa có loa sau 2 ngày đăng ký" };
  if (mappedAt && !firstTxnAt && days(mappedAt, now) >= cfg.lifecycle.firstTxnCheckDays) return { trigger: "first_txn_check", reason: "Đã map nhưng chưa có giao dịch đầu" };
  const sinceFirst = days(firstTxnAt, now); // D+7 after the first txn, while still in the 14-day ACTIVATED stage
  if (sinceFirst >= cfg.lifecycle.firstTxnFollowupDays && sinceFirst < 14 && days(m.lastProactiveTouchAt, now) >= sinceFirst)
    return { trigger: "first_txn_followup", reason: "Hỏi thăm sau giao dịch đầu tiên" };
  if (days(m.lastRecoveryAt, now) < cfg.recoveryPauseDays) return null; // a recent recovery touch pauses nurturing
  const cadence = cadenceFor(m, cfg);
  // a merchant who stopped using MoMo is called to win them back (same cadence), never a routine check-in
  if (m.lifecycle.churnedAt && days(m.lastProactiveTouchAt, now) >= cadence) return { trigger: "win_back", reason: "Giữ chân merchant đã ngừng dùng loa" };
  if (days(m.lastProactiveTouchAt, now) >= cadence) return { trigger: "nurturing", reason: `Đến kỳ hỏi thăm (${cadence} ngày)` };
  return null;
}

/** Done check: the guidance notifications whose fix shows in the data. true = still not done; undefined = nothing to check (info-only message). */
export function stillOpen(trigger: string, m: MerchantProfile, cfg: RuleConfig = CONFIG): boolean | undefined {
  switch (trigger) {
    case "welcome": case "map_reminder": return !m.lifecycle.mappedAt;
    case "first_txn_check": return !m.lifecycle.firstTxnAt;
    case "sim_expiring": return m.device.simExpiresInDays <= cfg.anomaly.simExpiringDays;
    case "soundbox_offline_while_selling": return !m.device.soundboxOnline;
    case "battery_low": return m.device.batteryPct <= cfg.anomaly.batteryLowPct;
    default: return undefined;
  }
}
export const FOLLOW_UP_TRIGGERS = ["welcome", "map_reminder", "first_txn_check", "sim_expiring", "soundbox_offline_while_selling", "battery_low"] as const;

export const nextNurtureAt = (m: MerchantProfile, cfg: RuleConfig = CONFIG) => new Date(new Date(m.lastProactiveTouchAt!).getTime() + cadenceFor(m, cfg) * DAY);

export function planTouch(m: MerchantProfile, now: Date = new Date(), cfg: RuleConfig = CONFIG): TouchDecision {
  if (m.flags.suspectedFraud) return { touch: null, skipped: "suspected_fraud" };
  const picked = pickTrigger(m, now, cfg);
  if (!picked) return m.openIncident?.notified ? { touch: null, skipped: "incident_notified" } : { touch: null };
  if (m.flags.holdout && picked.trigger !== "incident") return { touch: null, skipped: "holdout" };
  if (m.shopClosed && m.shopClosed.until > now.toISOString() && picked.trigger !== "incident") return { touch: null, skipped: "shop_closed" }; // closed shop → no touch until it reopens
  const seg = m.segment ?? segment(m, now, cfg);

  const lightOnly = picked.trigger === "welcome"
    || (m.sentimentHistory === "positive" && picked.trigger === "nurturing");
  // do-not-call keeps its label but hears only in-app + speaker; A (and the form sign-up exception) tries the guidance notice before a call
  let channel: Channel = noticeFirst(m, seg, picked.trigger) || lightOnly || m.flags.doNotCall || m.flags.holdout ? "in_app" : "ai_call";
  const countsTowardCap = channel === "ai_call" && !NOT_COUNTED.includes(picked.trigger);
  if (countsTowardCap && proactiveCalls30d(m, now) >= cfg.maxProactiveCalls30d) channel = "in_app";

  if (channel === "ai_call" && !inCallWindow(now, cfg, picked.trigger)) {
    if (picked.trigger !== "incident") return { touch: null, skipped: "outside_call_window" };
    channel = "in_app"; // sự cố hệ thống luôn ưu tiên
  }
  const waitFor = channel === "ai_call" && NON_URGENT.includes(picked.trigger) && !callWindowOff() ? merchantWindowSkip(m, now) : undefined;
  if (waitFor) return { touch: null, skipped: waitFor };
  const touch: Touch = { ...picked, channel, countsTowardCap: channel === "ai_call" && countsTowardCap };
  return { touch };
}
