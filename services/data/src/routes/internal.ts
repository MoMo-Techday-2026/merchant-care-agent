import type { Response, Router } from "express";
import { z } from "zod";
import { planTouch } from "@mca/shared";
import type { Db } from "../db.js";
import { HttpErr } from "../repos/ctx.js";

const Line = z.object({ role: z.enum(["agent", "merchant"]), text: z.string().max(4000) });
const TurnBody = z.object({
  expectedSeq: z.number().int().min(0), merchantId: z.string().min(1).max(40), direction: z.enum(["outbound", "inbound"]),
  trigger: z.string().max(100), reason: z.string().max(500), startedAt: z.string().max(40),
  agentState: z.record(z.string(), z.unknown()), lines: z.array(Line).max(50),
  actions: z.array(z.object({ tool: z.string().max(100), input: z.unknown(), result: z.unknown() })).max(50), ended: z.boolean(),
  patch: z.object({ deviceReset: z.literal(true).optional(), doNotCall: z.object({ reason: z.string().max(300) }).optional() }),
});
const Enrich = z.object({
  issue: z.enum(["payment_status", "soundbox", "account_hkd", "complaint", "none"]), actionTaken: z.string().max(2000), selfResolved: z.boolean(), needsHuman: z.boolean(),
  summary: z.string().max(2000), sentiment: z.enum(["positive", "neutral", "negative"]), satisfaction1to5: z.number().int().min(1).max(5).nullable(), doNotCallRequested: z.boolean(),
});
const FinishBody = z.object({
  enrich: Enrich, enrichFailed: z.boolean(),
  handoff: z.object({ to: z.enum(["CS", "CS_PAYMENT", "RETENTION", "RISK", "TELESALE", "FO"]), reason: z.string().max(500), summary: z.string().max(2000).optional() }).optional(),
});

/** Service-to-service API for the ai-service (behind x-internal-token). Contract unchanged since T3. */
export function registerInternal(r: Router, db: Db) {
  const { profile, settings, calls } = db.repos;
  const bad = (res: Response) => res.status(400).json({ error: "bad_request" });
  const notFound = (res: Response) => res.status(404).json({ error: "not_found" });

  r.get("/agent-context/:id", (req, res) => {
    const m = profile.get(req.params.id); if (!m) return notFound(res);
    const rules = settings.get(), now = db.now(), d = planTouch(m, now, rules);
    // the prompt and tools read only the newest receipts, and agentState carries the profile on every turn: ship the tail, not the 30-day ledger
    res.json({ profile: { ...m, transactions: m.transactions.slice(-50) }, plan: d.touch, skipped: d.skipped, rules, now: now.toISOString() });
  });
  r.get("/calls/:id", (req, res) => { const c = calls.get(req.params.id); return c ? res.json(c) : notFound(res); });

  r.put("/calls/:id/turn", (req, res) => {
    const p = TurnBody.safeParse(req.body); if (!p.success) return bad(res);
    try { res.json(calls.commitTurn(req.params.id!, p.data)); }
    catch (e) { if (e instanceof HttpErr) return res.status(e.status).json({ error: e.code }); throw e; }
  });

  r.post("/calls/:id/finish", (req, res) => {
    const p = FinishBody.safeParse(req.body); if (!p.success) return bad(res);
    const f = calls.finish(req.params.id!, { enrich: p.data.enrich, enrichFailed: p.data.enrichFailed, handoff: p.data.handoff });
    return f ? res.json(f) : notFound(res);
  });
}
