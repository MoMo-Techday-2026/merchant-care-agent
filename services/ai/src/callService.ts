import type { CallFinished, CallRecord, EnrichResult, Handoff, MerchantProfile, ToolAction } from "@mca/shared";
import { CallError, type AgentState, type DataPort } from "./dataPort.js";
import type { Llm } from "./llm.js";
import type { KbEntry } from "./kb/search.js";
import { runCallTurn, type CallEvent } from "./agents/call.js";
import { enrichCall } from "./agents/enrich.js";

export { CallError };
/** What a turn needs. The agent state is server-held (replaces the client-held R15 shortcut, so verified/verifyFails can't be forged) and frozen at call start (R20b/R31). */
export interface CallState {
  merchantId: string; direction: "outbound" | "inbound"; trigger: string; reason: string; startedAt: string;
  seq: number; ended: boolean; agentState: AgentState;
}
export type WireEvent = Exclude<CallEvent, { type: "end" }> | { type: "end"; seq: number; ended: boolean } | ({ type: "enriched" } & CallFinished);
export interface CallDeps { port: DataPort; llm: Llm; kb: KbEntry[] }

const locks = new Set<string>();
// shortcut: in-process lock, correct only with --max-instances 1 (same as the DB); one request per call at a time
export async function withLock<T>(callId: string, f: () => Promise<T>): Promise<T> {
  if (locks.has(callId)) throw new CallError(409, "call_busy");
  locks.add(callId);
  try { return await f(); } finally { locks.delete(callId); }
}

/** Checks before the route opens the SSE stream. A new call exists only in memory until its first turn commits. */
export async function openTurn(port: DataPort, b: { callId: string; merchantId: string; direction: "outbound" | "inbound"; seq: number }): Promise<CallState> {
  const c = await port.getCall(b.callId);
  if (c) {
    if (c.merchantId !== b.merchantId) throw new CallError(409, "call_mismatch");
    if (c.ended) throw new CallError(409, "call_ended");
    if (c.seq !== b.seq) throw new CallError(409, "stale_seq");
    return c;
  }
  if (b.seq !== 0) throw new CallError(404, "not_found");
  const ctx = await port.context(b.merchantId, b.direction); if (!ctx) throw new CallError(404, "not_found");
  let trigger = "inbound", reason = "Merchant gọi tổng đài";
  if (b.direction === "outbound") { // CR-B#3: the data-service picks the trigger code from planTouch; guardrails (DNC, cap, window) apply there
    const t = ctx.plan;
    if (!t || t.channel !== "ai_call") throw new CallError(409, "no_call_planned");
    ({ trigger, reason } = t);
  }
  return { merchantId: ctx.profile.id, direction: b.direction, trigger, reason, startedAt: ctx.now, seq: 0, ended: false,
    agentState: { profile: ctx.profile, rules: ctx.rules, now: ctx.now, llmMessages: [], verified: false, verifyFails: 0, misunderstandCount: 0 } }; // R31: frozen
}

export async function runTurn(d: CallDeps, callId: string, c: CallState, utterance: string | null, emit: (e: WireEvent) => void): Promise<void> {
  const a = c.agentState;
  const live = (await d.port.context(c.merchantId, c.direction))?.profile; if (!live) throw new CallError(404, "not_found"); // tools read the live merchant
  const t: { said: string[]; acts: ToolAction[]; handoff?: Handoff; busy: boolean; end?: Extract<CallEvent, { type: "end" }> } = { said: [], acts: [], busy: false };
  await runCallTurn(d.llm, d.kb, { merchant: live, profile: a.profile, rules: a.rules, direction: c.direction, trigger: c.reason, now: new Date(a.now), llmMessages: a.llmMessages,
    merchantUtterance: utterance, verified: a.verified, verifyFails: a.verifyFails, misunderstandCount: a.misunderstandCount }, e => {
    if (e.type === "end") { t.end = e; return; } // replaced by the slim wire end below
    if (e.type === "say") t.said.push(e.text);
    if (e.type === "tool") t.acts.push({ tool: e.name, input: e.input, result: e.result });
    if (e.type === "handoff") t.handoff ??= e.handoff;
    if (e.type === "error" && e.code === "busy") t.busy = true;
    emit(e);
  });
  // R18 + CR-A#3: a busy turn commits nothing. The retry (same seq, same utterance) restarts from the stored pre-turn history: no duplicate utterance, transcript line or action.
  if (t.busy || !t.end) return emit({ type: "end", seq: c.seq, ended: false });
  const end = t.end;
  const why = (t.acts.find(x => x.tool === "add_to_do_not_call")?.input as { reason?: string } | undefined)?.reason;
  // device reset / do-not-call take effect now, even if the call never finishes; the system prompt uses a.profile, so it stays constant (R31)
  const { seq } = await d.port.commitTurn(callId, {
    expectedSeq: c.seq, merchantId: c.merchantId, direction: c.direction, trigger: c.trigger, reason: c.reason, startedAt: c.startedAt,
    agentState: { ...a, llmMessages: end.llmMessages, verified: end.verified, verifyFails: end.verifyFails, misunderstandCount: end.misunderstandCount, handoff: a.handoff ?? t.handoff },
    lines: [...(utterance ? [{ role: "merchant" as const, text: utterance }] : []), ...t.said.map(text => ({ role: "agent" as const, text }))],
    actions: t.acts, ended: end.ended,
    patch: { deviceReset: end.patch.device ? true : undefined, doNotCall: end.patch.flags?.doNotCall ? { reason: why ?? "merchant yêu cầu trong cuộc gọi" } : undefined },
  });
  emit({ type: "end", seq, ended: end.ended });
  if (end.ended) emit({ type: "enriched", ...(await finishCall(d, callId)) });
}

const enrichFailed = (m: MerchantProfile): EnrichResult => ({ issue: "none", actionTaken: "", selfResolved: false, needsHuman: false, summary: "Enrich lỗi, chưa ghi nhận kết quả", sentiment: m.sentimentHistory, satisfaction1to5: null, doNotCallRequested: false });

/** Enrich, then the data-service applies it + audit + handoff queue in one tx. Idempotent: a second call returns the stored result. */
export async function finishCall(d: CallDeps, callId: string): Promise<CallFinished> {
  const c = await d.port.getCall(callId); if (!c) throw new CallError(404, "not_found");
  if (c.finished) return c.finished;
  const t = await d.port.transcript(callId); if (!t) throw new CallError(404, "not_found");
  const call: CallRecord = { id: callId, direction: t.direction, startedAt: t.startedAt, trigger: t.trigger, reason: c.reason, transcript: t.transcript, actions: t.actions, handedOff: c.agentState.handoff };
  const before = (await d.port.context(c.merchantId, c.direction))?.profile;
  if (!before) throw new CallError(404, "not_found");
  let failed = false; // I1: a failed Enrich must not replace the agent's handoff summary
  const enrich = await enrichCall(d.llm, before, call).catch(err => { console.error("enrich_failed", err); failed = true; return enrichFailed(before); }); // keep the call record even if Enrich fails
  return d.port.finish(callId, { enrich, enrichFailed: failed, handoff: c.agentState.handoff });
}
