import type { Response, Router } from "express";
import { z } from "zod";
import type { Db } from "../db.js";
import { RuleConfigSchema } from "../repos/settings.js";

const Reason = z.string().trim().min(3).max(300);
const By = z.string().trim().min(1).max(60);
const GroupBody = z.object({ group: z.enum(["A", "B", "C"]).nullable(), reason: Reason, by: By });
const DncBody = z.object({ doNotCall: z.boolean(), reason: Reason, by: By });
const IncidentBody = z.object({ title: z.string().trim().min(1).max(200), approvedMessage: z.string().trim().min(1).max(800), etaText: z.string().trim().min(1).max(100) });
const TakeBody = z.object({ by: By });
const DoneBody = z.object({ by: By, note: Reason });
const SettingsBody = z.object({ rules: RuleConfigSchema, reason: Reason, by: By });
const Merchants = z.object({ review: z.literal("1").optional(), group: z.enum(["A", "B", "C"]).optional(), q: z.string().max(100).optional() });
const Lookup = z.object({ q: z.string().max(40).default("") });
const Calls = z.object({ merchantId: z.string().max(40).optional(), limit: z.coerce.number().int().min(1).max(100).optional() });
const Handoffs = z.object({ status: z.enum(["open", "all"]).default("open"), team: z.enum(["CS", "CS_PAYMENT", "RETENTION", "RISK", "TELESALE", "FO", "INCIDENT_P1"]).optional() });

export function registerPublic(r: Router, db: Db) {
  const { merchants, calls, handoffs, incidents, settings, views } = db.repos;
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
  r.post("/incident", (req, res) => { const b = IncidentBody.safeParse(req.body); return b.success ? res.json(incidents.openAll(b.data)) : bad(res); }); // legacy broadcast-all until T7
  r.delete("/incident", (_q, res) => res.json({ closed: incidents.closeAll() }));
  r.post("/reset", (_q, res) => res.json({ merchants: db.reset() }));
}
