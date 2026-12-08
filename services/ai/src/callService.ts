import { isExplicitDoNotCall, urgencyChangeTemplate, type AgentWrite, type CallScenario, type CallPurpose, type CallFinished, type CallRecord, type CallRegroup, type EnrichResult, type Handoff, type MerchantProfile, type ToolAction, type UrgencyChange } from "@mca/shared";
import { CallError, type AgentState, type DataPort } from "./dataPort.js";
import { DailyCapError, type Llm } from "./llm.js";
import { setTimeout as wait } from "node:timers/promises";
import type { KbEntry } from "./kb/search.js";
import { runCallTurn, sanitizeUtterance, type CallEvent } from "./agents/call.js";
import { enrichCall } from "./agents/enrich.js";
import { judgeCall } from "./agents/judge.js";
import { handleSignal } from "./agents/orchestrator.js";
import { merchantReply, type Persona } from "./sim/merchantSim.js";
import { voiceCard } from "./voiceCard.js";

export { CallError };
/** What a turn needs. The agent state is server-held (replaces the earlier client-held state, so verified/verifyFails can't be forged) and frozen at call start. */
export interface CallState {
  merchantId: string; direction: "outbound" | "inbound"; trigger: string; reason: string; startedAt: string;
  seq: number; ended: boolean; agentState: AgentState; purpose?: CallPurpose | null; ring?: string;
}
export type WireEvent = Exclude<CallEvent, { type: "end" }> | { type: "end"; seq: number; ended: boolean } | ({ type: "enriched" } & CallFinished) | { type: "voice"; rate: number };
/** `background`: background traffic call; its agent can never charge (guards.noCharge, kept in AgentState). `enrichLlm`: Enrich + chấm điểm run on AUTO_MODEL. */
export interface CallDeps { port: DataPort; llm: Llm; kb: KbEntry[]; background?: boolean; enrichLlm?: Llm;
  /** Independent judge: JUDGE_MODEL on the auto budget; `waitUntil` keeps the instance alive while it scores after the response. */
  judgeLlm?: Llm; waitUntil?: (p: Promise<unknown>) => void;
  /** Điều phối, signal call_regrouped: AUTO_MODEL on the auto budget (absent = the rule template only); `autoLow`: the auto lane is down to its reserve, keep it for the threshold rationale. */
  regroupLlm?: Llm; autoLow?: () => Promise<boolean> }

const locks = new Set<string>();
// shortcut: in-process lock, correct only with --max-instances 1 (same as the DB); one request per call at a time
export async function withLock<T>(callId: string, f: () => Promise<T>): Promise<T> {
  if (locks.has(callId)) throw new CallError(409, "call_busy");
  locks.add(callId);
  try { return await f(); } finally { locks.delete(callId); }
}

/** Reserve outbound attempts before opening SSE. Inbound calls still persist with their first committed turn. */
export async function openTurn(port: DataPort, b: { callId: string; merchantId: string; direction: "outbound" | "inbound"; seq: number; scenario?: CallScenario }): Promise<CallState> {
  const c = await port.getCall(b.callId);
  if (c) {
    if (c.merchantId !== b.merchantId || c.direction !== b.direction) throw new CallError(409, "call_mismatch");
    if (c.ended) throw new CallError(409, "call_ended");
    if (c.seq !== b.seq) throw new CallError(409, "stale_seq");
    if (c.ring && c.ring !== "answered") throw new CallError(409, "not_answered"); // the live phone: nobody talks before the owner picks up
    return c;
  }
  if (b.seq !== 0) throw new CallError(404, "not_found");
  if (b.direction === "outbound") {
    const started = await port.startOutbound(b.callId, b.merchantId, b.scenario);
    if (!started) throw new CallError(404, "not_found");
    return started;
  }
  const ctx = await port.context(b.merchantId, b.direction);
  if (!ctx) throw new CallError(404, "not_found");
  return { merchantId: ctx.profile.id, direction: b.direction, trigger: "inbound", reason: "Merchant gọi tổng đài", startedAt: ctx.now, seq: 0, ended: false,
    agentState: { profile: ctx.profile, rules: ctx.rules, now: ctx.now, llmMessages: [], verified: false, verifyFails: 0, misunderstandCount: 0 } }; // frozen at call start
}

