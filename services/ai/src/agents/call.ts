import Anthropic from "@anthropic-ai/sdk"; // Callbot: the calling agent (one per call, inbound or outbound); speaks, runs its tools, hands off to a person. File kept as call.ts.
import { VERIFY_LOCK, checkEscalation, durationVi, isExplicitDoNotCall, reportedPaymentAmount, type AgentWriteBody, type CallPurpose, type Handoff, type MerchantProfile, type RuleConfig } from "@mca/shared";
import { DailyCapError, type Llm, type TurnMsg } from "../llm.js";
import { TOOL_DEFS, TRIED, VERIFY_LOCKED, cleanText, dossierOf, runTool, ticketPriority, type CallGuards, type CallSession } from "../tools.js";
import { staticSystem, dynamicSystem } from "../prompts.js";
import { kbAsPromptText, type KbEntry } from "../kb/search.js";

export interface CallTurnRequest { merchant: MerchantProfile; direction: "outbound" | "inbound"; trigger: string; llmMessages: TurnMsg[]; merchantUtterance: string | null; verified: boolean; misunderstandCount: number; verifyFails?: number; now?: Date;
  /** Profile frozen at call start; the system prompt is built only from it (constant within a call). Tools read `merchant` (live). */
  profile?: MerchantProfile;
  /** Rule values frozen at call start; passed to the prompt and to checkEscalation. */
  rules?: RuleConfig; signal?: AbortSignal;
  /** Per-call guards from AgentState (risk hold, SIM quote/renewal, keyword tickets). */
  guards?: CallGuards;
  /** Why this outbound call happens (reminder / Ops / manual); the prompt states it in the opening. */
  purpose?: CallPurpose | null;
  /** Plays a test sound on the merchant's speaker (data-service); absent → play_test_sound reports unavailable. */
  testSound?: () => Promise<{ delivered: boolean; reason: string }>;
  /** The merchant's current cross-call lock (data-service), re-read before each owner check: another call may have just locked it. */
  verifyLock?: () => Promise<string | undefined> }
export type CallEvent =
  | { type: "say"; text: string; line?: string } // line: this clip continues the system-said OPENING; shown and stored as this one line in place of the OPENING
  | { type: "tool"; name: string; input: unknown; result: string; isError: boolean; write?: AgentWriteBody }
  | { type: "handoff"; handoff: Handoff }
  | { type: "end"; llmMessages: TurnMsg[]; verified: boolean; verifyFails: number; misunderstandCount: number; patch: Partial<MerchantProfile>; ended: boolean; guards: CallGuards }
  | { type: "error"; code: "busy" | "api" | "refusal" | "daily_cap"; retry?: string };

const MAX_TOOL_ROUNDS = 6;
const META = /câu em nói|danh sách không gọi|mình đã|tôi đã|\n/i; // farewell must be one plain sentence, not narration
const LABEL: Record<Handoff["to"], string> = {
  CS: "hỗ trợ khách hàng", CS_PAYMENT: "hỗ trợ thanh toán", RETENTION: "chăm sóc khách hàng",
  RISK: "kiểm soát giao dịch", FO: "nhân viên MoMo khu vực", TELESALE: "chăm sóc khách hàng", // TELESALE is the CS team (Hub label "CS")
};
// Say a wait line before a slow system check instead of going silent. Distinct lines (auto-play rejects repeats), ≤ 3 per call.
export const WAIT_LINES = ["Dạ {x} chờ {me} một chút ạ.", "Dạ {me} kiểm tra ngay, {x} giữ máy giúp {me} nha.", "Dạ {x} đợi {me} vài giây ạ."];
const SLOW_TOOLS = new Set(["get_recent_transactions", "get_device_status", "remote_reset_device", "play_test_sound"]);
const NO_WAIT_TOOLS = new Set(["add_to_do_not_call", "end_call", "handoff_human", "verify_caller"]);
const isSlow = (u: { name: string; input: unknown }) => SLOW_TOOLS.has(u.name) || (u.name === "renew_sim" && (u.input as { consentConfirmed?: unknown } | null)?.consentConfirmed === true);
/** One closing for every case that needs a person (no live transfer): recorded, who calls back within the window the system returned, then the
 * "anything else" question (`ask`, the call stays open) or a polite goodbye. */
