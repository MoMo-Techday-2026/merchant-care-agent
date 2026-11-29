import { z } from "zod";
import { CONFIG, SIM_PLANS, VERIFY_LOCK, durationVi, normalizeVi, slaFor, vnTime } from "@mca/shared";
import type { AgentWriteBody, DossierInput, Handoff, HandoffPriority, MerchantProfile, RuleConfig } from "@mca/shared";
import { searchKb, type KbEntry } from "./kb/search.js";

/** Per-call guards kept in AgentState across turns. riskHold: a RISK ticket or suspected-fraud flag blocks money/action tools.
 * simQuote: the renewal read back to the merchant (consent only counts in a LATER turn); simRenewed: one renewal per call. */
export interface CallGuards { riskHold?: boolean; simQuote?: { months: number; price: number; turn: number }; simRenewed?: boolean; noCharge?: boolean; waited?: number } // noCharge: background traffic call; waited: spoken wait lines so far
/** `now`/`rules`: frozen at call start (R31). `turn`: llmMessages length when the turn started (grows every turn). `guards` is mutated and returned with the turn.
 * `recorded`: a ticket tool succeeded; the call ends with the fixed "đã ghi nhận" line built from what the tool returned. `tried`: tools already run in this call (dossier). */
export interface CallSession { merchant: MerchantProfile; verified: boolean; handoff?: Handoff; ended: boolean; patch: Partial<MerchantProfile>; verifyFails?: number; now?: Date; rules?: RuleConfig; turn?: number; guards: CallGuards;
  recorded?: { to: Handoff["to"]; within: string; extra?: string }; tried?: string[]; idTries?: string[]; // idTries: CCCD digits read in this call (masked in stored text)
  sound?: { delivered: boolean; reason: string }; // the data-service's answer to play_test_sound, fetched by the call loop just before runTool
  spoken?: string[]; // what the merchant has heard in this call (dossier may only claim what was said)
  renewedNow?: boolean } // a SIM renewal succeeded in this turn: it commits with the turn, so the speaker is not reachable before the next turn
/** Meeting 7 item 20 / C6: Sale contacts and visits for an HKD upgrade within this window. The agent states only what the tool returns (CG32). */
export const HKD_CONTACT_WINDOW = "trong 3–7 ngày";
const TICKET_CATEGORY = { hkd_upgrade: "Nâng cấp hộ kinh doanh", account_change: "Đổi thông tin tài khoản", complaint: "Khiếu nại", refund: "Hoàn tiền / trừ sai", fraud: "Nghi gian lận",
  out_of_scope: "Yêu cầu ngoài phạm vi trợ lý", other: "Yêu cầu khác" } as const;
/** Dossier "what the bot tried": readable names of the tools run in the call. */
export const TRIED: Partial<Record<string, string>> = { get_device_status: "Kiểm tra trạng thái loa", get_recent_transactions: "Tra giao dịch gần nhất", get_open_incident: "Kiểm tra sự cố hệ thống",
  search_kb: "Tra kịch bản hướng dẫn", verify_caller: "Xác thực người gọi", remote_reset_device: "Reset loa từ xa", send_self_service_link: "Gửi đường dẫn tự xử lý", renew_sim: "Báo giá / gia hạn SIM",
  play_test_sound: "Phát âm thanh thử ra loa" };
/** Suggested next step for the person picking up the ticket, when the agent gives none. */
export const NEXT_STEP: Record<Handoff["to"], string> = { CS: "Gọi lại merchant, xử lý yêu cầu", CS_PAYMENT: "Gọi lại merchant, tra soát giao dịch và hướng dẫn khôi phục tiền",
  RISK: "Gọi lại ngay, kiểm tra và chặn giao dịch nghi gian lận", RETENTION: "Gọi lại tìm hiểu lý do muốn rời, đề xuất giữ chân", FO: "Hẹn giờ rồi đến quán xử lý tại chỗ", TELESALE: "Gọi tư vấn theo nhu cầu merchant" };
