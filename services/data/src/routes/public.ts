import { timingSafeEqual } from "node:crypto";
import type { Response, Router } from "express";
import { z } from "zod";
import { CALL_OUTCOMES, callWindowOff, INCIDENT_TEXT_LIMIT as LIM, isLiveDemo, HANDOFF_RESULTS, MASTER_FIELDS, MASTER_GROUPS, NEW_MERCHANT_OPTIONS as OPT, noticeOutcome, urgencyChangeTemplate,
  type ThresholdAgentInput, type UrgencyChange, type UrgencyChangeRef, type UrgencyNote } from "@mca/shared";
import { ADDRESS_OPTIONS } from "@mca/shared";
type Province = keyof typeof ADDRESS_OPTIONS;
import type { Db } from "../db.js";
import { HttpErr, rows } from "../repos/ctx.js";
import { publicCall, redact } from "../pii.js";
import { incidentSeverities, incidentSystems } from "../repos/incidents.js";
import { RuleConfigSchema } from "../repos/settings.js";
import { DEFAULT_SCHEDULE_REASON } from "../repos/schedules.js";
import type { AgentAnswer } from "../repos/orchestrations.js";
import { dispatchSignal } from "../signals.js";

const Reason = z.string().trim().min(3).max(300);
const By = z.string().trim().min(1).max(60);
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const CareRange = z.object({ from: Day.optional(), to: Day.optional() });
const InsightQuery = z.object({ period: z.enum(["all", "today", "7", "30", "custom"]).optional(), from: Day.optional(), to: Day.optional(), group: z.enum(["A", "B", "C"]).optional(), province: z.string().trim().max(60).optional() });
const InsightList = InsightQuery.extend({ kind: z.enum(["problem", "churn"]), key: z.string().trim().min(1).max(40),
  page: z.coerce.number().int().min(1).max(10_000).optional(), size: z.coerce.number().int().min(1).max(100).optional() });
const CareList = CareRange.extend({ status: z.enum(["done", "inProgress", "waitingHuman", "notContacted"]), q: z.string().max(100).optional(),
  stage: z.enum(["REGISTERED", "UNMAPPED", "MAPPED_NO_TXN", "ACTIVATED", "ACTIVE", "AT_RISK", "DORMANT", "CHURNED"]).optional(),
  reason: z.enum(["incident", "device", "txn", "onboarding", "nurturing", "other"]).optional(), team: z.string().max(30).optional(),
  calledIn: z.literal("1").optional(), sort: z.enum(["recent", "oldest", "name"]).optional(),
  page: z.coerce.number().int().min(1).max(100_000).optional(), size: z.coerce.number().int().min(10).max(200).optional(), all: z.literal("1").optional() });
const GroupBody = z.object({ group: z.enum(["A", "B", "C"]).nullable(), reason: Reason, by: By, explicit: z.boolean().optional() }); // explicit: the person picked the group themselves (no preselection)
const DncBody = z.object({ doNotCall: z.boolean(), reason: Reason, by: By });
const UnlockBody = z.object({ reason: Reason, by: By });
const ScopeList = z.array(z.string().trim().min(1).max(100)).max(20).optional();
const ScopeIds = z.array(z.string().trim().min(1).max(40)).max(5000).optional(); // danh sách merchant tải từ file CSV
const Message = z.object({
  approvedMessage: z.string().trim().max(LIM.call),
  soundboxText: z.string().trim().max(LIM.speaker), // loa đọc một câu ngắn
  inapp: z.object({ title: z.string().trim().max(LIM.title), body: z.string().trim().max(LIM.body) }),
});
const Scope = z.object({ provinces: ScopeList, models: ScopeList, providers: ScopeList, merchantIds: ScopeIds });
/** Incident channel plan (rule only, no model): the scope being drafted, or an existing incident. Also the internal route's body (the orchestrator agent). */
export const PlanBody = z.union([z.object({ incidentId: z.string().trim().min(1).max(60) }).strict(),
  z.object({ scope: Scope, severity: z.enum(incidentSeverities), system: z.enum(incidentSystems).optional() }).strict()]);
