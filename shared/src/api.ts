import type { CallRecord, DeviceConfirmation, Dossier, EnrichResult, Group, Handoff, HandoffPriority, MerchantProfile, Sentiment, SegmentResult, ShopClosed, Stage, Touch, TouchDecision } from "./types.js";
import type { RuleConfig } from "./config.js";
import type { MasterField, MasterGroup, MasterKey } from "./master.js";

/** Hub names (`types/domain.ts`). REPEATED_ISSUE is never emitted (dropped: derived in the Hub, not a domain flag). */
export type MerchantFlag = "INCIDENT_AFFECTED" | "CHURN_INTENT" | "OPEN_COMPLAINT" | "DO_NOT_CALL" | "HIGH_VALUE" | "HOLDOUT" | "REPEATED_ISSUE" | "SUSPENDED";
export type HandoffTeam = Handoff["to"] | "INCIDENT_P1";

export interface MerchantRow {
  id: string; storeName: string; ownerName: string; salutation: string; phoneMasked: string; industry: string; province: string; district: string;
  stage: Stage; group: Group; band: "B+" | "B-" | null; provisional: boolean; score: number | null; rule: SegmentResult["rule"]; confidence: number; needsReview: boolean; overridden: boolean; careOverride: Group | null; flags: MerchantFlag[];
  sentiment: Sentiment; touch: Touch | null; skipped?: string; lastTouchAt: string | null; stats: { txn7d: number; txnAvg28d: number; lastTxnAt: string | null };
  openIncidentId: string | null; openHandoffs: number; orchestration: OrchestrationView | null; aiNote: AiNote | null;
  deviceConfirmation: DeviceConfirmation | null; shopClosed: ShopClosed | null; // qcfix-contract.md §3
}
/** Merchant list "AI đã xử lý": the newest agent action and its outcome in plain words; `agent` is the flow-v2 box (Agent Voice, Agent Action, Agent Insight, AI 2 · Điều phối, Giao Sale/FO). `at` empty = nothing done yet. */
export interface AiNote { agent: string; text: string; at: string }
/** A guidance notification in the activity history (in-app or speaker), next to calls. */
export interface NotificationView { id: number; merchantId: string; storeName: string; at: string; channel: "in_app" | "soundbox"; trigger: string; summary: string | null; outcome: string | null }
/** Create-time run of the orchestrator agent (flow v2): pending until the agent answers; "fallback" = actions ran by rule without the agent's note. */
export interface OrchestrationView { status: "pending" | "done" | "fallback"; headline: string | null; note: string | null; steps: { agent: string; text: string }[]; createdAt: string; finishedAt: string | null }
export interface DeviceView { id: string; serial: string; model: string; connection: "SIM" | "WIFI"; online: boolean; offlineSince: string | null; batteryPct: number | null; simProvider: string | null; simExpiresAt: string | null; firmware: string | null; lastHeartbeatAt: string | null }
export interface TouchpointView { id: number; at: string; channel: "ai_call" | "in_app" | "soundbox" | "telesale" | "field"; trigger: string; proactive: boolean; countsTowardCap: boolean; outcome: string | null; sentiment: Sentiment | null; summary: string | null; callId: string | null; incidentId: string | null }
export interface CallSummary { id: string; merchantId: string; direction: "outbound" | "inbound"; trigger: string; reason: string; startedAt: string; endedAt: string | null; ended: boolean; summary: string | null; sentiment: Sentiment | null; satisfaction: number | null; needsHuman: boolean; source: "live" | "seed" }
/** F7 live board: a call still open. `state` approximates what a listener hears now (the newest agent lines are read out, then the merchant answers, then the agent works). */
export interface LiveCall { id: string; merchantId: string; storeName: string; group: Group | null; direction: "outbound" | "inbound"; trigger: string; reason: string; startedAt: string;
  turns: number; lastLine: { role: "agent" | "merchant"; text: string } | null; state: "agent" | "merchant" | "processing" }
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
/** Public API: the profile has no CCCD digits (verify_caller's secret) and masked phones. */
export interface Merchant360 { merchant: Omit<MerchantProfile, "idLast4">; row: MerchantRow; segment: SegmentResult; decision: TouchDecision; nextNurtureAt: string | null;
  devices: DeviceView[]; txnDaily: { date: string; count: number; amount: number }[]; touchpoints: TouchpointView[]; calls: CallSummary[]; handoffs: HandoffRow[]; incidents: IncidentView[]; audit: AuditRow[] }