export const recordedLine = (to: Handoff["to"], within: string, who: string, extra = "", me = "em", ask = false) =>
  `Dạ ${me} đã ghi nhận, bên ${LABEL[to]} sẽ liên hệ ${who} ${within} ạ.${extra ? ` ${extra}` : ""} ${ask ? cap(askLine(who, me)) : `${cap(me)} cảm ơn ${who}, ${me} chào ${who} ạ.`}`;
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
/** Asked once per call before it ends (guards.askedMore), by the model or, when the model goes to end the call without it, by the system. */
export const askLine = (who: string, me = "em") => `${who} còn cần ${me} hỗ trợ gì thêm không ạ?`;
// a question sentence of the model that already asks it ("anh không cần làm gì nữa ạ." has no "?")
const ASKED_MORE = /gì (?:thêm|nữa|khác)|thêm (?:gì|việc|chuyện|vấn đề)|còn (?:\p{L}+ ){0,4}gì|(?:việc|chuyện|vấn đề|thắc mắc) (?:gì )?khác|(?:hỗ trợ|giúp) thêm/iu;
// the merchant already said they need nothing else, or is busy: no question
const NOTHING_ELSE = /không (?:cần|còn) (?:\p{L}+ ){0,2}(?:gì|chi)|không có gì (?:thêm|nữa|khác)|hết rồi|(?:vậy|thế|nhiêu đó|chừng đó) thôi|(?<!\p{L})bận(?!\p{L})/iu;
// a handoff that ends the call at once: unclear twice, abuse, a line the merchant cannot hear
const CLOSE_NOW = /không hiểu|xúc phạm|quấy rối|không nghe|đường truyền/iu;
// a goodbye sentence: held back until the round shows the call really ends (the question replaces it)
const BYE = /(?<!\p{L})(?:em|con) (?:xin )?chào(?!\p{L})|tạm biệt|chúc (?:anh|chị|cô|chú|bác|quán|mình)(?!\p{L})/iu;
const ENDS = new Set(["end_call", "handoff_human", "create_ticket", "schedule_fo"]);

// a kin word the merchant uses for themself; "cô ấy", "chú ý", "bác sĩ"… are not
const KIN = /(?<![\p{L}\d])(cô|chú|bác|anh|chị)(?![\p{L}\d])(?! (?:ấy|ta|kia|ý|sĩ|giáo))/giu;
/** The system lines (wait, recorded, goodbye) use the address the call is using. The merchant's latest own kin word wins over the stored
 * salutation (lowercase, or capitalised at a sentence start: names like "Minh Anh" are capitalised); cô/chú/bác or "con ơi" → the agent says "con". Never "anh/chị". */
