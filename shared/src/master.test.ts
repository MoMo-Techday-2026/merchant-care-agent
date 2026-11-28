import { describe, it, expect } from "vitest";
import { MASTER_FIELDS, MASTER_GROUPS } from "./master.js";

describe("master data catalog (v13, 81 fields)", () => {
  it("81 unique keys in 11 groups", () => {
    expect(MASTER_FIELDS).toHaveLength(81);
    expect(new Set(MASTER_FIELDS.map(f => f.key)).size).toBe(81);
    expect(MASTER_GROUPS.map(g => g.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(MASTER_GROUPS.map(g => MASTER_FIELDS.filter(f => f.group === g.id).length)).toEqual([7, 9, 16, 7, 10, 7, 6, 4, 6, 4, 5]);
  });
  it("merchant-scope keys", () => {
    expect(MASTER_FIELDS.filter(f => f.scope === "merchant").map(f => f.key).sort()).toEqual(
      ["acceptedTerms", "doNotContact", "ekycMethod", "gender", "mid", "ownerAge", "ownerName", "phone", "phoneModel", "registeredBy", "segment", "storeCount", "walletId", "walletYears", "appVersion"].sort());
  });
  it("numeric fields carry a unit", () => {
    for (const k of ["walletYears", "mapHours", "mapFailures", "repeatCalls7", "foGuideVisits", "selfRecoveryMinutes", "annualRevenue", "pickupRate"])
      expect(MASTER_FIELDS.find(f => f.key === k)?.unit, k).toBeTruthy();
  });
});
