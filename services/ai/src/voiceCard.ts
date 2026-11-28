import type { MasterKey, MerchantProfile, TouchTrigger } from "@mca/shared";

export type LabelLevel = "A" | "B+" | "B" | "B-" | "B- an toàn" | "C";
/** How Mai talks to this merchant (guideline §4–§11). Built once from the profile frozen at call start (R31); never carries age, score or label reasons. */
export interface VoiceCard {
  labelLevel: LabelLevel; provisional: boolean; region: "Bắc" | "Trung" | "Nam"; stage: "GĐ1" | "GĐ2" | "GĐ3" | "GĐ4";
  safeReason: string; repeatIssue7d: boolean; peakNow: boolean; overlays: string[];
  speakerModel?: string; serialLast4?: string; lastFo?: string; ttsRate: number;
}

// satisfies: a new TouchTrigger without a merchant-safe reason fails tsc instead of reaching the prompt raw
const SAFE_REASON: Record<string, string> = {
  incident: "báo về sự cố hệ thống MoMo đang khắc phục", recovery: "hỏi lại sau sự cố hôm trước",
  soundbox_offline_while_selling: "loa báo tiền đang không có mạng nên chưa báo tiền được", sim_expiring: "mạng của loa sắp hết hạn",
  battery_low: "pin của loa đang yếu", txn_drop: "hỏi thăm việc buôn bán và loa báo tiền ở quán", welcome: "chào mừng anh/chị dùng loa MoMo",
  map_reminder: "hỗ trợ gắn loa vào cửa hàng", first_txn_check: "hỗ trợ nhận giao dịch đầu tiên qua loa",
  first_txn_followup: "hỏi thăm sau giao dịch đầu tiên", nurturing: "hỏi thăm định kỳ", scheduled: "gọi lại theo lịch hẹn",
  win_back: "hỏi thăm quán mình còn dùng loa MoMo không và MoMo hỗ trợ thêm được gì", // prompt "Giữ chân" script (churned merchant)
} satisfies Record<TouchTrigger | "scheduled", string>;
/** REGISTERED (no speaker yet): welcome + how to get a speaker instead of "gắn loa". */
const NO_SPEAKER_REASON: Record<string, string> = {
  welcome: "chào mừng anh/chị đến với MoMo và hướng dẫn đặt loa báo tiền", map_reminder: "hỗ trợ anh/chị đặt loa báo tiền cho cửa hàng",
};
/** Merchant-safe call reason by trigger code; unknown text (eval free text) passes through. */
export function safeReason(trigger: string, noSpeaker = false): string {
  if (noSpeaker && Object.hasOwn(NO_SPEAKER_REASON, trigger)) return NO_SPEAKER_REASON[trigger]!;
  return Object.hasOwn(SAFE_REASON, trigger) ? SAFE_REASON[trigger]! : trigger;
}

const NORTH = ["Hà Nội", "Hải Phòng", "Bắc Ninh", "Quảng Ninh", "Nam Định", "Thái Nguyên", "Hải Dương", "Hưng Yên", "Thái Bình", "Hà Nam", "Ninh Bình", "Vĩnh Phúc", "Bắc Giang",
  "Phú Thọ", "Hòa Bình", "Tuyên Quang", "Hà Giang", "Cao Bằng", "Bắc Kạn", "Lạng Sơn", "Lào Cai", "Yên Bái", "Điện Biên", "Lai Châu", "Sơn La"]; // only Bắc changes the wording (Trung and Nam both say "dạ", "nha")
const CENTRAL = ["Đà Nẵng", "Huế", "Khánh Hòa", "Quảng Nam", "Nghệ An", "Bình Định"];
// Fold NFC + old/new tone placement (hoà/hòa, uỷ/ủy) to the new style so province spellings match the tables above.
const foldTone = (v: string) => v.normalize("NFD")
  .replace(/([oOuU])(a|e|y)([\u0300\u0301\u0309\u0303\u0323])/g, (_, f: string, g: string, t: string) => f + t + g)
  .normalize("NFC");
const GD1_TRIGGERS = ["welcome", "map_reminder", "first_txn_check", "first_txn_followup"];
export const RATE: Record<LabelLevel, number> = { A: 1.05, "B+": 0.95, B: 0.95, "B-": 0.95, "B- an toàn": 0.95, C: 0.85 };
const LATEST_APP = [4, 5]; // 4.5.2
const FNB_PEAK = "10:30–13:00, 17:00–20:00"; // the static rule before master data
const HIGH_REVENUE = 700_000_000; // shortcut: fixed threshold ≈ top third of the v13 file; use a percentile on real data
const DAY = 86_400_000;

