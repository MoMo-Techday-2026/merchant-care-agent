// Dev-only, run once from the repo root: npx tsx services/data/seed/export-hub.ts   (deleted in T5 with hub/src/mocks).
// A reviewed mapping of the Hub's faker data into OUR domain shape (loc29.json) — not a port of the Hub's rules.
import { writeFileSync } from "node:fs";
import { db, transactionsFor } from "../../../hub/src/mocks/db.ts";
import { ANCHOR, now as hubNow } from "../../../hub/src/lib/format.ts";
import { careFor } from "../../../hub/src/lib/care.ts";
import type { Off, SeedCall, SeedData, SeedHandoff, SeedIncident, SeedMerchant } from "./seed.ts";

const DAY = 86400000;
const off = (iso: string): Off => ({ offsetMin: Math.round((new Date(iso).getTime() - ANCHOR.getTime()) / 60000) });
const optOff = (iso?: string) => (iso ? off(iso) : undefined);
const past = (iso: string): Off => ({ offsetMin: Math.min(0, off(iso).offsetMin) }); // nothing in the seed lies in the demo's future
const sentimentOf = (v: string) => v.toLowerCase() as "positive" | "neutral" | "negative";
const TRIGGER: Record<string, string> = { INCIDENT_NOTICE: "incident", POST_INCIDENT: "recovery", CHECK_IN: "nurturing", WELCOME: "welcome", ANOMALY: "anomaly", ONBOARDING: "onboarding", INBOUND: "inbound", VISIT: "visit", BROADCAST: "incident" };
const PLAYBOOK: Record<string, string> = { INCIDENT_NOTICE: "incident", POST_INCIDENT: "recovery", ONB_UNMAPPED: "map_reminder", ONB_NO_TXN: "first_txn_check", ONB_FIRST_TXN: "first_txn_check", WELCOME: "welcome" };
const TEAM: Record<string, SeedHandoff["to"]> = { PAYMENT: "CS_PAYMENT", FRAUD: "RISK", COMPLAINT: "CS", HKD: "CS", RETENTION: "RETENTION", FIELD_HELP: "FO", GENERAL: "TELESALE", P1_INCIDENT: "INCIDENT_P1" };
const FLAG: Record<string, string> = { DO_NOT_CALL: "do_not_call", HOLDOUT: "holdout", HIGH_VALUE: "high_value", OPEN_COMPLAINT: "open_complaint", CHURN_INTENT: "churn_intent", SUSPENDED: "suspected_fraud" }; // INCIDENT_AFFECTED: derived
const INC_STATUS: Record<string, SeedIncident["status"]> = { AUTO_NOTIFYING: "NOTIFYING", DETECTED: "PENDING_APPROVAL" };

const callIds = new Set(db.calls.map((c: { id: string }) => c.id));
if (callIds.size !== db.calls.length) throw new Error("duplicate hub call ids");

