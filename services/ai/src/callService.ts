import { isExplicitDoNotCall, type AgentWrite, type CallPurpose, type CallFinished, type CallRecord, type EnrichResult, type Handoff, type MerchantProfile, type ToolAction } from "@mca/shared";
import { CallError, type AgentState, type DataPort } from "./dataPort.js";
import { DailyCapError, type Llm } from "./llm.js";
import { setTimeout as wait } from "node:timers/promises";
import type { KbEntry } from "./kb/search.js";
import { runCallTurn, type CallEvent } from "./agents/call.js";
import { enrichCall } from "./agents/enrich.js";
import { merchantReply, type Persona } from "./agents/merchantSim.js";
import { voiceCard } from "./voiceCard.js";

export { CallError };
/** What a turn needs. The agent state is server-held (replaces the client-held R15 shortcut, so verified/verifyFails can't be forged) and frozen at call start (R20b/R31). */
export interface CallState {
  merchantId: string; direction: "outbound" | "inbound"; trigger: string; reason: string; startedAt: string;
  seq: number; ended: boolean; agentState: AgentState; purpose?: CallPurpose | null;
}
export type WireEvent = Exclude<CallEvent, { type: "end" }> | { type: "end"; seq: number; ended: boolean } | ({ type: "enriched" } & CallFinished) | { type: "voice"; rate: number };
/** `background`: F7 traffic call; its agent can never charge (guards.noCharge, kept in AgentState). */
export interface CallDeps { port: DataPort; llm: Llm; kb: KbEntry[]; background?: boolean }

const locks = new Set<string>();
// shortcut: in-process lock, correct only with --max-instances 1 (same as the DB); one request per call at a time
export async function withLock<T>(callId: string, f: () => Promise<T>): Promise<T> {
  if (locks.has(callId)) throw new CallError(409, "call_busy");
  locks.add(callId);
  try { return await f(); } finally { locks.delete(callId); }
}

/** Reserve outbound attempts before opening SSE. Inbound calls still persist with their first committed turn. */
export async function openTurn(port: DataPort, b: { callId: string; merchantId: string; direction: "outbound" | "inbound"; seq: number }): Promise<CallState> {
  const c = await port.getCall(b.callId);
  if (c) {
    if (c.merchantId !== b.merchantId || c.direction !== b.direction) throw new CallError(409, "call_mismatch");
    if (c.ended) throw new CallError(409, "call_ended");
    if (c.seq !== b.seq) throw new CallError(409, "stale_seq");
    return c;
  }
  if (b.seq !== 0) throw new CallError(404, "not_found");
  if (b.direction === "outbound") {
    const started = await port.startOutbound(b.callId, b.merchantId);
    if (!started) throw new CallError(404, "not_found");
    return started;
  }
  const ctx = await port.context(b.merchantId, b.direction);
  if (!ctx) throw new CallError(404, "not_found");
  return { merchantId: ctx.profile.id, direction: b.direction, trigger: "inbound", reason: "Merchant gọi tổng đài", startedAt: ctx.now, seq: 0, ended: false,
    agentState: { profile: ctx.profile, rules: ctx.rules, now: ctx.now, llmMessages: [], verified: false, verifyFails: 0, misunderstandCount: 0 } }; // R31: frozen
}

export async function runTurn(d: CallDeps, callId: string, c: CallState, utterance: string | null, emit: (e: WireEvent) => void, deadline?: AbortSignal): Promise<void> {
  deadline?.throwIfAborted();
  const a = c.agentState;
  const trigger = c.purpose?.trigger ?? c.trigger; // qcfix-contract.md §4: a reminder / Ops call ("scheduled") speaks about its care step
  emit({ type: "voice", rate: voiceCard(a.profile, c.direction, trigger, new Date(a.now)).ttsRate }); // frozen profile → same rate every turn (R31)
  const ctx = await d.port.context(c.merchantId, c.direction);
  if (!ctx) throw new CallError(404, "not_found");
  if (utterance && isExplicitDoNotCall(utterance)) await d.port.markDoNotCall(c.merchantId, utterance.slice(0, 300));
  const remaining = Date.parse(c.startedAt) + a.rules.maxCallMinutes * 60_000 - Date.parse(ctx.now);
  const callLimit = remaining <= 0 ? AbortSignal.abort() : AbortSignal.timeout(remaining);
  const signal = deadline ? AbortSignal.any([deadline, callLimit]) : callLimit;
  const spoken: string[] = [], actions: ToolAction[] = [], handoffEvents: WireEvent[] = [], writes: AgentWrite[] = [];
  let end: Extract<CallEvent, { type: "end" }> | undefined;
  let handoff: Handoff | undefined, doNotCallReason: string | undefined, busy = false, capped = false, agentFailed = false;
  await runCallTurn(d.llm, d.kb, { merchant: ctx.profile, profile: a.profile, rules: a.rules, direction: c.direction, trigger, purpose: c.purpose, testSound: () => d.port.testSound(c.merchantId),
    now: new Date(a.now), signal, llmMessages: a.llmMessages, merchantUtterance: remaining > 0 ? utterance : null,
    verified: a.verified, verifyFails: a.verifyFails, misunderstandCount: a.misunderstandCount, guards: d.background ? { ...a.guards, noCharge: true } : a.guards }, e => {
    if (e.type === "end") { end = e; return; } // replaced by the slim wire end below
    if (e.type === "say") spoken.push(e.text);
    if (e.type === "tool") {
      actions.push({ tool: e.name, input: e.input, result: e.result });
      if (e.write) writes.push({ ...e.write, action: actions.length - 1 });
      if (e.name === "add_to_do_not_call" && !e.isError) doNotCallReason = (e.input as { reason: string }).reason;
    }
    if (e.type === "error") {
      if (e.code === "daily_cap") { capped = true; return; }
      if (e.code === "busy") busy = true;
      else agentFailed = true;
    }
    if (e.type === "handoff") handoff ??= e.handoff;
    // Release the handoff and its spoken promise only after the queue entry commits.
    if (handoff && (e.type === "handoff" || e.type === "say")) handoffEvents.push(e);
    else emit(e);
  });
  if (doNotCallReason) await d.port.markDoNotCall(c.merchantId, doNotCallReason.trim().slice(0, 300) || "merchant yêu cầu trong cuộc gọi");
  if (capped) throw new DailyCapError();
  deadline?.throwIfAborted();
  // A busy turn keeps its sequence. Already recorded opt-outs remain effective.
  if (busy || !end) return emit({ type: "end", seq: c.seq, ended: false });
  const { seq } = await d.port.commitTurn(callId, {
    expectedSeq: c.seq, merchantId: c.merchantId, direction: c.direction, trigger: c.trigger, reason: c.reason, startedAt: c.startedAt,
    agentState: { ...a, llmMessages: end.llmMessages, verified: end.verified, verifyFails: end.verifyFails, misunderstandCount: end.misunderstandCount, handoff: a.handoff ?? handoff, guards: end.guards },
    lines: [...(utterance && remaining > 0 ? [{ role: "merchant" as const, text: utterance }] : []), ...spoken.map(text => ({ role: "agent" as const, text }))],
    actions, ended: end.ended, handoff,
    patch: { deviceReset: end.patch.device ? true : undefined, ...(writes.length ? { writes } : {}) },
  });
  for (const event of handoffEvents) emit(event);
  emit({ type: "end", seq, ended: end.ended });
  if (end.ended && (!deadline || !agentFailed)) emit({ type: "enriched", ...(await finishCall(d, callId, deadline)) });
}

