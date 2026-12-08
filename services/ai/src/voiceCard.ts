import type { ConfidenceLevel, Group, MasterKey, MerchantProfile, SignalCode, TouchTrigger, UrgencyCode } from "@mca/shared";

/** The label sets the starting voice, on every call (C too: MoMo calls C proactively, the call is how the label is learnt or confirmed). */
export const VOICE_LEVELS = ["A", "B nghiêng A", "B nghiêng C", "C"] as const;
export type VoiceLevel = (typeof VOICE_LEVELS)[number];
/** One voice level. `rate`: TTS speed — A is the standard rate, B ≈ 10% slower, C ≈ 20% slower. */
export interface VoiceSpec { role: string; operator: string; rate: number; speech: string; perTurn: string; channel: string; duration: string }
export const VOICE: Record<VoiceLevel, VoiceSpec> = {
  A: { role: "báo tin, chỉ đường tắt", operator: "merchant tự làm sau cuộc gọi", rate: 1.05, speech: "tốc độ chuẩn", perTurn: "cả đường đi trong 1–2 câu",
    channel: "đường dẫn, tin nhắn trong app", duration: "dưới 90 giây" },
  "B nghiêng A": { role: "cầm tay chỉ việc, cho đi tắt", operator: "merchant làm trong cuộc gọi", rate: 0.95, speech: "chậm hơn A khoảng 10%", perTurn: "tối đa 2 bước đơn giản",
    channel: "đường dẫn hoặc hình", duration: "2–4 phút" },
  "B nghiêng C": { role: "cầm tay chỉ việc từng bước", operator: "merchant làm trong cuộc gọi; kẹt lần 2 thì em làm thay từ xa", rate: 0.95, speech: "chậm hơn A khoảng 10%, nhắc lại bước trước",
    perTurn: "đúng 1 bước", channel: "hình, video ngắn trong tin nhắn app", duration: "3–5 phút" },
  C: { role: "trấn an, nhận việc, bàn giao", operator: "em làm thay từ xa, hoặc bộ phận chăm sóc khách hàng, nhân viên đến quán", rate: 0.85, speech: "chậm hơn A khoảng 20%, câu 10–12 từ",
    perTurn: "0–1 việc tay đơn giản", channel: "không gửi đường dẫn; xác nhận bằng lời", duration: "ngắn; 1 lần thất bại thì dừng hướng dẫn" },
};
/** Every TTS speed a call can use (the voice levels, plus the low-tech cap), for warming the opening line. */
export const TTS_RATES: readonly number[] = [...new Set(Object.values(VOICE).map(v => v.rate))];

/** "Nên hỏi thêm": the natural question per signal. H10 (self-ability sentence) and K6 (steps done) are listened for / counted in the call, never asked. */
export const ASK_QUESTION: Partial<Record<SignalCode, string>> = {
  K3: "Lúc nhận loa, anh/chị tự gắn vào cửa hàng hay có người làm giúm ạ?",
  H12: "Ở quán mình ai hay cầm điện thoại mở app MoMo ạ?",
  H1: "Khi đổi WiFi, anh/chị tự cài lại cho loa được không ạ?",
  K2: "Lần trước mạng loa hết hạn, anh/chị tự gia hạn hay nhờ người ạ?",
  H5: "Anh/chị có hay tự rút tiền về ngân hàng trong app không ạ?",
  H9: "Tài khoản hộ kinh doanh anh/chị tự liên kết hay có người làm giúm ạ?",
};
/** Cao asks nothing, Trung bình at most 1 question early in the call, Thấp both signals. */
const ASK_CAP: Record<ConfidenceLevel, number> = { Cao: 0, "Trung bình": 1, "Thấp": 2 };
/** Rule "Không có dữ liệu nào → hỏi K3 và H12 trước", used when the profile has no label at all. */
const NO_DATA_ASK: SignalCode[] = ["K3", "H12"];
/** A supporting fact the merchant did alone may be recalled as a memory ("như lần trước anh tự gia hạn…"); never the label, never a profile or negative fact. */
const MEMORY: Partial<Record<SignalCode, string>> = {
  K1: "lần trước loa gặp lỗi, anh/chị tự xử lý được", K2: "lần trước anh/chị tự gia hạn mạng cho loa trước hạn", K3: "lúc nhận loa, anh/chị tự gắn loa vào cửa hàng",
  H1: "anh/chị từng tự chỉnh WiFi cho loa", H5: "anh/chị quen tự thao tác tiền trong app MoMo", H9: "anh/chị tự liên kết tài khoản hộ kinh doanh",
};
/** Speaker / SIM issues of a store with its own label use that label (wallet, account, money issues use the MID label). */
const SPEAKER_TRIGGERS: readonly string[] = ["soundbox_offline_while_selling", "sim_expiring", "battery_low", "map_reminder"];