const IncidentBody = Message.extend({
  title: z.string().trim().min(6).max(180), description: z.string().trim().max(2000).default(""),
  severity: z.enum(incidentSeverities), system: z.enum(incidentSystems),
  scope: Scope,
  etaText: z.string().trim().max(100).default(""), startedAt: z.iso.datetime().optional(), by: By,
});
const Version = z.number().int().min(1);
const ApproveBody = z.object({
  action: z.enum(["approve","reject","changes"]), expectedVersion: Version, by: By, reason: Reason.optional(),
  message: z.union([z.string().trim().min(1).max(800),Message]).optional(),
  calls: z.boolean().optional(), // false: send the notices (in-app + speaker) without queueing the proposed AI calls
}).refine(b=>b.action==="approve" || !!b.reason);
const StatusBody = z.object({ status:z.enum(["MITIGATED","RESOLVED","FOLLOWING_UP","CLOSED"]), expectedVersion:Version, by:By });
const IdempotencyKey=z.string().trim().min(1).max(100);
const TakeBody = z.object({ by: By });
const DoneBody = z.object({ by: By, note: Reason, result: z.enum(HANDOFF_RESULTS) }); // the result is required (it is written back)
const SettingsBody = z.object({ rules: RuleConfigSchema, reason: Reason, by: By, expectedUpdatedAt: z.string().nullable().optional() }); // expectedUpdatedAt: the version the form was opened on
const ThresholdBody = z.object({ by: By, note: z.string().trim().max(300).optional() });
const Merchants = z.object({ review: z.literal("1").optional(), group: z.enum(["A", "B", "C"]).optional(), q: z.string().max(100).optional() });
const MasterQuery = z.object({ q: z.string().max(100).optional(), source: z.enum(["Minh họa", "Đăng ký từ form"]).optional(), group: z.enum(["A", "B", "C"]).optional(),
  page: z.coerce.number().int().min(1).default(1), size: z.coerce.number().int().min(1).max(50).default(20) });
const Lookup = z.object({ q: z.string().max(40).default("") });
const Calls = z.object({ merchantId: z.string().max(40).optional(), limit: z.coerce.number().int().min(1).max(500).optional() }); // Lịch sử cuộc gọi lọc theo ngày ở Hub: cần đủ cuộc gọi, không chỉ 100 cuộc mới nhất
const ScheduleBody = z.object({ merchantIds: z.array(z.string().trim().min(1).max(40)).min(1).max(20), dueAt: z.iso.datetime({ offset: true }).optional(), reason: Reason.optional(), by: By });
// Registration form: Vietnamese messages per field so the form can show them next to the input
const text = (label: string, min: number, max: number) => z.string({ error: `Vui lòng nhập ${label}` }).trim().min(min, `Vui lòng nhập ${label}`).max(max, `${label[0]!.toUpperCase()}${label.slice(1)} tối đa ${max} ký tự`);
const pick = <T extends readonly [string, ...string[]]>(values: T, label: string) => z.enum(values, { error: `Vui lòng chọn ${label}` });
const NewMerchantBody = z.object({
  storeName: text("tên cửa hàng", 2, 80), industry: pick(OPT.industry, "lĩnh vực kinh doanh"), businessType: pick(OPT.businessType, "loại hình kinh doanh"),
  ownerName: text("họ tên chủ ví", 2, 60), phone: z.string({ error: "Vui lòng nhập số điện thoại" }).trim().regex(/^0\d{9}$/, "Số điện thoại gồm 10 chữ số, bắt đầu bằng 0"),
  province: pick(Object.keys(ADDRESS_OPTIONS) as [Province, ...Province[]], "tỉnh / thành"), district: text("quận / huyện", 2, 40), ward: text("phường / xã", 0, 40), street: text("tên đường", 0, 80), houseNumber: text("số nhà", 0, 20),
  addressType: pick(OPT.addressType, "loại địa chỉ"), operator: pick(OPT.operator, "người thao tác thường xuyên"), purchaseChannel: pick(OPT.purchaseChannel, "kênh mua loa"),
  serial: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{6,24}$/, "Serial loa gồm 6–24 ký tự chữ, số hoặc dấu gạch ngang").optional(),
  model: pick(OPT.model, "dòng loa").optional(), cccdLast4: z.string().trim().regex(/^\d{4}$/, "4 số cuối căn cước gồm đúng 4 chữ số").optional(), acceptedTerms: z.literal(true, { error: "Cần đồng ý điều khoản để đăng ký" }), by: By.optional(),
}).refine(b => !b.serial === !b.model, { message: "Cần nhập cả serial và dòng loa", path: ["serial"] })
  .refine(b => (ADDRESS_OPTIONS[b.province] as readonly string[]).includes(b.district), { message: "Vui lòng chọn quận / huyện trong danh sách", path: ["district"] });
