import { CONFIG, type RuleConfig } from "./config.js";
import { segment } from "./segment.js";
import type { CallRecord, EnrichResult, MerchantProfile } from "./types.js";

const COUNTED: EnrichResult["issue"][] = ["soundbox", "account_hkd"]; // CR-B#1: a payment question or complaint is not a self-serve attempt

export function applyEnrich(m: MerchantProfile, call: CallRecord, e: EnrichResult, now: Date = new Date(), cfg: RuleConfig = CONFIG): MerchantProfile {
  const selfServe = { ...m.selfServe };
  if (COUNTED.includes(e.issue)) {
    const outcome = e.selfServiceOutcome ?? (e.selfResolved ? "succeeded" : "not_attempted");
    if (outcome === "succeeded") selfServe.success180++;
    if (outcome === "failed") selfServe.fail180++;
  }
  // CR-B#3: incident/recovery calls are system-initiated, so they must not reset the nurture cadence
  const proactive = call.direction === "outbound" && call.trigger !== "incident" && call.trigger !== "recovery";
  const next: MerchantProfile = {
    ...m,
    selfServe,
    sentimentHistory: e.sentiment,
    flags: { ...m.flags, doNotCall: m.flags.doNotCall || e.doNotCallRequested },
    lastProactiveTouchAt: proactive ? call.startedAt : m.lastProactiveTouchAt,
    ...(m.proactiveCalls30d !== undefined && proactive && Date.parse(call.startedAt) >= now.getTime() - 30 * 86400000 && Date.parse(call.startedAt) <= now.getTime()
      ? { proactiveCalls30d: m.proactiveCalls30d + 1 } : {}),
    callLog: [...m.callLog, { ...call, enrich: e }],
  };
  return { ...next, segment: segment(next, now, cfg) };
}
