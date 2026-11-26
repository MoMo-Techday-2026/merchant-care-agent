import type { MerchantProfile } from "./types.js";

export function makeMerchant(o: Partial<MerchantProfile> = {}): MerchantProfile {
  return {
    id: "M-TEST", storeName: "Tiệm Test", ownerName: "Nguyễn Văn Test", phone: "0900000000", idLast4: "1234",
    district: "Q.1, TP.HCM", purchaseChannel: "sale", appOpenDays30: 5,
    selfServe: { success180: 0, fail180: 0, foVisits180: 0 },
    device: { soundboxOnline: true, offlineSinceDays: 0, simExpiresInDays: 90, batteryPct: 80 },
    lifecycle: { purchasedAt: "2026-06-01T00:00:00Z", mappedAt: "2026-06-02T00:00:00Z", firstTxnAt: "2026-06-03T00:00:00Z" },
    transactions: [], sentimentHistory: "neutral",
    flags: { doNotCall: false, holdout: false, suspectedFraud: false },
    callLog: [],
    ...o,
  };
}
