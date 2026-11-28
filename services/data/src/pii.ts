import type { CallView, EnrichResult, MerchantProfile } from "@mca/shared";

// Public-API PII rules: the shared access code is not an identity, so verify_caller's secret (CCCD last 4) never leaves the server and phones leave masked.
const DIGIT: Record<string, string> = { không: "0", linh: "0", một: "1", mốt: "1", hai: "2", ba: "3", bốn: "4", tư: "4", năm: "5", lăm: "5", sáu: "6", bảy: "7", bẩy: "7", tám: "8", chín: "9" };
const COMPOUND = new Set(["mười", "mươi", "trăm", "nghìn", "ngàn", "lẻ"]); // a group with one of these is a number read as a value ("bảy mươi tư" = 74)
// 10 digits from 0, or 84/+84 + 9 digits, spaced by space, dot or hyphen ("0909-123-456", "+84 909 123 456"); 8-digit seed phones "09xxxxxx"
const PHONE = /(?<![\w.+-])(?:(?:\+?84[ .-]?|0)\d(?:[ .-]?\d){8}|09(?:[ .-]?\d){6})(?![.-]?\d|\w)/g;
const isPhone = (d: string) => (d.length === 10 && d[0] === "0") || (d.length === 11 && d.startsWith("84")) || (d.length === 8 && d.startsWith("09"));
const maskPhone = (p: string) => `09xx xxx ${p.replace(/\D/g, "").slice(-3)}`;
/** One comma-separated group of a spoken number: digit by digit ("một không bảy bốn" → 1074), or as a value when it has mười/mươi/trăm/nghìn/lẻ ("một nghìn không trăm bảy mươi tư" → 1074). */
function groupDigits(ws: string[]): string {
  if (!ws.some(w => COMPOUND.has(w))) return ws.map(w => (/^\d+$/.test(w) ? w : DIGIT[w])).join("");
  let total = 0, cur = 0, last = 0;
  for (const w of ws) {
    if (w === "mười") { cur += 10; last = 0; }
    else if (w === "mươi") { cur += last * 9; last = 0; } // "bảy mươi" = 7 → 70
    else if (w === "trăm") { cur += last * 99; last = 0; }
    else if (w === "nghìn" || w === "ngàn") { total += (cur || 1) * 1000; cur = 0; last = 0; }
    else if (w !== "lẻ" && w !== "linh") { last = /^\d+$/.test(w) ? Number(w) : Number(DIGIT[w]); cur += last; }
  }
  return String(total + cur);
}

const DW = "(?:không|một|mốt|hai|ba|bốn|tư|năm|lăm|sáu|bảy|bẩy|tám|chín)";
// review-security §6.3: an OTP (4–8 digits, numerals or words, right after the word OTP / mã xác nhận) and a bank account number (8+ digits or 6+ digit words after "tài khoản" / STK, or any 12+ digit run)
const OTP = new RegExp(`(otp|mã (?:xác nhận|xác thực|kích hoạt))([^.?!\\n]{0,25}?)((?:\\d[ -]?){3,7}\\d(?![\\d.,]?\\d)|(?:${DW}[\\s,]+){3,7}${DW}(?![\\p{L}]))`, "giu");
const ACCOUNT = new RegExp(`(tài khoản|\\bstk\\b|số tk\\b)([^.?!\\n]{0,40}?)((?<![\\d.,])\\d(?:[ -]?\\d){7,}(?![\\d.,]\\d)|(?:${DW}[\\s,]+){5,}${DW}(?![\\p{L}]))`, "giu");
const maskAccount = (n: string) => `••••${n.replace(/\D/g, "").slice(-3)}`;
/** Masks OTP codes and bank account numbers in any stored or shown text; amounts ("200.000", "2 triệu") and phones (redact) are left alone. */
export function maskSecrets(text: string): string {
  return text.replace(OTP, (_, k: string, gap: string) => `${k}${gap}••••••`)
    .replace(ACCOUNT, (_, k: string, gap: string, n: string) => `${k}${gap}${/\d/.test(n) ? maskAccount(n) : "••••"}`)
    .replace(/(?<![\d.,])\d{12,}(?![\d.,]?\d)/g, maskAccount);
}

/** review 29/11: maskSecrets on every string inside an AI tool's input (a ticket summary or dossier can repeat an OTP / account number). */
export const maskSecretsDeep = (v: unknown): unknown => typeof v === "string" ? maskSecrets(v) : Array.isArray(v) ? v.map(maskSecretsDeep)
  : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, maskSecretsDeep(x)])) : v;