export interface MerchantSummary { id: string; storeName: string; district: string; group: Group; rule: SegmentResult["rule"]; confidence: number; overridden: boolean; doNotCall: boolean; touch: Touch | null; skipped?: string }
export type AuditKind = "group_override" | "group_auto" | "dnc_on" | "dnc_off" | "settings_update" | "handoff_done" | "device_reset" | "sim_renewed" | "inapp_sent" | "ticket_created" | "merchant_created" | "orchestrated" | "insight_written" | "device_test_sound" | "device_confirmed" | "shop_closed";
export interface AuditRow { id: number; at: string; actor: string; entity: "merchant" | "settings" | "incident" | "handoff"; entityId: string; kind: AuditKind; before: string | null; after: string | null; reason: string }
export interface MerchantDetail { merchant: MerchantProfile; decision: TouchDecision; audit: AuditRow[] }
export interface DncRow { id: string; storeName: string; doNotCall: boolean; reason: string; at: string | null; by: string | null } // by: who set it (QC D14; null = before the system kept a log)
/** Flow v2: the result Sale/FO/Telesale picks when closing a ticket on the portal; written back to master data (K1 ticketResult, K5 FO visits) by Agent Insight. */
export const HANDOFF_RESULTS = ["fixed_on_site", "done_for_merchant", "merchant_guided", "not_done"] as const;
export type HandoffResult = typeof HANDOFF_RESULTS[number];
export const HANDOFF_RESULT_LABEL: Record<HandoffResult, string> = { fixed_on_site: "Đã xử lý tại quán", done_for_merchant: "Làm thay", merchant_guided: "Merchant tự làm khi được hướng dẫn", not_done: "Chưa xong" };
export interface HandoffRow { id: number; merchantId: string; storeName: string; group: Group | null; callId: string | null; to: HandoffTeam; team: string; reason: string; summary: string;
  createdAt: string; slaDueAt: string; escalateTo: string; overdue: boolean; escalatedAt: string | null; takenAt: string | null; takenBy: string | null; doneAt: string | null;
  notifications: { at: string; recipients: string[]; message: string }[]; priority: HandoffPriority; dossier: Dossier | null; doneResult: HandoffResult | null; doneNote: string | null }
export interface CallFinished { enrich: EnrichResult; groupBefore: Group; groupAfter: Group }
/** `closed`: the call is over and no Enrich will come (closed incomplete: deadline, failure or budget; or abandoned open past the call time limit). */
export interface CallView { seq: number; ended: boolean; closed: boolean; transcript: CallRecord["transcript"]; finished?: CallFinished; merchantId: string; direction: "outbound" | "inbound"; trigger: string; reason: string; startedAt: string; actions: CallRecord["actions"]; enrich?: EnrichResult }
export interface DashboardView { groups: Record<Group, number>; review: number; coverage30: { cared: number; eligible: number };
  coverageByStage: Partial<Record<Stage, { cared: number; eligible: number }>>; firstTouch: { meanMinutes: number | null; incidents: number }; handoffs: { open: number; overdue: number };
  incidentsActive: number; touchesPlanned: { ai_call: number; in_app: number }; illustrative: { churnCaredVsHoldout: { cared: number; holdout: number } } }
export interface User { id: string; name: string; email: string; role: "OPS_TEAM" | "TELESALE" | "FIELD_SALE" | "ADMIN"; team: string | null; region: string | null; active: boolean }
export interface SettingsView { rules: RuleConfig; updatedAt: string | null; updatedBy: string | null }

export interface MasterRow {
  id: string; storeName: string; source: "Minh họa" | "Đăng ký từ form" | null; group: Group; band: "B+" | "B-" | null; provisional: boolean; phoneMasked: string;
  /** every catalog key → display string; multi-store values joined as "CH-…-01: x · CH-…-02: y" (the team's export format) */
  values: Record<MasterKey, string>;
  stores: { code: string; values: Record<MasterKey, string> }[];
}
export interface MasterPage { items: MasterRow[]; total: number; page: number; size: number }
export interface MasterCatalogView { groups: readonly MasterGroup[]; fields: readonly MasterField[] }

/** D7: M4B registration form choices (coworker OnboardingInput); the data service's zod body and the form's selects share these. */
export const NEW_MERCHANT_OPTIONS = {
  industry: ["Ăn uống", "Tạp hóa", "Bán lẻ", "Nhà thuốc", "Dịch vụ"], businessType: ["Hộ kinh doanh", "Doanh nghiệp"], segment: ["MicroSME", "SME", "TopBrand"],
  addressType: ["Địa chỉ cố định", "Địa chỉ không cố định"], operator: ["Chủ cửa hàng", "Nhân viên", "Người nhà"],
  purchaseChannel: ["Tự mua in-app", "Qua Sale", "Đại lý", "Chưa mua loa"], registeredBy: ["Tự đăng ký", "Sale đăng ký hộ", "Người nhà đăng ký hộ"], model: ["MT", "WL", "Y6W", "Y6G"],
} as const;
type Opt<K extends keyof typeof NEW_MERCHANT_OPTIONS> = (typeof NEW_MERCHANT_OPTIONS)[K][number];
/** POST /api/v1/merchants body. 201 { id }; 409 { error: "exists", id } (same phone); 400 { error: "bad_request", fields: { <field>: message } }. */
export interface NewMerchantBody {
  storeName: string; industry: Opt<"industry">; businessType: Opt<"businessType">; segment: Opt<"segment">; ownerName: string; phone: string;
  province: string; district: string; ward: string; street: string; houseNumber: string; addressType: Opt<"addressType">; operator: Opt<"operator">;
  purchaseChannel: Opt<"purchaseChannel">; registeredBy: Opt<"registeredBy">; serial?: string; model?: Opt<"model">; acceptedTerms: true; by?: string;
  cccdLast4?: string; // QC C2: 4 digits; what verify_caller asks for on this merchant's calls (absent → random). Stored only, never returned

}