/** How Mai talks to this merchant. Built once from the profile frozen at call start; never carries age, score, probabilities or label reasons.
 * - `voiceLevel`: the starting voice. `labelVoiceLevel`: the label's own voice when confidence "Thấp" made the start safer (reached after 2 steps done alone).
 * - `byIssue`: present when the call's store has its own label: the voice for speaker / SIM issues vs wallet / money issues.
 * - `askNext`: the only extra questions allowed in the call, already capped by confidence and dropped when the merchant is upset, busy or on an incident call.
 * - `memory`: things the merchant did alone, to recall naturally. `takeResponsibility`: a hard rule C1–C3 applies (stuck many times) → open by taking responsibility. */
export interface VoiceCard {
  voiceLevel: VoiceLevel; labelVoiceLevel?: VoiceLevel; confidence: ConfidenceLevel; byIssue?: { "loa, SIM": VoiceLevel; "ví, tiền về": VoiceLevel };
  askNext: string[]; memory: string[]; takeResponsibility?: true;
  region: "Bắc" | "Trung" | "Nam"; stage: "GĐ1" | "GĐ2" | "GĐ3" | "GĐ4";
  safeReason: string; repeatIssue7d: boolean; peakNow: boolean; overlays: string[];
  speakerModel?: string; serialLast4?: string; lastFo?: string; ttsRate: number;
}

// satisfies: a new TouchTrigger without a merchant-safe reason fails tsc instead of reaching the prompt raw
const SAFE_REASON: Record<string, string> = {
  incident: "báo về sự cố hệ thống MoMo đang khắc phục", recovery: "báo sự cố hệ thống MoMo đã được khắc phục và hỏi thăm quán",
  soundbox_offline_while_selling: "loa báo tiền đang không có mạng nên chưa báo tiền được", sim_expiring: "mạng của loa sắp hết hạn",
  battery_low: "pin của loa đang yếu", txn_drop: "hỏi thăm việc buôn bán và loa báo tiền ở quán", welcome: "chào mừng anh/chị dùng loa MoMo",
  map_reminder: "hỗ trợ gắn loa vào cửa hàng", first_txn_check: "hỗ trợ nhận giao dịch đầu tiên qua loa",
  first_txn_followup: "hỏi thăm sau giao dịch đầu tiên", nurturing: "hỏi thăm định kỳ", scheduled: "gọi lại theo lịch hẹn",
  win_back: "hỏi thăm quán mình còn dùng loa MoMo không và MoMo hỗ trợ thêm được gì", // prompt "Giữ chân" script (churned merchant)
} satisfies Record<TouchTrigger | "scheduled", string>;
/** An urgent call opens with its lead signal (CallPurpose.urgent.code); a code not listed here speaks its URGENT_TRIGGER's reason above. */
export const URGENT_REASON: Partial<Record<UrgencyCode, string>> = {
  M1: "dạo này giao dịch qua MoMo của quán giảm, em gọi hỏi thăm vì sao để hỗ trợ quán", S2: "hỏi lại việc quán nhờ MoMo hỗ trợ lần trước, vì việc đó chưa xong",
};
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
  .replace(/([oOuU])(a|e|y)([̣̀́̉̃])/g, (_, f: string, g: string, t: string) => f + t + g)
  .normalize("NFC");
