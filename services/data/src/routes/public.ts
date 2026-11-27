import { timingSafeEqual } from "node:crypto";
import type { Response, Router } from "express";
import { z } from "zod";
import type { Db } from "../db.js";
import { HttpErr } from "../repos/ctx.js";
import { incidentSeverities, incidentSystems } from "../repos/incidents.js";
import { RuleConfigSchema } from "../repos/settings.js";
import { DEFAULT_SCHEDULE_REASON } from "../repos/schedules.js";

const Reason = z.string().trim().min(3).max(300);
const By = z.string().trim().min(1).max(60);
const GroupBody = z.object({ group: z.enum(["A", "B", "C"]).nullable(), reason: Reason, by: By });
const DncBody = z.object({ doNotCall: z.boolean(), reason: Reason, by: By });
const ScopeList = z.array(z.string().trim().min(1).max(100)).max(20).optional();
const Message = z.object({
  approvedMessage: z.string().trim().max(800),
  soundboxText: z.string().trim().max(220),
  inapp: z.object({ title: z.string().trim().max(30), body: z.string().trim().max(120) }),
});
const IncidentBody = Message.extend({
  title: z.string().trim().min(6).max(180), description: z.string().trim().max(2000).default(""),
  severity: z.enum(incidentSeverities), system: z.enum(incidentSystems),
  scope: z.object({ provinces: ScopeList, models: ScopeList, providers: ScopeList, merchantIds: ScopeList }),
  etaText: z.string().trim().max(100).default(""), startedAt: z.iso.datetime().optional(), by: By,
});
const Version = z.number().int().min(1);
const ApproveBody = z.object({
  action: z.enum(["approve","reject","changes"]), expectedVersion: Version, by: By, reason: Reason.optional(),
  message: z.union([z.string().trim().min(1).max(800),Message]).optional(),
}).refine(b=>b.action==="approve" || !!b.reason);
const StatusBody = z.object({ status:z.enum(["MITIGATED","RESOLVED","FOLLOWING_UP","CLOSED"]), expectedVersion:Version, by:By });
const IdempotencyKey=z.string().trim().min(1).max(100);
const TakeBody = z.object({ by: By });
const DoneBody = z.object({ by: By, note: Reason });
const SettingsBody = z.object({ rules: RuleConfigSchema, reason: Reason, by: By });
const Merchants = z.object({ review: z.literal("1").optional(), group: z.enum(["A", "B", "C"]).optional(), q: z.string().max(100).optional() });
const Lookup = z.object({ q: z.string().max(40).default("") });
const Calls = z.object({ merchantId: z.string().max(40).optional(), limit: z.coerce.number().int().min(1).max(100).optional() });
const ScheduleBody = z.object({ merchantIds: z.array(z.string().trim().min(1).max(40)).min(1).max(100), dueAt: z.iso.datetime({ offset: true }).optional(), reason: Reason.optional(), by: By });
const Handoffs = z.object({ status: z.enum(["open", "all"]).default("open"), team: z.enum(["CS", "CS_PAYMENT", "RETENTION", "RISK", "TELESALE", "FO", "INCIDENT_P1"]).optional() });

