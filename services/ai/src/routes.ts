import { actionKb, mockKb } from "./kb/mock.js";
import express, { type Response, type Router } from "express";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { CALL_SCENARIO_KEYS, isLiveDemo, type CallScenario, type IncidentPlan, type ThresholdAgentInput, type UrgencyChange } from "@mca/shared";
import { createLlm, dailyBudget, DailyCapError, limitLlm, type Budget, type Llm } from "./llm.js";
import type { KbEntry } from "./kb/search.js";
import Anthropic from "@anthropic-ai/sdk";
import { backgroundPersona, inboundIssue, type Persona } from "./sim/merchantSim.js";
import { handleSignal, OrchestratorError } from "./agents/orchestrator.js";
import { synthesize, warmTts } from "./tts.js";
import { OPENING } from "./agents/call.js";
import { TTS_RATES } from "./voiceCard.js";
import { STT_TYPES, transcribe } from "./stt.js";
import { httpPort, type DataPort } from "./dataPort.js";
import { autoPlay, CallError, finishCall, openTurn, runTurn, withLock, type WireEvent } from "./callService.js";

const readJson = <T>(rel: string, fallback: T): T => { try { return JSON.parse(readFileSync(new URL(rel, import.meta.url), "utf8")); } catch { return fallback; } };

const TurnBody = z.object({ callId: z.string().uuid(), merchantId: z.string().min(1).max(40), direction: z.enum(["outbound", "inbound"]), utterance: z.string().trim().min(1).max(1000).nullable(), seq: z.number().int().min(0).max(200),
  scenario: z.enum(CALL_SCENARIO_KEYS as [CallScenario, ...CallScenario[]]).optional() });
const MerchantRef = z.object({ merchantId: z.string().min(1).max(40) });
const pct = z.number().int().min(0).max(100), count = z.number().int().min(0).max(1_000_000);
/** CONTRACT (threshold mode): numbers and one direction word only; an unknown key anywhere is refused, so no id, name or Ops reason can ride along. */
const ThresholdInput: z.ZodType<ThresholdAgentInput> = z.object({
  current: z.number().min(0).max(1), proposed: z.number().min(0).max(1), direction: z.enum(["lower", "raise"]),
  deciding: z.object({ from: pct, to: pct, n: count, kept: count, ratePct: pct, lowPct: pct }).strict(),
  bands: z.array(z.object({ from: pct, to: pct, n: count, kept: count }).strict()).max(20),
  windowDays: z.number().int().min(1).max(365), minLabels: count, lowerLowPct: pct, raiseTargetPct: pct,
}).strict();
const ThresholdBody = z.object({ mode: z.literal("threshold"), input: ThresholdInput }).strict();
/** urgency_changed from the data service: ref + the stored UrgencyChange (lane B may tighten the change schema). */
const UrgencyBody = z.object({ mode: z.literal("urgency"), ref: z.object({ cause: z.enum(["call", "ticket", "rescore"]) }).passthrough(),
  change: z.object({ cause: z.enum(["rescore", "call", "ticket"]), merchantId: z.string().min(1).max(100) }).passthrough() }).strict();