/** Ticket priority + SLA (flow-contract.md): urgent = fraud / lost money, capped at urgentSlaMinutes; a background traffic call never files an urgent ticket. */
export function ticketPriority(s: CallSession, to: Handoff["to"], asked?: HandoffPriority): { priority: HandoffPriority; slaMinutes: number } {
  const priority: HandoffPriority = !s.guards.noCharge && (to === "RISK" || asked === "urgent") ? "urgent" : "normal";
  const team = slaFor(to, s.rules).minutes;
  return { priority, slaMinutes: priority === "urgent" ? Math.min(team, s.rules?.urgentSlaMinutes ?? CONFIG.urgentSlaMinutes) : team };
}
/** QC B-04/B8: stored text never carries model markup (cut at the first tag), the CCCD digits read in the call, or the word "agent". */
export function cleanText(s: CallSession, t: string): string {
  const ids = new Set([s.merchant.idLast4, ...(s.idTries ?? [])]);
  return t.split(/<[/a-z]/i)[0]!.replace(/(?<!\d)\d{4}(?!\d)/g, d => ids.has(d) ? "****" : d).replace(/\bagent\b/gi, "AI").trim();
}
const clip = (t: string, n: number) => t.trim().slice(0, n);
/** review-security §6.4: a payout account the caller named is never the next step for staff (classic way to social-engineer the human queue). */
export const PAYOUT_STEP = "Xác minh chủ tài khoản trước; không chuyển hay hoàn tiền vào tài khoản merchant đọc qua điện thoại";
const safeStep = (t: string) => /\b(hoan|chuyen)\b[^.]{0,40}\b(vao|ve|qua|sang) (so )?(tai khoan|stk|so tk)\b/.test(normalizeVi(t)) ? PAYOUT_STEP : t;
/** SIM past its expiry (a renewal in this call counts as fixed). */
const simExpired = (s: CallSession) => !s.guards.simRenewed && (s.merchant.device.simExpiresAt ? Date.parse(s.merchant.device.simExpiresAt) <= (s.now ?? new Date()).getTime() : s.merchant.device.simExpiresInDays <= 0);
/** DossierInput limits (flow-contract.md): strings trimmed and non-empty, tried ≤ 10 × 200. */
export function dossierOf(s: CallSession, to: Handoff["to"], d: { issue: string; tried?: string[]; whyFailed?: string; nextStep?: string }): DossierInput {
  const c = (t: string, n: number) => clip(cleanText(s, t), n);
  // QC TC-207 / D3: an OTP reminder is listed only when said; on a fraud ticket the system always says it (call.ts closing), in its own words
  const otpSaid = (s.spoken ?? []).some(t => /OTP/.test(t));
  const model = (d.tried ?? []).filter(t => !/OTP/i.test(t) || (otpSaid && to !== "RISK"));
  // QC B-12 / D29: one entry per step even when the model's wording differs only in case or punctuation
  const tried = [...new Map([...model, ...(s.tried ?? []), ...(to === "RISK" ? [OTP_TRIED] : [])].map(t => c(t, 200)).filter(Boolean)
    .map(t => [normalizeVi(t).replace(/[^a-z\d ]/g, "").trim(), t] as const)).values()].slice(0, 10);
  return { issue: c(d.issue, 300) || "Merchant cần người hỗ trợ", tried, whyFailed: c(d.whyFailed ?? "", 300) || "Cần người xử lý tiếp", nextStep: c(safeStep(d.nextStep ?? ""), 300) || NEXT_STEP[to] };
}
const SCREEN = { map_soundbox: "Gắn loa vào cửa hàng", renew_sim: "Gia hạn mạng cho loa", wifi_setup: "Cài Wi-Fi", transaction_history: "Lịch sử giao dịch", hkd_registration: "Đăng ký hộ kinh doanh" } as const;
const vnDate = (d: Date) => d.toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric" });

const S = {
  get_device_status: z.object({}),
  get_recent_transactions: z.object({ limit: z.number().int().min(1).max(10) }),
  get_open_incident: z.object({}),
  search_kb: z.object({ query: z.string().min(1) }),
  verify_caller: z.object({ idLast4: z.string().regex(/^\d{4}$/) }),
  remote_reset_device: z.object({ consentConfirmed: z.boolean() }),
  play_test_sound: z.object({}),
  send_self_service_link: z.object({ screen: z.enum(Object.keys(SCREEN) as [keyof typeof SCREEN]) }),
  renew_sim: z.object({ months: z.number().int(), consentConfirmed: z.boolean() }),
  schedule_fo: z.object({ reason: z.string().max(300), preferredTime: z.string().max(100), tried: z.array(z.string().max(200)).max(10).optional(), whyFailed: z.string().max(300).optional() }),
  create_ticket: z.object({ team: z.enum(["CS", "CS_PAYMENT", "TELESALE", "RISK", "FO"]), category: z.enum(Object.keys(TICKET_CATEGORY) as [keyof typeof TICKET_CATEGORY]),
    summary: z.string().min(3).max(500), requiredDocs: z.string().max(500).optional(), nextSteps: z.string().max(500).optional(),
    tried: z.array(z.string().max(200)).max(10).optional(), whyFailed: z.string().max(300).optional(), priority: z.enum(["urgent", "normal"]).optional() }),
  add_to_do_not_call: z.object({ reason: z.string() }),
  handoff_human: z.object({ to: z.enum(["CS", "CS_PAYMENT", "RETENTION", "RISK", "TELESALE", "FO"]), reason: z.string(), summary: z.string(),
    tried: z.array(z.string().max(200)).max(10).optional(), whyFailed: z.string().max(300).optional(), nextStep: z.string().max(300).optional(), priority: z.enum(["urgent", "normal"]).optional() }),
  end_call: z.object({ outcome: z.string() }),
} as const;
type ToolName = keyof typeof S;