const Score = z.number().int().min(1).max(5);
// người chấm lại, cùng tiêu chí với AI chấm (task/tools/talk/safety); body cũ handling/communication vẫn nhận, hai cặp ánh xạ sang nhau
const ReviewBody = z.object({ by: By, outcome: z.enum(CALL_OUTCOMES), handling: Score.optional(), communication: Score.optional(), rating: Score, note: z.string().trim().max(300).default(""),
  task: Score.optional(), tools: Score.optional(), talk: Score.optional(), safety: Score.optional() })
  .refine(b => (b.handling ?? b.task) !== undefined && (b.communication ?? b.talk) !== undefined, { message: "Cần điểm xử lý và cách nói chuyện" })
  .transform(({ handling, communication, task, talk, tools, safety, ...b }) => ({ ...b, handling: (handling ?? task)!, communication: (communication ?? talk)!, task: task ?? handling, talk: talk ?? communication,
    ...(tools ? { tools } : {}), ...(safety ? { safety } : {}) }));
const Handoffs = z.object({ status: z.enum(["open", "all"]).default("open"), team: z.enum(["CS", "CS_PAYMENT", "RETENTION", "RISK", "TELESALE", "FO", "INCIDENT_P1"]).optional() });

const ROLES = ["OPS_TEAM", "TELESALE", "FIELD_SALE", "ADMIN"] as const;
/** Who may claim a team's tickets (hub/src/lib/permissions.ts: telesale/field queues are E only for their own role; every other team sits in Ops team's action requests). */
const QUEUE_EDITOR: Record<string, string> = { TELESALE: "TELESALE", FO: "FIELD_SALE" };
const REASON_MSG = "Lý do cần từ 3 đến 300 ký tự";

/** Asks the ai-service's orchestrator agent about a just-registered merchant (internal route + token). */
export type Orchestrate = (merchantId: string) => Promise<AgentAnswer>;
/** Background step after a counted review label. `trigger` false (THRESHOLD_TRIGGER=off) → no proposals; no `agent` (THRESHOLD_AGENT=off, no AI URL) → template rationale only.
 * `agent` answers the CONTRACT shape ({status:"done",value,rationale} | {status:"fallback",…}); finishAgent validates it. */
export interface ThresholdHooks { trigger: boolean; agent?: (input: ThresholdAgentInput) => Promise<unknown> }
/** Điều phối's explanation of an urgency change (signal urgency_changed, ai service /orchestrate mode "urgency"): never throws, `fallback` on any failure. */
export type UrgencyAgent = (ref: UrgencyChangeRef, change: UrgencyChange) => Promise<AgentAnswer>;
/** How long "Chấm lại ngay" waits for Điều phối's two sentences before answering with the rule template. */
export const RESCORE_NOTE_MS = 15_000;
const ADMIN_ONLY = { threshold: "Chỉ Admin được duyệt đề xuất ngưỡng.", settings: "Chỉ Admin được đổi cấu hình chung." };

