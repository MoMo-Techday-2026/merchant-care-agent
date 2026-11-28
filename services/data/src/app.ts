import { createApp } from "@mca/http";
import type { Db } from "./db.js";
import { registerPublic, type Orchestrate } from "./routes/public.js";
import type { AgentAnswer } from "./repos/orchestrations.js";
import { registerInternal } from "./routes/internal.js";
import { registerNoti } from "./routes/noti.js";

export interface DataDeps { db: Db; accessCode: string; internalToken: string; dailyCap?: number; perMinute?: number; trustProxyHops?: number; adminCode?: string; orchestrate?: Orchestrate;
  /** Keeps a serverless instance alive for work after the response (Vercel: @vercel/functions waitUntil). Off Vercel the promise just runs on. */
  waitUntil?: (p: Promise<unknown>) => void }

export function createDataApp(d: DataDeps) {
  return createApp({
    accessCode: d.accessCode, trustProxyHops: d.trustProxyHops, dailyCap: d.dailyCap ?? 1500, perMinute: d.perMinute ?? 120, mount: "/api/v1", // no `llm`: data never spends Claude budget
    routes: r => { registerPublic(r, d.db, d.adminCode, d.orchestrate, d.waitUntil); registerNoti(r, d.db); }, internal: r => registerInternal(r, d.db), internalToken: d.internalToken,
  });
}

/** POST {aiUrl}/internal/v1/orchestrate. The ai-service answers {status:"done",note} or {status:"fallback",reason}; anything else is a fallback. */
export const aiOrchestrator = (aiUrl: string, token: string): Orchestrate => async merchantId => {
  const r = await fetch(`${aiUrl}/internal/v1/orchestrate`, { method: "POST", signal: AbortSignal.timeout(90_000), headers: { "x-internal-token": token, "content-type": "application/json" }, body: JSON.stringify({ merchantId }) });
  if (!r.ok) throw new Error(`orchestrate ${r.status}`);
  const j = await r.json() as { status?: string; note?: unknown; reason?: string };
  return j.status === "done" && typeof j.note === "string" && j.note.trim() ? { status: "done", note: j.note.trim().slice(0, 1000) } : { status: "fallback", reason: j.reason === "cap" ? "cap" : "error" };
};
