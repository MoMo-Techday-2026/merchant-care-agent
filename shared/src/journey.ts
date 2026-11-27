import { CONFIG, type RuleConfig } from "./config.js";
import { segment } from "./segment.js";
import type { MerchantProfile, Touch, TouchDecision, TouchTrigger, Channel } from "./types.js";

const DAY = 86400000;
const NOT_COUNTED: TouchTrigger[] = ["incident", "recovery"];

export function proactiveCalls30d(m: MerchantProfile, now: Date): number {
  return m.proactiveCalls30d ?? m.callLog.filter(c => c.direction === "outbound" && !NOT_COUNTED.includes(c.trigger as TouchTrigger)
    && now.getTime() - new Date(c.startedAt).getTime() <= 30 * DAY).length;
}

function vnHour(now: Date) { return (now.getUTCHours() + 7) % 24; }
export const inCallWindow = (now: Date, cfg: RuleConfig = CONFIG) => { const h = vnHour(now); return h >= cfg.callWindow.startHour && h < cfg.callWindow.endHour; };
export function outboundExclusion({ flags }: MerchantProfile) {
  if (flags.suspectedFraud) return "suspected_fraud";
  if (flags.doNotCall) return "do_not_call";
  if (flags.holdout) return "holdout";
}
const days = (from: string | undefined, now: Date) => from ? (now.getTime() - new Date(from).getTime()) / DAY : Infinity;

export function txnDropped(m: MerchantProfile, now: Date, cfg: RuleConfig = CONFIG): boolean {
  const last7 = m.transactions.filter(t => t.status === "success" && days(t.at, now) <= 7).length;
  const last30 = m.transactions.filter(t => t.status === "success" && days(t.at, now) <= 30).length;
  return last30 >= 8 && last7 < (last30 / 30) * 7 * (1 - cfg.anomaly.txnDropPct / 100);
}

const cadenceFor = (m: MerchantProfile, cfg: RuleConfig) =>
  m.sentimentHistory === "negative" && m.lastNegativeAt && m.lastProactiveTouchAt && m.lastProactiveTouchAt > m.lastNegativeAt
    ? cfg.negativeRetryDays : cfg.cadenceDays[m.sentimentHistory];

function pickTrigger(m: MerchantProfile, now: Date, cfg: RuleConfig): { trigger: TouchTrigger; reason: string } | null {
  if (m.openIncident) return { trigger: "incident", reason: `Sự cố đang mở: ${m.openIncident.title}` };
  const sinceClosed = days(m.lastIncidentClosedAt, now) * 24;
  if (sinceClosed >= cfg.recoveryWindowHours.min && sinceClosed <= cfg.recoveryWindowHours.max)
    return { trigger: "recovery", reason: "Hỏi lại sau sự cố" };
  const recentSale = m.transactions.some(t => t.status === "success" && days(t.at, now) <= 2);
  if (!m.device.soundboxOnline && m.device.offlineSinceDays >= 1 && recentSale)
    return { trigger: "soundbox_offline_while_selling", reason: `Loa offline ${m.device.offlineSinceDays} ngày nhưng vẫn có giao dịch` };
  if (m.device.simExpiresInDays <= cfg.anomaly.simExpiringDays)
    return { trigger: "sim_expiring", reason: `SIM hết hạn sau ${m.device.simExpiresInDays} ngày` };
  if (m.device.batteryPct <= cfg.anomaly.batteryLowPct) return { trigger: "battery_low", reason: `Pin loa còn ≤ ${cfg.anomaly.batteryLowPct}%` };
  if (txnDropped(m, now, cfg)) return { trigger: "txn_drop", reason: `Giao dịch 7 ngày giảm ≥ ${cfg.anomaly.txnDropPct}% so với thói quen` };
  const { purchasedAt, mappedAt, firstTxnAt } = m.lifecycle;
  if (!mappedAt && days(purchasedAt, now) <= 1) return { trigger: "welcome", reason: "Vừa nhận loa" };
  if (!mappedAt && days(purchasedAt, now) >= cfg.lifecycle.mapReminderDays) return { trigger: "map_reminder", reason: "Chưa map loa sau 2 ngày" };
  if (mappedAt && !firstTxnAt && days(mappedAt, now) >= cfg.lifecycle.firstTxnCheckDays) return { trigger: "first_txn_check", reason: "Đã map nhưng chưa có giao dịch đầu" };
  const cadence = cadenceFor(m, cfg);
  if (days(m.lastProactiveTouchAt, now) >= cadence) return { trigger: "nurturing", reason: `Đến kỳ hỏi thăm (${cadence} ngày)` };
  return null;
}

export const nextNurtureAt = (m: MerchantProfile, cfg: RuleConfig = CONFIG) => new Date(new Date(m.lastProactiveTouchAt!).getTime() + cadenceFor(m, cfg) * DAY);

export function planTouch(m: MerchantProfile, now: Date = new Date(), cfg: RuleConfig = CONFIG): TouchDecision {
  const exclusion = outboundExclusion(m);
  if (exclusion === "suspected_fraud") return { touch: null, skipped: exclusion };
  const picked = pickTrigger(m, now, cfg);
  if (!picked) return { touch: null };
  const group = (m.segment ?? segment(m, now, cfg)).group;
  const muted = !!exclusion;
  if (muted && picked.trigger !== "incident") return { touch: null, skipped: exclusion };

  const lightOnly = picked.trigger === "welcome"
    || (m.sentimentHistory === "positive" && picked.trigger === "nurturing"); // G1
  let channel: Channel = group === "A" || lightOnly || muted ? "in_app" : "ai_call";
  const countsTowardCap = channel === "ai_call" && !NOT_COUNTED.includes(picked.trigger);
  if (countsTowardCap && proactiveCalls30d(m, now) >= cfg.maxProactiveCalls30d) channel = "in_app";

  if (channel === "ai_call" && !inCallWindow(now, cfg)) {
    if (picked.trigger !== "incident") return { touch: null, skipped: "outside_call_window" };
    channel = "in_app"; // spec: sự cố hệ thống luôn ưu tiên
  }
  const touch: Touch = { ...picked, channel, countsTowardCap: channel === "ai_call" && countsTowardCap };
  return { touch };
}