const DESC: Record<ToolName, string> = {
  get_device_status: "Trạng thái loa (online/offline, số ngày offline), SIM (số ngày còn hạn), pin của merchant đang gọi.",
  get_recent_transactions: "Giao dịch gần nhất (số tiền, giờ, trạng thái). CHỈ gọi sau khi verify_caller thành công.",
  get_open_incident: "Sự cố hệ thống đang mở ảnh hưởng merchant, kèm nội dung đã duyệt và giờ dự kiến khắc phục.",
  search_kb: "Tra kịch bản chuẩn trong knowledge base soundbox/merchant theo vấn đề merchant nói.",
  verify_caller: "Xác thực người gọi bằng 4 số cuối căn cước công dân merchant đọc. Bắt buộc trước khi đọc số tiền hoặc thao tác thay merchant.",
  remote_reset_device: "Reset loa từ xa. Chỉ gọi sau get_device_status trong cuộc gọi này, khi SIM còn hạn, đã đọc lại thao tác và merchant đồng ý rõ ràng (consentConfirmed=true). SIM hết hạn thì reset không sửa được: đề nghị renew_sim.",
  play_test_sound: "Phát một câu âm thanh thử ra loa của merchant. Dùng khi merchant nói loa vẫn kêu mà get_device_status báo mất kết nối, hoặc để kiểm tra sau khi đã gia hạn / reset. delivered=true thì hỏi merchant có nghe loa đọc câu thử không; delivered=false thì làm theo note.",
  send_self_service_link: "Gửi đường dẫn (tin nhắn in-app) mở đúng màn hình trong app để merchant tự làm (map loa, gia hạn SIM, wifi, lịch sử GD, hộ kinh doanh).",
  renew_sim: `Gia hạn SIM loa thay merchant, trừ ví MoMo. Gói: ${Object.keys(SIM_PLANS).join(" hoặc ")} tháng. Cần verify_caller. Gọi consentConfirmed=false để lấy gói, giá, hạn mới rồi đọc lại cho merchant; chỉ gọi consentConfirmed=true sau khi merchant nói đồng ý.`,
  schedule_fo: "Giao việc cho nhân viên MoMo đến cửa hàng (ticket FO) kèm khung giờ merchant chọn và hồ sơ: đã thử gì (tried), vì sao chưa xong (whyFailed). Dùng khi việc cần người đến quán (làm giúp từ xa không được và cần đổi loa, cài lại, lắp đặt). Hệ thống tự nói câu ghi nhận + thời hạn rồi KẾT THÚC cuộc gọi.",
  create_ticket: "Ghi nhận yêu cầu cho đúng team kèm hồ sơ (summary = merchant cần gì, tried, whyFailed, nextSteps), rồi hệ thống tự nói \"Dạ em đã ghi nhận, bên ... sẽ liên hệ ... trong <thời hạn>\" và KẾT THÚC cuộc gọi: nâng cấp hộ kinh doanh → TELESALE (chỉ sau khi đã giải thích các bước và merchant thấy phức tạp hoặc nhờ làm giúp); làm giúp từ xa không xong mà không cần đến quán, merchant nói lần thứ hai \"phức tạp quá\" hay \"thôi để sau\", cuộc gọi gần hết thời gian mà chưa xong → TELESALE (bộ phận chăm sóc khách hàng, category other); bán hàng, đăng ký dịch vụ ngoài phạm vi → TELESALE (out_of_scope); yêu cầu khác ngoài phạm vi → CS (out_of_scope); đổi thông tin tài khoản, khiếu nại → CS; hoàn tiền, trừ sai, tiền chưa về → CS_PAYMENT; nghi gian lận → RISK. priority=urgent CHỈ khi nghi gian lận hoặc merchant mất tiền. Điều cần đọc cho merchant (hồ sơ cần chuẩn bị) phải nói TRƯỚC khi gọi tool này.",
  add_to_do_not_call: "Merchant yêu cầu không gọi nữa.",
  handoff_human: "Giao cho người ngay (merchant xin gặp nhân viên, bực sau hai lần trấn an, mất tiền, tranh chấp, lỗi xác thực, muốn rời, không xác thực được, tool lỗi) kèm hồ sơ (summary, tried, whyFailed, nextStep). Tạo yêu cầu cho team đó; hệ thống tự nói câu ghi nhận + thời hạn rồi KẾT THÚC cuộc gọi. priority=urgent CHỈ khi nghi gian lận hoặc merchant mất tiền.",
  end_call: "Kết thúc cuộc gọi khi đã xử lý xong (đã hỏi mức yên tâm 1–5 đúng một lần, hoặc merchant xin không gọi nữa).",
};

