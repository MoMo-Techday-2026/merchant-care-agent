import { FOLLOW_UP_TRIGGERS, type CallPurpose, type IncidentNotiTemplate, type MasterKey, type MasterValues, type MerchantProfile, type NotiConfigView, type NotiCounts, type NotiLogRow, type NotiLogView,
  type NotiTypeStat, type NotiWave, type NotiWaveInput, type RuleConfig, type TouchTrigger } from "@mca/shared";
import { HERO_IDS } from "../../seed/heroes.js";
import { HttpErr, row, rows, run, type Ctx, type Param } from "./ctx.js";
import type { AuditInput, AuditRepo } from "./audit.js";
import type { InsightRepo, InsightWrite } from "./insight.js";
import type { ProfileRepo } from "./profile.js";
import { IN_APP_TEXT } from "./schedules.js";
import { NOTI_SETTINGS_KEY, readNoti, type NotiOverrides } from "./notiConfig.js";
import { ruleSignal } from "../signals.js";

/** What the main button does: fix = the system restarts the speaker now; check = remote check (restart if offline); app = opens the app's own payment screen (never charges);
 * call = books an AI call. The second button only records the answer. */
type Effect = "fix" | "check" | "app" | "call";
interface WaveDef { trigger: string; kind: string; title: string; when: (r: RuleConfig) => string; ask: string; yes: string; no: string; effect: Effect; configurable: boolean }

