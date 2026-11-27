import type { MasterData, MasterValues } from "./master.js";
import type { MerchantProfile } from "./types.js";

/** No master data → the v13 model gives B, DEFAULT, provisional. */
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

const master = (profile: MasterValues, data: MasterValues): MasterData => ({ source: "Minh họa", profile, stores: [{ code: "CH-TEST", data }] });
/** Docx "Ví dụ tính tay" M5: new, bought in-app, self-mapped in 2 h → K3 +2 · P1 · P2 · P3 · P4 · P6 = B+ provisional, S ≈ 0.89, W 10. */
export const MASTER_M5 = master({ ekycMethod: "Tự quét chip CCCD", walletYears: 3, phoneModel: "iPhone 13", appVersion: "4.5.2", registeredBy: "Tự đăng ký" },
  { mappedBy: "Tự map", mapHours: 2, mapFailures: 0, purchaseChannel: "Tự mua in-app" });
/** Docx M1-like: self-fixed ticket, SIM renewed early, self-mapped, own Wi-Fi setup → A (S ≈ 1.42). */
export const MASTER_A = master({ ekycMethod: "Tự quét chip CCCD", walletYears: 4 },
  { ticketResult: "Tự xử lý", simRenewal: "Tự trước hạn", mappedBy: "Tự map", mapHours: 2, mapFailures: 0, selfWifi: "Có", purchaseChannel: "Tự mua in-app" });
/** Docx M2-like: done with guidance, SIM renewed late, one repeat call in 7 days → B (S ≈ −0.19). */
export const MASTER_B = master({ walletYears: 1, registeredBy: "Sale đăng ký hộ" },
  { ticketResult: "Theo hướng dẫn", simRenewal: "Tự sau hạn", mappedBy: "Theo hướng dẫn", repeatCalls7: 1, stepsCompleted: "4 / 5", purchaseChannel: "Qua Sale" });
/** Docx M3-like: FO needed, SIM renewed for them, 2 repeat calls, family operates → C (hard rules C1, C3). */
export const MASTER_C = master({ walletYears: 0, registeredBy: "Người nhà đăng ký hộ" },
  { ticketResult: "Cần FO", simRenewal: "Được gia hạn hộ", mappedBy: "FO map hộ", repeatCalls7: 2, supportChannel: "Gọi thẳng Sale / FO", helpPhrase: "Không biết làm, để con làm", operator: "Người nhà", purchaseChannel: "Đại lý" });