const ScopeList = z.array(z.string().max(100)).max(20).optional();
const Scope = z.object({ provinces: ScopeList, models: ScopeList, providers: ScopeList, merchantIds: z.array(z.string().max(40)).max(5000).optional() });
/** Backward compatible: the old body (incident + affectedCount) still drafts; incidentId (approval page) or scope + severity (create page) adds the rule plan and the approver note. */
const DraftBody = z.object({
  incident: z.object({ title: z.string().max(200), description: z.string().max(2000), etaText: z.string().max(100) }), affectedCount: z.number().int().min(0),
  incidentId: z.string().min(1).max(60).optional(), severity: z.enum(["P1", "P2", "P3", "P4"]).optional(), system: z.string().max(40).optional(), scope: Scope.optional(),
}).refine(b => !(b.incidentId && b.scope));
const DEFAULT_PERSONA: Persona = { style: "Chủ cửa hàng bình thường, trả lời ngắn.", facts: [], goal: "Được hỗ trợ nhanh." };
const SCHEDULE_RUN_MS = 240_000; // leave time for cleanup within the 300 s function
const ENRICH_RESERVE_MS = 30_000; // pacing never eats into the last 30 s of a run: Enrich still fits
/** Background and scheduled runs speak at listening speed unless SIM_PACE=off (tests). */
const paceUntil = () => process.env.SIM_PACE === "off" ? 0 : Date.now() + SCHEDULE_RUN_MS - ENRICH_RESERVE_MS;
const AUTO_CAP_NOTE = "Hết hạn mức gọi tự động hôm nay";
/** Vercel Schedules tick: an occurrence older than this (delivered after an outage) does no work; covers the 1-minute jitter of a Pro schedule. */
export const TICK_MAX_LATE_MS = 120_000;
const AUTO_RESERVE = 10; // background traffic stops this many calls before the auto cap, so a threshold rationale (2–4 calls) still runs on a busy day
/** Routes that spend Claude or Google per request (call start + turns, call end/Enrich, unattended runs, voice out, voice in, incident draft): the guard's per-IP cost window. */
export const COSTLY_ROUTES = /^\/(calls\/turn|calls\/[^/]+\/end|schedules\/run-due|tts|stt|incidents\/draft)$/;
const SSE = { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" };
/** What a live-phone session may reach on the ai app (guard PhoneGuard.allow); each handler then checks the call is the phone merchant's. */
export const PHONE_AI_ROUTES = (q: { method: string; path: string }) => q.method === "POST" && /^\/(calls\/turn|calls\/[^/]+\/end|stt|tts)$/.test(q.path);

export function registerRoutes(r: Router, deps: { llm?: Llm; simLlm?: Llm; kb?: KbEntry[]; kbPath?: string; tts?: (t: string, signal?: AbortSignal, rate?: number) => Promise<Buffer | null>; port?: DataPort; dailyCap?: number; scheduleCap?: number; ttsDailyChars?: number;
  stt?: typeof transcribe; sttDailySeconds?: number; internal?: Router; judgeLlm?: Llm; regroupLlm?: Llm; waitUntil?: (p: Promise<unknown>) => void } = {}) {
  const base = deps.llm ?? createLlm();
  const simBase = deps.simLlm ?? deps.llm ?? createLlm(undefined, process.env.SIM_MODEL || "claude-haiku-5-5"); // the merchant side runs on SIM_MODEL, the agent keeps CLAUDE_MODEL
  const port = deps.port ?? httpPort(process.env.DATA_URL ?? "http://127.0.0.1:8081", process.env.INTERNAL_TOKEN ?? "");
  // budgets live in the data DB when the port offers it: one count for every instance, kept across cold starts (else per-instance memory)
  // fail-open — a network/DB error on the counter is logged and the turn goes on; only an explicit "over the cap" (ok: false) refuses
  const openOnError = <T>(kind: string, p: Promise<T>, fallback: T) => p.catch((e: unknown) => { console.error("budget_unavailable", kind, e instanceof Error ? e.message : e); return fallback; });
  const budget = (kind: "live" | "auto" | "tts" | "stt", cap: number): Budget => port.spend ? {
    left: async () => openOnError(kind, port.spend!(kind, 0, cap).then(r => r.left), cap),
    take: async n => openOnError(kind, port.spend!(kind, n, cap).then(r => r.ok), true),
    add: async n => { await openOnError(kind, port.spend!(kind, n), undefined); },
  } : dailyBudget(cap);
  // Lanes split by "is a person waiting", not by agent (the names are spend.kind values on prod: never rename). Agent · job → lane, model:
  //   Điều phối · merchant_registered, incident_created → live, CLAUDE_MODEL   ·   Điều phối · threshold_proposal → auto, AUTO_MODEL
  //   Callbot → live when a person starts the call (CLAUDE_MODEL), auto for schedules and background traffic (AUTO_MODEL)
  //   Cập nhật hồ sơ (Enrich) → auto, AUTO_MODEL   ·   Đánh giá (Judge) → auto, JUDGE_MODEL   ·   simulated merchant (not an agent) → auto, SIM_MODEL
  const live = budget("live", deps.dailyCap ?? Infinity), autoBudget = budget("auto", deps.scheduleCap ?? Infinity);
  const { llm, check: checkBudget } = limitLlm(base, live);
  // Unattended calls (schedules + background traffic) run the agent on Haiku; only live calls a person starts use CLAUDE_MODEL (Opus).
  const autoBase = deps.llm ?? createLlm(undefined, process.env.AUTO_MODEL || "claude-haiku-5-5");
  const auto = limitLlm(autoBase, autoBudget); // scheduled runs and background traffic never spend the live budget
  const simAuto = limitLlm(simBase, autoBudget).llm;
  const ttsBudget = budget("tts", deps.ttsDailyChars ?? Infinity);
  const sttBudget = budget("stt", deps.sttDailySeconds ?? Infinity);
  const useMockKb = process.env.KB_MODE === "mock" && !deps.kbPath;
  const loaded = deps.kb ?? (useMockKb ? mockKb : readJson<KbEntry[]>(deps.kbPath ?? "./kb/kb.json", []));
  if (!deps.kb && loaded.length === 0) throw new Error("kb.json missing: run npm run kb"); // a silent empty KB would make the agent answer without grounding
  const kb = deps.kb ?? [...loaded, ...actionKb]; // SIM renewal + HKD upgrade grounding
  // the independent judge runs on JUDGE_MODEL (stronger than the auto agent) and draws on the auto budget
  // an injected test llm gets no judge unless one is passed: the scripted fakes never see the extra call
  const judgeBase = deps.judgeLlm ?? (deps.llm ? undefined : createLlm(undefined, process.env.JUDGE_MODEL || "claude-sonnet-5-5"));
  const judgeLlm = judgeBase && limitLlm(judgeBase, autoBudget).llm;
  // Điều phối, call_regrouped: AUTO_MODEL on the auto budget, yielding the last AUTO_RESERVE calls to the threshold rationale; an injected test llm gets the template only unless one is passed (like the judge)
  const regroupLlm = deps.regroupLlm ? limitLlm(deps.regroupLlm, autoBudget).llm : deps.llm ? undefined : auto.llm;
  const cd = { port, llm, kb, enrichLlm: auto.llm, judgeLlm, waitUntil: deps.waitUntil, regroupLlm, autoLow: async () => (await autoBudget.left()) <= AUTO_RESERVE }; // Enrich + chấm điểm on AUTO_MODEL, auto budget
  const personas = readJson<Record<string, Persona>>("../../../seed/personas.json", {});
  if (Object.keys(personas).length === 0) throw new Error("seed/personas.json missing"); // same as the KB check: no silent default personas
  const tts = deps.tts ?? synthesize;
  // the AI disclosure opening every call is synthesized at instance start, once per speaking rate (~150 chars, outside the daily TTS count)
  if (!deps.tts) for (const rate of TTS_RATES) warmTts(OPENING, rate);
  const stt = deps.stt ?? transcribe;
  const bad = (res: Response) => res.status(400).json({ error: "bad_request" });
  const fail = (res: Response, e: unknown) => {
    if (e instanceof DailyCapError) return res.status(429).json({ error: "daily_cap" });
    if (e instanceof CallError) return res.status(e.status).json({ error: e.code });
    console.error(e);
    // transient: client may retry the same request
    if (e instanceof Anthropic.RateLimitError) return res.status(503).json({ error: "busy", retryable: true });
    res.status(502).json({ error: "agent_failed" });
  };

  /** Single driver: a call of the live phone's merchant is driven by the phone only (the Hub listens: 409); a phone session drives only that merchant's existing calls (403). */
  async function phoneScope(res: Response, merchantId: string | undefined): Promise<boolean> {
    const phone = !!res.locals.phone;
    if (phone && (!merchantId || !isLiveDemo(merchantId))) { res.status(403).json({ error: "phone_scope" }); return false; }
    if (!phone && merchantId && isLiveDemo(merchantId)) { res.status(409).json({ error: "phone_call", message: "Cuộc gọi của quán này diễn ra trên điện thoại của chủ quán" }); return false; }
    return true;
  }
  const callMerchant = async (id: string) => (await port.getCall(id))?.merchantId;
  const openPhoneCalls = new Map<string, number>(); // callId → until: voice in/out of an open phone call, re-checked every 30 s (one data read, not one per sentence)
  // afterEnd (TTS only): the AI's goodbye is fetched while its turn commits the end (a handoff's line even after it), so an ended call of
  // the phone's merchant may still be read aloud; its mic (STT) stops at the end. The daily TTS budget bounds it like any other line.
  async function phoneVoice(req: express.Request, res: Response, afterEnd = false): Promise<boolean> {
    if (!res.locals.phone) return true;
    const id = req.get("x-call-id") ?? "", t = Date.now();
    if ((openPhoneCalls.get(id) ?? 0) > t) return true;
    const c = id ? await port.getCall(id).catch(() => null) : null;
    if (!c || !isLiveDemo(c.merchantId) || (c.ended && !afterEnd)) { res.status(403).json({ error: "phone_scope" }); return false; }
    if (c.ended) return true; // not cached: the cache would let the mic in too
    if (openPhoneCalls.size > 200) openPhoneCalls.clear();
    openPhoneCalls.set(id, t + 30_000);
    return true;
  }

  r.post("/calls/turn", async (req, res) => {
    const p = TurnBody.safeParse(req.body); if (!p.success) return bad(res);
    const b = p.data;
    try {
      // the phone drives only calls that exist (rung, or dialled from the phone) and are its merchant's; the Hub never drives that merchant's calls
      if (res.locals.phone && !isLiveDemo(b.merchantId)) return void res.status(403).json({ error: "phone_scope" });
      if (!(await phoneScope(res, res.locals.phone ? await callMerchant(b.callId) : b.merchantId))) return;
      await withLock(b.callId, async () => {
        if (b.seq === 0 && b.utterance === null) await checkBudget();
        const c = await openTurn(port, b); // throws CallError before any SSE byte → plain JSON 4xx
        res.writeHead(200, SSE);
        const send = (e: WireEvent) => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
        try { await runTurn(cd, b.callId, c, b.utterance, send); }
        catch (e) {
          if (e instanceof DailyCapError) send({ type: "error", code: "daily_cap" });
          else { console.error("callbot_failed", e); send({ type: "error", code: "api" }); } // no `end` → client resyncs from GET /calls/:id
        }
        res.end();
      });
    } catch (e) { fail(res, e); }
  });
  r.post("/calls/:id/end", async (req, res) => { // auto-play turn cap / the user stops: Enrich now (idempotent)
    try {
      const c = await port.getCall(req.params.id);
      if (!(await phoneScope(res, c?.merchantId))) return;
      if (res.locals.phone && c?.ring === "ringing") return void res.status(409).json({ error: "not_answered" }); // a ringing call is declined, not ended
      res.json(await withLock(req.params.id, () => finishCall(cd, req.params.id))); } catch (e) { fail(res, e); }
  });
  const personaFor = (m: { id: string; idLast4: string }): Persona => {
    const base = Object.hasOwn(personas, m.id) ? personas[m.id]! : DEFAULT_PERSONA; // "constructor"/"__proto__" must not reach Object.prototype
    return { ...base, facts: [...base.facts, `Số CCCD 4 cuối của bạn: ${m.idLast4}`] };
  };
  /** Background traffic, when the data-service says it is time (SIM_TRAFFIC / SIM_MAX_ACTIVE / SIM_INTERVAL_SEC). Budget exhausted → nothing starts. */
  async function traffic() {
    const t = await port.claimTraffic((await autoBudget.left()) <= AUTO_RESERVE); if (!t) return null;
    try {
      const ctx = await port.context(t.merchantId, t.direction); if (!ctx) throw new CallError(404, "not_found");
      // inbound: the merchant raises an issue that fits their own data; every background merchant declines paid actions
      const persona = backgroundPersona(personaFor(ctx.profile), t.direction === "inbound" ? inboundIssue(ctx.profile, new Date(ctx.now), parseInt(t.callId.slice(0, 8), 16)) : undefined);
      await autoPlay({ ...cd, llm: auto.llm, background: true }, t.callId, t.merchantId, persona, AbortSignal.timeout(SCHEDULE_RUN_MS), { direction: t.direction, sim: simAuto, paceUntil: paceUntil() });
      return { ...t, status: "done" };
    } catch (e) {
      console.error("traffic_call_failed", e);
      await port.closeCall(t.callId, "Cuộc gọi chưa hoàn tất").catch(err => console.error("traffic_close_failed", err));
      return { ...t, status: "failed" };
    }
  }
  /** One due schedule (Ops callbacks, approved incident calls), claimed atomically by the data-service under the auto lane (no budget → held pending with a note). */
  async function runDueSchedule(): Promise<{ claimed: false } | { claimed: true; ran: unknown }> {
    const s = await port.claimSchedule((await auto.exhausted()) ? AUTO_CAP_NOTE : undefined); if (!s) return { claimed: false };
    if (s.ring) return { claimed: true, ran: { ...s, status: "ringing" } }; // the live phone rings: its owner answers, nobody is simulated
    const deadline = AbortSignal.timeout(SCHEDULE_RUN_MS);
    let note: string | null = null;
    try {
      const m = (await port.context(s.merchantId, "outbound"))?.profile;
      if (!m) throw new CallError(404, "not_found");
      // an approved incident's call (incident plan), its "fixed" call or an urgent call: the simulated merchant declines paid actions, like background traffic, so no system call charges a wallet
      const persona = s.purpose?.trigger === "incident" || s.purpose?.trigger === "recovery" || s.purpose?.urgent ? backgroundPersona(personaFor(m)) : personaFor(m);
      await autoPlay({ ...cd, llm: auto.llm }, s.callId, s.merchantId, persona, deadline, { sim: simAuto, paceUntil: paceUntil() });
    } catch (e) {
      console.error("scheduled_call_failed", e);
      note = deadline.aborted ? "Quá thời gian chạy"
        : e instanceof DailyCapError ? AUTO_CAP_NOTE
        : e instanceof CallError && e.code === "busy" ? "Claude đang bận, cuộc gọi chưa hoàn tất"
        : "Cuộc gọi lỗi";
    }
    const result = await port.scheduleResult(s.id, s.callId, note ? "failed" : "done", note);
    return { claimed: true, ran: result ? { ...s, status: result.status } : null };
  }
  // the Hub ticks this while open; at most one due schedule per tick (claimed atomically by the data-service), else one traffic step.
  r.post("/schedules/run-due", async (_req, res) => {
    try { const d = await runDueSchedule(); res.json({ ran: d.claimed ? d.ran : await traffic() }); } catch (e) { fail(res, e); }
  });
  // Server-side scheduler (Vercel Schedules, api/schedule-tick.ts): due schedules only. Background traffic is never started here: it stays tied to a visible Hub tab.
  // Idempotent per executionId (the data-service records it); an occurrence delivered late (after an outage) is skipped.
  deps.internal?.post("/schedules/tick", async (req, res) => {
    const b = z.object({ executionId: z.string().min(1).max(200), scheduledAt: z.iso.datetime() }).strict().safeParse(req.body); if (!b.success) return bad(res);
    if (Date.now() - Date.parse(b.data.scheduledAt) > TICK_MAX_LATE_MS) return res.json({ skipped: "late" });
    try {
      if (port.scheduleTick && !(await port.scheduleTick(b.data.executionId, b.data.scheduledAt)).first) return res.json({ skipped: "duplicate" });
      const d = await runDueSchedule();
      res.json({ ran: d.claimed ? d.ran : null });
    } catch (e) { fail(res, e); }
  });
  // Điều phối, signal merchant_registered: the data-service asks right after a registration (internal route + token only). Spends the live budget; never 5xx so the create path just records a fallback.
  deps.internal?.post("/orchestrate", async (req, res) => {
    // Điều phối, signal threshold_proposal: the data service asks after a new review-threshold proposal; automation lane (AUTO_MODEL, auto budget), same never-5xx contract
    if (req.body?.mode === "threshold") {
      const t = ThresholdBody.safeParse(req.body); if (!t.success) return bad(res);
      try { return res.json({ status: "done", ...(await handleSignal(auto.llm, { type: "threshold_proposal", input: t.data.input }, AbortSignal.timeout(60_000))) }); }
      catch (e) {
        if (!(e instanceof DailyCapError)) console.error("orchestrator_failed", "threshold_proposal", e);
        return res.json({ status: "fallback", reason: e instanceof DailyCapError ? "cap" : e instanceof OrchestratorError ? "invalid" : "error" });
      }
    }
    // Điều phối, signal urgency_changed (ticket close, rescore; URGENCY-CONTRACT.md): automation lane, same never-5xx contract; a malformed change fails in the job → fallback.
    if (req.body?.mode === "urgency") {
      const u = UrgencyBody.safeParse(req.body); if (!u.success) return bad(res);
      if ((await autoBudget.left()) <= AUTO_RESERVE) return res.json({ status: "fallback", reason: "cap" }); // like the after-call note: the reserve is kept for the threshold rationale
      try { return res.json({ status: "done", note: await handleSignal(auto.llm, { type: "urgency_changed", change: u.data.change as unknown as UrgencyChange }, AbortSignal.timeout(60_000)) }); }
      catch (e) {
        if (!(e instanceof DailyCapError)) console.error("orchestrator_failed", "urgency_changed", e);
        return res.json({ status: "fallback", reason: e instanceof DailyCapError ? "cap" : "error" });
      }
    }
    const p = MerchantRef.safeParse(req.body); if (!p.success) return bad(res);
    try {
      const ctx = await port.context(p.data.merchantId, "outbound"); if (!ctx) return res.status(404).json({ error: "not_found" });
      res.json({ status: "done", note: await handleSignal(llm, { type: "merchant_registered", ctx }, AbortSignal.timeout(60_000)) });
    } catch (e) {
      if (!(e instanceof DailyCapError)) console.error("orchestrator_failed", "merchant_registered", e);
      res.json({ status: "fallback", reason: e instanceof DailyCapError ? "cap" : "error" });
    }
  });
  // Điều phối, signal incident_created: drafts the three merchant-facing texts for the Hub (live lane). Writes nothing; the PIC edits and approves.
  r.post("/incidents/draft", async (req, res) => {
    const p = DraftBody.safeParse(req.body); if (!p.success) return bad(res);
    const b = p.data;
    try {
      // the plan by rule, read from the data service; an unknown incident is a 404, an unreachable data service drafts without a plan (no note)
      const q = b.incidentId ? { incidentId: b.incidentId } : b.scope && b.severity ? { scope: b.scope, severity: b.severity, ...(b.system ? { system: b.system } : {}) } : null;
      let plan: IncidentPlan | null = null;
      if (q && port.incidentPlan) {
        let failed = false;
        try { plan = await port.incidentPlan(q); } catch (e) { failed = true; console.error("incident_plan_failed", e instanceof Error ? e.message : e); }
        if (!failed && plan === null && "incidentId" in q) throw new CallError(404, "not_found"); // only an unknown id is a 404; a data-service error drafts without a plan
      }
      const draft = await handleSignal(llm, { type: "incident_created", incident: b.incident, plan, affectedCount: plan?.total ?? b.affectedCount }, AbortSignal.timeout(120_000));
      res.json({ ...draft, plan, by: "agent" });
    } catch (e) { if (!(e instanceof DailyCapError) && !(e instanceof CallError)) console.error("orchestrator_failed", "incident_created", e instanceof Error ? e.message : e); fail(res, e); }
  });
  r.post("/tts", async (req, res) => { // mounted at exactly /tts: guard excludes it from the per-minute limit
    if (!(await phoneVoice(req, res, true))) return;
    const t = z.object({ text: z.string().min(1).max(600), rate: z.number().min(0.8).max(1.1).optional() }).safeParse(req.body); if (!t.success) return bad(res);
    const closed = new AbortController();
    res.on("close", () => closed.abort()); // barge-in or hang-up: stop the Google request
    // the budget count runs beside the synthesis (no extra round trip before the voice); over the daily Google bound → stop it, the browser voice reads it
    const [allowed, audio] = await Promise.all([ttsBudget.take(t.data.text.length).then(ok => (ok || closed.abort(), ok)), tts(t.data.text, closed.signal, t.data.rate)]);
    if (!allowed || !audio) return res.status(204).end();
    res.type("audio/mpeg").send(audio);
  });
  r.post("/stt", express.raw({ type: STT_TYPES, limit: "1mb" }), async (req, res) => { // ~60 s of 128 kbps Opus, Google's sync limit; the Hub stops at 15 s
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) return bad(res);
    if (!(await phoneVoice(req, res))) return;
    if ((await sttBudget.left()) <= 0) return res.status(429).json({ error: "stt_budget" }); // daily Google spend bound: the Hub falls back to typing
    const closed = new AbortController();
    res.on("close", () => closed.abort()); // hang-up or Dừng nghe: stop the Google request
    const result = await stt(req.body, req.get("content-type") ?? "", closed.signal, req.query.digits === "1"); // ?digits=1: the AI just asked for the 4 digits of the ID
    if (!result) return res.status(503).json({ error: "stt_unavailable" });
    await sttBudget.add(result.seconds);
    res.json({ text: result.text });
  });
}