const merchants: SeedMerchant[] = db.merchants.map(m => {
  const n = Number(m.id.slice(2)), care = m.careData!, devs = db.devices.filter(d => d.merchantId === m.id);
  const anchorAge = (iso: string) => (ANCHOR.getTime() - new Date(iso).getTime()) / DAY;
  const opens = new Set(care.events.filter(e => e.kind === "OPEN" && anchorAge(e.at) <= 30).map(e => Math.floor(anchorAge(e.at))));
  const channel = care.purchasedInApp ? "in_app" : devs[0]?.order.channel === "SALE" ? "sale" : devs.length ? "marketplace" : "sale";
  const flags = new Set([...m.flags.map(f => FLAG[f]).filter(Boolean) as string[], ...(m.contactPreference.doNotCall ? ["do_not_call"] : [])]);
  // care events: the learning log, plus FAQ / self-service app events it does not carry (same `at` = same event)
  const seen = new Set<string>(), careEvents: SeedMerchant["careEvents"] = [];
  const add = (iso: string, kind: "self_success" | "guidance_failed" | "fo_visit") => { const k = kind + iso; if (!seen.has(k)) { seen.add(k); careEvents.push({ at: past(iso), kind }); } };
  for (const l of care.learning ?? []) add(l.at, l.result === "SELF_SUCCESS" ? "self_success" : l.result === "GUIDANCE_FAILED" ? "guidance_failed" : "fo_visit");
  for (const e of care.events) if (e.result === "SUCCESS" && ["SELF_RESET", "MONI", "CHANGE_ACCOUNT", "FAQ"].includes(e.kind ?? "")) add(e.at, "self_success");
  for (const l of (care.learning ?? []).filter(l => l.result === "FO_REQUIRED")) add(l.at, "fo_visit");

  const calls: SeedCall[] = db.calls.filter(c => c.merchantId === m.id).map(c => {
    const last = c.sentimentTimeline.at(-1)?.v ?? 0, sat = c.captured?.satisfaction;
    return { id: c.id, direction: (c.direction ?? "OUTBOUND").toLowerCase() as "outbound" | "inbound", trigger: c.direction === "INBOUND" ? "inbound" : PLAYBOOK[c.playbook ?? ""] ?? "nurturing",
      reason: c.summary.slice(0, 200), startedAt: past(c.startedAt), durationSec: c.durationSec, summary: c.summary, sentiment: last < -0.3 ? "negative" : last > 0.3 ? "positive" : "neutral",
      satisfaction: typeof sat === "number" ? sat : null, needsHuman: c.outcome === "ESCALATED",
      lines: c.transcript.filter(t => t.speaker !== "HUMAN_AGENT").map(t => ({ role: t.speaker === "AI" ? "agent" as const : "merchant" as const, text: t.text, sec: t.t })) };
  });
  const callSentiment = new Map<string, SeedCall["sentiment"]>();
  for (const s of care.sentiments ?? []) if (s.sourceCallId) callSentiment.set(s.sourceCallId, sentimentOf(s.value));

  const touchpoints: SeedMerchant["touchpoints"] = db.touchpoints.filter(t => t.merchantId === m.id).map(t => ({
    at: past(t.startedAt), channel: (t.channel === "INAPP" ? "in_app" : t.channel.toLowerCase()) as SeedMerchant["touchpoints"][number]["channel"], trigger: TRIGGER[t.type] ?? t.type.toLowerCase(),
    proactive: t.proactive, outcome: t.outcome?.toLowerCase(), sentiment: (t.callId && callSentiment.get(t.callId)) || null, summary: t.summary, callId: t.callId && callIds.has(t.callId) ? t.callId : undefined, incidentId: t.incidentId }));
  // DEVIATION (reported): Lộc's 87 historical sentiments carry no sourceCallId, so by the brief's rule all would be null and the R39 sentiment rule would be vacuous.
  // Keep each one as a sentiment-only touchpoint (not proactive, no call_id: it moves neither the cap nor the cadence).
  for (const s of care.sentiments ?? []) if (!s.sourceCallId) touchpoints.push({ at: past(s.at), channel: "ai_call", trigger: "sentiment_history", proactive: false, sentiment: sentimentOf(s.value), summary: s.reason });

  const handoffs: SeedHandoff[] = db.tasks.filter(t => t.merchantId === m.id && t.handoff).map(t => ({
    callId: t.sourceCallId && callIds.has(t.sourceCallId) ? t.sourceCallId : undefined, to: TEAM[t.handoff!.kind]!, reason: t.reasons[0] ?? "", summary: t.aiSummary ?? "", createdAt: off(t.createdAt), slaDueAt: off(t.slaDueAt),
    escalateTo: t.handoff!.escalateTo, status: t.status === "DONE" ? "done" : t.status === "NEW" ? "open" : "taken", takenAt: optOff(t.handoff!.acceptedAt), takenBy: t.assigneeId && t.handoff!.acceptedAt ? t.assigneeId : undefined,
    escalatedAt: optOff(t.handoff!.escalatedAt), notifications: t.handoff!.notifications.map(x => ({ at: off(x.at), recipients: x.recipients, message: x.message })) }));

  const ledger = transactionsFor(m).filter(d => d.count > 0).map(d => { if (d.amount !== d.count * 35000) throw new Error(`ledger ${m.id} ${d.date}: ${d.amount} != ${d.count}x35000`); return { offsetMin: off(d.date).offsetMin, count: d.count, amount: d.amount }; });
  return {
    id: m.id, storeName: m.storeName, ownerName: m.ownerName, salutation: m.salutation, phone: "09" + m.id.slice(2), phoneMasked: m.phoneMasked, idLast4: String(1000 + (n * 7919) % 9000),
    industry: m.industry, province: m.province, district: m.area, address: m.address, birthYear: m.birthYear, purchaseChannel: channel, appOpenDays30: opens.size, ownerUserId: m.ownerUserId, hubGroup: careFor(m, db, hubNow()).type,
    lifecycle: { purchasedAt: off(m.milestones.orderedAt), deliveredAt: optOff(m.milestones.deliveredAt), mappedAt: optOff(m.milestones.mappedAt), firstTxnAt: optOff(m.milestones.firstTxnAt), churnedAt: optOff(m.milestones.churnedAt) },
    flags: [...flags].map(flag => ({ flag })),
    override: m.careOverride ? { grp: m.careOverride.type, reason: m.careOverride.reason, by: m.careOverride.by, at: off(m.careOverride.at) } : undefined,
    careEvents,
    devices: devs.map(d => ({ id: d.id, serial: d.serial, model: d.model, connection: d.connection, online: d.online, offlineSince: d.online ? undefined : off(d.lastHeartbeatAt), batteryPct: d.batteryPct,
      simProvider: d.connection === "SIM" ? d.sim?.provider : undefined, simExpiresAt: d.connection === "SIM" ? optOff(d.sim?.expiresAt) : undefined, firmware: d.firmware, lastHeartbeatAt: past(d.lastHeartbeatAt) })),
    ledger, touchpoints, calls, handoffs,
  };
});

