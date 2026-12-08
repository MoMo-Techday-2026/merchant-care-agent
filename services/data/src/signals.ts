import { JOURNEY_SIGNALS, pathOf, type Signal, type SignalPath, type TouchTrigger } from "@mca/shared";

/** Điều phối's gateway in the data service: every care signal the data service detects enters here (tick and traffic, registration, incident approval,
 * the post-call compare, the threshold proposal) and takes the path pathOf() gives it:
 * - rule (0 tokens): `rule` runs the existing rule code (in-app row, call schedule, background call); the AI service is never asked;
 * - agent: `agent` forwards to the AI service, whose handleSignal() runs the job with its own tools (internal /orchestrate, or the finish / plan response it reads).
 * The caller passes the code for the path; a missing handler for the signal's path is a programming error. */
export function dispatchSignal<T>(s: Signal, h: { rule?: () => T; agent?: () => T }): T {
  const path = pathOf(s), run = path === "rule" ? h.rule : h.agent;
  if (!run) throw new Error(`no_${path}_handler:${s.type}`);
  SIGNAL_COUNTS[path]++;
  return run();
}
/** Rule path for an entry whose trigger can also be a non-journey kind (a "Gọi cho tôi" tap on a link notice): journey types go through the gateway, others run as they are. */
export const ruleSignal = <T>(type: string, merchantId: string, run: () => T): T =>
  (JOURNEY_SIGNALS as readonly string[]).includes(type) ? dispatchSignal({ type: type as TouchTrigger, merchantId }, { rule: run }) : run();
/** Dispatch counters for this instance (tests read them to prove the entry points go through the gateway). */
export const SIGNAL_COUNTS: Record<SignalPath, number> = { rule: 0, agent: 0 };