export function registerPublic(r: Router, db: Db, adminCode?: string) {
  const { merchants, calls, handoffs, incidents, settings, views, schedules } = db.repos;
  const bad = (res: Response) => res.status(400).json({ error: "bad_request" });
  const notFound = (res: Response) => res.status(404).json({ error: "not_found" });

  r.get("/merchants", (req, res) => {
    const q = Merchants.safeParse(req.query); if (!q.success) return bad(res);
    res.json({ items: merchants.rows({ review: !!q.data.review, group: q.data.group, q: q.data.q }), serverNow: db.now().toISOString() });
  });
  r.get("/merchants/lookup", (req, res) => { const q = Lookup.safeParse(req.query); return q.success ? res.json({ items: merchants.lookup(q.data.q) }) : bad(res); }); // before /:id
  r.get("/merchants/:id", (req, res) => { const d = merchants.detail(req.params.id); return d ? res.json(d) : notFound(res); });

  r.patch("/merchants/:id/group", (req, res) => { // FR-04: override needs a reason; the reason is kept as a learning label
    const b = GroupBody.safeParse(req.body); if (!b.success) return bad(res);
    if (!merchants.exists(req.params.id)) return notFound(res);
    merchants.setGroup(req.params.id, b.data.group, b.data.reason, b.data.by);
    res.json(merchants.detail(req.params.id));
  });
  r.patch("/merchants/:id/dnc", (req, res) => { // FR-19: Ops remove / restore with a reason
    const b = DncBody.safeParse(req.body); if (!b.success) return bad(res);
    if (!merchants.exists(req.params.id)) return notFound(res);
    merchants.setDnc(req.params.id, b.data.doNotCall, b.data.reason, b.data.by);
    res.json(merchants.detail(req.params.id));
  });
  r.get("/dnc", (_q, res) => res.json({ items: merchants.dncList() }));

  r.get("/calls", (req, res) => { const q = Calls.safeParse(req.query); return q.success ? res.json({ items: calls.list(q.data) }) : bad(res); });
  r.get("/calls/:id", (req, res) => { const v = calls.view(req.params.id); return v ? res.json(v) : notFound(res); }); // polled by the console to resync after a dropped SSE stream (CR-A#2)

  r.get("/handoffs", (req, res) => { const q = Handoffs.safeParse(req.query); return q.success ? res.json({ items: handoffs.list(q.data.status === "open", q.data.team) }) : bad(res); });
  r.post("/handoffs/:id/take", (req, res) => {
    const b = TakeBody.safeParse(req.body); if (!b.success) return bad(res);
    const h = handoffs.take(Number(req.params.id), b.data.by);
    if (h === undefined) return notFound(res);
    if (h === "taken") return res.status(409).json({ error: "already_taken" });
    res.json(h);
  });
  r.post("/handoffs/:id/done", (req, res) => {
    const b = DoneBody.safeParse(req.body); if (!b.success) return bad(res);
    const h = handoffs.done(Number(req.params.id), b.data.by, b.data.note);
    if (h === undefined) return notFound(res);
    if (h === "not_taken") return res.status(409).json({ error: "not_taken" });
    res.json(h);
  });

  r.get("/settings", (_q, res) => res.json(settings.view()));
  r.put("/settings", (req, res) => { const b = SettingsBody.safeParse(req.body); if (!b.success) return bad(res); res.json(settings.put(b.data.rules, b.data.by, b.data.reason)); });
  r.get("/users", (_q, res) => res.json({ items: merchants.users() }));

  r.get("/incidents", (_q, res) => res.json({ items: incidents.list(), serverNow: db.now().toISOString() }));
  r.get("/views/dashboard", (_q, res) => res.json(views.dashboard()));
  r.get("/incidents/catalog", (_q,res)=>res.json(incidents.catalog()));
  r.get("/incidents/:id", (req,res)=>{
    const value=incidents.get(req.params.id); return value?res.json(value):notFound(res);
  });
  const write=(res:Response, operation:()=>unknown)=>{
    try { return res.json(operation()); }
    catch (e) { if (e instanceof HttpErr) return res.status(e.status).json({error:e.code}); throw e; }
  };
  r.post("/incidents", (req,res)=>{
    const b=IncidentBody.safeParse(req.body),key=IdempotencyKey.safeParse(req.get("Idempotency-Key"));
    if (!b.success || !key.success) return bad(res);
    return write(res,()=>incidents.create(b.data,key.data));
  });
  r.post("/incidents/:id/approve", (req,res)=>{
    const b=ApproveBody.safeParse(req.body);
    return b.success?write(res,()=>incidents.approve(req.params.id,b.data)):bad(res);
  });
  r.post("/incidents/:id/status", (req,res)=>{
    const b=StatusBody.safeParse(req.body);
    return b.success?write(res,()=>incidents.status(req.params.id,b.data.status,b.data.expectedVersion,b.data.by)):bad(res);
  });
  // FR-20/US-09: no dueAt = "Gọi ngay" (due now, runs on the Hub's next tick)
  r.get("/schedules", (_q, res) => {
    schedules.recoverExpired();
    res.json({ items: schedules.list(), due: schedules.dueCount(), serverNow: db.now().toISOString() });
  });
  r.post("/schedules", (req, res) => {
    const b = ScheduleBody.safeParse(req.body); if (!b.success) return bad(res);
    try { res.json({ items: schedules.create(b.data.merchantIds, new Date(b.data.dueAt ?? db.now()).toISOString(), b.data.reason ?? DEFAULT_SCHEDULE_REASON, b.data.by) }); }
    catch (e) { if (e instanceof HttpErr) return res.status(e.status).json({ error: e.code, missing: (e as { missing?: string[] }).missing }); throw e; }
  });
  r.post("/schedules/:id/cancel", (req, res) => {
    const b = TakeBody.safeParse(req.body); if (!b.success) return bad(res);
    return write(res, () => schedules.cancel(Number(req.params.id), b.data.by));
  });

  // Reset wipes every viewer's state (R32): needs ADMIN_CODE on top of the shared access code; off when ADMIN_CODE is unset. 403, not 401: 401 makes the Hub re-ask for the access code.
  r.post("/reset", (req, res) => {
    if (!adminCode) return res.status(403).json({ error: "reset_disabled" });
    const given = Buffer.from(req.header("x-admin-code") ?? ""), want = Buffer.from(adminCode);
    if (given.length !== want.length || !timingSafeEqual(given, want)) return res.status(403).json({ error: "admin_code" });
    res.json({ merchants: db.reset() });
  });
}
