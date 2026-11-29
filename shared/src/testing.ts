import type { MasterData, MasterValues } from "./master.js";
import type { Group, MerchantProfile, SegmentResult } from "./types.js";

/** No master data → model v2 gives B 50%, confidence Thấp. */
export function makeMerchant(o: Partial<MerchantProfile> = {}): MerchantProfile {
  return {
    id: "M-TEST", storeName: "Tiệm Test", ownerName: "Nguyễn Văn Test", phone: "0900000000", idLast4: "1234",
    district: "Q.1, TP.HCM", purchaseChannel: "sale", appOpenDays30: 5,
    selfServe: { success180: 0, fail180: 0, foVisits180: 0 },
    device: { soundboxOnline: true, offlineSinceDays: 0, simExpiresInDays: 90, batteryPct: 80 },
    lifecycle: { purchasedAt: "2026-06-01T00:00:00Z", deliveredAt: "2026-06-01T12:00:00Z", mappedAt: "2026-06-02T00:00:00Z", firstTxnAt: "2026-06-03T00:00:00Z" },
    transactions: [], sentimentHistory: "neutral",
    flags: { doNotCall: false, holdout: false, suspectedFraud: false },
    callLog: [],
    ...o,
  };
}

/** A v2 SegmentResult for tests that need a given label without master data: Cao 90%, lean "C" for B unless given. */
export function makeSegment(group: Group, o: Partial<SegmentResult> = {}): SegmentResult {
  const probs = { A: 0.05, B: 0.05, C: 0.05, [group]: 0.9 } as Record<Group, number>;
  return { group, rule: "SCORE", probs, confidence: { level: "Cao", pct: 90 }, ...(group === "B" && { lean: "C" as const }),
    M: group === "A" ? 1.4 : group === "C" ? -1.4 : 0, E: 12, reasons: [], top: [], askNext: [], stores: [], ...o };
}

const master = (profile: MasterValues, data: MasterValues): MasterData => ({ source: "Minh họa", profile, stores: [{ code: "CH-TEST", data }] });
/** Worked example ("Ví dụ tính tay") M4: just registered, bought in-app, long MoMo use, new phone → P1 +1 · P2 +0,5 · P4 +1 = B 51% (A 46%), Thấp, lean A. */
export const MASTER_M4 = master({ monthsOnMoMo: 36, phoneModel: "iPhone 13", appVersion: "4.5.2" }, { purchaseChannel: "Tự mua in-app" });
/** Worked example M5: M4 + self-mapped within the day (K3 +2) → A 81%, Trung bình. */
export const MASTER_M5 = master({ monthsOnMoMo: 36, phoneModel: "iPhone 13", appVersion: "4.5.2" },
  { mappedBy: "Tự map", mapHours: 2, mapFailures: 0, purchaseChannel: "Tự mua in-app" });
/** M1-like: self-fixed ticket, SIM renewed early, self-mapped, own Wi-Fi setup → A, Cao. */
export const MASTER_A = master({ monthsOnMoMo: 48 },
  { ticketResult: "Tự xử lý", simRenewal: "Tự trước hạn", mappedBy: "Tự map", mapHours: 2, mapFailures: 0, selfWifi: "Có", purchaseChannel: "Tự mua in-app" });
/** M2-like: done with guidance, SIM renewed late, one repeat call in 7 days → B, Cao, lean C. */
export const MASTER_B = master({ monthsOnMoMo: 12 },
  { ticketResult: "Theo hướng dẫn", simRenewal: "Tự sau hạn", mappedBy: "Theo hướng dẫn", repeatCalls7: 1, stepsCompleted: "4 / 5", purchaseChannel: "Qua Sale" });
/** M3-like: FO needed, SIM renewed for them, 2 repeat calls, family operates → C (hard rules C1, C3). */
export const MASTER_C = master({ monthsOnMoMo: 0 },
  { ticketResult: "Cần FO", simRenewal: "Được gia hạn hộ", mappedBy: "FO map hộ", repeatCalls7: 2, supportChannel: "Gọi thẳng Sale / FO", helpPhrase: "Không biết làm, để con làm", operator: "Người nhà", purchaseChannel: "Đại lý" });
