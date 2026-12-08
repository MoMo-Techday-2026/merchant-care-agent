import type { ThresholdAgentInput } from "./calibrate.js";
import type { CallRegroup } from "./regroup.js";
import type { UrgencyChange, UrgencyChangeRef } from "./types.js";
import { TOUCH_TRIGGERS, type TouchTrigger } from "./types.js";

/** Điều phối = the one gateway every care signal enters through. Two paths:
 * - rule (0 tokens): journey signals picked by the rules (journey.ts pickTrigger → planTouch); the data service runs the existing rule code (in-app row, call
 *   schedule, background call) and never wakes a model;
 * - agent (LLM through tools): the four jobs of the orchestrator agent (services/ai agents/orchestrator.ts handleSignal), each with its own tool set. */
export const JOURNEY_SIGNALS = TOUCH_TRIGGERS;
export const AGENT_SIGNALS = ["merchant_registered", "incident_created", "call_regrouped", "threshold_proposal", "urgency_changed"] as const;
export type JourneySignalType = TouchTrigger;
export type AgentSignalType = (typeof AGENT_SIGNALS)[number];
export type SignalType = JourneySignalType | AgentSignalType;
export const SIGNAL_TYPES: readonly SignalType[] = [...JOURNEY_SIGNALS, ...AGENT_SIGNALS];

/** A journey signal for one merchant, or for an approved incident's whole scope (`incidentId`). */
export type JourneySignal = { type: JourneySignalType; merchantId?: string; incidentId?: string };
export type AgentSignal =
  | { type: "merchant_registered"; merchantId: string }
  | { type: "incident_created"; incidentId?: string }
  | { type: "call_regrouped"; callId: string; regroup: CallRegroup }
  | { type: "threshold_proposal"; input: ThresholdAgentInput }
  /** The urgency score moved (rescore, call end, ticket close): Điều phối writes why (URGENCY-CONTRACT.md). */
  | { type: "urgency_changed"; ref: UrgencyChangeRef; change: UrgencyChange };
export type Signal = JourneySignal | AgentSignal;
export type SignalPath = "rule" | "agent";

const AGENT = new Set<string>(AGENT_SIGNALS);
/** Pure: which path a signal takes. A journey signal never reaches a model. */
export function pathOf(s: Signal | SignalType): SignalPath {
  const type = typeof s === "string" ? s : s.type;
  if (AGENT.has(type)) return "agent";
  if ((JOURNEY_SIGNALS as readonly string[]).includes(type)) return "rule";
  throw new Error(`unknown_signal:${type}`);
}
