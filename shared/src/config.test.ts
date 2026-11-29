import { describe, it, expect } from "vitest";
import { CONFIG, envNum } from "./config.js";

describe("CONFIG", () => {
  it("default rule values", () => {
    expect(CONFIG).toMatchObject({ historyDays: 180, lowConfidence: 0.7, amountHandoffThreshold: 1_000_000,
      maxProactiveCalls30d: 2, callWindow: { startHour: 8, endHour: 21 }, negativeRetryDays: 14, anomaly: { txnDropPct: 40, batteryLowPct: 20 },
      lifecycle: { mapReminderDays: 2, firstTxnCheckDays: 3, firstTxnFollowupDays: 7 }, recoveryPauseDays: 14 }); // first-txn follow-up at D+7, a recovery touch pauses nurturing
    for (const k of ["useAgeRule", "ageThreshold", "rareAppDays", "failureThreshold", "foThreshold", "successThreshold", "frequentAppDays"]) expect(CONFIG).not.toHaveProperty(k); // the old segment thresholds and the age rule are gone
  });
});

describe("envNum", () => {
  it("falls back on unset, malformed, negative; keeps valid incl. 0", () => {
    expect([undefined, "", "abc", "-5", "Infinity"].map(v => envNum(v, 1500))).toEqual([1500, 1500, 1500, 1500, 1500]);
    expect([envNum("200", 1), envNum("0", 1)]).toEqual([200, 0]);
  });
});
