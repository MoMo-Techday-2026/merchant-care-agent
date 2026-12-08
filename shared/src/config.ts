export const CONFIG = {
  historyDays: 180,
  callWindow: { startHour: 8, endHour: 21, careEndHour: 17 },  // Nghị định 91/2020: incident/device calls until endHour; check-ins, feature suggestions until careEndHour
  maxProactiveCalls30d: 2,                                     // at most 2 proactive calls per merchant in 30 days
  cadenceDays: { positive: 60, neutral: 30, negative: 7 }, negativeRetryDays: 14,
  sentiment: { windowDays: 180, latest: 3 },
  amountHandoffThreshold: 1_000_000,
  maxCallMinutes: 5, lowConfidence: 0.7,                    // one hard cap, 5 minutes (covers the B 2–5 min target)
  auditRatePct: 5,                                             // "Kiểm ngẫu nhiên": % of merchants above the review threshold Ops re-checks each day (0 = off; capped at AUDIT_CAP)
  lifecycle: { mapReminderDays: 2, firstTxnCheckDays: 3, firstTxnFollowupDays: 7 }, // first txn → call at D+7
  recoveryPauseDays: 14,                                       // a recovery touch pauses nurturing this long
  inAppFollowupMinutes: 1440,                                  // done check: wait after a guidance notification before the AI reminder call (24 h; set to minutes for a quick check)
  recoveryWindowHours: { min: 0, max: 72 },                    // recovery from the moment the incident is resolved (Điều phối calls the merchants it reached at once)
  anomaly: { simExpiringDays: 7, txnDropPct: 40, batteryLowPct: 20 },
  slaMinutes: { CS_PAYMENT: 30, RISK: 15, CS: 120, RETENTION: 1440, FO: 2880, TELESALE: 240, INCIDENT_P1: 15 },
  urgentSlaMinutes: 15,                                        // fraud / lost money → urgent ticket, top of the queue
};
export type RuleConfig = typeof CONFIG;
/** Incident message limits in characters, one source for the Hub form, the data service and the drafting agent. The in-app body has room for
 * what happened, what to do and the ETA; the speaker line stays one short sentence because the loa reads it aloud (~10 s). */
export const INCIDENT_TEXT_LIMIT = { title: 30, body: 300, speaker: 120, call: 800 } as const;
/** Incident channel plan: at most this many AI calls per approved incident (P3, P4: none). A fixed rule for now, kept out of RuleConfig/settings; the auto lane is ~300 model calls a day and one scheduled call costs ~14. */
export const INCIDENT_CALL_CAP: Readonly<Record<"P1" | "P2" | "P3" | "P4", number>> = { P1: 5, P2: 3, P3: 0, P4: 0 };
/** An incident call that did not reach the merchant (ring declined or missed, picked up with no word) is planned again by Điều phối while the incident is open:
 * at most `maxCalls` calls per merchant per incident, the next one `afterMin` later (anh Tân's live phone: `liveDemoAfterMin`, so the retry shows within the demo). */
export const INCIDENT_RETRY = { maxCalls: 3, afterMin: 30, liveDemoAfterMin: 2 } as const;
/** This many outbound AI calls in a row not answered (no word, ring declined or missed), with no answered call in between → Điều phối opens one CS ticket. */
export const NO_ANSWER_TO_CS = 3;
/** Wrong owner-check answers counted per merchant across calls; this many in a row lock the check for `minutes`. Not a rule: kept out of RuleConfig/settings. */
export const VERIFY_LOCK = { fails: 3, minutes: 5 } as const; // 5 minutes
/** Mock SIM packages (months → VND), charged to the MoMo wallet in simulation. 12 months matches the KB (LSTVML-11: 50.000đ/năm). Not a rule: kept out of RuleConfig/settings. */
export const SIM_PLANS: Readonly<Record<number, number>> = { 12: 50_000, 24: 100_000 };

/** HKD-account upgrade tickets (TELESALE): the agent promises "trong 3–7 ngày" (services/ai HKD_CONTACT_WINDOW), so their SLA is 7 days, not TELESALE's 4 h. Not a rule: kept out of RuleConfig/settings. */
export const HKD_TICKET = { reason: "Nâng cấp hộ kinh doanh", slaMinutes: 7 * 1440 } as const;
/** Env number with a safe fallback: malformed, non-finite or negative values yield `def` (a NaN cap would disable the limit). */
export const envNum = (v: string | undefined, def: number): number => { const n = v === undefined || v.trim() === "" ? NaN : Number(v); return Number.isFinite(n) && n >= 0 ? n : def; };
