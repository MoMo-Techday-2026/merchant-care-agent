import type { MerchantProfile, Transaction } from "../shared/src/types.js";
import { segment } from "../shared/src/segment.js";
import { masterFor } from "../services/data/seed/archetype.js";
import { HERO_PATCH } from "../services/data/seed/seed.js";

const DAY = 86400000;
function rng(seed: number) { return () => ((seed = (seed * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32); }

const NAMES = ["Bún Bò Huế O Hà", "Tiệm Nail Lily", "Siêu Thị Mini Hưng Phát", "Cà Phê An Nhiên", "Phở Gia Truyền", "Bánh Mì Thanh Trúc",
  "Cửa Hàng Hải Yến", "Shop An Phúc", "Giặt Ủi Bình An", "Tạp Hóa Ngọc Mai", "Salon Tóc Khánh Linh", "Tiệm Sửa Xe Minh Tâm",
  "Cà Phê Mộc", "Quán Chè Bà Tư", "Nhà Thuốc Tâm An", "Hủ Tiếu Nam Vang 79", "Văn Phòng Phẩm Hoa Mai", "Trái Cây Bốn Mùa",
  "Bánh Cuốn Thanh Vân", "Quán Nhậu Ba Khía", "Tiệm Vàng Kim Phát", "Shop Quần Áo Mỹ Duyên", "Cơm Gà Hải Nam", "Xôi Bà Tám",
  "Gà Rán Phố", "Kem Tươi Mát", "Nước Mía Sầu Riêng", "Tiệm Bánh Ngọt Thơm", "Lẩu Dê 404", "Bia Hơi Hà Nội 68",
  "Điện Thoại Minh Khoa", "Hoa Tươi Thanh Thảo", "Bún Riêu Cô Sáu", "Mì Quảng Bà Lan", "Thịt Heo Sạch Phú Lộc", "Trà Chanh Giã Tay", "Tạp Hóa Út Hiền"];
const DISTRICTS = ["Q.1, TP.HCM", "Q.3, TP.HCM", "Q.Bình Thạnh, TP.HCM", "Q.Cầu Giấy, Hà Nội", "Q.Hải Châu, Đà Nẵng", "TP.Thủ Đức, TP.HCM"];

function sales(r: () => number, now: Date, perDay: number, days: number, endDaysAgo = 0): Transaction[] {
  const out: Transaction[] = [];
  for (let d = endDaysAgo; d < days; d++) for (let i = 0; i < perDay; i++)
    out.push({ at: new Date(now.getTime() - d * DAY - Math.floor(r() * 10) * 3600000).toISOString(), amount: Math.round((20 + r() * 380) / 5) * 5000, status: "success" });
  return out.slice(0, 60);
}

function base(id: string, storeName: string, ownerName: string, i: number): MerchantProfile {
  return {
    id, storeName, ownerName, phone: `0999${String(100000 + i * 7919).slice(-6)}`, idLast4: String(1000 + ((i * 37) % 9000)),
    district: DISTRICTS[i % DISTRICTS.length], purchaseChannel: "sale", appOpenDays30: 5,
    selfServe: { success180: 0, fail180: 0, foVisits180: 0 },
    device: { soundboxOnline: true, offlineSinceDays: 0, simExpiresInDays: 120, batteryPct: 85 },
    lifecycle: { purchasedAt: "2026-05-01T00:00:00Z", deliveredAt: "2026-05-01T12:00:00Z", mappedAt: "2026-05-02T00:00:00Z", firstTxnAt: "2026-05-02T08:00:00Z" },
    transactions: [], sentimentHistory: "neutral", flags: { doNotCall: false, holdout: false, suspectedFraud: false }, callLog: [],
  };
}

// v13 master data: the archetype of the care group gives each merchant today (generate.test checks they agree)
function who(m: MerchantProfile) { const [district, province] = m.district.split(", "); return { ...m, province, district, address: m.district, industry: "SERVICE", birthYear: m.ownerBirthYear, doNotCall: m.flags.doNotCall }; }

export function generateMerchants(now: Date): MerchantProfile[] {
  const r = rng(20261129);
  const iso = (d: number) => new Date(now.getTime() - d * DAY).toISOString();
  const heroes: MerchantProfile[] = [
    { ...base("M-H00001", "Cơm Tấm Cô Ba", "Nguyễn Thị Ba", 1), selfServe: { success180: 1, fail180: 1, foVisits180: 0 },
      device: { soundboxOnline: false, offlineSinceDays: 2, simExpiresInDays: 40, batteryPct: 60 },
      transactions: [{ at: iso(0.1), amount: 200000, status: "success" }, ...sales(r, now, 6, 20, 1)] },
    { ...base("M-H00002", "Tạp Hóa Minh Anh", "Trần Minh Anh", 2), purchaseChannel: "in_app", appOpenDays30: 22,
      selfServe: { success180: 3, fail180: 0, foVisits180: 0 }, sentimentHistory: "positive", lastProactiveTouchAt: iso(20),
      // the 200k sale (now-10min) must be the newest: drop random sales at/after it (rng order unchanged)
      transactions: [{ at: iso(10 / 1440), amount: 200000, status: "success" }, ...sales(r, now, 10, 30).filter(t => t.at < iso(10 / 1440))] },
    { ...base("M-H00003", "Trà Sữa Mây", "Lê Thị Mây", 3), appOpenDays30: 1, selfServe: { success180: 0, fail180: 2, foVisits180: 1 },
      sentimentHistory: "negative", lastProactiveTouchAt: iso(9), ownerBirthYear: 1958,
      device: { soundboxOnline: true, offlineSinceDays: 0, simExpiresInDays: 5, batteryPct: 30 }, transactions: sales(r, now, 8, 30) },
  ];
  const rest: MerchantProfile[] = NAMES.map((name, k) => {
    const i = k + 4; const m = base(`M-${String(i).padStart(6, "0")}`, name, `Chủ ${name.split(" ").at(-1)}`, i);
    const kind = k % 8; // phân bố theo nhóm churn report: loa có vấn đề, mới chưa lên, thưa, đều, giảm dần, rủi ro
    if (kind === 0) Object.assign(m, { device: { ...m.device, soundboxOnline: false, offlineSinceDays: 1 + Math.floor(r() * 6) }, transactions: sales(r, now, 4, 14, 0) });
    if (kind === 1) Object.assign(m, { lifecycle: { purchasedAt: iso(3 + Math.floor(r() * 4)), deliveredAt: iso(2) }, transactions: [] });
    if (kind === 2) Object.assign(m, { purchaseChannel: "in_app", appOpenDays30: 12 + Math.floor(r() * 15), selfServe: { success180: 2 + Math.floor(r() * 3), fail180: 0, foVisits180: 0 }, sentimentHistory: "positive", transactions: sales(r, now, 8, 30) });
    if (kind === 3) Object.assign(m, { selfServe: { success180: 1, fail180: 1, foVisits180: 0 }, transactions: sales(r, now, 6, 30), lastProactiveTouchAt: iso(35) });
    if (kind === 4) Object.assign(m, { transactions: [...sales(r, now, 1, 7), ...sales(r, now, 6, 30, 8)] });
    if (kind === 5) Object.assign(m, { selfServe: { success180: 0, fail180: 3, foVisits180: Math.floor(r() * 2) }, appOpenDays30: 1, sentimentHistory: "negative", transactions: sales(r, now, 3, 30) });
    if (kind === 6) Object.assign(m, { flags: { ...m.flags, holdout: true }, transactions: sales(r, now, 5, 30) });
    if (kind === 7) Object.assign(m, { flags: { ...m.flags, suspectedFraud: k % 16 === 7, doNotCall: k % 16 !== 7 }, transactions: sales(r, now, 2, 30) });
    return { ...m, master: masterFor(kind === 2 ? "A" : kind === 5 ? "C" : "B", who(m)) };
  });
  heroes.forEach((h, i) => { h.master = masterFor((["B", "A", "C"] as const)[i], who(h), HERO_PATCH[h.id]); });
  return [...heroes, ...rest].map(m => ({ ...m, segment: segment(m, now) }));
}