export function registerPublic(r: Router, db: Db, adminCode?: string, orchestrate?: Orchestrate, waitUntil?: (p: Promise<unknown>) => void, threshold: ThresholdHooks = { trigger: true }, urgencyAgent?: UrgencyAgent) {
  const { master, merchants, calls, handoffs, incidents, settings, views, schedules, replay, orchestrations, quality, thresholds } = db.repos;
  const bad = (res: Response) => res.status(400).json({ error: "bad_request" });
  const notFound = (res: Response) => res.status(404).json({ error: "not_found" });
  const badReason = (res: Response, e: z.ZodError) => e.issues.some(i => i.path[0] === "reason")
    ? res.status(400).json({ error: "bad_request", message: REASON_MSG, fields: { reason: REASON_MSG } }) : bad(res);
  /** `by` = a user's name (Hub useActor) or a role code. shortcut: the role comes from the shared-access-code client, so this is a guard against the Hub's read-only roles, not authentication. */
  const roleOf = (by: string) => (ROLES as readonly string[]).includes(by) ? by : rows<{ role: string }>(db.raw, "SELECT role FROM users WHERE name = ? AND active = 1", by)[0]?.role;
  /** Admin-only writes check the role before anything else (403 before 400/404/409), so `by` is read leniently first. */
  const adminOr403 = (req: { body?: { by?: unknown } }, res: Response, message: string) => {
    const by = typeof req.body?.by === "string" ? req.body.by.trim() : "";
    if (roleOf(by) === "ADMIN") return by;
    res.status(403).json({ error: "forbidden", message }); return undefined;
  };
  /** Điều phối explains an urgency change, after the tx that made it: the agent when the group moved or a signal was withdrawn (otherwise, off, failed or slower than `ms`:
   * the rule template), stored first-write-wins. Resolves to the stored note's content; never rejects. */
  const explainUrgency = async (ref: UrgencyChangeRef, change: UrgencyChange, ms: number): Promise<UrgencyNote | null> => {
    try {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const ask = urgencyAgent && (change.before.group !== change.after.group || change.withdrawn.length)
        ? dispatchSignal({ type: "urgency_changed", ref, change }, { agent: () => urgencyAgent(ref, change) }).catch((e): AgentAnswer => { console.error("urgency_agent_failed", e); return { status: "fallback", reason: "error" }; })
        : undefined;
      const a = ask && await Promise.race([ask, new Promise<undefined>(ok => { timer = setTimeout(() => ok(undefined), ms); })]).finally(() => clearTimeout(timer));
      const note: UrgencyNote = a?.status === "done" ? { text: a.note, by: "agent", at: db.now().toISOString() } : { text: urgencyChangeTemplate(change), by: "system", at: db.now().toISOString() };
      db.repos.urgency.saveNote(ref, note);
      return note;
    } catch (e) { console.error("urgency_note_failed", e); return null; }
  };
  const last4 = (ids: string[]) => new Map(rows<{ id: string; s: string }>(db.raw, "SELECT id, id_last4 AS s FROM merchants WHERE id IN (SELECT value FROM json_each(?))", JSON.stringify(ids)).map(r => [r.id, r.s]));

  r.get("/master-data/catalog", (_q, res) => res.json({ groups: MASTER_GROUPS, fields: MASTER_FIELDS }));
  r.get("/master-data", (req, res) => { const q = MasterQuery.safeParse(req.query); return q.success ? res.json(master.page(q.data)) : bad(res); });

  r.get("/merchants", (req, res) => {
    const q = Merchants.safeParse(req.query); if (!q.success) return bad(res);
    orchestrations.expireStale(); // the Hub polls this list while a registration is pending
    res.json({ items: merchants.rows({ review: !!q.data.review, group: q.data.group, q: q.data.q }), serverNow: db.now().toISOString() });
  });
  r.post("/merchants", (req, res) => { // M4B registration; label on read. The orchestrator agent runs right away, the create never waits for it or fails on it.
    const b = NewMerchantBody.safeParse(req.body);
    if (!b.success) return res.status(400).json({ error: "bad_request", fields: Object.fromEntries(b.error.issues.map(i => [String(i.path[0] ?? "body"), i.message]).reverse()) });
    let id: string;
    try { id = merchants.create(b.data).id; }
    catch (e) { if (e instanceof HttpErr) return res.status(e.status).json({ error: e.code, id: (e as { id?: string }).id, fields: (e as { fields?: object }).fields }); throw e; }
    if (orchestrate) {
      orchestrations.start(id);
      // signal merchant_registered: agent path, forwarded to the AI service's Điều phối (handleSignal) through the internal /orchestrate route
      const answer = dispatchSignal({ type: "merchant_registered", merchantId: id }, { agent: () => orchestrate(id) }).catch((e): AgentAnswer => { console.error("orchestrate_failed", e); return { status: "fallback", reason: "error" }; });
      const work = answer.then(a => { orchestrations.finish(id, a); }).catch(e => console.error("orchestrate_finish_failed", e));
      waitUntil?.(work); // the agent answers after the 201: the instance must stay alive until finish() has written the actions
    }
    res.status(201).json({ id });
  });
  r.get("/merchants/lookup", (req, res) => { const q = Lookup.safeParse(req.query); return q.success ? res.json({ items: merchants.lookup(q.data.q) }) : bad(res); }); // before /:id
  r.get("/merchants/:id", (req, res) => { const d = merchants.detail(req.params.id); return d ? res.json(d) : notFound(res); });
  r.get("/merchants/:id/timeline", (req, res) => { const t = views.timeline(req.params.id); return t ? res.json(t) : notFound(res); });

  r.patch("/merchants/:id/group", (req, res) => { // every decision is stored as a review label; an explicit Ops/Admin pick in the queue also feeds the threshold calibration
    const b = GroupBody.safeParse(req.body); if (!b.success) return badReason(res, b.error);
    const explicit = !!b.data.explicit && b.data.group !== null && ["OPS_TEAM", "ADMIN"].includes(roleOf(b.data.by) ?? "");
    const r = merchants.setGroup(req.params.id, b.data.group, b.data.reason, b.data.by, explicit);
    if (!r) return notFound(res);
    res.json(merchants.detail(req.params.id, r.pre)); // response first: the background step never delays Ops
    if (r.counted && threshold.trigger) {
      const work = new Promise(ok => setImmediate(ok))
        .then(() => thresholds.afterLabel(r.pre.cfg.lowConfidence))
        .then(out => out && (out.ask && threshold.agent ? dispatchSignal({ type: "threshold_proposal", input: out.input }, { agent: () => threshold.agent!(out.input) }) : Promise.resolve({ status: "fallback" })) // signal threshold_proposal: agent path
          .then(a => a, (e: unknown) => { console.error("threshold_agent_failed", e); return { status: "fallback" }; })
          .then(a => thresholds.finishAgent(out.id, out.input, a))) // always runs, also when the agent throws
        .catch(e => console.error("threshold_after_label", e));
      if (waitUntil) waitUntil(work); else void work;
    }
  });
  r.patch("/merchants/:id/dnc", (req, res) => { // Ops remove / restore with a reason
    const b = DncBody.safeParse(req.body); if (!b.success) return badReason(res, b.error);
    if (!merchants.exists(req.params.id)) return notFound(res);
    merchants.setDnc(req.params.id, b.data.doNotCall, b.data.reason, b.data.by);
    res.json(merchants.detail(req.params.id));
  });
  r.patch("/merchants/:id/verify-lock", (req, res) => { // Ops/Admin lift the owner-check lock early, with a reason
    const b = UnlockBody.safeParse(req.body); if (!b.success) return badReason(res, b.error);
    if (!["OPS_TEAM", "ADMIN"].includes(roleOf(b.data.by) ?? "")) return res.status(403).json({ error: "forbidden", message: "Chỉ Ops hoặc Admin được mở khoá xác minh" });
    if (!merchants.exists(req.params.id)) return notFound(res);
    if (!merchants.unlockVerify(req.params.id, b.data.reason, b.data.by)) return res.status(409).json({ error: "not_locked", message: "Merchant không còn bị tạm khoá xác minh" });
    res.json(merchants.detail(req.params.id));
  });
  r.get("/dnc", (_q, res) => res.json({ items: merchants.dncList() }));

  // a phone session (the live phone, guard PhoneGuard) reads only its own call by id: every other call route refuses it, whatever the guard lets through
  const notPhone = (res: Response) => (res.locals.phone ? (res.status(403).json({ error: "phone_scope" }), false) : true);
  r.get("/calls", (req, res) => { if (!notPhone(res)) return; const q = Calls.safeParse(req.query); if (!q.success) return bad(res); res.json({ items: calls.list(q.data) }); });
  r.get("/notifications", (req, res) => { const q = z.object({ limit: z.coerce.number().int().min(1).max(200).default(100) }).safeParse(req.query); return q.success ? res.json({ items: merchants.notifications(q.data.limit).map(n => ({ ...n, resolution: noticeOutcome(n.outcome, n.trigger === "incident") ?? null })) }) : bad(res); });
  r.get("/calls/active", (_q, res) => { // live board (real + replayed calls), before /calls/:id
    if (!notPhone(res)) return;
    const real = calls.active(), items = [...real, ...replay.live(new Set(real.map(c => c.merchantId)))].sort((a, b) => b.startedAt.localeCompare(a.startedAt) || a.id.localeCompare(b.id));
    const s = last4(items.map(c => c.merchantId));
    res.json({ items: items.map(c => (c.lastLine ? { ...c, lastLine: { ...c.lastLine, text: redact(c.lastLine.text, s.get(c.merchantId)) } } : c)), serverNow: db.now().toISOString() });
  });
  r.get("/calls/:id", (req, res) => { const v = calls.view(req.params.id) ?? replay.view(req.params.id); if (v && res.locals.phone && !isLiveDemo(v.merchantId)) return res.status(403).json({ error: "phone_scope" }); return v ? res.json(publicCall(v, last4([v.merchantId]).get(v.merchantId))) : notFound(res); }); // also polled by Lắng nghe and to resync a dropped SSE stream

  r.get("/handoffs", (req, res) => { const q = Handoffs.safeParse(req.query); return q.success ? res.json({ items: handoffs.list(q.data.status === "open", q.data.team) }) : bad(res); });
  r.post("/handoffs/:id/take", (req, res) => {
    const b = TakeBody.safeParse(req.body); if (!b.success) return bad(res);
    const t = handoffs.get(Number(req.params.id)); if (!t) return notFound(res);
    const role = roleOf(b.data.by); // Admin may claim any queue (demo: Admin takes the CS / Sale / FO ticket the AI could not close)
    if (role !== "ADMIN" && role !== (QUEUE_EDITOR[t.to] ?? "OPS_TEAM")) return res.status(403).json({ error: "forbidden", message: "Vai trò của bạn chỉ được xem ca này, không nhận ca được" });
    const h = handoffs.take(Number(req.params.id), b.data.by);
    if (h === undefined) return notFound(res);
    if (h === "taken") return res.status(409).json({ error: "already_taken" });
    res.json(h);
  });
  r.post("/handoffs/:id/done", (req, res) => {
    const b = DoneBody.safeParse(req.body); if (!b.success) return bad(res);
    const t = rows<{ takenBy: string | null }>(db.raw, "SELECT taken_by AS takenBy FROM handoffs WHERE id = ?", Number(req.params.id))[0]; if (!t) return notFound(res); // done() reads the full row
    // a claimed ticket is closed by whoever claimed it, or an Admin
    if (t.takenBy && t.takenBy !== b.data.by && roleOf(b.data.by) !== "ADMIN") return res.status(403).json({ error: "not_claimer", message: "Chỉ người đã nhận ca (hoặc Admin) được đóng ca này" });
    const h = handoffs.done(Number(req.params.id), b.data.by, b.data.note, b.data.result);
    if (h === undefined) return notFound(res);
    if (h === "not_taken") return res.status(409).json({ error: "not_taken" });
    res.json(h);
    if (h.urgencyChange) { const work = explainUrgency({ cause: "ticket", handoffId: h.id }, h.urgencyChange, 60_000); if (waitUntil) waitUntil(work); else void work; } // the Hub re-reads the ticket for the note
  });
  // "Chấm lại ngay" (URGENCY-CONTRACT.md): lane A implements urgency.rescore and fires the Điều phối explanation (signal urgency_changed) in the background
  r.post("/merchants/:id/rescore", (req, res) => {
    const b = z.object({ by: z.string().trim().min(1).max(120) }).strict().safeParse(req.body); if (!b.success) return bad(res);
    let out: ReturnType<typeof db.repos.urgency.rescore>;
    try { out = db.repos.urgency.rescore(req.params.id!, b.data.by); } catch (e) { if (e instanceof HttpErr) return res.status(e.status).json({ error: e.code }); throw e; }
    const { rescoreId, ...result } = out, change = result.change;
    if (!change) return res.json(result);
    // the urgent schedule is already committed; the answer waits for Điều phối's two sentences (the demo shows them at once), the template after RESCORE_NOTE_MS
    void explainUrgency({ cause: "rescore", rescoreId }, change, RESCORE_NOTE_MS).then(note => res.json({ ...result, change: { ...change, note } }));
  });

  r.get("/settings", (_q, res) => res.json(settings.view()));
  r.put("/settings", (req, res) => {
    const by = adminOr403(req, res, ADMIN_ONLY.settings); if (!by) return;
    const b = SettingsBody.safeParse(req.body); if (!b.success) return bad(res);
    const before = settings.view();
    // a tab opened before an approval must not write the old threshold back
    if (b.data.expectedUpdatedAt !== undefined && b.data.expectedUpdatedAt !== before.updatedAt) return res.status(409).json({ error: "stale_settings", message: "Cấu hình vừa được đổi ở nơi khác. Tải lại trang rồi sửa lại." });
    const after = settings.put(b.data.rules, by, b.data.reason);
    if (after.rules.lowConfidence !== before.rules.lowConfidence) thresholds.supersedePending("Ngưỡng đã được đổi trực tiếp trong Cấu hình chung");
    res.json(after);
  });
  r.get("/users", (_q, res) => res.json({ items: merchants.users() }));

  r.get("/incidents", (_q, res) => res.json({ items: incidents.list(), serverNow: db.now().toISOString() }));
  r.get("/views/dashboard", (_q, res) => res.json(views.dashboard()));
  r.get("/views/care", (req, res) => { const q = CareRange.safeParse(req.query); return q.success ? res.json(views.care(q.data)) : bad(res); });
  r.get("/views/care/list", (req, res) => { // all=1: mọi dòng đã lọc (Hub xuất CSV)
    const q = CareList.safeParse(req.query); if (!q.success) return bad(res);
    const { all, calledIn, ...f } = q.data;
    res.json(views.careList({ ...f, calledIn: calledIn === "1", ...(all ? { size: Infinity } : {}) }));
  });
  r.get("/views/insights", (_q, res) => { res.json(quality.insights()); });
  r.get("/views/merchant-insights", (req, res) => { const q = InsightQuery.safeParse(req.query); return q.success ? res.json(views.merchantInsights(q.data)) : bad(res); });
  r.get("/views/merchant-insights/list", (req, res) => { const q = InsightList.safeParse(req.query); return q.success ? res.json(views.merchantInsightsList(q.data)) : bad(res); });
  r.post("/calls/:id/review", (req, res) => { // only Ops/Admin may score; fail closed for unknown reviewers
    if (!notPhone(res)) return;
    const b = ReviewBody.safeParse(req.body); if (!b.success) return bad(res);
    if (!["OPS_TEAM", "ADMIN"].includes(roleOf(b.data.by) ?? "")) return res.status(403).json({ error: "forbidden", message: "Vai trò này chỉ xem, không chấm điểm" });
    try { res.json(quality.review(req.params.id, b.data)); } catch (e) { if (e instanceof HttpErr) return res.status(e.status).json({ error: e.code, message: e.detail }); throw e; }
  });
  r.get("/incidents/catalog", (_q,res)=>res.json(incidents.catalog()));
  r.get("/incidents/:id", (req,res)=>{
    const value=incidents.get(req.params.id); return value?res.json(value):notFound(res);
  });
  const write=(res:Response, operation:()=>unknown)=>{
    try { return res.json(operation()); }
    catch (e) { if (e instanceof HttpErr) return res.status(e.status).json({error:e.code, ...(e.detail && { message: e.detail })}); throw e; }
  };
  r.post("/incidents", (req,res)=>{
    const b=IncidentBody.safeParse(req.body),key=IdempotencyKey.safeParse(req.get("Idempotency-Key"));
    if (!b.success || !key.success) return bad(res);
    return write(res,()=>incidents.create(b.data,key.data));
  });
  r.post("/incidents/plan", (req,res)=>{ // who gets in-app, speaker and an AI call, by rule: the Hub shows it before approval
    const b=PlanBody.safeParse(req.body); if (!b.success) return bad(res);
    const plan=incidents.plan(b.data); return plan?res.json(plan):notFound(res);
  });
  r.post("/incidents/:id/approve", (req,res)=>{
    const b=ApproveBody.safeParse(req.body);
    return b.success?write(res,()=>incidents.approve(req.params.id,b.data)):bad(res);
  });
  r.post("/incidents/:id/status", (req,res)=>{
    const b=StatusBody.safeParse(req.body);
    return b.success?write(res,()=>incidents.status(req.params.id,b.data.status,b.data.expectedVersion,b.data.by)):bad(res);
  });
  r.get("/threshold", (_q, res) => res.json(thresholds.view()));
  for (const action of ["approve", "reject", "revert"] as const) r.post(`/threshold/proposals/:id/${action}`, (req, res) => {
    const by = adminOr403(req, res, ADMIN_ONLY.threshold); if (!by) return;
    const b = ThresholdBody.safeParse(req.body), id = Number(req.params.id);
    if (!b.success || !Number.isInteger(id) || id < 1) return bad(res);
    const note = b.data.note ?? "";
    if (action === "reject" && note.length < 3) return res.status(400).json({ error: "bad_request", message: "Lý do từ chối cần từ 3 đến 300 ký tự", fields: { note: "Lý do từ chối cần từ 3 đến 300 ký tự" } });
    return write(res, () => action === "approve" ? thresholds.approve(id, by) : action === "reject" ? thresholds.reject(id, by, note) : thresholds.revert(id, by));
  });
  // no dueAt = "Gọi ngay" (due now, runs on the Hub's next tick)
  r.get("/schedules", (_q, res) => {
    schedules.recoverExpired();
    schedules.followUp(); // A-group follow-up loop: the Hub polls this read, so a not-done notification becomes a due call here
    merchants.mismatchTickets(); // speaker still offline 3 days after the merchant said it works → technical ticket
    res.json({ items: schedules.list(), due: schedules.dueCount(), traffic: schedules.trafficDue(), serverNow: db.now().toISOString(), callWindowOff: callWindowOff() });
  });
  r.post("/schedules", (req, res) => {
    const b = ScheduleBody.safeParse(req.body); if (!b.success) return bad(res);
    // "Gọi ngay" on a do-not-call / risk-hold merchant is refused up front, not queued and then skipped
    const blocked = b.data.dueAt ? [] : rows<{ id: string }>(db.raw, "SELECT DISTINCT merchant_id AS id FROM merchant_flags WHERE flag IN ('do_not_call','suspected_fraud') AND merchant_id IN (SELECT value FROM json_each(?))", JSON.stringify(b.data.merchantIds)).map(r => r.id);
    if (blocked.length) return res.status(409).json({ error: "do_not_call", message: "Merchant đang trong danh sách không gọi, không thể gọi", ids: blocked });
    try { res.json({ items: schedules.create(b.data.merchantIds, new Date(b.data.dueAt ?? db.now()).toISOString(), b.data.reason ?? DEFAULT_SCHEDULE_REASON, b.data.by) }); }
    catch (e) {
      if (!(e instanceof HttpErr)) throw e;
      const missing = (e as { missing?: string[] }).missing; // the Hub shows the message as is
      return res.status(e.status).json({ error: e.code, missing, ...(missing?.length ? { message: `Không tìm thấy merchant: ${missing.join(", ")}` } : {}) });
    }
  });
  r.post("/schedules/:id/cancel", (req, res) => {
    const b = TakeBody.safeParse(req.body); if (!b.success) return bad(res);
    return write(res, () => schedules.cancel(Number(req.params.id), b.data.by));
  });

  // Reset wipes every viewer's state: needs ADMIN_CODE on top of the shared access code; off when ADMIN_CODE is unset. 403, not 401: 401 makes the Hub re-ask for the access code.
  r.post("/reset", (req, res) => {
    if (!adminCode) return res.status(403).json({ error: "reset_disabled" });
    const given = Buffer.from(req.header("x-admin-code") ?? ""), want = Buffer.from(adminCode);
    if (given.length !== want.length || !timingSafeEqual(given, want)) return res.status(403).json({ error: "admin_code" });
    res.json({ merchants: db.reset() });
  });
}
