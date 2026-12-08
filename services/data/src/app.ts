import { createApp } from "@mca/http";
import type { Db } from "./db.js";
import { registerPublic, type Orchestrate, type ThresholdHooks, type UrgencyAgent } from "./routes/public.js";
import type { ThresholdAgentInput, UrgencyChange, UrgencyChangeRef } from "@mca/shared";
import type { AgentAnswer } from "./repos/orchestrations.js";
import { registerInternal } from "./routes/internal.js";
import { registerNoti } from "./routes/noti.js";
import { PHONE_DATA_ROUTES, PHONE_UNLOCK, phonePasscode, registerPhone } from "./routes/phone.js";

export interface DataDeps { db: Db; accessCode: string; open?: boolean; internalToken: string; dailyCap?: number; perMinute?: number; trustProxyHops?: number; adminCode?: string; orchestrate?: Orchestrate;
  /** Keeps a serverless instance alive for work after the response (Vercel: @vercel/functions waitUntil). Off Vercel the promise just runs on. */
  waitUntil?: (p: Promise<unknown>) => void;
  /** Review-threshold background step (default: on, template rationale only). */
  threshold?: ThresholdHooks;
  /** Điều phối explains a ticket-close or rescore urgency change (aiUrgency); absent = the rule template only. */
  urgency?: UrgencyAgent;
  /** MERCHANT_VIEW_CODE: the live phone's 6-digit passcode; unset or not 6 digits = the phone is off. */
  phoneCode?: string }

export function createDataApp(d: DataDeps) {
  const passcode = phonePasscode(d.phoneCode);
  return createApp({
    phone: passcode ? { session: t => d.db.repos.rings.session(t), allow: PHONE_DATA_ROUTES, open: PHONE_UNLOCK } : undefined,
    accessCode: d.accessCode, open: d.open, trustProxyHops: d.trustProxyHops, dailyCap: d.dailyCap ?? 1500, perMinute: d.perMinute ?? 120, mount: "/api/v1", // no `llm`: data never spends Claude budget
    routes: r => { registerPublic(r, d.db, d.adminCode, d.orchestrate, d.waitUntil, d.threshold, d.urgency); registerNoti(r, d.db); registerPhone(r, d.db, passcode, d.adminCode); }, internal: r => registerInternal(r, d.db), internalToken: d.internalToken,
  });
}

/** POST {aiUrl}/internal/v1/orchestrate. The ai-service answers {status:"done",note} or {status:"fallback",reason}; anything else is a fallback. */
export const aiOrchestrator = (aiUrl: string, token: string): Orchestrate => async merchantId => {
  const r = await fetch(`${aiUrl}/internal/v1/orchestrate`, { method: "POST", signal: AbortSignal.timeout(90_000), headers: { "x-internal-token": token, "content-type": "application/json" }, body: JSON.stringify({ merchantId }) });
  if (!r.ok) throw new Error(`orchestrate ${r.status}`);
  const j = await r.json() as { status?: string; note?: unknown; reason?: string };
  return j.status === "done" && typeof j.note === "string" && j.note.trim() ? { status: "done", note: j.note.trim().slice(0, 1000) } : { status: "fallback", reason: j.reason === "cap" ? "cap" : "error" };
};

/** POST {aiUrl}/internal/v1/orchestrate {mode:"threshold", input}: Agent Điều phối writes the proposal's rationale (CONTRACT: {status:"done",value,rationale} | {status:"fallback",reason}).
 * A non-2xx is a fallback; the shape and the text are validated by thresholds.finishAgent, not here. */
export const aiThreshold = (aiUrl: string, token: string) => async (input: ThresholdAgentInput): Promise<unknown> => {
  const r = await fetch(`${aiUrl}/internal/v1/orchestrate`, { method: "POST", signal: AbortSignal.timeout(90_000), headers: { "x-internal-token": token, "content-type": "application/json" }, body: JSON.stringify({ mode: "threshold", input }) });
  return r.ok ? r.json() : { status: "fallback", reason: "error" };
};

/** POST {aiUrl}/internal/v1/orchestrate {mode:"urgency", ref, change}: Điều phối explains a ticket-close or rescore urgency change (signal urgency_changed).
 * Same never-5xx contract as merchant_registered: {status:"done",note} | {status:"fallback",reason}. Lane A runs it in waitUntil and stores the note
 * (or urgencyChangeTemplate) with urgency.saveNote. Call-end changes are explained by the ai service itself (callService, like call_regrouped). */
export const aiUrgency = (aiUrl: string, token: string): UrgencyAgent => async (ref: UrgencyChangeRef, change: UrgencyChange): Promise<AgentAnswer> => {
  const r = await fetch(`${aiUrl}/internal/v1/orchestrate`, { method: "POST", signal: AbortSignal.timeout(90_000), headers: { "x-internal-token": token, "content-type": "application/json" }, body: JSON.stringify({ mode: "urgency", ref, change }) });
  if (!r.ok) return { status: "fallback", reason: "error" };
  const j = await r.json() as { status?: string; note?: unknown; reason?: string };
  return j.status === "done" && typeof j.note === "string" && j.note.trim() ? { status: "done", note: j.note.trim().slice(0, 600) } : { status: "fallback", reason: j.reason === "cap" ? "cap" : "error" };
};
