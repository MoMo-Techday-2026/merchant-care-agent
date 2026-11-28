import { CONFIG, type RuleConfig } from "./config.js";
import type { Handoff } from "./types.js";

export function normalizeVi(s: string): string {
  return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/\s+/g, " ").trim();
}

/** QC B7: one natural Vietnamese duration for speech and ticket text (90 → "1 tiếng rưỡi", never "1.5 giờ"). Whole days above 48 hours. */
export function durationVi(min: number): string {
  if (min < 60) return `${min} phút`;
  if (min > 2880 && min % 1440 === 0) return `${min / 1440} ngày`;
  const h = Math.floor(min / 60), m = min % 60;
  return m === 0 ? `${h} giờ` : m === 30 ? `${h} tiếng rưỡi` : `${h} giờ ${m} phút`;
}

export function isExplicitDoNotCall(text: string): boolean {
  return /\b(?:dung|khoi|khong can|khong muon) (?:duoc |bi )?goi(?: lai)?(?: (?:cho )?(?:toi|chi|anh|em))? (?:nua|dau)\b|\blan sau dung goi(?= (?:em|nha|nhe|a)\b|[.,!?]|$)/.test(normalizeVi(text));
}

const SPOKEN_DIGITS: Readonly<Record<string, number>> = { mot: 1, hai: 2, ba: 3, bon: 4, nam: 5, sau: 6, bay: 7, tam: 8, chin: 9 };

function amountNumber(raw: string, scaled: boolean): number {
  if (!/^\d/.test(raw)) return SPOKEN_DIGITS[raw] ?? NaN;
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(raw)) return Number(raw.replace(/[.,]/g, ""));
  if (scaled || /^\d+$/.test(raw)) return Number(raw.replace(",", "."));
  return NaN;
}

/** Explicit VND amounts in payment context. Ambiguous amounts remain with the conversation. */
export function reportedPaymentAmount(text: string): number | undefined {
  const normalized = normalizeVi(text);
  if (!/\b(tien|giao dich|thanh toan|chuyen|tru|doi soat|khoan)\b/.test(normalized)) return;
  const number = "(\\d+(?:[.,]\\d+)*|mot|hai|ba|bon|nam|sau|bay|tam|chin)";
  const amounts = normalized.matchAll(new RegExp(`\\b${number}\\s*(trieu|nghin|ngan|k|dong|vnd|d)\\b(?:\\s+${number}\\s*(nghin|ngan|k)\\b)?`, "g"));
  const values = new Set<number>();
  for (const [, first, unit, fraction] of amounts) {
    const scaled = unit === "trieu" || unit === "nghin" || unit === "ngan" || unit === "k";
    const multiplier = unit === "trieu" ? 1_000_000 : scaled ? 1_000 : 1;
    const total = amountNumber(first!, scaled) * multiplier + (unit === "trieu" && fraction ? amountNumber(fraction, true) * 1_000 : 0);
    if (Number.isSafeInteger(total) && total > 0) values.add(total);
  }
  return values.size === 1 ? values.values().next().value : undefined;
}

const DIGIT_WORD = "(?:mot|hai|ba|bon|nam|sau|bay|tam|chin|khong)";
// review 29/11: a question is read from its last word ("không/hông/hả/à/chưa/gì" + "em/ạ/vậy…"), with or without "?" (speech-to-text drops it)
const PARTICLES = String.raw`(?: (?:em|a|vay|the|chi|anh|nhi|ta|ha)){0,2}\s*(?:[?.!]|$)`;
const ASKED = String.raw`(?![^.?!]*\b(?:khong|ko|hong|ha|chua|gi)${PARTICLES})`; // "có cần đọc OTP không em" is a question, not a scam in progress
const OTP_SHARED = String.raw`\b(?:(?:ma )?otp (?:la(?! gi)|vua (?:nhan|gui|toi)|cua (?:chi|anh|em|toi|minh|co|chu))\b${ASKED}|otp\b[^.?!]{0,30}(?:\d{4,8}|${DIGIT_WORD}(?: ${DIGIT_WORD}){3,})|(?:doc|gui|dua|xin|doi) (?:cai |cho \w+ )?(?:ma |so )?otp\b${ASKED}|(?:nguoi|ai do|ho|no|ben kia)(?: \w+){0,3} (?:hoi|xin|doi) (?:ma |cai ma )?otp\b${ASKED})`;
// 8+ digits (spaces or hyphens allowed, never "10.000.000"-style amounts) or 6+ digit words: an account or phone number, not a sum
const ACCOUNT_NO = String.raw`(?:(?!\d{1,3}(?:[.,]\d{3})+(?!\d))\d(?:[ -]?\d){7,}|${DIGIT_WORD}(?: ${DIGIT_WORD}){5,})`;
const TO_ACCOUNT = String.raw`\b(?:chuyen|hoan|tra|gui)\b[^.?!]{0,60}\b(?:(?:so )?tai khoan|stk|so tk)\b[^.?!]{0,40}${ACCOUNT_NO}|\b(?:chuyen|hoan)\b[^.?!]{0,40}\b(?:vao|qua|ve|sang) so ${ACCOUNT_NO}`;
// "không tới năm giây là loa báo" is speed, not lost money; "có khi nào tiền không về không em" is a what-if question for the AI
const NOT_ARRIVED = new RegExp(String.raw`\b(?:(?:chua|khong) (?:thay|nhan duoc) (?:tien|khoan)|chua nhan (?:tien|khoan)|(?:tien|khoan|chuyen)\b[^.?!]{0,50}\b(?:chua|khong) (?:thay |nhan )?(?:ve|vo|(?:toi|den)(?! (?:\d|${DIGIT_WORD}|muoi|vai|may|nua|giay|phut|tieng|gio)))\b(?! chua\b))(?![^.?!]*\b(?:khong|ko|hong)${PARTICLES})`);

