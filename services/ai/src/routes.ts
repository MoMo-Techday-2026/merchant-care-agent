import { mockKb } from "./kb/mock.js";
import type { Response, Router } from "express";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { createLlm, DailyCapError, limitLlm, type Llm } from "./llm.js";
import type { KbEntry } from "./kb/search.js";
import Anthropic from "@anthropic-ai/sdk";
import { merchantReply, EmptyUtteranceError, type Persona } from "./agents/merchantSim.js";
import { explainSegment } from "./agents/segmentExplain.js";
import { draftIncident } from "./agents/incidentDraft.js";
import { synthesize } from "./tts.js";
import { httpPort, type DataPort } from "./dataPort.js";
import { autoPlay, CallError, finishCall, openTurn, runTurn, withLock, type WireEvent } from "./callService.js";

const readJson = <T>(rel: string, fallback: T): T => { try { return JSON.parse(readFileSync(new URL(rel, import.meta.url), "utf8")); } catch { return fallback; } };

const TurnBody = z.object({ callId: z.string().uuid(), merchantId: z.string().min(1).max(40), direction: z.enum(["outbound", "inbound"]), utterance: z.string().trim().min(1).max(1000).nullable(), seq: z.number().int().min(0).max(200) });
const CallRef = z.object({ callId: z.string().uuid() });
const MerchantRef = z.object({ merchantId: z.string().min(1).max(40) });
const DEFAULT_PERSONA: Persona = { style: "Chủ cửa hàng bình thường, trả lời ngắn.", facts: [], goal: "Được hỗ trợ nhanh." };
const SCHEDULE_RUN_MS = 240_000; // leave time for cleanup within the 300 s function
const SSE = { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" };

export function registerRoutes(r: Router, deps: { llm?: Llm; kb?: KbEntry[]; kbPath?: string; tts?: (t: string) => Promise<Buffer | null>; port?: DataPort; dailyCap?: number } = {}) {
  const { llm, check: checkBudget } = limitLlm(deps.llm ?? createLlm(), deps.dailyCap ?? Infinity);
  const useMockKb = process.env.KB_MODE === "mock" && !deps.kbPath;
  const kb = deps.kb ?? (useMockKb ? mockKb : readJson<KbEntry[]>(deps.kbPath ?? "./kb/kb.json", []));
  if (!deps.kb && kb.length === 0) throw new Error("kb.json missing: run npm run kb"); // R9: a silent empty KB would make the agent answer without grounding
  const port = deps.port ?? httpPort(process.env.DATA_URL ?? "http://127.0.0.1:8081", process.env.INTERNAL_TOKEN ?? "");
  const cd = { port, llm, kb };
  const personas = readJson<Record<string, Persona>>("../../../seed/personas.json", {});
  if (Object.keys(personas).length === 0) throw new Error("seed/personas.json missing"); // same as the KB check: no silent default personas
  const tts = deps.tts ?? synthesize;
  const bad = (res: Response) => res.status(400).json({ error: "bad_request" });
  const fail = (res: Response, e: unknown) => {
    if (e instanceof DailyCapError) return res.status(429).json({ error: "daily_cap" });
    if (e instanceof CallError) return res.status(e.status).json({ error: e.code });
    console.error(e);
    // transient: client may retry the same request
    if (e instanceof EmptyUtteranceError) return res.status(502).json({ error: "empty_utterance", retryable: true });
    if (e instanceof Anthropic.RateLimitError) return res.status(503).json({ error: "busy", retryable: true });
    res.status(502).json({ error: "agent_failed" });
  };

  r.post("/calls/turn", async (req, res) => {
    const p = TurnBody.safeParse(req.body); if (!p.success) return bad(res);
    const b = p.data;
    try {
      await withLock(b.callId, async () => {
        if (b.seq === 0 && b.utterance === null) checkBudget();
        const c = await openTurn(port, b); // throws CallError before any SSE byte → plain JSON 4xx
        res.writeHead(200, SSE);
        const send = (e: WireEvent) => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
        try { await runTurn(cd, b.callId, c, b.utterance, send); }
        catch (e) {
          if (e instanceof DailyCapError) send({ type: "error", code: "daily_cap" });
          else { console.error(e); send({ type: "error", code: "api" }); } // no `end` → client resyncs from GET /calls/:id
        }
        res.end();
      });
    } catch (e) { fail(res, e); }
  });
  r.post("/calls/:id/end", async (req, res) => { // auto-play turn cap / presenter stops: Enrich now (idempotent)
    try { res.json(await withLock(req.params.id, () => finishCall(cd, req.params.id))); } catch (e) { fail(res, e); }
  });
  const personaFor = (m: { id: string; idLast4: string }): Persona => {
    const base = Object.hasOwn(personas, m.id) ? personas[m.id]! : DEFAULT_PERSONA; // CR-A#1: "constructor"/"__proto__" must not reach Object.prototype
    return { ...base, facts: [...base.facts, `Số CCCD 4 cuối của bạn: ${m.idLast4}`] };
  };
  // FR-20: the Hub ticks this while open; at most one due schedule per tick (claimed atomically by the data-service).
  r.post("/schedules/run-due", async (_req, res) => {
    try {
      checkBudget();
      const s = await port.claimSchedule(); if (!s) return res.json({ ran: null });
      const deadline = AbortSignal.timeout(SCHEDULE_RUN_MS);
      let note: string | null = null;
      try {
        const m = (await port.context(s.merchantId, "outbound"))?.profile;
        if (!m) throw new CallError(404, "not_found");
        await autoPlay(cd, s.callId, s.merchantId, personaFor(m), deadline);
      } catch (e) {
        console.error("scheduled_call_failed", e);
        note = deadline.aborted ? "Quá thời gian chạy"
          : e instanceof DailyCapError ? "Đã hết hạn mức Claude trong ngày"
          : e instanceof CallError && e.code === "busy" ? "Claude đang bận, cuộc gọi chưa hoàn tất"
          : "Cuộc gọi mô phỏng lỗi";
      }
      const result = await port.scheduleResult(s.id, s.callId, note ? "failed" : "done", note);
      res.json({ ran: result ? { ...s, status: result.status } : null });
    } catch (e) { fail(res, e); }
  });
  r.post("/merchant-sim", async (req, res) => {
    const p = CallRef.safeParse(req.body); if (!p.success) return bad(res);
    try { // everything inside try: Express 4 doesn't catch async throws (CR-A#1)
      const c = await port.transcript(p.data.callId), st = c && await port.getCall(p.data.callId);
      const m = st && (await port.context(st.merchantId, st.direction))?.profile;
      if (!c || !m) throw new CallError(404, "not_found");
      res.json({ utterance: await merchantReply(llm, personaFor(m), { id: p.data.callId, direction: c.direction, startedAt: c.startedAt, trigger: c.trigger, transcript: c.transcript, actions: c.actions }) });
    } catch (e) { fail(res, e); }
  });
  r.post("/segment/explain", async (req, res) => {
    const p = MerchantRef.safeParse(req.body); if (!p.success) return bad(res);
    try {
      const m = (await port.context(p.data.merchantId, "inbound"))?.profile; if (!m) throw new CallError(404, "not_found");
      res.json({ text: await explainSegment(llm, m) });
    } catch (e) { fail(res, e); }
  });
  r.post("/incidents/draft", async (req, res) => {
    const b = z.object({ incident: z.object({ title: z.string().max(200), description: z.string().max(2000), etaText: z.string().max(100) }), affectedCount: z.number().int().min(0) }).safeParse(req.body);
    if (!b.success) return bad(res);
    try { res.json(await draftIncident(llm, b.data.incident, b.data.affectedCount)); } catch (e) { fail(res, e); }
  });
  r.post("/tts", async (req, res) => { // mounted at exactly /tts: guard excludes it from the daily cap
    const t = z.object({ text: z.string().min(1).max(600) }).safeParse(req.body); if (!t.success) return bad(res);
    const audio = await tts(t.data.text);
    if (!audio) return res.status(204).end();
    res.type("audio/mpeg").send(audio);
  });
}
