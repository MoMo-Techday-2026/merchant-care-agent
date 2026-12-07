import type { AgentWrite, CallFinished, CallScenario, CallJudge, CallPurpose, CallRecord, EnrichResult, Handoff, MerchantProfile, RuleConfig, ScheduleRow, ToolAction, Touch } from "@mca/shared";
import type { TurnMsg } from "./llm.js";
import type { CallGuards } from "./tools.js";

export interface AgentContext { profile: MerchantProfile; plan: Touch | null; skipped?: string; rules: RuleConfig; now: string }
export type AgentState = { profile: MerchantProfile; rules: RuleConfig; now: string; llmMessages: TurnMsg[]; verified: boolean; verifyFails: number; misunderstandCount: number; handoff?: Handoff; guards?: CallGuards };
/** direction/trigger/reason/startedAt: stored with the call so later turns rebuild the prompt. */
export interface StoredCall { merchantId: string; seq: number; ended: boolean; agentState: AgentState; finished?: CallFinished;
  direction: "outbound" | "inbound"; trigger: string; reason: string; startedAt: string; purpose?: CallPurpose | null } // purpose: why the outbound call happens, null = inbound
export interface TurnCommit { expectedSeq: number; merchantId: string; direction: "outbound" | "inbound"; trigger: string; reason: string; startedAt: string;
  agentState: AgentState; lines: CallRecord["transcript"]; actions: ToolAction[]; ended: boolean; handoff?: Handoff; patch: { deviceReset?: true; doNotCall?: { reason: string }; writes?: AgentWrite[] } }

export class CallError extends Error { constructor(readonly status: number, readonly code: string) { super(code); } }

export interface DataPort {
  context(merchantId: string, direction: "outbound" | "inbound"): Promise<AgentContext | null>;
  startOutbound(id: string, merchantId: string, scenario?: CallScenario): Promise<StoredCall | null>;
  markDoNotCall(merchantId: string, reason: string, unverified?: boolean): Promise<void>; // unverified: an inbound caller who never passed the owner check
  getCall(id: string): Promise<StoredCall | null>;
  commitTurn(id: string, t: TurnCommit): Promise<{ seq: number }>;         // throws CallError(409, "stale_seq"|"call_ended")
  finish(id: string, f: { enrich: EnrichResult; enrichFailed: boolean; handoff?: Handoff }): Promise<CallFinished>;
  claimSchedule(hold?: string): Promise<{ id: number; callId: string; merchantId: string } | null>;
  scheduleResult(id: number, callId: string, status: "done" | "failed", note: string | null): Promise<ScheduleRow | null>;
  claimTraffic(hold: boolean): Promise<{ callId: string; merchantId: string; direction: "outbound" | "inbound" } | null>;
  closeCall(id: string, note: string): Promise<void>;
  /** Play a test sound on the merchant's speaker; delivered → data sets it online and records the confirmation. */
  testSound(merchantId: string): Promise<{ delivered: boolean; reason: string }>;
  transcript(id: string): Promise<{ transcript: CallRecord["transcript"]; actions: ToolAction[]; trigger: string; direction: "outbound" | "inbound"; startedAt: string } | null>;
  /** Shared daily budget in the data DB: adds n to today's `kind` unless that passes `cap` (no cap = always adds; n = 0 reads). Absent = per-instance memory budget. */
  spend?(kind: "live" | "auto" | "tts" | "stt", n: number, cap?: number): Promise<{ ok: boolean; left: number }>;
  /** Stores the independent judge's scores on the finished call. */
  saveJudge?(id: string, j: Omit<CallJudge, "at">): Promise<void>;
}

export function httpPort(baseUrl: string, token: string): DataPort {
  const call = async (method: string, path: string, body?: unknown): Promise<unknown | null> => {
    const r = await fetch(`${baseUrl}/internal/v1${path}`, { method, signal: AbortSignal.timeout(8000), headers: { "x-internal-token": token, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({})) as { error?: string };
    if (r.status === 404 && j.error === "not_found") return null;
    if (r.status === 409) throw new CallError(409, j.error ?? "conflict");
    if (!r.ok) throw new Error(`data ${method} ${path}: ${r.status} ${j.error ?? ""}`);
    return j;
  };
  const enc = encodeURIComponent;
  return {
    context: (id, direction) => call("GET", `/agent-context/${enc(id)}?direction=${direction}`) as Promise<AgentContext | null>,
    startOutbound: (id, merchantId, scenario) => call("POST", `/calls/${enc(id)}/start`, { merchantId, ...(scenario && { scenario }) }) as Promise<StoredCall | null>,
    markDoNotCall: async (merchantId, reason, unverified) => {
      if (!(await call("POST", `/agent-context/${enc(merchantId)}/dnc`, { reason, ...(unverified ? { unverified: true } : {}) }))) throw new CallError(404, "not_found");
    },
    getCall: id => call("GET", `/calls/${enc(id)}`) as Promise<StoredCall | null>,
    commitTurn: async (id, t) => {
      const r = await call("PUT", `/calls/${enc(id)}/turn`, t);
      if (!r) throw new CallError(404, "not_found");
      return r as { seq: number };
    },
    finish: async (id, f) => {
      const r = await call("POST", `/calls/${enc(id)}/finish`, f);
      if (!r) throw new CallError(404, "not_found");
      return r as CallFinished;
    },
    claimSchedule: async hold => ((await call("POST", "/schedules/claim", { hold })) as { claimed: { id: number; callId: string; merchantId: string } | null }).claimed,
    scheduleResult: (id, callId, status, note) => call("POST", `/schedules/${id}/result`, { callId, status, note }) as Promise<ScheduleRow | null>,
    claimTraffic: async hold => ((await call("POST", "/traffic/claim", { hold })) as { claimed: { callId: string; merchantId: string; direction: "outbound" | "inbound" } | null }).claimed,
    closeCall: async (id, note) => { await call("POST", `/calls/${enc(id)}/close`, { note }); },
    testSound: async merchantId => {
      const r = await call("POST", `/devices/${enc(merchantId)}/test-sound`, {});
      if (!r) throw new CallError(404, "not_found");
      return r as { delivered: boolean; reason: string };
    },
    saveJudge: async (id, j) => { await call("POST", `/calls/${enc(id)}/judge`, j); },
    spend: (kind, n, cap) => call("POST", "/spend", { kind, n, ...(cap === undefined || !Number.isFinite(cap) ? {} : { cap }) }) as Promise<{ ok: boolean; left: number }>,
    transcript: async id => {
      const c = await call("GET", `/calls/${enc(id)}`) as StoredCall & { transcript: CallRecord["transcript"]; actions: ToolAction[] } | null;
      return c && { transcript: c.transcript, actions: c.actions, trigger: c.trigger, direction: c.direction, startedAt: c.startedAt };
    },
  };
}
