import { LIVE_DEMO_ID } from "@mca/shared";
import type { Off, SeedMerchant } from "./seed.js";

// The 3 hero merchants (ids avoid the seed personas M-000001..6). Hand-written; amounts come from a fixed LCG so the seed is deterministic.
const d = (days: number): Off => ({ offsetMin: -Math.round(days * 1440) });
const lcg = (s: number) => () => ((s = (s * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32);
function receipts(seed: number, perDay: number, from: number, to: number): { at: Off; amount: number }[] { // days [from, to) ago, perDay receipts at 4 pm-ish
  const r = lcg(seed), out: { at: Off; amount: number }[] = [];
  for (let day = from; day < to; day++) for (let i = 0; i < perDay; i++) out.push({ at: { offsetMin: -day * 1440 - Math.floor(r() * 10) * 60 }, amount: Math.round((20 + r() * 380) / 5) * 5000 });
  return out;
}
const base = (i: number) => ({ phone: `0900000${800 + i}`, idLast4: String(1000 + ((i * 37) % 9000)), province: "TP.HCM", careEvents: [], flags: [], ledger: [], calls: [], handoffs: [],
  lifecycle: { purchasedAt: d(210), deliveredAt: d(209), mappedAt: d(208), firstTxnAt: d(208) } });

/** Anh Tân: his usual 7 sales a day for the last 30 days, through today. One time of day per receipt day (2 hours before the reset), so the 7- and 28-day
 * counts the illustrative churn score reads stay put for about 22 hours after a reset (no sale is seeded after it). */
const TAN_RECEIPTS = Array.from({ length: 30 }, (_, day) => {
  const r = lcg(55 + day);
  return Array.from({ length: 7 }, (_, k) => ({ at: { offsetMin: -day * 1440 - 120 - k }, amount: Math.round((20 + r() * 380) / 5) * 5000 }));
}).flat();

export const HEROES: SeedMerchant[] = [
  { ...base(1), id: "M-H00001", storeName: "Cơm Tấm Cô Ba", ownerName: "Nguyễn Thị Ba", salutation: "chị Ba", phoneMasked: "09xx xxx 801", industry: "FNB", district: "Q.3", address: "12 Võ Văn Tần, Q.3, TP.HCM",
    purchaseChannel: "sale", appOpenDays30: 5,
    careEvents: [{ at: d(60), kind: "self_success" }, { at: d(30), kind: "guidance_failed" }],
    devices: [{ id: "DEV-H1", serial: "MM2600000801", model: "MD711", connection: "SIM", online: false, offlineSince: d(2), batteryPct: 60, simProvider: "Viettel", simExpiresAt: d(-40), firmware: "v2.6.1", lastHeartbeatAt: d(2) }],
    receipts: [{ at: { offsetMin: -144 }, amount: 200000 }, ...receipts(11, 6, 1, 20)],
    touchpoints: [{ at: d(40), channel: "ai_call", trigger: "nurturing", proactive: true, outcome: "completed", sentiment: "neutral", summary: "Hỏi thăm định kỳ" }] }, // outbound "loa offline nhưng vẫn bán" (B)
  { ...base(2), id: "M-H00002", storeName: "Tạp Hóa Minh Anh", ownerName: "Trần Minh Anh", salutation: "chị Minh Anh", phoneMasked: "09xx xxx 802", industry: "GROCERY", district: "Bình Thạnh", address: "88 Điện Biên Phủ, Bình Thạnh, TP.HCM",
    purchaseChannel: "in_app", appOpenDays30: 22,
    careEvents: [{ at: d(120), kind: "self_success" }, { at: d(90), kind: "self_success" }, { at: d(45), kind: "self_success" }],
    devices: [{ id: "DEV-H2", serial: "MM2600000802", model: "Y6W", connection: "WIFI", online: true, batteryPct: 90, firmware: "v2.6.1", lastHeartbeatAt: d(0) }],
    // the 200k sale (now-10min) is the newest receipt
    receipts: [{ at: { offsetMin: -10 }, amount: 200000 }, ...receipts(22, 10, 1, 31)],
    touchpoints: [{ at: d(20), channel: "ai_call", trigger: "nurturing", proactive: true, outcome: "completed", sentiment: "positive", summary: "Hỏi thăm định kỳ, chị hài lòng" },
      { at: d(50), channel: "ai_call", trigger: "nurturing", proactive: true, outcome: "completed", sentiment: "positive", summary: "Hỏi thăm định kỳ, chị hài lòng" }] }, // inbound "tiền 200k về chưa" (A)
  { ...base(3), id: "M-H00003", storeName: "Trà Sữa Mây", ownerName: "Lê Thị Mây", salutation: "chị Mây", phoneMasked: "09xx xxx 803", industry: "FNB", district: "Thủ Đức", address: "5 Võ Văn Ngân, Thủ Đức, TP.HCM",
    purchaseChannel: "sale", appOpenDays30: 1, birthYear: 1958,
    careEvents: [{ at: d(100), kind: "guidance_failed" }, { at: d(40), kind: "guidance_failed" }, { at: d(70), kind: "fo_visit" }],
    devices: [{ id: "DEV-H3", serial: "MM2600000803", model: "Y6G", connection: "SIM", online: true, batteryPct: 30, simProvider: "Mobifone", simExpiresAt: d(-5), firmware: "v2.6.1", lastHeartbeatAt: d(0) }],
    receipts: receipts(33, 8, 0, 30),
    touchpoints: [{ at: d(9), channel: "ai_call", trigger: "nurturing", proactive: true, outcome: "completed", sentiment: "negative", summary: "Chị bực vì loa hay mất kết nối" }] }, // outbound SIM expiring, group C, elderly owner
  { ...base(4), id: "M-H00004", idLast4: "6784", storeName: "Quán Bún Chị Trang", ownerName: "Đặng Thị Trang", salutation: "chị Trang", phoneMasked: "09xx xxx 804", industry: "FNB", district: "Phú Nhuận", address: "27 Phan Xích Long, Phú Nhuận, TP.HCM",
    purchaseChannel: "sale", appOpenDays30: 8,
    careEvents: [{ at: d(60), kind: "self_success" }, { at: d(25), kind: "guidance_failed" }],
    // SIM 71 hours out when it is inserted (seed, or openDb adding it to an older DB): days left round down, so "còn 2 ngày" for the first 23 hours, then 1 (the renewal call)
    devices: [{ id: "DEV-H4", serial: "MM2600000804", model: "Y6G", connection: "SIM", online: true, batteryPct: 80, simProvider: "Viettel", simExpiresAt: d(-71 / 24), firmware: "v2.6.1", lastHeartbeatAt: d(0) }],
    receipts: receipts(44, 7, 0, 30),
    touchpoints: [] }, // outbound SIM expiring, group B. No seeded touchpoint: one more row would shift the ids seed/noti.ts picks its sample taps by
  // The live phone (/phone): a real person answers. A calm merchant: speaker online, SIM a year out, his usual 7 sales a day; his last call (3 days ago) was a
  // complaint about the speaker. Last night's daily scores are the illustrative formula on this data (churn 0,22, battery 0,10), so "Chấm lại ngay" gives the
  // same: urgency C 19. Only an open incident lifts him to A. The judges raise the rest, the agents handle it.
  { ...base(5), id: LIVE_DEMO_ID, idLast4: "1234", storeName: "Quán Chè Anh Tân", ownerName: "Võ Minh Tân", salutation: "anh Tân", phoneMasked: "09xx xxx 805", industry: "FNB", district: "Q.10", address: "56 Ngô Gia Tự, Q.10, TP.HCM",
    purchaseChannel: "sale", appOpenDays30: 8,
    careEvents: [{ at: d(60), kind: "self_success" }, { at: d(25), kind: "guidance_failed" }],
    devices: [{ id: "DEV-H5", serial: "MM2600000805", model: "Y6G", connection: "SIM", online: true, batteryPct: 85, simProvider: "Viettel", simExpiresAt: d(-300), firmware: "v2.6.1", lastHeartbeatAt: d(0) }],
    receipts: TAN_RECEIPTS,
    touchpoints: [],
    // after every other touchpoint: an earlier row would shift the ids seed/noti.ts picks its sample taps by
    lateTouchpoints: [{ at: d(3), channel: "ai_call", trigger: "inbound", proactive: false, outcome: "completed", sentiment: "negative", summary: "Anh Tân phàn nàn loa lúc báo tiền lúc không, khách ngại chuyển khoản" }],
    predictions: [
      { model: "churn", p: 0.22, reasons: ["Sentiment cuộc gọi gần nhất: tiêu cực (+0,08)", "Tự rút tiền 28 ngày: 2 lần (+0,03)", "Số tính năng đã dùng: 3 (+0,03)"] },
      { model: "battery", p: 0.1, reasons: ["Dòng loa: Y6G (+0,04)", "Giờ cao điểm: 4 giờ mỗi ngày (+0,03)", "Mức pin thấp nhất: 85% (+0,00)"] }] },
];
/** The 3 merchants of the review-threshold story (seed/calibration.ts): Trung bình 66/67/69%, so lowering the threshold 0,70 → 0,65 visibly moves 2 of them out of the review queue. */
export const CALIBRATION_IDS = ["M4B-5B1E7C20A4", "M4B-7D3F92B61C", "M4B-C40A8E5D27"] as const;
/** Heroes added after a database was first seeded: openDb inserts the missing ones into an existing database (seed runs once per DB). */
export const LATE_HEROES: readonly string[] = ["M-H00004", ...CALIBRATION_IDS, LIVE_DEMO_ID];
/** SIM stories, days until the SIM expires: M4B-000014 lapsed (it never renews) and its speaker went silent with it; A and B renewal outreach next to H3 (C). */
export const SIM_STORY: Readonly<Record<string, number>> = { "M4B-000014": -1, "M4B-000009": 6, "M4B-000010": 6 };
export const HERO_IDS: ReadonlySet<string> = new Set([...HEROES.map(h => h.id), ...Object.keys(SIM_STORY), ...CALIBRATION_IDS]); // merchants kept for hands-on calls and stories: background and replayed traffic never touch them, the random review sample never picks them