export async function runTurn(d: CallDeps, callId: string, c: CallState, utterance: string | null, emit: (e: WireEvent) => void, deadline?: AbortSignal): Promise<void> {
  deadline?.throwIfAborted();
  if (utterance !== null) utterance = sanitizeUtterance(utterance) || "…"; // the stored line, the opt-out check and the model all see the cleaned words
  const a = c.agentState;
  const trigger = c.purpose?.trigger ?? c.trigger; // a reminder / Ops call ("scheduled") speaks about its care step
  emit({ type: "voice", rate: voiceCard(a.profile, c.direction, trigger, new Date(a.now)).ttsRate }); // frozen profile → same rate every turn
  const ctx = await d.port.context(c.merchantId, c.direction);
  if (!ctx) throw new CallError(404, "not_found");
  // an opt-out is honoured at once; from an inbound caller who has not passed the owner check it is flagged "chưa xác thực" for Ops
  const unverified = (verified: boolean) => c.direction === "inbound" && !verified;
  if (utterance && isExplicitDoNotCall(utterance)) await d.port.markDoNotCall(c.merchantId, utterance.slice(0, 300), unverified(a.verified));
  const remaining = Date.parse(c.startedAt) + a.rules.maxCallMinutes * 60_000 - Date.parse(ctx.now);
  const callLimit = remaining <= 0 ? AbortSignal.abort() : AbortSignal.timeout(remaining);
  const signal = deadline ? AbortSignal.any([deadline, callLimit]) : callLimit;
  const spoken: string[] = [], actions: ToolAction[] = [], handoffEvents: WireEvent[] = [], writes: AgentWrite[] = [];
  let end: Extract<CallEvent, { type: "end" }> | undefined;
  let handoff: Handoff | undefined, doNotCallReason: string | undefined, busy = false, capped = false, agentFailed = false;
  await runCallTurn(d.llm, d.kb, { merchant: ctx.profile, profile: a.profile, rules: a.rules, direction: c.direction, trigger, purpose: c.purpose, testSound: () => d.port.testSound(c.merchantId),
    verifyLock: async () => (await d.port.context(c.merchantId, c.direction))?.profile.verifyLockedUntil,
    now: new Date(a.now), signal, llmMessages: a.llmMessages, merchantUtterance: remaining > 0 ? utterance : null,
    verified: a.verified, verifyFails: a.verifyFails, misunderstandCount: a.misunderstandCount, guards: d.background ? { ...a.guards, noCharge: true } : a.guards }, e => {
    if (e.type === "end") { end = e; return; } // replaced by the slim wire end below
    if (e.type === "say") { if (e.line) spoken.pop(); spoken.push(e.line ?? e.text); } // the OPENING and its continuation are one stored line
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
  if (doNotCallReason) await d.port.markDoNotCall(c.merchantId, doNotCallReason.trim().slice(0, 300) || "merchant yêu cầu trong cuộc gọi", unverified((end as { verified?: boolean } | undefined)?.verified ?? a.verified));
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
  let failed = false; // a failed Enrich must not replace the agent's handoff summary
  // the auto budget ran out: score on the call's own model rather than lose the result
  const enrich = await enrichCall(d.enrichLlm ?? d.llm, before, call, deadline).catch(err => err instanceof DailyCapError && d.enrichLlm ? enrichCall(d.llm, before, call, deadline) : Promise.reject(err)).catch(err => {
    if (deadline) throw err; // a scheduled run reports failure and preserves any committed turns
    console.error("enrich_failed", err); failed = true; return enrichFailed(before);
  });
  deadline?.throwIfAborted();
  const { regroup, ...finished } = await d.port.finish(callId, { enrich, enrichFailed: failed, handoff: c.agentState.handoff }); // the compare stays server-side: the call card is unchanged
  if (!failed && !d.background && d.judgeLlm && d.port.saveJudge && call.transcript.some(l => l.role === "merchant")) {
    const job = judgeFinished(d.judgeLlm, d.port, before, call);
    if (d.waitUntil) d.waitUntil(job); else void job;
  }
  // only the first finish carries `regroup` (a repeat returns the stored result above), so this runs once per call
  if (regroup && !failed && !d.background && d.port.saveRegroupNote) {
    const job = regroupFinished(d, callId, regroup);
    if (d.waitUntil) d.waitUntil(job); else void job;
  }
  // the urgency score moved group or withdrew a signal: Điều phối explains it the same way (signal urgency_changed); a repeat finish returned above
  const u = finished.urgency;
  if (u && (u.before.group !== u.after.group || u.withdrawn.length) && !failed && !d.background && d.port.saveUrgencyNote) {
    const job = urgencyFinished(d, callId, u);
    if (d.waitUntil) d.waitUntil(job); else void job;
  }
  return finished;
}

const REGROUP_MS = 60_000;
/** Điều phối, signal call_regrouped: after the call is stored, in the background (like the judge). The agent writes one explanation on the auto lane;
 * reserve reached, no model, model error or a note that never passes → the rule template (by "system"). Never fails the call; scores and groups are untouched. */
export async function regroupFinished(d: CallDeps, callId: string, g: CallRegroup): Promise<"agent" | "system" | "failed"> {
  let note = g.template, by: "agent" | "system" = "system";
  try {
    if (!d.regroupLlm) throw new Error("no_model");
    if (await d.autoLow?.()) throw new Error("auto_reserve");
    note = await handleSignal(d.regroupLlm, { type: "call_regrouped", regroup: g }, AbortSignal.timeout(REGROUP_MS)); by = "agent";
  } catch (e) {
    const why = e instanceof DailyCapError ? "daily_cap" : e instanceof Error ? e.message : String(e);
    if (why !== "no_model") console.error("orchestrator_failed", "call_regrouped", callId, why);
  }
  try {
    await d.port.saveRegroupNote!(callId, { note, by, before: `${g.before.label} · ${g.before.level} ${g.before.pct}%`, after: `${g.after.label} · ${g.after.level} ${g.after.pct}%` });
    return by;
  } catch (e) { console.error("regroup_note_save_failed", callId, e instanceof Error ? e.message : e); return "failed"; }
}

/** Điều phối, signal urgency_changed (call cause): mirrors regroupFinished, with urgencyChangeTemplate as the fallback note. */
export async function urgencyFinished(d: CallDeps, callId: string, change: UrgencyChange): Promise<"agent" | "system" | "failed"> {
  let note = urgencyChangeTemplate(change), by: "agent" | "system" = "system";
  try {
    if (!d.regroupLlm) throw new Error("no_model");
    if (await d.autoLow?.()) throw new Error("auto_reserve");
    note = await handleSignal(d.regroupLlm, { type: "urgency_changed", change }, AbortSignal.timeout(REGROUP_MS)); by = "agent";
  } catch (e) {
    const why = e instanceof DailyCapError ? "daily_cap" : e instanceof Error ? e.message : String(e);
    if (why !== "no_model") console.error("orchestrator_failed", "urgency_changed", callId, why);
  }
  try {
    await d.port.saveUrgencyNote!({ cause: "call", callId }, { note, by });
    return by;
  } catch (e) { console.error("urgency_note_save_failed", callId, e instanceof Error ? e.message : e); return "failed"; }
}

const JUDGE_MS = 90_000;
/** Independent judge: runs after the call is stored and never fails it; budget out / model error / timeout = no independent score for this call. */
export async function judgeFinished(llm: Llm, port: DataPort, m: MerchantProfile, call: CallRecord): Promise<boolean> {
  try {
    const j = await judgeCall(llm, m, call, AbortSignal.timeout(JUDGE_MS));
    await port.saveJudge!(call.id, { ...j, model: process.env.JUDGE_MODEL || "claude-sonnet-5-5" });
    return true;
  } catch (e) {
    console.error("judge_skipped", call.id, e instanceof DailyCapError ? "daily_cap" : e instanceof Error ? e.message : e);
    return false;
  }
}

/** Simulated-call pacing: the merchant answers after the agent's new lines could have been spoken (800 ms + 70 ms/char), never past `left` ms (time kept for Enrich). */
export const paceMs = (agentChars: number, left: number) => Math.max(0, Math.min(800 + agentChars * 70, left));

/** Scheduled and background calls use the same call turn as live, with a synthetic merchant (`sim` model) and a deadline shared by both agents and Enrich.
 * `paceUntil` (epoch ms, 0 = off): each merchant reply also waits `paceMs`, so the call runs at speaking speed for listeners. */
export async function autoPlay(d: CallDeps, callId: string, merchantId: string, persona: Persona, deadline: AbortSignal,
  o: { direction?: "outbound" | "inbound"; sim?: Llm; paceUntil?: number } = {}): Promise<void> {
  const { direction = "outbound", sim = d.llm, paceUntil = 0 } = o;
  const maxMerchantTurns = 7; // 6 + the answer to "còn cần hỗ trợ gì thêm"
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