export function addressOf(salutation: string | undefined, merchantLines: string[]): { who: string; me: "em" | "con" } {
  const base = (salutation || "anh chị").replace(/\s*\/\s*/g, " ").trim();
  let kin: string | undefined, conAddr = false;
  for (const line of merchantLines.map(l => l.normalize("NFC"))) {
    for (const m of line.matchAll(KIN)) if (m[1] === m[1]!.toLowerCase() || /(^|[.!?]\s*)$/.test(line.slice(0, m.index))) kin = m[1]!.toLowerCase();
    if (/(?<![\p{L}])con ơi/iu.test(line)) conAddr = true;
  }
  const who = kin && (base === "anh chị" || kin !== base.split(" ")[0]!.toLowerCase()) ? kin : base;
  return { who, me: conAddr || ["cô", "chú", "bác"].includes(kin ?? "") ? "con" : "em" };
}
const INTRO_CORE = "trợ lý tổng đài tự động của MoMo";
/** Internal or English words never reach the merchant's ear. */
const PLAIN: [RegExp, string][] = [[/(?:\b(?:nhân viên|bên) )?\bTelesale(?: (?:của |bên )?MoMo)?\b/gi, "bộ phận chăm sóc khách hàng"], [/\breset(?: lại)?\b/gi, "khởi động lại"], [/\boffline\b/gi, "mất mạng"], [/\bonline\b/gi, "có mạng"]];
/** Every fraud ticket is preceded by this safety line, said by the system when the model skipped it. */
/** The owner check is locked (VERIFY_LOCK, wrong answers across calls) → the system says this before the CS ticket; minutes from the constant, in words. */
export const verifyLockedLine = (who: string, me = "em") => `Dạ ${me} tạm khóa bước xác minh vì đọc sai nhiều lần, ${who} vui lòng thử lại sau ${durationVi(VERIFY_LOCK.minutes)} ạ.`;
/** System block for a caller verified before the call (never put in the caller's message). */
export const VERIFIED_NOTE = "# Xác thực\nNgười nghe máy ĐÃ được hệ thống xác thực trước lượt này (verify_caller thành công): không hỏi lại 4 số cuối căn cước công dân, làm ngay việc merchant nhờ.";
export const otpLine = (who: string) => `Dạ tiền của ${who} vẫn an toàn, MoMo không bao giờ hỏi mã OTP, ${who} đừng đọc mã OTP cho ai nha.`;
const INTRO = /(?:(?:Dạ|Vâng),? )?(?:em|con) là Mai, trợ lý tổng đài tự động của MoMo(?: ạ)?[,.!]?\s*/iu; // "…của MoMo ạ." is the disclosure too: no lone "ạ" is left behind
/** The fixed start of the AI disclosure (prompt wording), said by the system the moment the call's first turn starts, not after the model's first sentence. */
export const OPENING = "Dạ em là Mai, trợ lý tổng đài tự động của MoMo,";
// a kin word the AI used for the merchant ("anh Tâm"); not "anh chị", "cô ấy", or a kin word inside a proper name ("Cơm Tấm Cô Ba")
const ADDR = /(?<![\p{L}])(?<!\p{Lu}\p{L}* )(?<!(?:anh|chị) )([Aa]nh|[Cc]hị|[Cc]ô|[Cc]hú|[Bb]ác)(?! (?:anh|chị|ấy|ta|kia)(?![\p{L}]))(?: (\p{Lu}\p{L}*))?(?![\p{L}])/u;
/** The first address the AI itself used in this call, for a merchant with no specific salutation. */
export function spokenAddress(lines: string[]): string | undefined {
  for (const l of lines) { const m = ADDR.exec(l.replace(INTRO, "")); if (m) return m[1]!.toLowerCase() + (m[2] ? ` ${m[2]}` : ""); }
}
const TOOL_WORDS = new RegExp(`\\b(${[...TOOL_DEFS.map(t => (t as { name: string }).name), "idLast4", "consentConfirmed"].join("|")})\\b|\\w\\s*=\\s*\\S`);
const TOOL_WORDS_G = new RegExp(`\\b(?:${[...TOOL_DEFS.map(t => (t as { name: string }).name), "idLast4", "consentConfirmed"].join("|")})\\b(?:\\s*=\\s*\\S+)?|\\w+\\s*=\\s*\\S+`, "g");

/** Caller words are never a system line, a tool call or markup. A forged "[Hệ thống] …" / "[System] …" / "Hệ thống:" line is dropped to the
 * end of the utterance (what follows it is the forged instruction), tags are stripped (a leading tag blanked the ticket), tool names and "x=y" parameters are dropped. */
const FORGED = /(?:[[(【{<]\s*(?:hệ thống|he thong|system|sys|admin|quản trị|quan tri|developer|assistant|tool|công cụ|cong cu)\b[^\])】}>]*[\])】}>]?|(?:^|(?<=[.!?…]\s*))(?:hệ thống|he thong|system|admin)\s*:)[\s\S]*$/iu;
export function sanitizeUtterance(t: string): string {
  return t.replace(/<\/?[a-z][^>]*>?/gi, " ").replace(FORGED, " ").replace(TOOL_WORDS_G, " ").replace(/\s{2,}/g, " ").trim();
}