const vnMinutes = (d: Date) => ((d.getUTCHours() + 7) % 24) * 60 + d.getUTCMinutes();
/** "HH:MM–HH:MM, HH:MM–HH:MM" (en dash or hyphen). */
function inRanges(ranges: string, minutes: number): boolean {
  return [...ranges.matchAll(/(\d{1,2}):(\d{2})\s*[–-]\s*(\d{1,2}):(\d{2})/g)]
    .some(([, h1, m1, h2, m2]) => minutes >= +h1! * 60 + +m1! && minutes < +h2! * 60 + +m2!);
}
const minorsBehind = (v: string) => { const [maj = 0, min = 0] = v.split(".").map(Number); return (LATEST_APP[0]! - maj) * 100 + LATEST_APP[1]! - min; };

export function voiceCard(m: MerchantProfile, _direction: "outbound" | "inbound", trigger: string, now: Date): VoiceCard {
  // shortcut: first store; per-store voice when calls carry a store code
  const raw = (k: MasterKey) => m.master?.stores[0]?.data[k] ?? m.master?.profile[k];
  const str = (k: MasterKey) => { const v = raw(k); return typeof v === "string" ? v : undefined; };
  const num = (k: MasterKey) => { const v = raw(k); return typeof v === "number" ? v : undefined; };

  const s = m.segment;
  const noSpeaker = !m.lifecycle.deliveredAt; // REGISTERED stage
  const labelLevel: LabelLevel = !s || (s.rule === "DEFAULT" && !s.coverage && !m.groupOverride) ? "B- an toàn" : s.group === "B" ? s.band ?? "B" : s.group;
  const province = m.province ?? str("province") ?? "";
  const prov = foldTone(province);
  const region = NORTH.some(p => prov.includes(foldTone(p))) ? "Bắc" : CENTRAL.some(p => prov.includes(foldTone(p))) ? "Trung" : "Nam";
  const stage = trigger === "incident" ? "GĐ3" : trigger === "recovery" ? "GĐ4"
    : GD1_TRIGGERS.includes(trigger) || !m.lifecycle.mappedAt || !m.lifecycle.firstTxnAt ? "GĐ1" : "GĐ2";

  const recent = m.callLog.filter(c => c.enrich && c.enrich.issue !== "none" && now.getTime() - Date.parse(c.startedAt) <= 7 * DAY).map(c => c.enrich!.issue);
  const repeatIssue7d = (num("repeatCalls7") ?? 0) >= 1 || recent.some((issue, i) => recent.indexOf(issue) !== i);
  const peakHours = str("peakHours") ?? (m.industry === "FNB" ? FNB_PEAK : "");
  const peakNow = inRanges(peakHours, vnMinutes(now));

  const app = str("appVersion"), pushOpens = num("pushOpens"), deepLinks = num("deepLinkCompleted");
  const lowTech = !!str("phoneModel")?.includes("đời cũ") || (!!app && /^\d+\.\d+/.test(app) && minorsBehind(app) >= 3) || !!str("registeredBy")?.includes("hộ")
    || (num("abandonedFlows") ?? 0) >= 5 || (pushOpens !== undefined && pushOpens >= 2 && deepLinks !== undefined && deepLinks / pushOpens < 0.3);
  const helper = (v?: string) => v === "Người nhà" || v === "Nhân viên";
  const overlays = ([
    [lowTech, "ít quen công nghệ"],
    [(num("walletYears") ?? Infinity) < 1, "ví mới"],
    [stage === "GĐ1", noSpeaker ? "chưa có loa" : "mới mua loa"],
    [helper(str("operator")) || helper(str("callReceiver")), "người nhà/nhân viên hay nghe máy"],
    [(num("storeCount") ?? 0) >= 2 || str("businessType") === "Doanh nghiệp", "nhiều cửa hàng"],
    [m.sentimentHistory === "negative" || repeatIssue7d, "đang bực hoặc đã gọi nhiều lần"],
    [peakNow, "giờ cao điểm"],
    [(num("annualRevenue") ?? 0) >= HIGH_REVENUE, "doanh thu cao"],
  ] as const).filter(([on]) => on).map(([, tag]) => tag as string);

  const serial = str("serial"), model = str("model");
  return {
    labelLevel, provisional: !!s?.provisional, region, stage, safeReason: safeReason(trigger, noSpeaker), repeatIssue7d, peakNow, overlays,
    ...(model ? { speakerModel: model } : {}), ...(serial ? { serialLast4: serial.slice(-4) } : {}),
    ...((num("foGuideVisits") ?? 0) >= 1 ? { lastFo: "Lần trước có bạn nhân viên MoMo đến quán hỗ trợ" } : {}),
    ttsRate: lowTech ? Math.min(RATE[labelLevel], 0.95) : RATE[labelLevel],
  };
}
