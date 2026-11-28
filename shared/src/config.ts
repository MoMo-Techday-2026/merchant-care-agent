export const CONFIG = {
  historyDays: 180,
  callWindow: { startHour: 8, endHour: 21, careEndHour: 17 },  // owner 29/11 (Nghị định 91/2020): incident/device calls until endHour; check-ins, feature suggestions until careEndHour
  maxProactiveCalls30d: 2,                                     // PRD FR-14 (Hub's 4 rejected, R39)
  cadenceDays: { positive: 60, neutral: 30, negative: 7 }, negativeRetryDays: 14,
  sentiment: { windowDays: 180, latest: 3 },
  amountHandoffThreshold: 1_000_000,
  maxCallMinutes: 5, lowConfidence: 0.7,                    // Tiến 29/11: one hard cap, 5 minutes (covers the B 2–5 min target)
  lifecycle: { mapReminderDays: 2, firstTxnCheckDays: 3, firstTxnFollowupDays: 7 }, // Mc-flow GĐ1 1C: first txn → call at D+7
  recoveryPauseDays: 14,                                       // Mc-flow: GĐ4 done → GĐ2 nurturing paused
  inAppFollowupMinutes: 1440,                                  // flow v2 "Merchant làm xong?": wait after a guidance notification before the AI reminder call (Tiến 28/11: 24 h, minutes for a demo)
  recoveryWindowHours: { min: 24, max: 72 },
  anomaly: { simExpiringDays: 7, txnDropPct: 40, batteryLowPct: 20 },
  slaMinutes: { CS_PAYMENT: 30, RISK: 15, CS: 120, RETENTION: 1440, FO: 2880, TELESALE: 240, INCIDENT_P1: 15 },
  urgentSlaMinutes: 15,                                        // Tiến 28/11: fraud / lost money → urgent ticket, top of the queue
};
export type RuleConfig = typeof CONFIG;
/** review-security §6.6: wrong owner-check answers counted per merchant across calls; this many in a row lock the check for `minutes`. Not a rule: kept out of RuleConfig/settings. */
export const VERIFY_LOCK = { fails: 3, minutes: 5 } as const; // Tiến 29/11: 5 minutes
/** F6 mock SIM packages (months → VND), charged to the MoMo wallet in simulation. 12 months matches the KB (LSTVML-11: 50.000đ/năm). Not a rule: kept out of RuleConfig/settings. */
export const SIM_PLANS: Readonly<Record<number, number>> = { 12: 50_000, 24: 100_000 };

/** HKD-account upgrade tickets (TELESALE): the agent promises "trong 3–7 ngày" (services/ai HKD_CONTACT_WINDOW), so their SLA is 7 days, not TELESALE's 4 h. Not a rule: kept out of RuleConfig/settings. */
export const HKD_TICKET = { reason: "Nâng cấp hộ kinh doanh", slaMinutes: 7 * 1440 } as const;
/** Env number with a safe fallback: malformed, non-finite or negative values yield `def` (a NaN cap would disable the limit). */
export const envNum = (v: string | undefined, def: number): number => { const n = v === undefined || v.trim() === "" ? NaN : Number(v); return Number.isFinite(n) && n >= 0 ? n : def; };