export const NOTI_ACTOR = "Thông báo";
export const RESPONSE_TRIGGER = "noti_response";
const EFFECT_TEXT: Record<Effect, string> = {
  fix: "Hệ thống khởi động lại loa từ xa ngay",
  check: "Hệ thống kiểm tra loa từ xa; loa mất mạng thì khởi động lại",
  app: "Mở màn hình gia hạn trong ứng dụng, merchant tự thanh toán; hệ thống không tự trừ tiền",
  call: "Hẹn cuộc gọi AI hướng dẫn trong khung giờ gọi",
};
/** Planned notice waves (planTouch → in_app), in the order a merchant meets them. Texts default to the sent wording (schedules IN_APP_TEXT). */
export const WAVES: WaveDef[] = [
  { trigger: "welcome", kind: "Kích hoạt", title: "Chào mừng nhận loa", when: () => "Ngay khi merchant nhận loa hoặc vừa đăng ký", ask: "Anh/chị có muốn AI gọi hướng dẫn gắn loa không?", yes: "Gọi hướng dẫn tôi", no: "Tôi tự làm", effect: "call", configurable: true },
  { trigger: "map_reminder", kind: "Kích hoạt", title: "Nhắc gắn loa", when: r => `Sau ${r.lifecycle.mapReminderDays} ngày nếu chưa gắn loa vào cửa hàng`, ask: "Anh/chị cần AI gọi hướng dẫn gắn loa không?", yes: "Gọi hướng dẫn tôi", no: "Tôi tự làm", effect: "call", configurable: true },
  { trigger: "first_txn_check", kind: "Kích hoạt", title: "Kiểm tra giao dịch đầu", when: r => `Sau ${r.lifecycle.firstTxnCheckDays} ngày gắn loa mà chưa có giao dịch`, ask: "Anh/chị có muốn AI gọi hướng dẫn nhận tiền qua loa không?", yes: "Gọi hướng dẫn tôi", no: "Tôi tự làm", effect: "call", configurable: true },
  { trigger: "first_txn_followup", kind: "Kích hoạt", title: "Hỏi thăm sau giao dịch đầu", when: r => `${r.lifecycle.firstTxnFollowupDays} ngày sau giao dịch đầu tiên`, ask: "Loa báo tiền của anh/chị có hoạt động tốt không?", yes: "Kiểm tra loa", no: "Mọi thứ ổn", effect: "check", configurable: true },
  { trigger: "nurturing", kind: "Chăm sóc định kỳ", title: "Hỏi thăm định kỳ", when: r => `Mỗi ${r.cadenceDays.neutral} ngày (tích cực ${r.cadenceDays.positive} ngày, tiêu cực ${r.cadenceDays.negative} ngày)`, ask: "Anh/chị có muốn MoMo kiểm tra nhanh tình trạng loa không?", yes: "Kiểm tra loa", no: "Để sau", effect: "check", configurable: true },
  { trigger: "txn_drop", kind: "Chăm sóc định kỳ", title: "Giao dịch giảm", when: r => `Giao dịch 7 ngày giảm từ ${r.anomaly.txnDropPct}% so với thói quen`, ask: "Anh/chị có cần hỗ trợ gì để nhận tiền qua loa không?", yes: "Gọi cho tôi", no: "Không cần", effect: "call", configurable: true },
  { trigger: "soundbox_offline_while_selling", kind: "Thiết bị", title: "Loa mất kết nối", when: () => "Loa mất mạng trong khi cửa hàng vẫn có giao dịch", ask: "Anh/chị có muốn MoMo khởi động lại loa từ xa không?", yes: "Khởi động lại giúp tôi", no: "Để sau", effect: "fix", configurable: true },
  { trigger: "sim_expiring", kind: "Thiết bị", title: "Gói mạng loa sắp hết hạn", when: r => `Còn ${r.anomaly.simExpiringDays} ngày trước khi gói mạng của loa hết hạn`, ask: "Gia hạn gói mạng cho loa ngay trong ứng dụng?", yes: "Gia hạn ngay", no: "Để sau", effect: "app", configurable: true },
  { trigger: "battery_low", kind: "Thiết bị", title: "Pin loa yếu", when: r => `Pin loa còn từ ${r.anomaly.batteryLowPct}% trở xuống`, ask: "Anh/chị cần AI gọi hướng dẫn sạc và kiểm tra pin không?", yes: "Gọi hướng dẫn tôi", no: "Tôi sẽ sạc", effect: "call", configurable: true },
  { trigger: "incident", kind: "Sự cố", title: "Thông báo sự cố", when: () => "Khi người phụ trách duyệt nội dung sự cố", ask: "Anh/chị có cần MoMo gọi hỗ trợ không?", yes: "Gọi cho tôi", no: "Đã hiểu", effect: "call", configurable: false },
  { trigger: "recovery", kind: "Sự cố", title: "Hỏi thăm sau sự cố", when: r => `${r.recoveryWindowHours.min}–${r.recoveryWindowHours.max} giờ sau khi sự cố được xử lý xong`, ask: "Loa của anh/chị đã báo tiền bình thường chưa?", yes: "Kiểm tra loa", no: "Đã bình thường", effect: "check", configurable: true },
];
const WAVE = new Map(WAVES.map(w => [w.trigger, w]));
/** The journey line's opening (default button texts); the seed writes its history lines with it too. */
export const responseHead = (trigger: string, choice: "yes" | "no", pressed?: string) => { const w = WAVE.get(trigger)!; return `Merchant bấm «${pressed ?? (choice === "yes" ? w.yes : w.no)}» trên thông báo «${w.title}»`; };
export const RESPONSE_TAIL = { declined: "đã ghi nhận, không làm thêm", done_by_agent: "hệ thống đã khởi động lại loa từ xa, loa có mạng lại", self_done: "merchant đã tự gia hạn gói mạng trong ứng dụng",
  call_booked: "đã hẹn cuộc gọi AI hướng dẫn", checked_ok: "hệ thống đã kiểm tra loa từ xa, loa đang có mạng" } as const;
/** Notices that are not a planned wave: no buttons. */
const OTHER: Record<string, { kind: string; title: string }> = {
  self_service_link: { kind: "Trong cuộc gọi", title: "Link tự xử lý trong cuộc gọi" }, anomaly: { kind: "Thiết bị", title: "Cảnh báo thiết bị" },
};
export const NOTI_KINDS = ["Kích hoạt", "Chăm sóc định kỳ", "Thiết bị", "Sự cố", "Trong cuộc gọi"];
const kindOf = (trigger: string) => WAVE.get(trigger) ?? OTHER[trigger] ?? { kind: "Chăm sóc định kỳ", title: "Tin chăm sóc" };

