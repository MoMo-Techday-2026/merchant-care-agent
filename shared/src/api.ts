import type { CallRecord, EnrichResult, Group, Handoff, MerchantProfile, Sentiment, SegmentResult, Stage, Touch, TouchDecision } from "./types.js";
import type { RuleConfig } from "./config.js";

/** Hub names (`types/domain.ts`). REPEATED_ISSUE is never emitted (dropped: derived in the Hub, not a domain flag). */
export type MerchantFlag = "INCIDENT_AFFECTED" | "CHURN_INTENT" | "OPEN_COMPLAINT" | "DO_NOT_CALL" | "HIGH_VALUE" | "HOLDOUT" | "REPEATED_ISSUE" | "SUSPENDED";
export type HandoffTeam = Handoff["to"] | "INCIDENT_P1";

export interface MerchantRow {
  id: string; storeName: string; ownerName: string; salutation: string; phoneMasked: string; industry: string; province: string; district: string;
  stage: Stage; group: Group; rule: SegmentResult["rule"]; confidence: number; needsReview: boolean; overridden: boolean; careOverride: Group | null; flags: MerchantFlag[];
  sentiment: Sentiment; touch: Touch | null; skipped?: string; lastTouchAt: string | null; stats: { txn7d: number; txnAvg28d: number; lastTxnAt: string | null };
  openIncidentId: string | null; openHandoffs: number;
}
export interface DeviceView { id: string; serial: string; model: string; connection: "SIM" | "WIFI"; online: boolean; offlineSince: string | null; batteryPct: number | null; simProvider: string | null; simExpiresAt: string | null; firmware: string | null; lastHeartbeatAt: string | null }
export interface TouchpointView { id: number; at: string; channel: "ai_call" | "in_app" | "soundbox" | "telesale" | "field"; trigger: string; proactive: boolean; countsTowardCap: boolean; outcome: string | null; sentiment: Sentiment | null; summary: string | null; callId: string | null; incidentId: string | null }
export interface CallSummary { id: string; merchantId: string; direction: "outbound" | "inbound"; trigger: string; reason: string; startedAt: string; endedAt: string | null; ended: boolean; summary: string | null; sentiment: Sentiment | null; satisfaction: number | null; needsHuman: boolean; source: "live" | "seed" }
export type ScheduleStatus = "pending" | "running" | "done" | "failed" | "skipped" | "cancelled";
/** FR-20/US-09: an Ops-scheduled outbound call, auto-run as a simulated call when due. `note` = why skipped/failed. */
export interface ScheduleRow { id: number; merchantId: string; storeName: string; dueAt: string; reason: string; status: ScheduleStatus; note: string | null; callId: string | null; createdBy: string; createdAt: string; updatedAt: string }
export type IncidentSeverity = "P1" | "P2" | "P3" | "P4";
export type IncidentSystem = "SOUNDBOX_NOTIFY" | "QR_PAYMENT" | "TELCO_SIM" | "APP" | "FIRMWARE";
export type IncidentStatus = "PENDING_APPROVAL" | "REJECTED" | "NOTIFYING" | "MITIGATED" | "RESOLVED" | "FOLLOWING_UP" | "CLOSED";
export type IncidentNextStatus = Extract<IncidentStatus, "MITIGATED" | "RESOLVED" | "FOLLOWING_UP" | "CLOSED">;
export interface IncidentScope { provinces?: string[]; models?: string[]; providers?: string[]; merchantIds?: string[] }
export interface IncidentMessage { approvedMessage: string; soundboxText: string; inapp: {title: string; body: string} }
export interface IncidentInput extends IncidentMessage {
  title: string; description: string; severity: IncidentSeverity; system: IncidentSystem; scope: IncidentScope; etaText?: string; startedAt?: string; by: string;
}
export interface IncidentCatalog {
  systems: IncidentSystem[]; severities: IncidentSeverity[]; provinces: string[]; models: string[]; providers: string[];
  actors: { id: string; name: string }[];
  merchants: { id: string; storeName: string; province: string; area: string; models: string[]; providers: string[] }[];
}
export interface IncidentView extends IncidentMessage {
  id: string; title: string; description: string; severity: IncidentSeverity; system: string; status: IncidentStatus; scope: IncidentScope; etaText: string;
  createdBy: string; createdAt: string; updatedAt: string; version: number; startedAt: string | null; mitigatedAt: string | null; resolvedAt: string | null;
  closedAt: string | null; affected: number; affectedCount: number; affectedMerchantIds: string[];
  timeline: { at: string; label: string; by: string | null; reason: string | null }[];
  progress: { called: number; connected: number; inappSent: number; soundboxPlayed: number | null; inappOpened: number | null; avgSatisfaction: number | null };
}
export interface Merchant360 { merchant: MerchantProfile; row: MerchantRow; segment: SegmentResult; decision: TouchDecision; nextNurtureAt: string | null;
  devices: DeviceView[]; txnDaily: { date: string; count: number; amount: number }[]; touchpoints: TouchpointView[]; calls: CallSummary[]; handoffs: HandoffRow[]; incidents: IncidentView[]; audit: AuditRow[] }

export interface MerchantSummary { id: string; storeName: string; district: string; group: Group; rule: SegmentResult["rule"]; confidence: number; overridden: boolean; doNotCall: boolean; touch: Touch | null; skipped?: string }
export type AuditKind = "group_override" | "group_auto" | "dnc_on" | "dnc_off" | "settings_update" | "handoff_done";
export interface AuditRow { id: number; at: string; actor: string; entity: "merchant" | "settings" | "incident" | "handoff"; entityId: string; kind: AuditKind; before: string | null; after: string | null; reason: string }
export interface MerchantDetail { merchant: MerchantProfile; decision: TouchDecision; audit: AuditRow[] }
export interface DncRow { id: string; storeName: string; doNotCall: boolean; reason: string; at: string | null }
export interface HandoffRow { id: number; merchantId: string; storeName: string; group: Group | null; callId: string | null; to: HandoffTeam; team: string; reason: string; summary: string;
  createdAt: string; slaDueAt: string; escalateTo: string; overdue: boolean; escalatedAt: string | null; takenAt: string | null; takenBy: string | null; doneAt: string | null;
  notifications: { at: string; recipients: string[]; message: string }[] }
export interface CallFinished { enrich: EnrichResult; groupBefore: Group; groupAfter: Group }
export interface CallView { seq: number; ended: boolean; transcript: CallRecord["transcript"]; finished?: CallFinished; merchantId: string; direction: "outbound" | "inbound"; trigger: string; reason: string; startedAt: string; actions: CallRecord["actions"]; enrich?: EnrichResult }
export interface DashboardView { groups: Record<Group, number>; review: number; coverage30: { cared: number; eligible: number };
  coverageByStage: Partial<Record<Stage, { cared: number; eligible: number }>>; firstTouch: { meanMinutes: number | null; incidents: number }; handoffs: { open: number; overdue: number };
  incidentsActive: number; touchesPlanned: { ai_call: number; in_app: number }; illustrative: { churnCaredVsHoldout: { cared: number; holdout: number } } }
export interface User { id: string; name: string; email: string; role: "OPS_TEAM" | "TELESALE" | "FIELD_SALE" | "ADMIN"; team: string | null; region: string | null; active: boolean }
export interface SettingsView { rules: RuleConfig; updatedAt: string | null; updatedBy: string | null }