const GD1_TRIGGERS = ["welcome", "map_reminder", "first_txn_check", "first_txn_followup"];
const LATEST_APP = [4, 5]; // 4.5.2
const FNB_PEAK = "10:30–13:00, 17:00–20:00"; // the static rule before master data
const HIGH_REVENUE = 700_000_000; // per year (monthly × 12). shortcut: fixed threshold ≈ top third of the v13 file; use a percentile on real data
const DAY = 86_400_000;
const UPSET = "đang bực hoặc đã gọi nhiều lần";

const vnMinutes = (d: Date) => ((d.getUTCHours() + 7) % 24) * 60 + d.getUTCMinutes();
/** "HH:MM–HH:MM, HH:MM–HH:MM" (en dash or hyphen). */
function inRanges(ranges: string, minutes: number): boolean {
  return [...ranges.matchAll(/(\d{1,2}):(\d{2})\s*[–-]\s*(\d{1,2}):(\d{2})/g)]
    .some(([, h1, m1, h2, m2]) => minutes >= +h1! * 60 + +m1! && minutes < +h2! * 60 + +m2!);
}
const minorsBehind = (v: string) => { const [maj = 0, min = 0] = v.split(".").map(Number); return (LATEST_APP[0]! - maj) * 100 + LATEST_APP[1]! - min; };

/** The label's own voice: B splits by lean; a B without a lean takes the safer side. */
export const labelVoice = (group: Group, lean?: "A" | "C"): VoiceLevel => (group === "B" ? (lean === "A" ? "B nghiêng A" : "B nghiêng C") : group);
/** Pace by confidence: "Thấp" starts at B with the lean-C pacing whatever the label; "Cao" and "Trung bình" keep the label's voice. */
export const startVoice = (group: Group, lean: "A" | "C" | undefined, confidence: ConfidenceLevel): VoiceLevel => (confidence === "Thấp" ? "B nghiêng C" : labelVoice(group, lean));

