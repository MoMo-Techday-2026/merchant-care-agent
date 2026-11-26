export const CONFIG = {
  useAgeRule: true, ageThreshold: 65, rareAppDays: 1,        // R39: S2 on for the demo (PRD: legal before pilot)
  failureThreshold: 2, foThreshold: 1, successThreshold: 2, frequentAppDays: 14, historyDays: 180,
  callWindow: { startHour: 8, endHour: 21 },
  maxProactiveCalls30d: 2,                                     // PRD FR-14 (Hub's 4 rejected, R39)
  cadenceDays: { positive: 60, neutral: 30, negative: 7 }, negativeRetryDays: 14,
  sentiment: { windowDays: 180, latest: 3 },
  amountHandoffThreshold: 1_000_000,
  maxCallMinutes: 4, lowConfidence: 0.7,
  lifecycle: { mapReminderDays: 2, firstTxnCheckDays: 3 },
  recoveryWindowHours: { min: 24, max: 72 },
  anomaly: { simExpiringDays: 7, txnDropPct: 40, batteryLowPct: 20 },
  slaMinutes: { CS_PAYMENT: 30, RISK: 15, CS: 120, RETENTION: 1440, FO: 2880, TELESALE: 240, INCIDENT_P1: 15 },
};
export type RuleConfig = typeof CONFIG;