const incidents: SeedIncident[] = db.incidents.map(i => ({
  id: i.id, title: i.title, description: i.description ?? "", severity: i.severity, system: i.system, status: INC_STATUS[i.status] ?? (i.status as SeedIncident["status"]), scope: i.scope,
  etaText: i.message?.expectedRecoveryAt ?? "Chưa có giờ khắc phục", approvedMessage: i.message?.aiScript ?? "", soundboxText: i.message?.soundboxText ?? "", inappTitle: i.message?.inapp.title ?? "", inappBody: i.message?.inapp.body ?? "",
  createdBy: i.createdBy ?? "system", createdAt: off(i.createdAt ?? i.startedAt), startedAt: optOff(i.startedAt), mitigatedAt: optOff(i.mitigatedAt), resolvedAt: optOff(i.resolvedAt), closedAt: optOff(i.closedAt),
  merchantIds: i.status === "PENDING_APPROVAL" ? [] : i.affectedMerchantIds, // a pending incident resolves its merchants at approval (T7)
  timeline: i.timeline.map(t => ({ at: off(t.at), label: t.label, by: t.by })) }));

// Lộc's personas M-000001..3 share store + owner with our heroes M-H00001..3: rename them (same business type) so no person has two conflicting records. Ids and data unchanged.
const RENAME: Record<string, [string, string][]> = {
  "M-000001": [["Cơm Tấm Cô Ba", "Cơm Tấm Sườn Bà Sáu"], ["Nguyễn Thị Ba", "Lâm Thị Sáu"], ["chị Ba", "chị Sáu"]],
  "M-000002": [["Tạp Hóa Minh Anh", "Tạp Hóa Bảo Châu"], ["Trần Minh Anh", "Đỗ Bảo Châu"], ["chị Minh Anh", "chị Châu"]],
  "M-000003": [["Trà Sữa Mây", "Trà Sữa Nắng Mai"], ["Lê Thị Mây", "Phan Thị Mai"], ["chị Mây", "chị Mai"]],
};
const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
for (const m of merchants) for (const [from, to] of RENAME[m.id] ?? []) { // case-insensitive; a capitalised match ("Chị Mây" at a sentence start) keeps its capital
  const renamed = JSON.parse(JSON.stringify(m).replace(new RegExp(esc(from), "gi"), x => (x[0] === x[0]!.toUpperCase() ? to[0]!.toUpperCase() : to[0]!.toLowerCase()) + to.slice(1))) as SeedMerchant;
  Object.assign(m, renamed);
}

const data: SeedData = { users: db.users.map(u => ({ id: u.id, name: u.name, email: u.email, role: u.role, team: u.department, region: u.region, active: u.active })), incidents, merchants };
const out = new URL("./loc29.json", import.meta.url);
writeFileSync(out, JSON.stringify(data));
console.log("wrote", out.pathname, data.merchants.length, "merchants,", data.merchants.reduce((s, m) => s + m.ledger.reduce((a, d) => a + d.count, 0), 0), "receipts");
