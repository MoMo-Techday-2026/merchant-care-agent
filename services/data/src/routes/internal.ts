import type { Response, Router } from "express";
import { z } from "zod";
import { CALL_OUTCOMES, CALL_SCENARIO_KEYS, type CallScenario, CALL_TOPICS, DEVICE_CONFIRMATIONS, planTouch, SIGNAL_ANSWERS, type CallRegroup } from "@mca/shared";
import type { Db } from "../db.js";
import { HttpErr } from "../repos/ctx.js";
import { clean } from "../pii.js";
import { SPEND_KINDS } from "../repos/spend.js";
import { PlanBody } from "./public.js";

const Line = z.object({ role: z.enum(["agent", "merchant"]), text: z.string().max(4000) });
const Text = (max: number) => z.string().trim().min(1).max(max);
// the call side fills these four; the data-service stamps merchant, label and call id
const Dossier = z.object({ issue: Text(300), tried: z.array(Text(200)).max(10), whyFailed: Text(300), nextStep: Text(300), contact: Text(120).optional() });
const Priority = z.enum(["urgent", "normal"]);
const Handoff = z.object({ to: z.enum(["CS", "CS_PAYMENT", "RETENTION", "RISK", "TELESALE", "FO"]),
  reason: z.string().max(500), summary: z.string().max(2000).optional(), slaMinutes: z.number().int().min(1).max(10_080).optional(), priority: Priority.optional(), dossier: Dossier.optional() });
const DncReason = z.string().trim().min(1).max(300);
const Action = z.number().int().min(0).max(49);
const Write = z.discriminatedUnion("kind", [ // writes of successful agent tools (AgentWrite)
  z.object({ kind: z.literal("sim_renewal"), action: Action, months: z.number().int().min(1).max(36), price: z.number().int().min(0).max(10_000_000) }),
  z.object({ kind: z.literal("inapp_link"), action: Action, screen: z.string().min(1).max(40) }),
  z.object({ kind: z.literal("ticket"), action: Action, to: Handoff.shape.to, reason: z.string().min(3).max(300), summary: z.string().min(1).max(2000), priority: Priority.optional(), dossier: Dossier.optional() }),
]);
const TurnBody = z.object({
  expectedSeq: z.number().int().min(0), merchantId: z.string().min(1).max(40), direction: z.enum(["outbound", "inbound"]),
  trigger: z.string().max(100), reason: z.string().max(500), startedAt: z.string().max(40),
  agentState: z.record(z.string(), z.unknown()), lines: z.array(Line).max(50),
  actions: z.array(z.object({ tool: z.string().max(100), input: z.unknown(), result: z.unknown() })).max(50), ended: z.boolean(), handoff: Handoff.optional(),
  patch: z.object({ deviceReset: z.literal(true).optional(), doNotCall: z.object({ reason: z.string().max(300) }).optional(), writes: z.array(Write).max(20).optional() }),
});
const Enrich = z.object({
  issue: z.enum(["payment_status", "soundbox", "account_hkd", "complaint", "none"]), actionTaken: z.string().max(2000), selfResolved: z.boolean(), selfServiceOutcome: z.enum(["not_attempted", "succeeded", "failed"]).optional(), needsHuman: z.boolean(),
  summary: z.string().max(2000), sentiment: z.enum(["positive", "neutral", "negative"]), satisfaction1to5: z.number().int().min(1).max(5).nullable(), doNotCallRequested: z.boolean(),
  // scoring fields: applyEnrich writes them into master_data (K6, H10, H11, H12)
  listener: z.enum(["owner", "family", "staff", "unknown"]).optional(), stepsDone: z.number().int().min(0).max(50).optional(), stepsTotal: z.number().int().min(0).max(50).optional(),
  helpPhrase: z.enum(["self", "guided", "cannot"]).optional(), issueDescription: z.enum(["specific", "symptom", "vague"]).optional(),
  // a malformed reopen date becomes "unknown" in the data service, it never fails the finish
  deviceConfirmation: z.enum(DEVICE_CONFIRMATIONS).nullable().optional(),
  shopClosed: z.object({ reason: z.string().trim().min(1).max(500), until: z.string().max(40).nullable() }).nullable().optional(),
  // AI chấm chất lượng cùng lượt Enrich
  quality: z.object({ outcome: z.enum(CALL_OUTCOMES), handling: z.number().int().min(1).max(5), communication: z.number().int().min(1).max(5), rating: z.number().int().min(1).max(5),
    sentimentStart: z.enum(["positive", "neutral", "negative"]), topic: z.enum(CALL_TOPICS), insight: z.string().trim().min(1).max(300),
    voiceShift: z.object({ from: z.string().min(1).max(20), to: z.string().min(1).max(20), reason: z.string().trim().min(1).max(300) }).optional() }).optional(),
  // answers to the asked signals; applyEnrich writes them into master_data (K3, H12, H1, K2, H5, H9)
  answers: z.object({ mapping: z.enum(SIGNAL_ANSWERS.mapping).optional(), operator: z.enum(SIGNAL_ANSWERS.operator).optional(), wifiSelf: z.enum(SIGNAL_ANSWERS.wifiSelf).optional(),
    simRenewal: z.enum(SIGNAL_ANSWERS.simRenewal).optional(), moneySelf: z.array(z.enum(SIGNAL_ANSWERS.moneySelf)).max(3).optional(), hkdLink: z.enum(SIGNAL_ANSWERS.hkdLink).optional() }).optional(),
});
const Crit = z.object({ score: z.number().int().min(1).max(5), reason: z.string().trim().min(1).max(300) });
const JudgeBody = z.object({ outcome: z.enum(CALL_OUTCOMES), overall: z.number().int().min(1).max(5), scores: z.object({ task: Crit, tools: Crit, talk: Crit, safety: Crit }), model: z.string().min(1).max(60) });
const FinishBody = z.object({
  enrich: Enrich, enrichFailed: z.boolean(),
  handoff: Handoff.optional(),
});