/** `urgent`: the lead signal of an urgent call (CallPurpose.urgent.code): the reason it opens with. */
export function voiceCard(m: MerchantProfile, direction: "outbound" | "inbound", trigger: string, now: Date, urgent?: UrgencyCode): VoiceCard {
  // shortcut: first store; per-store voice when calls carry a store code
  const raw = (k: MasterKey) => m.master?.stores[0]?.data[k] ?? m.master?.profile[k];
  const str = (k: MasterKey) => { const v = raw(k); return typeof v === "string" ? v : undefined; };
  const num = (k: MasterKey) => { const v = raw(k); return typeof v === "number" ? v : undefined; };

  const s = m.segment;
  const noSpeaker = !m.lifecycle.deliveredAt; // REGISTERED stage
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
  const lowTech = !!str("phoneModel")?.includes("đời cũ") || (!!app && /^\d+\.\d+/.test(app) && minorsBehind(app) >= 3)
    || (num("abandonedFlows") ?? 0) >= 5 || (pushOpens !== undefined && pushOpens >= 2 && deepLinks !== undefined && deepLinks / pushOpens < 0.3);
  const helper = (v?: string) => v === "Người nhà" || v === "Nhân viên";
  const overlays = ([
    [lowTech, "ít quen công nghệ"],
    [(num("monthsOnMoMo") ?? Infinity) < 12, "ví mới"],
    [stage === "GĐ1", noSpeaker ? "chưa có loa" : "mới mua loa"],
    [helper(str("operator")) || helper(str("callReceiver")), "người nhà/nhân viên hay nghe máy"],
    [(num("storeCount") ?? 0) >= 2 || str("businessType") === "Doanh nghiệp", "nhiều cửa hàng"],
    [m.sentimentHistory === "negative" || repeatIssue7d, UPSET],
    [peakNow, "giờ cao điểm"],
    [(num("monthlyRevenue") ?? 0) * 12 >= HIGH_REVENUE, "doanh thu cao"],
  ] as const).filter(([on]) => on).map(([, tag]) => tag as string);

  // no data at all (no label, or no evidence and no Care-lead override) = B lean C, the safe voice, asking the two default signals
  const noData = !s || (s.E === 0 && !m.groupOverride);
  const midConf: ConfidenceLevel = noData ? "Thấp" : s.confidence.level;
  const midVoice = noData ? "B nghiêng C" : startVoice(s.group, s.lean, midConf);
  // the call's store has its own label (shortcut: the first store, as above)
  const store = s?.stores.find(x => x.code === m.master?.stores[0]?.code);
  const storeVoice = store && startVoice(store.group, store.lean, store.confidence.level);
  const byStore = !!store && SPEAKER_TRIGGERS.includes(trigger);
  const voiceLevel = byStore ? storeVoice! : midVoice, confidence = byStore ? store.confidence.level : midConf;
  const ownVoice = noData ? midVoice : byStore ? labelVoice(store.group, store.lean) : labelVoice(s.group, s.lean);

  // questions only while the label is not "Cao"; never when the merchant is upset, likely busy selling, or the call is about a mass incident
  // (an open incident the merchant has not been told about makes any outbound call start as an incident notice; an inbound call then is likely about it)
  const quiet = overlays.includes(UPSET) || peakNow || trigger === "incident" || (!!m.openIncident && (direction === "inbound" || !m.openIncident.notified));
  // the model leaves these blank without a penalty, so they can be "ask next" although there is nothing to ask: no speaker / not mapped yet, the operator already known
  // (H12 only scores "Người nhà"), no SIM or no renewal due yet, no HKD link
  const known = (k: MasterKey) => !!str(k) && str(k) !== "Chưa phát sinh";
  const unfit = (k: SignalCode) => ((k === "K3" || k === "H1") && (noSpeaker || !m.lifecycle.mappedAt)) || (k === "H12" && (known("operator") || known("callReceiver")))
    || (k === "K2" && ["Không dùng SIM", "Chưa đến hạn", "Chưa có loa"].includes(str("simRenewal") ?? "")) || (k === "H9" && str("businessLink") === "Chưa liên kết");
  const asked = noData ? NO_DATA_ASK : (s.askNext ?? []).map(a => a.code);
  const askNext = quiet ? [] : asked.filter(k => ASK_QUESTION[k] && !unfit(k)).slice(0, ASK_CAP[midConf]).map(k => ASK_QUESTION[k]!); // the MID label's blank signals, capped by its confidence
  const memory = [...new Set((s?.top ?? []).filter(t => t.s > 0 && MEMORY[t.code]).map(t => MEMORY[t.code]!))];
  const hard = (!!s && /^C[123]$/.test(s.rule)) || (byStore && store.why.startsWith("Luật cứng"));

  const serial = str("serial"), model = str("model");
  return {
    voiceLevel, ...(ownVoice !== voiceLevel && { labelVoiceLevel: ownVoice }), confidence,
    ...(store && storeVoice !== midVoice && { byIssue: { "loa, SIM": storeVoice!, "ví, tiền về": midVoice } }),
    askNext, memory, ...(hard && { takeResponsibility: true as const }),
    region, stage, safeReason: (urgent && URGENT_REASON[urgent]) || safeReason(trigger, noSpeaker), repeatIssue7d, peakNow, overlays,
    ...(model ? { speakerModel: model } : {}), ...(serial ? { serialLast4: serial.slice(-4) } : {}),
    ...((num("foGuideVisits") ?? 0) >= 1 ? { lastFo: "Lần trước có bạn nhân viên MoMo đến quán hỗ trợ" } : {}),
    // shortcut: the TTS speed is set once per call from the starting voice; a mid-call voice shift changes the wording, not the speed
    ttsRate: lowTech ? Math.min(VOICE[voiceLevel].rate, 0.95) : VOICE[voiceLevel].rate,
  };
}
