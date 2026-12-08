import { INCIDENT_CALL_CAP, type RuleConfig } from "./config.js";
import { noticeFirst, outboundExclusion } from "./journey.js";
import { segment } from "./segment.js";
import type { IncidentPlan, IncidentSeverity } from "./api.js";
import type { MerchantProfile } from "./types.js";

const DAY = 86_400_000;
/** Call priority: C first, then B leaning C, then B leaning A. */
const RANK = (group: string, lean?: string) => group === "C" ? 0 : lean === "C" ? 1 : 2;

/** The incident channel plan, by rule (no model). One function for the Hub preview, the orchestrator agent's tools and the approval that sends it.
 * - in-app notice: every merchant in scope, except one held for suspected fraud (journey.ts: never touched);
 * - speaker: a delivered speaker that is online now; an offline one is only counted;
 * - AI call (P1, P2 only, capped by INCIDENT_CALL_CAP): the incident channel rule of planTouch without the call window (applied when the schedule runs) and without the
 *   30-day cap (incident calls do not count): group B or C, not do-not-call, holdout or suspected fraud. `hold` (heroes, merchants already holding a call schedule) is never proposed.
 *   `first`: called before everyone else, within the cap (the live phone's merchant). */
export function incidentPlan(ps: MerchantProfile[], severity: IncidentSeverity, now: Date, cfg: RuleConfig, hold: ReadonlySet<string>, systemLabel = "", first: ReadonlySet<string> = new Set()): IncidentPlan {
  const byGroup = { A: 0, B: 0, C: 0 }, inApp: string[] = [], speaker: string[] = [], candidates: { id: string; rank: number; txn7: number }[] = [];
  let speakerOffline = 0, noContact = 0, eligible = 0, held = 0;
  for (const p of ps) {
    const seg = p.segment ?? segment(p, now, cfg);
    byGroup[seg.group]++;
    if (p.flags.suspectedFraud) { noContact++; continue; }
    inApp.push(p.id);
    if (p.lifecycle.deliveredAt) { if (p.device.soundboxOnline) speaker.push(p.id); else speakerOffline++; }
    if (noticeFirst(p, seg, "incident") || outboundExclusion(p)) continue;
    eligible++;
    if (hold.has(p.id)) { held++; continue; }
    candidates.push({ id: p.id, rank: first.has(p.id) ? -1 : RANK(seg.group, seg.lean), txn7: p.transactions.filter(t => t.status === "success" && now.getTime() - Date.parse(t.at) <= 7 * DAY).length });
  }
  const cap = INCIDENT_CALL_CAP[severity];
  const proposed = candidates.sort((a, b) => a.rank - b.rank || b.txn7 - a.txn7 || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).slice(0, cap).map(c => c.id);
  return { severity, systemLabel, total: ps.length, byGroup, inApp, speaker, speakerOffline, noContact,
    call: { proposed, eligible, held, cap, reason: cap === 0 ? "severity" : candidates.length === 0 ? "none_eligible" : null }, handoffP1: severity === "P1" };
}