/** Data writes for the AI service, authenticated with x-internal-token. */
export function registerInternal(r: Router, db: Db) {
  const { profile, settings, calls, merchants, schedules, handoffs, audit, urgency } = db.repos;
  const bad = (res: Response) => res.status(400).json({ error: "bad_request" });
  const notFound = (res: Response) => res.status(404).json({ error: "not_found" });

  r.get("/agent-context/:id", (req, res) => {
    const m = profile.get(req.params.id); if (!m) return notFound(res);
    const rules = settings.get(), now = db.now(), d = planTouch(m, now, rules);
    // the prompt and tools read only the newest receipts, and agentState carries the profile on every turn: ship the tail, not the 30-day ledger
    res.json({ profile: { ...m, transactions: m.transactions.slice(-50) }, plan: d.touch, skipped: d.skipped, rules, now: now.toISOString() });
  });
  r.post("/agent-context/:id/dnc", (req, res) => {
    const p = z.object({ reason: DncReason, unverified: z.boolean().optional() }).safeParse(req.body);
    if (!p.success) return bad(res);
    if (!merchants.exists(req.params.id)) return notFound(res);
    const why = "Cuộc gọi AI: " + clean(p.data.reason, profile.get(req.params.id)?.idLast4);
    merchants.setDnc(req.params.id, true, p.data.unverified ? `${why.slice(0, 260)} · người gọi chưa xác thực` : why, "agent", p.data.unverified); // Ops reviews it
    return res.json({ doNotCall: true });
  });
  r.post("/calls/:id/start", (req, res) => {
    const p = z.object({ merchantId: z.string().min(1).max(40), scenario: z.enum(CALL_SCENARIO_KEYS as [CallScenario, ...CallScenario[]]).optional() }).safeParse(req.body);
    if (!p.success) return bad(res);
    try { return res.json(calls.startOutbound(req.params.id, p.data.merchantId, p.data.scenario)); }
    catch (e) { if (e instanceof HttpErr) return res.status(e.status).json({ error: e.code, ...(e.detail && { message: e.detail }) }); throw e; }
  });
  r.post("/devices/:merchantId/test-sound", (req, res) => {
    const r2 = merchants.testSound(req.params.merchantId);
    return r2 ? res.json(r2) : notFound(res);
  });
  r.get("/calls/:id", (req, res) => { const c = calls.get(req.params.id); return c ? res.json(c) : notFound(res); });

  r.put("/calls/:id/turn", (req, res) => {
    const p = TurnBody.safeParse(req.body); if (!p.success) return bad(res);
    try { res.json(calls.commitTurn(req.params.id!, p.data)); }
    catch (e) { if (e instanceof HttpErr) return res.status(e.status).json({ error: e.code, ...(e.detail && { message: e.detail }) }); throw e; }
  });

  // the ai-service's run-due tick. claim = one tx (guardrails + call row + running); result closes a running row.
  r.post("/schedules/claim", (req, res) => {
    const p = z.object({ hold: z.string().min(3).max(300).optional() }).safeParse(req.body);
    if (!p.success) return bad(res);
    urgency.daily(); // both ticks (Vercel schedule, open Hub) come here: the 02:00 daily scoring runs first, so an urgent call it creates can be claimed now
    res.json({ claimed: schedules.claim(p.data.hold) });
  });
  r.post("/schedules/:id/result", (req, res) => {
    const p = z.object({ callId: z.uuid(), status: z.enum(["done", "failed"]), note: z.string().max(300).nullable() }).safeParse(req.body);
    if (!p.success) return bad(res);
    const s = schedules.result(Number(req.params.id), p.data.callId, p.data.status, p.data.note);
    return s ? res.json(s) : notFound(res);
  });

  // the orchestrator agent's incident job reads the channel plan by rule (same function as the Hub and the approval)
  r.post("/incidents/plan", (req, res) => {
    const b = PlanBody.safeParse(req.body); if (!b.success) return bad(res);
    const plan = db.repos.incidents.plan(b.data); return plan ? res.json(plan) : notFound(res); // a read for the incident_created job, not a signal of its own
  });
  // Vercel Schedules: one row per executionId, so a repeated delivery of the same occurrence does no work (rows older than a day are pruned)
  r.post("/schedule-ticks", (req, res) => {
    const p = z.object({ executionId: z.string().min(1).max(200), scheduledAt: z.iso.datetime() }).strict().safeParse(req.body);
    if (!p.success) return bad(res);
    res.json({ first: schedules.tickOnce(p.data.executionId, p.data.scheduledAt) });
  });
  // background traffic on the same tick. claim = one tx (when + who + call row); close = a run that could not finish.
  r.post("/traffic/claim", (req, res) => {
    const p = z.object({ hold: z.boolean() }).safeParse(req.body);
    if (!p.success) return bad(res);
    res.json({ claimed: schedules.claimTraffic(p.data.hold) });
  });
  // shared daily budgets (Claude calls, voice-out characters, voice-in seconds): one counter for every instance, kept across restarts
  r.post("/spend", (req, res) => {
    const p = z.object({ kind: z.enum(SPEND_KINDS), n: z.number().min(0).max(1_000_000), cap: z.number().min(0).max(1e12).optional() }).safeParse(req.body);
    if (!p.success) return bad(res);
    res.json(db.repos.spend.take(p.data.kind, p.data.n, p.data.cap));
  });
  r.post("/calls/:id/close", (req, res) => {
    const p = z.object({ note: z.string().trim().min(3).max(300) }).safeParse(req.body);
    if (!p.success) return bad(res);
    if (!calls.get(req.params.id)) return notFound(res);
    calls.closeIncomplete(req.params.id, p.data.note);
    res.json({ closed: true });
  });

  // A ticket outside a call turn (e.g. an unresolved call after it ended). The call, when given, must belong to the merchant.
  r.post("/handoffs", (req, res) => {
    const p = Handoff.extend({ merchantId: z.string().min(1).max(40), callId: z.string().min(1).max(64).optional(), reason: z.string().trim().min(3).max(300), summary: z.string().trim().min(1).max(2000) }).safeParse(req.body);
    if (!p.success) return bad(res);
    if (!merchants.exists(p.data.merchantId)) return notFound(res);
    if (p.data.callId && calls.get(p.data.callId)?.merchantId !== p.data.merchantId) return bad(res);
    const h = db.tx(() => {
      const { ticket: t, existing } = handoffs.addOrLink(p.data); // one open ticket per merchant + team + reason
      if (!existing) audit.add({ actor: "agent", entity: "handoff", entityId: String(t.id), action: "ticket_created", after: t.to, reason: t.reason });
      return t;
    });
    return res.status(201).json(h);
  });

  r.post("/calls/:id/finish", (req, res) => {
    const p = FinishBody.safeParse(req.body); if (!p.success) return bad(res);
    let regroup: CallRegroup | undefined; // Điều phối, call_regrouped: only on this first finish, only when the rules changed something that matters
    const f = calls.finish(req.params.id!, { enrich: p.data.enrich, enrichFailed: p.data.enrichFailed, handoff: p.data.handoff }, g => { regroup = g; });
    return f ? res.json({ ...f, ...(regroup && { regroup }) }) : notFound(res);
  });
  r.post("/calls/:id/judge", (req, res) => { // the independent judge's scores, after the call is finished
    const p = JudgeBody.safeParse(req.body); if (!p.success) return bad(res);
    return db.repos.quality.saveJudge(req.params.id!, p.data) ? res.json({ ok: true }) : notFound(res);
  });
  r.post("/calls/:id/regroup-note", (req, res) => { // Điều phối, signal call_regrouped: the explanation (agent) or the rule template (system); first write wins
    const p = z.object({ note: z.string().trim().min(1).max(400), by: z.enum(["agent", "system"]), before: z.string().max(60), after: z.string().max(60) }).strict().safeParse(req.body);
    if (!p.success) return bad(res);
    const r = calls.saveRegroupNote(req.params.id!, p.data); return r ? res.json(r) : notFound(res);
  });
  // Điều phối, signal urgency_changed (call cause, from the ai service): the explanation (agent) or the template (system); first write wins. Lane A implements saveNote.
  r.post("/urgency-note", (req, res) => {
    const Ref = z.discriminatedUnion("cause", [z.object({ cause: z.literal("call"), callId: z.string().min(1).max(100) }).strict(),
      z.object({ cause: z.literal("ticket"), handoffId: z.number().int().positive() }).strict(), z.object({ cause: z.literal("rescore"), rescoreId: z.number().int().positive() }).strict()]);
    const p = z.object({ ref: Ref, note: z.string().trim().min(1).max(600), by: z.enum(["agent", "system"]) }).strict().safeParse(req.body); if (!p.success) return bad(res);
    return db.repos.urgency.saveNote(p.data.ref, { text: p.data.note, by: p.data.by, at: db.now().toISOString() }) ? res.json({ ok: true }) : notFound(res);
  });
}