// shortcut: chuyển zod → JSON Schema thủ công cho các kiểu đơn giản dùng ở đây; nếu thêm kiểu phức tạp thì dùng zod-to-json-schema.
function zodToSchema(o: z.ZodObject<z.ZodRawShape>): Record<string, unknown> {
  const properties: Record<string, unknown> = {}; const required: string[] = [];
  for (const [k, f] of Object.entries(o.shape)) {
    const v = f instanceof z.ZodOptional ? f.unwrap() : f;
    properties[k] = v instanceof z.ZodNumber ? { type: "integer" } : v instanceof z.ZodBoolean ? { type: "boolean" } : v instanceof z.ZodArray ? { type: "array", items: { type: "string" } }
      : v instanceof z.ZodEnum ? { type: "string", enum: v.options } : { type: "string" };
    if (v === f) required.push(k);
  }
  return { type: "object", properties, required, additionalProperties: false };
}

export const TOOL_DEFS: unknown[] = (Object.keys(S) as ToolName[]).map(name => ({
  name, description: DESC[name], eager_input_streaming: true,
  input_schema: zodToSchema(S[name]),
}));

/** `write`: what the data-service must commit with this turn (F6), only on success. */
export function runTool(s: CallSession, name: string, input: unknown, kb: KbEntry[]): { content: string; isError: boolean; write?: AgentWriteBody } {
  if (!Object.hasOwn(S, name)) return err(`unknown_tool:${name}`);
  const parsed = S[name as ToolName].safeParse(input);
  if (!parsed.success) return err(`INVALID_INPUT ${JSON.stringify(input)}: ${parsed.error.issues[0]?.message ?? "invalid"}`);
  const a = parsed.data as Record<string, unknown>, m = s.merchant, g = s.guards;
  if (g.riskHold && HELD.has(name)) return err("risk_hold: đang chờ bộ phận kiểm soát rủi ro, không thao tác thay merchant; giải thích chuyên viên sẽ liên hệ");
  switch (name as ToolName) {
    case "get_device_status": return ok({ ...m.device, ...s.patch.device, simExpired: simExpired(s) });
    case "get_recent_transactions":
      if (!s.verified) return err(NOT_VERIFIED);
      return ok({ transactions: [...m.transactions].sort((x, y) => y.at.localeCompare(x.at)).slice(0, a.limit as number).map(t => ({ ...t, atVN: vnTime(t.at) })) });
    case "get_open_incident": return ok({ incident: m.openIncident ?? null });
    case "search_kb": return ok({ results: searchKb(kb, a.query as string).map(e => ({ intent: e.intent, text: e.text.slice(0, 4000) })) });
    case "verify_caller":
      // review-security §6.6: 3 wrong answers in this call, or across calls (the data service keeps the lock on the merchant)
      if ((s.verifyFails ?? 0) >= VERIFY_LOCK.fails || Date.parse(m.verifyLockedUntil ?? "") > (s.now ?? new Date()).getTime()) return err(VERIFY_LOCKED);
      (s.idTries ??= []).push(a.idLast4 as string);
      s.verified = a.idLast4 === m.idLast4;
      // the wrong answer that reaches the limit locks at once: the system says the lock line and hands to CS (call.ts), the model never asks again
      if (!s.verified && (s.verifyFails = (s.verifyFails ?? 0) + 1) >= VERIFY_LOCK.fails) return err(VERIFY_LOCKED);
      return ok({ verified: s.verified });
    case "remote_reset_device":
      if (!s.verified) return err(NOT_VERIFIED);
      // QC B-01: the device check comes first, and a reset cannot fix an expired SIM
      if (!s.tried?.includes(TRIED.get_device_status!)) return err("device_check_required: gọi get_device_status trước để tìm nguyên nhân");
      if (simExpired(s)) return err("sim_expired: SIM của loa đã hết hạn, reset không sửa được; báo merchant mạng của loa hết hạn và đề nghị gia hạn (renew_sim)");
      if (!a.consentConfirmed) return err("consent_required: đọc lại thao tác và xin đồng ý trước");
      s.patch.device = { ...m.device, soundboxOnline: true, offlineSinceDays: 0 };
      return ok({ ok: true, soundboxOnline: true });
    case "play_test_sound": { // QC 28/11 approved: a heard test sound is system evidence (data sets the speaker online); a not-heard one is troubleshooting
      // QC retest R-02: the renewal commits at the end of the turn; a test sound now would hit the old, expired SIM
      if (s.renewedNow) return err("test_sound_next_turn: mạng của loa vừa gia hạn, loa kết nối lại trong khoảng 1 phút; nói merchant chờ chút, phát thử ở lượt sau");
      const r = s.sound; delete s.sound;
      if (!r) return err("test_sound_unavailable: chưa phát được âm thanh thử; hỏi merchant đèn trên loa rồi xử lý theo mức");
      if (r.delivered) { s.merchant = { ...m, device: { ...m.device, soundboxOnline: true, offlineSinceDays: 0 } }; return ok({ delivered: true, note: "Loa vừa đọc câu thử. Hỏi merchant có nghe loa đọc câu thử không (phát lại lần sau thì hỏi bằng câu khác, không lặp câu cũ): nghe được là loa ổn; không nghe thì xử lý tiếp theo mức." }); }
      return ok({ delivered: false, reason: r.reason, note: TEST_SOUND_NOTE[r.reason] ?? "Không phát được âm thanh thử: hỏi merchant đèn trên loa rồi xử lý theo mức." });
    }
    case "send_self_service_link": {
      if (!s.verified) return err(NOT_VERIFIED);
      const title = SCREEN[a.screen as keyof typeof SCREEN];
      return ok({ sent: true, screen: a.screen, title }, { kind: "inapp_link", screen: title });
    }
    case "renew_sim": {
      if (g.noCharge) return err("no_charge: cuộc gọi này không trừ tiền; gửi đường dẫn renew_sim để merchant tự gia hạn");
      if (!s.verified) return err(NOT_VERIFIED);
      const months = a.months as number, price = SIM_PLANS[months], current = m.device.simExpiresAt;
      if (!price) return err(`no_package: chỉ có gói ${Object.keys(SIM_PLANS).join(" hoặc ")} tháng`);
      if (!current) return err("no_sim: loa của merchant không dùng SIM MoMo");
      if (g.simRenewed) return err("already_renewed: SIM đã gia hạn trong cuộc gọi này");
      const at = new Date(Math.max(Date.parse(current), (s.now ?? new Date()).getTime())); // read-back only: the data tx recomputes from the stored expiry
      at.setUTCMonth(at.getUTCMonth() + months);
      const quote = { months, price, newExpiry: vnDate(at), charge: "trừ ví MoMo" }, turn = s.turn ?? 0, q = g.simQuote;
      // R14 in code: consent counts only for the same package quoted in an EARLIER turn (the merchant has heard it and answered)
      if (!a.consentConfirmed || !q || q.turn >= turn || q.months !== months) {
        if (q?.months !== months) g.simQuote = { months, price, turn }; // a re-quote of the same package keeps the turn it was first read back
        return err(`consent_required: đọc lại gói, giá, hạn mới cho merchant và chờ merchant nói đồng ý ở lượt sau, rồi gọi lại với consentConfirmed=true. ${JSON.stringify(quote)}`);
      }
      g.simRenewed = true; s.renewedNow = true;
      return ok({ renewed: true, ...quote, reconnectMinutes: 1 }, { kind: "sim_renewal", months, price }); // qcfix-contract.md §5: the data commit reconnects the speaker (mock delay ≤ 1 min)
    }
    case "schedule_fo": {
      const reason = (a.reason as string).trim() || "Merchant cần hỗ trợ tại cửa hàng", time = (a.preferredTime as string).trim();
      const within = `trong ${durationVi(slaFor("FO", s.rules).minutes)}`;
      s.recorded ??= { to: "FO", within, extra: `Nhân viên sẽ gọi trước khi đến${time ? `, khung giờ ${time}` : ""}.` }; s.ended = true;
      return ok({ scheduled: true, team: "FO", preferredTime: time, contactWithin: within, callEnds: true },
        { kind: "ticket", to: "FO", reason: "Hẹn FO đến cửa hàng", summary: cleanText(s, `${reason} · Khung giờ: ${time || "chưa chọn"}`), priority: "normal",
          dossier: dossierOf(s, "FO", { issue: reason, tried: a.tried as string[] | undefined, whyFailed: (a.whyFailed as string | undefined) ?? "Không xử lý được từ xa, cần người đến quán", nextStep: `Đến quán xử lý${time ? `, khung giờ ${time}` : ""}` }) });
    }
    case "create_ticket": {
      const team = a.team as "CS" | "CS_PAYMENT" | "TELESALE" | "RISK" | "FO";
      if (team === "RISK") g.riskHold = true;
      const hkd = team === "TELESALE" && a.category === "hkd_upgrade";
      const summary = cleanText(s, [a.summary, a.requiredDocs && `Hồ sơ: ${a.requiredDocs}`, a.nextSteps && `Bước tiếp: ${safeStep(a.nextSteps as string)}`].filter(Boolean).join(" · "));
      const { priority, slaMinutes } = ticketPriority(s, team, a.priority as HandoffPriority | undefined);
      const within = hkd ? HKD_CONTACT_WINDOW : `trong ${durationVi(slaMinutes)}`, nextStep = hkd ? "Bộ phận chăm sóc khách hàng liên hệ rồi hẹn nhân viên MoMo đến quán hỗ trợ làm hồ sơ" : undefined;
      s.recorded ??= { to: team, within, ...(nextStep ? { extra: `${nextStep}.` } : {}) }; s.ended = true;
      return ok({ created: true, team, contactWithin: within, ...(nextStep ? { nextStep } : {}), callEnds: true, note: "Mã ticket hiện trên hệ thống sau lượt này. Không hứa được duyệt hay hoàn tiền." },
        { kind: "ticket", to: team, reason: TICKET_CATEGORY[a.category as keyof typeof TICKET_CATEGORY], summary, priority,
          dossier: dossierOf(s, team, { issue: a.summary as string, tried: a.tried as string[] | undefined, whyFailed: (a.whyFailed as string | undefined) ?? "Việc cần team chuyên trách xử lý", nextStep: (a.nextSteps as string | undefined) ?? nextStep }) });
    }
    case "add_to_do_not_call": s.patch.flags = { ...m.flags, doNotCall: true }; return ok({ added: true });
    case "handoff_human": {
      const to = a.to as Handoff["to"];
      s.handoff = { to, reason: cleanText(s, a.reason as string), summary: cleanText(s, a.summary as string), ...ticketPriority(s, to, a.priority as HandoffPriority | undefined),
        dossier: dossierOf(s, to, { issue: a.summary as string || (a.reason as string), tried: a.tried as string[] | undefined, whyFailed: (a.whyFailed as string | undefined) ?? (a.reason as string), nextStep: a.nextStep as string | undefined }) };
      s.ended = true; return ok({ handedOff: true });
    }
    case "end_call": s.ended = true; return ok({ ended: true });
  }
}
const NOT_VERIFIED = "caller_not_verified: hãy gọi verify_caller trước";
export const VERIFY_LOCKED = `verify_locked: sai ${VERIFY_LOCK.fails} lần, tạm khóa xác minh`;
const OTP_TRIED = "Nhắc merchant: tiền vẫn an toàn, MoMo không bao giờ hỏi mã OTP, đừng đọc mã OTP cho ai";
const TEST_SOUND_NOTE: Partial<Record<string, string>> = {
  sim_expired: "SIM của loa đã hết hạn nên loa không nhận được âm thanh thử: báo merchant mạng của loa đã hết hạn và đề nghị gia hạn (renew_sim); không reset.",
  no_power: "Loa đang không có nguồn: nhờ merchant cắm điện cho loa, chờ đèn sáng rồi thử lại.",
  no_device: "Cửa hàng chưa có loa gắn với MoMo: hỏi merchant đang dùng loa nào, không phát thử được.",
};
const HELD = new Set(["get_recent_transactions", "remote_reset_device", "send_self_service_link", "renew_sim"]);
const ok = (o: unknown, write?: AgentWriteBody) => ({ content: JSON.stringify(o), isError: false, ...(write ? { write } : {}) });
const err = (msg: string) => ({ content: msg, isError: true });
