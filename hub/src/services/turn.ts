export type TurnOutcome = { kind: "ok"; seq: number; ended: boolean } | { kind: "busy" } | { kind: "lost" };
/** Decide a turn from its SSE events: busy → nothing committed, retry; no `end` → connection lost, resync from the server. */
export function settle(events: [string, Record<string, unknown>][]): TurnOutcome {
  if (events.some(([e, d]) => e === "error" && d.code === "busy")) return { kind: "busy" };
  const end = events.find(([e]) => e === "end")?.[1];
  return end ? { kind: "ok", seq: end.seq as number, ended: end.ended as boolean } : { kind: "lost" };
}

/** R36: a turn that ended the call but never delivered `enriched` — what to do with the server's view of the call. `endTried`: POST /end was already sent once (never again: each attempt counts toward the daily cap). */
export type Finalize = "done" | "end" | "wait";
export function finalizeStep(c: { ended: boolean; finished?: unknown }, endTried: boolean): Finalize {
  if (c.finished) return "done";
  if (!c.ended || endTried) return "wait";
  return "end";
}

/** A /call/turn rejection: stale_seq/call_ended → the server moved on, adopt its state; call_busy → it is still running our turn, keep the retry button; not_found → this server instance never saw the call (Vercel cold start / other instance), offer a new call; else show the message. */
export function onRejected(code: string | undefined): "resync" | "retry" | "gone" | "fail" {
  if (code === "stale_seq" || code === "call_ended") return "resync";
  if (code === "not_found") return "gone";
  return code === "call_busy" ? "retry" : "fail";
}

export function callerVerified(actions: { tool: string; result: unknown }[]): boolean {
  const result = [...actions].reverse().find(action => action.tool === "verify_caller")?.result;
  if (typeof result !== "string") return false;
  try { return JSON.parse(result)?.verified === true; } catch { return false; }
}