const enrichFailed = (m: MerchantProfile): EnrichResult => ({ issue: "none", actionTaken: "", selfResolved: false, needsHuman: false, summary: "Enrich lỗi, chưa ghi nhận kết quả", sentiment: m.sentimentHistory, satisfaction1to5: null, doNotCallRequested: false });

/** Enrich, then the data-service applies it + audit + handoff queue in one tx. Idempotent: a second call returns the stored result. */
export async function finishCall(d: CallDeps, callId: string, deadline?: AbortSignal): Promise<CallFinished> {
  deadline?.throwIfAborted();
  const c = await d.port.getCall(callId); if (!c) throw new CallError(404, "not_found");
  if (c.finished) return c.finished;
  const t = await d.port.transcript(callId); if (!t) throw new CallError(404, "not_found");
  const call: CallRecord = { id: callId, direction: t.direction, startedAt: t.startedAt, trigger: t.trigger, reason: c.reason, transcript: t.transcript, actions: t.actions, handedOff: c.agentState.handoff };
  const before = (await d.port.context(c.merchantId, c.direction))?.profile;
  if (!before) throw new CallError(404, "not_found");
  let failed = false; // I1: a failed Enrich must not replace the agent's handoff summary
  const enrich = await enrichCall(d.llm, before, call, deadline).catch(err => {
    if (deadline) throw err; // a scheduled run reports failure and preserves any committed turns
    console.error("enrich_failed", err); failed = true; return enrichFailed(before);
  });
  deadline?.throwIfAborted();
  return d.port.finish(callId, { enrich, enrichFailed: failed, handoff: c.agentState.handoff });
}

/** F7 pacing: the merchant answers after the agent's new lines could have been spoken (800 ms + 70 ms/char), never past `left` ms (time kept for Enrich). */
export const paceMs = (agentChars: number, left: number) => Math.max(0, Math.min(800 + agentChars * 70, left));

/** FR-20/F7 use the same call turn as live, with a synthetic merchant (`sim` model) and a deadline shared by both agents and Enrich.
 * `paceUntil` (epoch ms, 0 = off): each merchant reply also waits `paceMs`, so the call runs at speaking speed for listeners. */
export async function autoPlay(d: CallDeps, callId: string, merchantId: string, persona: Persona, deadline: AbortSignal,
  o: { direction?: "outbound" | "inbound"; sim?: Llm; paceUntil?: number } = {}): Promise<void> {
  const { direction = "outbound", sim = d.llm, paceUntil = 0 } = o;
  const maxMerchantTurns = 6;
  let seq = 0, utt: string | null = null, retries = 0;
  for (let replies = 0; replies <= maxMerchantTurns;) {
    deadline.throwIfAborted();
    const ev: WireEvent[] = [];
    await withLock(callId, async () => runTurn(d, callId, await openTurn(d.port, { callId, merchantId, direction, seq }), utt, e => ev.push(e), deadline));
    const end = ev.find(e => e.type === "end"), err = ev.find(e => e.type === "error" && e.code !== "busy");
    if (!end || err) throw new Error("agent_" + (err?.type === "error" ? err.code : "no_end"));
    if (end.ended) return;
    if (end.seq === seq) {
      if (++retries > 2) throw new CallError(503, "busy");
      await wait(2000, undefined, { signal: deadline });
      continue;
    }
    retries = 0;
    seq = end.seq;
    if (++replies > maxMerchantTurns) break;
    const t = await d.port.transcript(callId); if (!t) throw new CallError(404, "not_found");
    const said = ev.reduce((n, e) => n + (e.type === "say" ? e.text.length : 0), 0);
    [utt] = await Promise.all([merchantReply(sim, persona, { id: callId, ...t }, deadline),
      paceUntil && wait(paceMs(said, paceUntil - Date.now()), undefined, { signal: deadline })]);
  }
  await withLock(callId, () => finishCall(d, callId, deadline));
}