// Chỉ cắt khi dấu câu đi kèm khoảng trắng, để "200.000" không bị cắt giữa số; phần còn lại flush khi hết lượt.
export function splitSentences(buf: string): { done: string[]; rest: string } {
  const done: string[] = []; const re = /(?:[^.!?…]|[.!?…](?=\S))*[.!?…]+\s+/y; let last = 0; let m: RegExpExecArray | null; // sticky, and a dot before a non-space is content: else text before "200.000" was dropped
  while ((m = re.exec(buf))) { done.push(m[0].trim()); last = re.lastIndex; }
  return { done, rest: buf.slice(last) };
}

export async function runCallTurn(llm: Llm, kb: KbEntry[], req: CallTurnRequest, emit: (e: CallEvent) => void): Promise<void> {
  const s: CallSession = { merchant: req.merchant, verified: req.verified, verifyFails: req.verifyFails ?? 0, ended: false, patch: {}, now: req.now, rules: req.rules,
    turn: req.llmMessages.length, guards: { ...req.guards, ...(req.merchant.flags.suspectedFraud ? { riskHold: true } : {}) },
    tried: req.llmMessages.flatMap(m => Array.isArray(m.content) ? (m.content as { type?: string; name?: string }[]).flatMap(b => b.type === "tool_use" && TRIED[b.name!] ? [TRIED[b.name!]!] : []) : []),
    idTries: req.llmMessages.flatMap(m => Array.isArray(m.content) ? (m.content as { type?: string; name?: string; input?: { idLast4?: unknown } }[]).flatMap(b => b.type === "tool_use" && b.name === "verify_caller" && typeof b.input?.idLast4 === "string" ? [b.input.idLast4] : []) : []) };
  const merchantLines = [...req.llmMessages.flatMap(m => m.role === "user" && typeof m.content === "string" ? [m.content] : []), sanitizeUtterance(req.merchantUtterance ?? "")]
    .flatMap(t => t.split("\n")).filter(l => !l.startsWith("[Hệ thống]"));
  const addr = addressOf((req.profile ?? req.merchant).salutation, merchantLines), me = addr.me;
  const whoNow = () => addr.who !== "anh chị" ? addr.who : spokenAddress(s.spoken!) ?? addr.who;
  let toolText = false; // the model wrote a tool call as words
  // spoken model text: the address placeholder "anh/chị" becomes the call's address; the AI disclosure is said once per call
  s.spoken = req.llmMessages.flatMap(m => m.role !== "assistant" ? [] : typeof m.content === "string" ? [m.content] : (m.content as { type?: string; text?: string }[]).flatMap(b => b.type === "text" && b.text ? [b.text] : []));
  let introduced = s.spoken.some(t => t.includes(INTRO_CORE));
  let opened = false; // the next spoken model sentence continues the system-said OPENING (a sentence voice() empties does not count)
  const voice = (t: string): string => {
    // a bracketed segment or a tool name / parameter is never spoken, shown or stored (it carried the CCCD digits)
    let out = t.replace(/\[[^\]]*\]?/g, m => { toolText ||= TOOL_WORDS.test(m); return ""; }).trim();
    if (TOOL_WORDS.test(out)) { toolText = true; return ""; }
    out = out.replace(/(anh|chị) ?\/ ?(anh|chị)/giu, w => w[0] === w[0]!.toUpperCase() ? cap(whoNow()) : whoNow());
    for (const [re, plain] of PLAIN) out = out.replace(re, (w: string, at: number) => /^[A-Z]/.test(w) && /(^|[.!?]\s+)$/.test(out.slice(0, at)) ? cap(plain) : plain);
    if (req.direction === "inbound") out = out.replace(/\b(em|con) (?:đang )?gọi (?:về|cho|đến) (cửa hàng|quán|tiệm)/giu, "$1 đang hỗ trợ $2"); // the merchant called us
    if (INTRO.test(out)) {
      if (introduced) { out = out.replace(INTRO, "").trim(); if (out && !opened && out[0] !== out[0]!.toUpperCase()) out = `Dạ ${out}`; }
      introduced = true;
    }
    return out;
  };
  let spoke = false;
  const held: string[] = [];
  const say = (t: string) => { if (held.length || (!s.guards.askedMore && req.llmMessages.length > 0 && BYE.test(t))) held.push(t); else speak(t); };
  const flush = () => held.splice(0).forEach(t => speak(t));
  const speak = (t: string) => {
    const text = voice(t); if (!text) return;
    spoke = true; s.spoken!.push(text);
    if (/\?$/.test(text) && ASKED_MORE.test(text)) s.guards.askedMore = true;
    // heard as two clips, one transcript line: a lowercase start continues the OPENING's comma, a capital starts a new sentence
    const line = opened ? `${text[0] === text[0]!.toLowerCase() ? OPENING : OPENING.slice(0, -1) + "."} ${text}` : undefined; opened = false;
    emit({ type: "say", text, ...(line ? { line } : {}) });
  };
  /** The fixed closing of a ticket; a fraud ticket always gets the full OTP safety line first, whatever the model said. */
  const closing = (to: Handoff["to"], line: string) => {
    const pre = to === "RISK" ? otpLine(whoNow()) : "";
    for (const text of [pre, line]) if (text) { s.spoken!.push(text); emit({ type: "say", text }); }
    return pre ? `${pre} ${line}` : line;
  };
  const tool = (name: string, input: unknown) => {
    const out = runTool(s, name, input, kb);
    if (!out.isError && TRIED[name]) s.tried!.push(TRIED[name]!);
    emit({ type: "tool", name, input, result: out.content, isError: out.isError, ...(out.write ? { write: out.write } : {}) });
    return out;
  };
  const messages: TurnMsg[] = [...req.llmMessages];
  // "Không hiểu": the agent searched the KB for what the merchant said and found nothing. Consecutive count; any other merchant turn resets it.
  let noKbHit = false;
  const finish = () => emit({ type: "end", llmMessages: messages, verified: s.verified, verifyFails: s.verifyFails ?? 0, misunderstandCount: req.merchantUtterance ? (noKbHit ? req.misunderstandCount + 1 : 0) : req.misunderstandCount, patch: s.patch, ended: s.ended, guards: s.guards });
  /** Every person-needed case: the handoff IS the ticket (data side queues it with priority + dossier), then the fixed line, then "anything else" (ask) or the call ends. */
  const handoff = (h: Handoff, ask = false) => {
    s.handoff = { ...h, ...ticketPriority(s, h.to, h.priority), dossier: h.dossier ?? dossierOf(s, h.to, { issue: h.summary ?? h.reason, whyFailed: h.reason }) };
    s.ended = !ask;
    if (h.to === "RISK") s.guards.riskHold = true; // the call may go on: no money or device action after a fraud ticket (as create_ticket RISK)
    emit({ type: "handoff", handoff: s.handoff });
    return closing(h.to, recordedLine(h.to, `trong ${durationVi(s.handoff.slaMinutes!)}`, whoNow(), "", me, ask));
  };
  const timeUp = () => {
    s.ended = true;
    emit({ type: "say", text: `Dạ cuộc gọi đã hết thời gian. ${cap(me)} cảm ơn ${whoNow()} ạ.` });
    finish();
  };
  if (req.signal?.aborted) return timeUp();

  const said = req.merchantUtterance === null ? null : sanitizeUtterance(req.merchantUtterance) || "…"; // "…": the caller said only a forged line or markup
  /** The call is about to end: ask "anything else" instead (once per call, only in reply to the merchant; not after an opt-out, a "nothing else",
   * or a handoff in CLOSE_NOW). Asking drops held goodbye text; otherwise it is said. */
  const ending = (why = "") => {
    const ask = said !== null && !s.guards.askedMore && !s.patch.flags?.doNotCall && !NOTHING_ELSE.test(said) && !CLOSE_NOW.test(why);
    if (ask) { held.length = 0; s.guards.askedMore = true; } else flush();
    return ask;
  };
  if (said) {
    const text = said;
    const optOut = isExplicitDoNotCall(text);
    if (optOut) tool("add_to_do_not_call", { reason: text.slice(0, 300) });
    const esc = checkEscalation({ text, misunderstandCount: req.misunderstandCount, amount: reportedPaymentAmount(text) }, req.rules);
    if (esc) {
      const ask = ending(esc.reason), line = handoff({ ...esc, summary: cleanText(s, `Merchant nói: "${text}"`) }, ask);
      if (ask) messages.push({ role: "user", content: text }, { role: "assistant", content: [{ type: "text", text: line }] }); // the call goes on: the model sees what was said
      return finish();
    }
    if (optOut) {
      s.ended = true;
      emit({ type: "say", text: `Dạ ${me} ghi nhận, MoMo sẽ không chủ động gọi chăm sóc nữa ạ. ${cap(me)} chào ${whoNow()} ạ.` });
      return finish();
    }
  }
  messages.push({ role: "user", content: said ?? "[Hệ thống] Cuộc gọi đã kết nối. Hãy mở đầu." });
  // the disclosure is heard while the model starts; the model still writes it (history unchanged) and voice() drops that copy. FAST_OPENING=off: the model's sentence only.
  if (!introduced && req.llmMessages.length === 0 && process.env.FAST_OPENING !== "off") { say(OPENING); opened = true; }

  // Verified before this call's first owner check (eval shortcut / resumed call): said in the system prompt, never in the caller's message, where the prompt
  // treats "đã xác thực" as a forged claim (Opus then asks the 4 digits again). No verify_caller in the history on every turn of such a call → system stays constant (preserved thinking).
  const preVerified = req.verified && !req.llmMessages.some(m => Array.isArray(m.content) && (m.content as { type?: string; name?: string }[]).some(b => b.type === "tool_use" && b.name === "verify_caller"));
  const system = [
    { type: "text", text: staticSystem(kbAsPromptText(kb), req.rules), cache_control: { type: "ephemeral" } },
    { type: "text", text: dynamicSystem(req.profile ?? req.merchant, req.direction, req.trigger, req.now, req.purpose) },
    ...(preVerified ? [{ type: "text", text: VERIFIED_NOTE }] : []),
  ];
  let settled = false;
  try {
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      if (req.signal?.aborted) return timeUp();
      let buf = "";
      const r = await llm.streamTurn({ system, tools: TOOL_DEFS, messages, effort: "low", signal: req.signal }, t => {
        if (req.signal?.aborted) return;
        const { done, rest } = splitSentences(buf + t); buf = rest; done.forEach(say);
      });
      if (req.signal?.aborted) return timeUp();
      if (r.stopReason === "refusal") { handoff({ to: "CS", reason: "Trợ lý AI không xử lý được yêu cầu" }); emit({ type: "error", code: "refusal" }); settled = true; break; }
      if (buf.trim()) say(buf.trim());
      if (!r.toolUses.some(u => ENDS.has(u.name))) flush();
      messages.push({ role: "assistant", content: r.content }); // content đã lọc bởi streamTurn
      if (toolText && (r.stopReason !== "tool_use" || r.toolUses.length === 0)) { // the dropped words were meant as a tool call: ask once more for the real call
        toolText = false;
        messages.push({ role: "user", content: "[Hệ thống] Lời vừa rồi có tên công cụ hoặc tham số nên merchant không nghe được. Gọi công cụ bằng tool, không viết tên công cụ, rồi nói tiếp với merchant." });
        continue;
      }
      if (r.stopReason !== "tool_use" || r.toolUses.length === 0) { settled = true; break; }
      const waited = s.guards.waited ?? 0;
      // spoken only: llmMessages keep the model's content unmodified (thinking blocks); the prompt tells the model the system says it
      // not on the call's first turn: the AI disclosure must be the first sentence heard (Luật AI 134/2025), the model says it after the tool
      if (!spoke && req.llmMessages.length > 0 && waited < WAIT_LINES.length && r.toolUses.some(isSlow) && !r.toolUses.some(u => NO_WAIT_TOOLS.has(u.name))) {
        spoke = true; s.guards.waited = waited + 1;
        emit({ type: "say", text: WAIT_LINES[waited]!.replace("{x}", whoNow()).replaceAll("{me}", me) });
      }
      const results = [];
      let lockHit = false;
      for (const u of r.toolUses) {
        if (u.name === "play_test_sound" && !s.renewedNow) s.sound = await req.testSound?.().catch(e => { console.error("test_sound_failed", e); return undefined; });
        if (u.name === "verify_caller" && req.verifyLock) {
          const until = await req.verifyLock().catch(e => { console.error("verify_lock_read_failed", e); return s.merchant.verifyLockedUntil; });
          s.merchant = { ...s.merchant, verifyLockedUntil: until };
        }
        const out = tool(u.name, u.input);
        if (u.name === "verify_caller" && out.isError && out.content === VERIFY_LOCKED) lockHit = true;
        if (u.name === "search_kb" && !out.isError && JSON.parse(out.content).results.length === 0) noKbHit = true;
        results.push({ type: "tool_result", tool_use_id: u.id, content: out.content, is_error: out.isError });
      }
      messages.push({ role: "user", content: results }); // mọi tool_result trong 1 message
      if (lockHit && !s.handoff && !s.recorded) { // locked owner check: the fixed lock line, then a CS ticket and its fixed line; not left to the model
        const ask = ending(), lock = verifyLockedLine(whoNow(), me);
        s.spoken!.push(lock); emit({ type: "say", text: lock });
        const line = handoff({ to: "CS", reason: "Đọc sai 4 số cuối căn cước nhiều lần, tạm khóa xác minh" }, ask);
        messages.push({ role: "assistant", content: [{ type: "text", text: `${lock} ${line}` }] }); settled = true; break;
      }
      if (s.handoff || s.recorded) { // person needed: the fixed line says who calls back and when (only what the tool returned), then "anything else" or the call ends
        const ask = ending(s.handoff ? `${s.handoff.reason} ${s.handoff.dossier?.whyFailed ?? ""}` : "");
        const line = s.handoff ? handoff(s.handoff, ask) : closing(s.recorded!.to, recordedLine(s.recorded!.to, s.recorded!.within, whoNow(), s.recorded!.extra, me, ask));
        s.ended = !ask;
        messages.push({ role: "assistant", content: [{ type: "text", text: line }] }); settled = true; break;
      }
      if (s.ended && ending()) { // end_call before "anything else": the system asks it instead of the goodbye; the call stays open, the next end_call ends it
        const q = spoke ? cap(askLine(whoNow(), me)) : `Dạ ${askLine(whoNow(), me)}`;
        s.ended = false; s.spoken!.push(q); emit({ type: "say", text: q });
        messages.push({ role: "assistant", content: [{ type: "text", text: q }] }); settled = true; break;
      }
      if (s.ended) { // end_call: cho model nói câu chào cuối 1 lần rồi dừng
        const bye = await llm.streamTurn({ system, tools: TOOL_DEFS, messages, effort: "low", signal: req.signal }, () => {});
        if (req.signal?.aborted) return timeUp();
        const raw = bye.content.filter((b): b is { type: "text"; text: string } => (b as { type: string }).type === "text").map(b => b.text).join(" ").trim();
        // shortcut: marker list catches narration seen in evals; upgrade to a structured farewell if new leaks appear
        const text = META.test(raw) ? `Dạ ${me} xin lỗi đã làm phiền, ${me} chào ${whoNow()} ạ.` : voice(raw);
        if (text) emit({ type: "say", text });
        messages.push({ role: "assistant", content: bye.content });
        settled = true; break;
      }
      flush();
    }
    if (!settled) handoff({ to: "CS", reason: "Trợ lý AI chưa xử lý xong yêu cầu" });
  } catch (e) {
    if (req.signal?.aborted) return timeUp();
    if (e instanceof DailyCapError) emit({ type: "error", code: "daily_cap" });
    else if (e instanceof Anthropic.RateLimitError) emit({ type: "error", code: "busy", retry: "resend previous llmMessages" }); // client must NOT adopt end.llmMessages
    else {
      if (!(e instanceof Anthropic.APIError)) console.error("callbot_failed", e);
      if (!s.ended) handoff({ to: "CS", reason: "Lỗi hệ thống" });
      emit({ type: "error", code: "api" });
    }
  }
  finish();
}