// Tiến 28/11: fraud and lost money are urgent tickets (short SLA, top of the queue); every other escalation is normal.
const RULES: { to: Handoff["to"]; reason: string; re: RegExp; urgent?: true }[] = [
  { to: "RISK", reason: "Nghi gian lận", urgent: true, re: /\b((?<!\bphai )lua dao(?! (khong|ko|hong|ha)\b)|dan de (ma )?qr|qr (bi )?dan de|ma qr la|bi hack|gian lan)\b/ },
  // review-security §6.2/§6.4: an OTP being read or asked for, or money to send to an account number the caller names, is a scam pattern: risk team before the amount rule (a question about OTP stays with the AI)
  { to: "RISK", reason: "Nghi lừa đảo: mã OTP / chuyển tiền vào tài khoản khác", urgent: true, re: new RegExp(`${OTP_SHARED}|${TO_ACCOUNT}`) },
  { to: "CS_PAYMENT", reason: "Mất tiền / tranh chấp / lỗi rút tiền", urgent: true, re: /(?<!\b(muon|so|lo|nho|neu|lieu|ngai) )\b(bi mat tien|mat tien (roi|oan)|tien (cua \w+ )?bi mat|mat (het|sach) tien|tranh chap|rut tien( ve [a-z ]{1,25}?)? (bi )?loi|loi rut tien|rut (tien )?khong duoc|khong rut (tien )?duoc)\b(?! (gi )?(khong|ko|hong|ha)\b(?! ro\b))/ }, // never on cost/what-if questions ("có mất tiền không", "lỡ bị mất tiền thì sao"); "cô" folds to "co", so no "co" lookbehind
  // Tiến 29/11 (quyết định 4): the merchant says a payment has not arrived → CS thanh toán at any amount, normal priority; "tiền về chưa em?" stays with the AI
  { to: "CS_PAYMENT", reason: "Tiền chưa về", re: NOT_ARRIVED },
  { to: "CS", reason: "Lỗi xác thực tài khoản", re: /\b((ekyc|e kyc|xac thuc( tai khoan| danh tinh| can cuoc)?) (bi )?(loi|khong duoc|that bai)|loi (xac thuc|ekyc))\b/ },
  { to: "RETENTION", reason: "Merchant muốn rời", re: /\b(khong (muon )?dung (loa|momo)( momo)? nua|huy (loa|dich vu)|tra (lai )?loa|bo momo|(chuyen|doi) (sang|qua) (dung )?loa (cua |ben )?(ngan hang|khac)|dung loa (cua |ben )?ngan hang)\b/ },
  { to: "CS", reason: "Khiếu nại", re: /\b(khieu nai|kien (momo|cong ty)|bao cong an|len bao|boc phot)\b/ },
  { to: "CS", reason: "Merchant xin gặp người", re: /\b(gap (nhan vien|nguoi that|nguoi ho tro|tong dai)|noi chuyen voi (nguoi that|nhan vien)|tong dai vien|ai do goi lai|chuyen (cho |sang )?(nguoi|nhan vien|tong dai))\b/ },
];

/** Every match is a ticket for `to` and the call ends (Tiến 28/11: no live transfer). */
export function checkEscalation(i: { text: string; misunderstandCount: number; amount?: number }, cfg: RuleConfig = CONFIG): Handoff | null {
  // a final "à" asks, a final "ạ" is politeness: both fold to "a", so the question one is kept as "hà"
  const t = normalizeVi(i.text.normalize("NFC").replace(/(^|\s)à(?=\s*(?:[?.!]|$))/gimu, "$1hà")), over = i.amount !== undefined && i.amount > cfg.amountHandoffThreshold;
  // an amount over the threshold beats the generic CS reasons ("tôi khiếu nại vì bị trừ 2 triệu" → CS_PAYMENT)
  for (const r of RULES) if (r.re.test(t) && !(over && r.to === "CS")) return { to: r.to, reason: r.reason, priority: r.urgent ? "urgent" : "normal" };
  if (over) return { to: "CS_PAYMENT", reason: "Số tiền vượt ngưỡng", priority: "normal" };
  if (i.misunderstandCount >= 2) return { to: "CS", reason: "Trợ lý AI không hiểu ý merchant 2 lần liên tiếp", priority: "normal" };
  return null;
}
