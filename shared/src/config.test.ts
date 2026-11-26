import { describe, it, expect } from "vitest";
import { CONFIG } from "./config.js";

describe("CONFIG", () => {
  it("R39 defaults", () => {
    expect(CONFIG).toMatchObject({ useAgeRule: true, rareAppDays: 1, frequentAppDays: 14, amountHandoffThreshold: 1_000_000,
      maxProactiveCalls30d: 2, callWindow: { startHour: 8, endHour: 21 }, negativeRetryDays: 14, anomaly: { txnDropPct: 40, batteryLowPct: 20 } });
  });
});
