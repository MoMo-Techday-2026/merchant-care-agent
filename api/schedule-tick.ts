// Vercel Schedules target (private: no route, no public URL; only Vercel's scheduler invokes it). vercel.json: schedule "care-tick", every minute.
// Runs due work only (Ops callbacks, approved incident calls) through the same claim + run path as the Hub tick. Background traffic is never started here.
// Kill switch: CARE_TICK=off (env, then redeploy), or `vercel schedules disable care-tick` (no redeploy).
import { handleSchedule } from "@vercel/schedules";
import { TICK_MAX_LATE_MS } from "../services/ai/src/routes.js";
import { createRuntime, type Runtime } from "./index.js";

let ready: Promise<Runtime> | undefined;
/** One scheduled occurrence; returns what happened (logged). Exported for tests. */
export async function careTick(m: { executionId: string; scheduledAt: Date }): Promise<unknown> {
  if (process.env.CARE_TICK === "off") return { skipped: "off" };
  // after an outage every missed minute is delivered: a late occurrence does nothing (checked before the cold start)
  if (Date.now() - m.scheduledAt.getTime() > TICK_MAX_LATE_MS) return { skipped: "late" };
  const rt = await (ready ??= createRuntime().catch(e => { ready = undefined; throw e; }));
  return rt.tick(m);
}
/** The log line keeps the outcome and ids only: the claimed schedule's reason and purpose carry Ops free text. */
export function tickLog(r: unknown) {
  const { skipped, ran } = (r ?? {}) as { skipped?: string; ran?: { id?: number; callId?: string; status?: string } | null };
  return skipped ? { skipped } : { ran: ran ? { id: ran.id, callId: ran.callId, status: ran.status } : null };
}
export const POST = handleSchedule(async m => { console.log("care_tick", m.executionId, JSON.stringify(tickLog(await careTick(m)))); });