/** Ready texts per incident system (kept short, inside INCIDENT_TEXT_LIMIT: title ≤ 30, body ≤ 120 of the 300 allowed, speaker ≤ 120: loa đọc một câu ngắn như thông báo in-app); the Tạo sự cố form fills them in, the PIC still approves before anything is sent. */
export const INCIDENT_TEMPLATES: IncidentNotiTemplate[] = [
  { system: "SOUNDBOX_NOTIFY", systemLabel: "Loa báo tiền", title: "Loa báo tiền đang chậm", body: "Loa có thể báo tiền chậm do sự cố hệ thống. Tiền vẫn vào ví đủ, anh/chị xem giao dịch trong ứng dụng MoMo.",
    speaker: "MoMo thông báo: loa đang báo tiền chậm do sự cố. Tiền khách chuyển vẫn vào ví đầy đủ.", yes: "Gọi cho tôi", no: "Đã hiểu" },
  { system: "QR_PAYMENT", systemLabel: "Thanh toán QR", title: "Thanh toán QR đang chậm", body: "Một số giao dịch quét mã QR đang xử lý chậm. Giao dịch không mất, sẽ vào ví khi hệ thống ổn định.",
    speaker: "MoMo thông báo: thanh toán quét mã đang chậm. Giao dịch không mất, tiền sẽ vào ví khi ổn định.", yes: "Gọi cho tôi", no: "Đã hiểu" },
  { system: "TELCO_SIM", systemLabel: "Nhà mạng / gói mạng loa", title: "Mạng của loa đang gián đoạn", body: "Nhà mạng đang gián đoạn nên loa có thể mất kết nối. Tiền vẫn vào ví, anh/chị xem giao dịch trong ứng dụng.",
    speaker: "MoMo thông báo: nhà mạng đang gián đoạn nên loa có thể không báo tiền. Tiền vẫn vào ví.", yes: "Gọi cho tôi", no: "Đã hiểu" },
  { system: "APP", systemLabel: "Ứng dụng MoMo", title: "Ứng dụng đang gián đoạn", body: "Một số chức năng của ứng dụng MoMo đang chậm. Tiền khách chuyển vẫn vào ví; MoMo sẽ báo khi ổn định lại.",
    speaker: "MoMo thông báo: ứng dụng đang chậm ở một số chức năng. Tiền khách chuyển vẫn vào ví.", yes: "Gọi cho tôi", no: "Đã hiểu" },
  { system: "FIRMWARE", systemLabel: "Phần mềm loa", title: "Loa đang được cập nhật", body: "Loa đang được cập nhật phần mềm từ xa và có thể khởi động lại trong vài phút. Anh/chị không cần thao tác.",
    speaker: "MoMo thông báo: loa đang cập nhật phần mềm, có thể khởi động lại vài phút. Không cần thao tác.", yes: "Gọi cho tôi", no: "Đã hiểu" },
];

const IN = "IN (SELECT value FROM json_each(?))";
const MIN = 60_000;
// shortcut: merchants of the seed "tap" live notices at these rates so the click rate keeps moving; real app events replace it. Booking a call is never simulated (no unattended calls to seeded merchants, as in followUp).
const TAP_PCT = 55, YES_PCT = 62;
const ZERO = (): NotiCounts => ({ sent: 0, withButtons: 0, tapped: 0, yes: 0, no: 0, selfDone: 0, agentDone: 0, callBooked: 0 });

interface Notice { id: number; merchantId: string; trigger: string; at: string }
interface Decision { id: number; merchantId: string; response: "yes" | "no"; responseAt: string; outcome: string; lineOutcome: string; line: string; fix?: "online" | "sim";
  audit?: AuditInput; schedule?: [string, string, string]; insight: { inc: Partial<Record<MasterKey, number>>; set?: MasterValues } }