/** Masks OTP codes and account numbers (maskSecrets), full phone numbers (numerals, or read out as words) and any run of numerals / Vietnamese number words (any punctuation between; commas split groups) that contains `last4`. */
export function redact(text: string, last4: string | undefined): string {
  text = maskSecrets(text).replace(PHONE, maskPhone);
  const runs: { start: number; end: number; groups: string[][] }[] = [];
  let cur: (typeof runs)[number] | undefined;
  for (const m of text.matchAll(/\d+|[\p{L}\p{M}]+/gu)) {
    const w = m[0].normalize("NFC").toLowerCase(), end = m.index + m[0].length;
    if (!/^\d+$/.test(w) && DIGIT[w] === undefined && !COMPOUND.has(w)) { cur = undefined; continue; }
    if (!cur) runs.push(cur = { start: m.index, end, groups: [[w]] });
    else { if (/[,;]/.test(text.slice(cur.end, m.index))) cur.groups.push([w]); else cur.groups.at(-1)!.push(w); cur.end = end; }
  }
  return runs.map(r => ({ ...r, digits: r.groups.map(groupDigits).join("") })).filter(r => (last4 && r.digits.includes(last4)) || isPhone(r.digits))
    .reduceRight((t, r) => t.slice(0, r.start) + (last4 && r.digits.includes(last4) ? "••••" : maskPhone(r.digits)) + t.slice(r.end), text);
}

const MARKUP = /<\/?[a-z][\w:-]*(?=[\s>/]|$)/i; // a leaked tool-call fragment ("…</summary> <parameter name=…")
const NAMES: [RegExp, string][] = [[/\bAgent Voice\b/g, "Cuộc gọi AI"], [/\bAgent Action\b/g, "AI thao tác hệ thống"], [/\bAgent Insight\b/g, "Cập nhật hồ sơ"], [/\b[Aa]gent\b/g, "AI"]];
/** QC 28/11: stored summaries/dossiers are plain text: model markup cut, digit runs the merchant read out for CCCD checks masked (wrong tries too), "Agent …" → business names, then `redact`. */
export function clean(text: string, last4: string | undefined): string {
  const at = text.search(MARKUP);
  if (at >= 0) text = text.slice(0, at).trim() || text.replace(/<[^>]*>?/g, " ").trim();
  text = text.replace(/(cccd|căn cước|xác thực|xác minh|số cuối)([^.;|\n"\]]{0,80})/giu, (_, k: string, rest: string) => k + rest.replace(/(?<![\d.,])\d{3,}(?![.,]?\d)/g, "••••"));
  for (const [re, name] of NAMES) text = text.replace(re, name);
  return redact(text, last4);
}

export const redactEnrich = <E extends Pick<EnrichResult, "summary" | "actionTaken">>(e: E, last4: string | undefined): E => ({ ...e, summary: clean(e.summary, last4), actionTaken: clean(e.actionTaken, last4) });

/** A call as the public API shows it: no spoken secret or phone in the lines, no verify_caller answer (it IS the secret when verified). */
export function publicCall(v: CallView, last4: string | undefined): CallView {
  return { ...v, transcript: v.transcript.map(l => ({ ...l, text: redact(l.text, last4) })),
    actions: v.actions.map(a => (a.tool === "verify_caller" ? { ...a, input: undefined } : { ...a, input: maskSecretsDeep(a.input) })), // undefined: dropped from the JSON, like replayed actions
    ...(v.enrich && { enrich: redactEnrich(v.enrich, last4) }), ...(v.finished && { finished: { ...v.finished, enrich: redactEnrich(v.finished.enrich, last4) } }) };
}

/** QC B2 search: a full phone in any spacing ("0900 000 801", "+84 900000801") → its digits from 0; anything shorter than 9 digits is not a phone query. Matching happens on the server, results stay masked. */
export function phoneQuery(q: string): ((phone: string) => boolean) | undefined {
  const d = q.replace(/\D/g, "").replace(/^84(?=\d{9}$)/, "0");
  return d.length >= 9 && /^[\d\s.+()-]+$/.test(q.trim()) ? phone => phone.replace(/\D/g, "").endsWith(d) : undefined;
}

/** Merchant 360's profile: no idLast4; phone (also in master data) masked; wallet id cut to its last 4 like the master-data page. */
export function publicProfile({ idLast4: _, ...p }: MerchantProfile, phoneMasked: string): Omit<MerchantProfile, "idLast4"> {
  const md = p.master, wallet = md?.profile.walletId;
  return { ...p, phone: phoneMasked,
    ...(md && { master: { ...md, profile: { ...md.profile, ...(md.profile.phone !== undefined && { phone: phoneMasked }), ...(typeof wallet === "string" && { walletId: "••••" + wallet.slice(-4) }) } } }) };
}
