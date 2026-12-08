// Vercel: one Node function serves both public APIs (/api/v1 → data app, /api/ai → ai app).
// The ai app reaches the data app's /internal/v1 API on an in-instance localhost port, never through the public URL.
// shortcut: per-minute rate limits and call locks live per instance and reset on cold start; the daily spend caps are in the DB (shared on Turso).
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { IncomingMessage, ServerResponse } from "node:http";
import express from "express";
import { waitUntil } from "@vercel/functions";
import { createApp, openAccess } from "@mca/http";
import { envNum, type ThresholdAgentInput, type UrgencyChange, type UrgencyChangeRef } from "@mca/shared";
import { aiOrchestrator, aiThreshold, aiUrgency, createDataApp } from "../services/data/src/app.js";
import { openDb, type Db } from "../services/data/src/db.js";
import { COSTLY_ROUTES, PHONE_AI_ROUTES, registerRoutes } from "../services/ai/src/routes.js";
import { phonePasscode } from "../services/data/src/routes/phone.js";
import { httpPort } from "../services/ai/src/dataPort.js";
import type { Llm } from "../services/ai/src/llm.js";

type Handler = (req: IncomingMessage, res: ServerResponse) => void;
/** The in-instance apps: `handler` serves the public APIs; `tick` is the server-side scheduler's run (api/schedule-tick.ts): due schedules only, never background traffic. */
export interface Runtime { handler: Handler; tick(m: { executionId: string; scheduledAt: Date }): Promise<unknown>; db: Db } // db: read-only use in integration tests

export async function createHandler(o: { llm?: Llm; dbPath?: string } = {}): Promise<Handler> {
  return (await createRuntime(o)).handler;
}

/** `ai`: extra models for tests (the merchant side, the judge, the after-call explanation); deployed, each comes from its env model. */
export async function createRuntime(o: { llm?: Llm; dbPath?: string; ai?: { simLlm?: Llm; judgeLlm?: Llm; regroupLlm?: Llm } } = {}): Promise<Runtime> {
  process.on("unhandledRejection", e => console.error("unhandledRejection", e));
  const env = process.env, accessCode = env.ACCESS_CODE;
  if (!accessCode) throw new Error("ACCESS_CODE is required");
  const internalToken = env.INTERNAL_TOKEN || randomUUID(); // only this instance talks to its own /internal
  // trust proxy 1 (createApp default): Vercel overwrites x-forwarded-for with the client IP, so each user gets their own rate-limit key.
  // Sized for ~10 concurrent users: 60 writes/min per user; 1000 Claude requests/day per instance (~10 users × 10 calls × 10 requests).
  const limits = { accessCode, open: openAccess(env), dailyCap: envNum(env.DAILY_CAP, 1000), perMinute: envNum(env.PER_MINUTE, 60) };
  let aiUrl = ""; // bound below, once the ai app listens
  const orchestrate = (id: string) => aiOrchestrator(aiUrl, internalToken)(id);
  // kill switches: THRESHOLD_TRIGGER=off stops new review-threshold proposals, THRESHOLD_AGENT=off keeps their template rationale
  const threshold = { trigger: env.THRESHOLD_TRIGGER !== "off", agent: env.THRESHOLD_AGENT === "off" ? undefined : (input: ThresholdAgentInput) => aiThreshold(aiUrl, internalToken)(input) };
  const db = openDb(o.dbPath ?? env.DB_PATH ?? "/tmp/mca.db", undefined, { openIncidents: env.SEED_OPEN_INCIDENTS !== "off" }); // SEED_OPEN_INCIDENTS=off: resets run no incident, 3 wait for approval
  // MERCHANT_VIEW_CODE: the live phone's 6-digit passcode (never sent to the Hub; the phone holds a session token, checked on both apps against the same DB)
  const urgency = (ref: UrgencyChangeRef, change: UrgencyChange) => aiUrgency(aiUrl, internalToken)(ref, change); // Điều phối explains ticket-close and rescore urgency changes
  const data = createDataApp({ db, internalToken, adminCode: env.ADMIN_CODE || undefined, orchestrate, waitUntil, threshold, urgency, phoneCode: env.MERCHANT_VIEW_CODE, ...limits });
  const phone = phonePasscode(env.MERCHANT_VIEW_CODE) ? { session: (t: string) => db.repos.rings.session(t), allow: PHONE_AI_ROUTES } : undefined;
  const server = data.listen(0, "127.0.0.1");
  await once(server, "listening");
  server.unref();
  const port = httpPort(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, internalToken);
  const internal = express.Router({ strict: true, caseSensitive: true }); // the orchestrator agent: reached by the data app on localhost only
  // every route that spends Claude or Google also has its own per-IP window (COST_PER_MINUTE, /tts included); the daily caps are shared across instances in the DB
  const ai = createApp({ ...limits, phone, costly: COSTLY_ROUTES, costPerMinute: envNum(env.COST_PER_MINUTE, 120), mount: "/api/ai", internalToken, internal: r => r.use(internal), routes: r => registerRoutes(r, { llm: o.llm, ...o.ai, port, dailyCap: limits.dailyCap,
    scheduleCap: envNum(env.SCHEDULE_DAILY_CAP, 300), ttsDailyChars: envNum(env.TTS_DAILY_CHARS, 200_000), sttDailySeconds: envNum(env.STT_DAILY_SECONDS, 3600), internal, waitUntil }) });
  const aiServer = ai.listen(0, "127.0.0.1");
  await once(aiServer, "listening");
  aiServer.unref();
  aiUrl = `http://127.0.0.1:${(aiServer.address() as AddressInfo).port}`;
  const handler: Handler = (req, res) => {
    const url = req.url ?? "";
    if (url.startsWith("/api/ai/")) return ai(req, res);
    if (url.startsWith("/api/v1/")) return data(req, res);
    res.writeHead(404, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "not_found" })); // /internal, /healthz: never public
  };
  // in-instance call to the ai app's internal route (localhost + this instance's token), like the data app's orchestrator calls
  const tick: Runtime["tick"] = async m => {
    const r = await fetch(`${aiUrl}/internal/v1/schedules/tick`, { method: "POST", signal: AbortSignal.timeout(290_000), headers: { "x-internal-token": internalToken, "content-type": "application/json" },
      body: JSON.stringify({ executionId: m.executionId, scheduledAt: m.scheduledAt.toISOString() }) });
    const body = await r.json().catch(() => null);
    if (!r.ok) throw new Error(`schedule_tick ${r.status} ${JSON.stringify(body)}`); // a 500 in the schedule's execution history
    return body;
  };
  return { handler, tick, db };
}


let ready: Promise<Handler> | undefined;
export default async function handler(req: IncomingMessage, res: ServerResponse) {
  (await (ready ??= createHandler().catch(e => { ready = undefined; throw e; })))(req, res); // a failed cold start (e.g. SQLITE_BUSY) retries on the next request
}
