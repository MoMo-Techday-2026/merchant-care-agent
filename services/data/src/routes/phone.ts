import { timingSafeEqual } from "node:crypto";
import type { Request, Response, Router } from "express";
import { z } from "zod";
import { CALL_SCENARIO_KEYS, LIVE_DEMO_ID, type CallScenario } from "@mca/shared";
import type { Db } from "../db.js";
import { HttpErr } from "../repos/ctx.js";

/** A call id as the phone's calls are made: crypto randomUUID (rings.ts ringOutbound / dial). Named routes (/calls/active …) never match it. */
const CALL_ID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** What a phone session may reach on the data app, deny by default (the guard answers 403 elsewhere): unlock is open, the rest need the newest session.
 * GET /calls/:id answers only the phone merchant's own calls (public.ts). */
export const PHONE_DATA_ROUTES = (q: Request) => (q.method === "GET" && new RegExp(`^/(phone/state|calls/${CALL_ID})$`).test(q.path))
  || (q.method === "POST" && /^\/phone\/(call|diag|invites\/[^/]+\/(answer|decline))$/.test(q.path));
export const PHONE_UNLOCK = (q: Request) => q.method === "POST" && q.path === "/phone/unlock";
const DIAG = z.record(z.string().max(20), z.union([z.string().max(40), z.number(), z.boolean()])).refine(b => Object.keys(b).length <= 20);
/** MERCHANT_VIEW_CODE as the phone's passcode: exactly 6 digits, else the phone is off. */
export const phonePasscode = (v?: string) => (v && /^\d{6}$/.test(v) ? v : undefined);

/** The live phone (/phone, anh Tân's screen) and the Hub's side of it. Phone routes check `res.locals.phone` (set by the guard for a valid session):
 * the Hub's access code reads the state but never answers, declines or dials for the merchant. */
export function registerPhone(r: Router, db: Db, passcode?: string, adminCode?: string) {
  const { rings, schedules } = db.repos;
  const send = (res: Response, op: () => unknown) => {
    try { return res.json(op()); }
    catch (e) { if (e instanceof HttpErr) return res.status(e.status).json({ error: e.code, ...(e.detail ? { message: e.detail } : {}) }); throw e; }
  };
  const phoneOnly = (res: Response) => (res.locals.phone ? true : (res.status(403).json({ error: "phone_only" }), false));

  r.post("/phone/unlock", (req, res) => {
    if (!passcode) return res.status(403).json({ error: "phone_off" });
    const b = z.object({ passcode: z.string().regex(/^\d{6}$/) }).strict().safeParse(req.body);
    // a malformed body is a wrong try too: it is counted like one
    const u = rings.unlock(b.success ? b.data.passcode : "", passcode, req.ip ?? "unknown");
    if ("token" in u) return res.json(u);
    return res.status(u.error === "phone_locked_out" ? 429 : 401).json(u);
  });
  // the phone's own poll runs its merchant's due schedule (an approved incident's call, an Ops callback): it rings within a second of being due
  r.get("/phone/state", (_q, res) => send(res, () => { if (res.locals.phone && schedules.hasDue(LIVE_DEMO_ID)) schedules.claim(undefined, LIVE_DEMO_ID); return rings.state(); }));
  r.post("/phone/invites/:id/answer", (req, res) => phoneOnly(res) && send(res, () => rings.answer(req.params.id)));
  r.post("/phone/invites/:id/decline", (req, res) => phoneOnly(res) && send(res, () => rings.decline(req.params.id)));
  r.post("/phone/call", (_q, res) => phoneOnly(res) && send(res, () => rings.dial()));
  // the phone's audio diagnostics (hub voice.ts phoneDiag): one log line of levels, states and timings, never audio or words; at most 120 a minute per instance
  let diag = { n: 0, at: 0 };
  r.post("/phone/diag", (req, res) => {
    if (!phoneOnly(res)) return;
    const now = Date.now();
    if (now - diag.at >= 60_000) diag = { n: 0, at: now };
    if (++diag.n > 120) return res.status(429).json({ error: "rate_limit" });
    const b = DIAG.safeParse(req.body);
    if (!b.success) return res.status(400).json({ error: "bad_request" });
    console.log(`phone_diag ${JSON.stringify(b.data)}`);
    res.status(204).end();
  });
  // Hub "MoMo gọi ra" to the phone's merchant: rings the phone; the Hub then only listens (GET /calls/:id)
  r.post("/phone/ring", (req, res) => {
    if (res.locals.phone) return res.status(403).json({ error: "phone_scope" });
    const b = z.object({ merchantId: z.literal(LIVE_DEMO_ID), scenario: z.enum(CALL_SCENARIO_KEYS as [CallScenario, ...CallScenario[]]).optional() }).strict().safeParse(req.body);
    return b.success ? send(res, () => rings.ringOutbound(b.data.merchantId, b.data.scenario)) : res.status(400).json({ error: "bad_request" });
  });
  // between two judges: the phone's merchant back to its seed. Admin code on top of the access code, like POST /reset.
  r.post("/phone/reset", (req, res) => {
    if (res.locals.phone || !adminCode) return res.status(403).json({ error: "reset_disabled" });
    const given = Buffer.from(req.header("x-admin-code") ?? ""), want = Buffer.from(adminCode);
    if (given.length !== want.length || !timingSafeEqual(given, want)) return res.status(403).json({ error: "admin_code" });
    db.resetLive();
    res.json({ ok: true });
  });
}