export function notiRepo({ db, now, tx }: Ctx, profile: ProfileRepo, audit: AuditRepo, insight: InsightRepo, cfg: () => RuleConfig) {
  const buttonsOf = (trigger: string, o: NotiOverrides) => { const w = WAVE.get(trigger), v = o[trigger]; return w ? { ask: v?.ask || w.ask, yes: v?.yes || w.yes, no: v?.no || w.no } : null; };
  const waves = (o: NotiOverrides, r: RuleConfig): NotiWave[] => WAVES.filter(w => w.configurable).map(w => {
    const v = o[w.trigger], b = buttonsOf(w.trigger, o)!;
    return { trigger: w.trigger, kind: w.kind, title: w.title, when: w.when(r), enabled: v?.enabled ?? true, followUp: (FOLLOW_UP_TRIGGERS as readonly string[]).includes(w.trigger),
      waitMinutes: v?.waitMinutes ?? null, text: v?.text || IN_APP_TEXT[w.trigger] || "", ask: b.ask, yes: b.yes, no: b.no, effect: EFFECT_TEXT[w.effect] };
  });

  /** In memory: what one tap does. `simulated` = a seeded merchant's tap (the app step "Gia hạn ngay" is then taken as done). */
  function decide(t: Notice, p: MerchantProfile, choice: "yes" | "no", at: Date, o: NotiOverrides, simulated: boolean): Decision {
    const w = WAVE.get(t.trigger)!, b = buttonsOf(t.trigger, o)!, head = responseHead(t.trigger, choice, choice === "yes" ? b.yes : b.no);
    const base = { id: t.id, merchantId: t.merchantId, response: choice, responseAt: at.toISOString(), insight: { inc: { pushOpens: 1 } as Partial<Record<MasterKey, number>> } };
    if (choice === "no") return { ...base, outcome: "declined", lineOutcome: "declined", line: `${head}: ${RESPONSE_TAIL.declined}` };
    const offline = !p.device.soundboxOnline;
    if ((w.effect === "fix" || w.effect === "check") && offline) return { ...base, outcome: "done_by_agent", lineOutcome: "done_by_agent", fix: "online",
      line: `${head}: ${RESPONSE_TAIL.done_by_agent}`,
      audit: { actor: NOTI_ACTOR, entity: "merchant", entityId: t.merchantId, action: "device_reset", before: "Mất kết nối", after: "Đã kết nối", reason: `Khởi động lại loa từ xa theo yêu cầu trên thông báo «${w.title}»` } };
    if (w.effect === "fix" || w.effect === "check") return { ...base, outcome: "checked_ok", lineOutcome: "checked_ok", line: `${head}: ${RESPONSE_TAIL.checked_ok}, pin ${p.device.batteryPct}%` };
    if (w.effect === "app") return simulated
      ? { ...base, outcome: "self_done", lineOutcome: "self_done", fix: "sim", line: `${head}: ${RESPONSE_TAIL.self_done}`,
        insight: { inc: { pushOpens: 1, deepLinkCompleted: 1 }, set: { simRenewal: "Tự trước hạn" } } }
      : { ...base, outcome: "sent", lineOutcome: "opened", line: `${head}: đã mở màn hình gia hạn trong ứng dụng, hệ thống kiểm tra lại sau thời gian chờ` };
    const reason = head.slice(0, 300);
    // "Gọi cho tôi": the notice's journey signal on the rule path (a call schedule; no model until the Callbot runs it)
    return ruleSignal(t.trigger, t.merchantId, () => ({ ...base, outcome: "call_booked", lineOutcome: "call_booked", line: `${head}: ${RESPONSE_TAIL.call_booked}`,
      schedule: [t.merchantId, reason, JSON.stringify({ source: "reminder", trigger: t.trigger as TouchTrigger, reason } satisfies CallPurpose)] as [string, string, string] }));
  }

  /** Every write of a batch of taps in a fixed number of statements; joins the caller's tx. */
  function write(ds: Decision[], ps: Map<string, MerchantProfile>) {
    if (!ds.length) return;
    const j = JSON.stringify(ds.map(d => [d.id, d.response, d.responseAt, d.outcome])), pick = (k: number) => `(SELECT json_extract(value, '$[${k}]') FROM json_each(?1) WHERE json_extract(value, '$[0]') = touchpoints.id)`;
    run(db, `UPDATE touchpoints SET response = ${pick(1)}, response_at = ${pick(2)}, outcome = ${pick(3)} WHERE id IN (SELECT json_extract(value, '$[0]') FROM json_each(?1))`, j);
    // the journey line on the merchant profile (Hành trình): not proactive, no cap, never a notice of its own
    run(db, `INSERT INTO touchpoints(merchant_id, at, channel, "trigger", proactive, counts_toward_cap, outcome, summary) SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), 'in_app', '${RESPONSE_TRIGGER}', 0, 0,
      json_extract(value, '$[2]'), json_extract(value, '$[3]') FROM json_each(?) ORDER BY key`, JSON.stringify(ds.map(d => [d.merchantId, d.responseAt, d.lineOutcome, d.line])));
    const at = now().toISOString(), online = ds.filter(d => d.fix === "online").map(d => d.merchantId), sim = ds.filter(d => d.fix === "sim").map(d => d.merchantId);
    if (online.length) run(db, `UPDATE devices SET online = 1, offline_since = NULL, last_heartbeat_at = ? WHERE merchant_id ${IN}`, at, JSON.stringify(online));
    if (sim.length) run(db, `UPDATE devices SET sim_expires_at = ? WHERE connection = 'SIM' AND merchant_id ${IN}`, new Date(now().getTime() + 365 * 86_400_000).toISOString(), JSON.stringify(sim));
    audit.addMany(ds.flatMap(d => (d.audit ? [d.audit] : [])));
    const calls = ds.flatMap(d => (d.schedule ? [d.schedule] : []));
    if (calls.length) run(db, "INSERT INTO schedules(merchant_id, due_at, reason, created_by, created_at, updated_at, purpose) SELECT json_extract(value, '$[0]'), ?1, json_extract(value, '$[1]'), ?2, ?1, ?1, json_extract(value, '$[2]') FROM json_each(?3) ORDER BY key",
      at, "Merchant (qua thông báo)", JSON.stringify(calls));
    const writes: InsightWrite[] = [];
    for (const d of ds) { // insight write-back: a tap = the push was opened; doing it yourself counts as done from the deep link. A merchant's second tap builds on its first.
      const r = insight.apply(ps.get(d.merchantId)!, d.insight, d.line);
      if (r) { ps.set(d.merchantId, r.profile); writes.push(r.write); }
    }
    insight.save(writes);
  }

  /** Seeded merchants answer live notices sent after the seed (deterministic per notice id), a few minutes after the send. Hero merchants and form registrations never: their taps are real. */
  function simulate() {
    const at = now(), calls = WAVES.filter(w => w.effect === "call").map(w => w.trigger);
    const due = rows<Notice>(db, `SELECT t.id, t.merchant_id AS merchantId, t."trigger", t.at FROM touchpoints t WHERE t.channel = 'in_app' AND t.response IS NULL AND t.outcome = 'sent'
      AND t.at > coalesce((SELECT v FROM meta WHERE k = 'seedAt'), '9') AND t.at <= ? AND t."trigger" ${IN} AND t.merchant_id NOT ${IN}
      AND NOT EXISTS (SELECT 1 FROM audit a WHERE a.entity = 'merchant' AND a.entity_id = t.merchant_id AND a.action = 'merchant_created')
      AND (t.id * 2654435761) % 100 < ${TAP_PCT} AND (t."trigger" NOT ${IN} OR (t.id * 40503) % 100 >= ${YES_PCT}) ORDER BY t.at, t.id LIMIT 20`,
      new Date(at.getTime() - 3 * MIN).toISOString(), JSON.stringify(WAVES.map(w => w.trigger)), JSON.stringify([...HERO_IDS]), JSON.stringify(calls));
    if (!due.length) return;
    tx(() => {
      const o = readNoti(db).waves, ps = new Map(profile.many(due.map(t => t.merchantId)).map(p => [p.id, p]));
      const ds = due.map(t => {
        const when = new Date(Math.min(at.getTime(), Date.parse(t.at) + (3 + (t.id % 40)) * MIN)), choice = (t.id * 40503) % 100 < YES_PCT ? "yes" as const : "no" as const;
        const d = decide(t, ps.get(t.merchantId)!, choice, when, o, true);
        if (d.fix === "online") ps.set(t.merchantId, { ...ps.get(t.merchantId)!, device: { ...ps.get(t.merchantId)!.device, soundboxOnline: true } });
        return d;
      });
      write(ds, ps);
    });
  }

  function stats(days: number, at: Date): NotiLogView["stats"] {
    const start = new Date(at.getTime() - (days - 1) * 86_400_000), from = new Date(`${new Date(start.getTime() + 7 * 3600_000).toISOString().slice(0, 10)}T00:00:00+07:00`);
    const agg = rows<{ d: string; channel: string; trigger: string; n: number; tapped: number; yes: number; no: number; selfDone: number; agentDone: number; callBooked: number }>(db,
      `SELECT date(at, '+7 hours') AS d, channel, "trigger", count(*) AS n, sum(response IS NOT NULL) AS tapped, sum(response = 'yes') AS yes, sum(response = 'no') AS no,
        sum(outcome = 'self_done') AS selfDone, sum(outcome = 'done_by_agent') AS agentDone, sum(outcome = 'call_booked') AS callBooked
       FROM touchpoints WHERE channel IN ('in_app','soundbox') AND "trigger" != '${RESPONSE_TRIGGER}' AND at >= ? AND at <= ? GROUP BY d, channel, "trigger"`, from.toISOString(), at.toISOString());
    const totals = ZERO(), byType = new Map<string, NotiTypeStat>(), byKind = new Map<string, NotiTypeStat>(), byDay = new Map<string, Record<string, number>>();
    for (let k = 0; k < days; k++) byDay.set(new Date(from.getTime() + k * 86_400_000 + 7 * 3600_000).toISOString().slice(0, 10), {});
    const add = (s: NotiCounts, a: (typeof agg)[number], buttons: boolean) => {
      s.sent += a.n; if (buttons) s.withButtons += a.n;
      s.tapped += a.tapped ?? 0; s.yes += a.yes ?? 0; s.no += a.no ?? 0; s.selfDone += a.selfDone ?? 0; s.agentDone += a.agentDone ?? 0; s.callBooked += a.callBooked ?? 0;
    };
    for (const a of agg) {
      const { kind, title } = kindOf(a.trigger), buttons = a.channel === "in_app" && WAVE.has(a.trigger);
      add(totals, a, buttons);
      add(byType.get(a.trigger) ?? byType.set(a.trigger, { key: a.trigger, title, kind, ...ZERO() }).get(a.trigger)!, a, buttons);
      add(byKind.get(kind) ?? byKind.set(kind, { key: kind, title: kind, kind, ...ZERO() }).get(kind)!, a, buttons);
      const day = byDay.get(a.d); if (day) day[kind] = (day[kind] ?? 0) + a.n;
    }
    const order = (s: NotiTypeStat) => NOTI_KINDS.indexOf(s.kind) * 100 + WAVES.findIndex(w => w.trigger === s.key);
    return { days, totals, byType: [...byType.values()].sort((a, b) => order(a) - order(b)), byKind: [...byKind.values()].sort((a, b) => order(a) - order(b)),
      byDay: [...byDay].map(([date, counts]) => ({ date, counts })) };
  }

  /** Notice rows as the log shows them (`where` on alias t, one bound value). */
  function logRows(where: string, value: Param, o: NotiOverrides): NotiLogRow[] {
    return rows<Omit<NotiLogRow, "kind" | "title" | "ask" | "buttons" | "responseLabel">>(db, `SELECT t.id, t.merchant_id AS merchantId, m.store_name AS storeName, t.at, t.channel, t."trigger",
      coalesce(CASE WHEN t."trigger" = 'incident' THEN CASE t.channel WHEN 'soundbox' THEN nullif(i.soundbox_text, '') ELSE nullif(i.inapp_title, '') || ': ' || i.inapp_body END END, t.summary) AS text, -- incident: the PIC-approved text
      t.response, t.response_at AS responseAt, t.outcome, t.incident_id AS incidentId FROM touchpoints t JOIN merchants m ON m.id = t.merchant_id LEFT JOIN incidents i ON i.id = t.incident_id
      WHERE t.channel IN ('in_app','soundbox') AND t."trigger" != '${RESPONSE_TRIGGER}' AND ${where} ORDER BY t.at DESC, t.id DESC LIMIT 300`, value).map(r => {
      const b = r.channel === "in_app" ? buttonsOf(r.trigger, o) : null, k = kindOf(r.trigger);
      return { ...r, kind: k.kind, title: k.title, ask: b?.ask ?? null, buttons: b && { yes: b.yes, no: b.no }, responseLabel: b && r.response ? (r.response === "yes" ? b.yes : b.no) : null };
    });
  }
  function config(): NotiConfigView {
    const s = readNoti(db), r = cfg();
    return { waves: waves(s.waves, r), incidents: INCIDENT_TEMPLATES, defaultWaitMinutes: r.inAppFollowupMinutes, updatedAt: s.updatedAt, updatedBy: s.updatedBy };
  }

  return {
    simulate, config,
    /** Kênh tiếp cận › Thông báo: the newest notices (in-app + speaker) with buttons, tap and result, plus counts per type and day over `days`. */
    log(days = 14): NotiLogView {
      simulate();
      const at = now();
      return { items: logRows("t.at <= ?", at.toISOString(), readNoti(db).waves), stats: stats(days, at), kinds: NOTI_KINDS, serverNow: at.toISOString() };
    },
    /** Admin edits the waves (on/off, wait, texts). Unknown or non-editable waves → 400. Audit keeps before/after. */
    putConfig(list: NotiWaveInput[], by: string, reason: string): NotiConfigView {
      const bad = list.find(w => !WAVE.get(w.trigger)?.configurable);
      if (bad) throw new HttpErr(400, "unknown_wave");
      tx(() => {
        const before = readNoti(db).waves, next = { ...before, ...Object.fromEntries(list.map(({ trigger, ...v }) => [trigger, v])) }, at = now().toISOString();
        run(db, "INSERT INTO settings(key, value, updated_at, updated_by) VALUES(?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by",
          NOTI_SETTINGS_KEY, JSON.stringify({ waves: next }), at, by);
        audit.add({ actor: by, entity: "settings", entityId: NOTI_SETTINGS_KEY, action: "settings_update", before: JSON.stringify(before), after: JSON.stringify(next), reason });
      });
      return config();
    },
    /** The merchant taps a button on an in-app notice: the seam for the MoMo app's own signed-in channel. Deliberately no portal route (the portal access code is not the merchant).
     * 404: not an in-app notice with buttons; 409: already answered. */
    respond(id: number, choice: "yes" | "no"): NotiLogRow {
      return tx(() => {
        const t = row<Notice & { channel: string; response: string | null }>(db, `SELECT id, merchant_id AS merchantId, "trigger", at, channel, response FROM touchpoints WHERE id = ?`, id);
        if (!t || t.channel !== "in_app" || !WAVE.has(t.trigger)) throw new HttpErr(404, "not_found");
        if (t.response) throw new HttpErr(409, "already_answered");
        const p = profile.get(t.merchantId)!, o = readNoti(db).waves;
        write([decide(t, p, choice, now(), o, false)], new Map([[p.id, p]]));
        return logRows("t.id = ?", id, o)[0]!;
      });
    },
  };
}
export type NotiRepo = ReturnType<typeof notiRepo>;
