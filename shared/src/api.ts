import type { CallRecord, DeviceConfirmation, Dossier, EnrichResult, Group, Handoff, HandoffPriority, MerchantProfile, Prediction, Sentiment, SegmentResult, ShopClosed, Stage, Touch, TouchDecision, TouchTrigger, UrgencyCause, UrgencyChange } from "./types.js";
import type { UrgencyCode, UrgencyResult } from "./urgency.js";
import type { RuleConfig } from "./config.js";
import type { MasterField, MasterGroup, MasterKey } from "./master.js";
import type { CallJudge, CallOutcome, CallQuality, CallReview, CallTopic, JudgeAgreement } from "./quality.js";
import type { Calibration, ThresholdAgentInput } from "./calibrate.js";
import type { CallRegroup } from "./regroup.js";

/** Hub names (`types/domain.ts`). REPEATED_ISSUE is never emitted (dropped: derived in the Hub, not a domain flag). */
export type MerchantFlag = "INCIDENT_AFFECTED" | "CHURN_INTENT" | "OPEN_COMPLAINT" | "DO_NOT_CALL" | "HIGH_VALUE" | "HOLDOUT" | "REPEATED_ISSUE" | "SUSPENDED";
export type HandoffTeam = Handoff["to"] | "INCIDENT_P1";

export interface MerchantRow {
  id: string; storeName: string; ownerName: string; salutation: string; phoneMasked: string; industry: string; province: string; district: string;
  stage: Stage; group: Group; lean: SegmentResult["lean"] | null; rule: SegmentResult["rule"]; confidence: SegmentResult["confidence"]; needsReview: boolean; overridden: boolean; careOverride: Group | null; flags: MerchantFlag[];
  /** In the review queue only because of today's random sample ("Kiểm ngẫu nhiên"); `needsReview` stays "in the queue". */
  reviewAudit?: true;
  sentiment: Sentiment; touch: Touch | null; skipped?: string; lastTouchAt: string | null; stats: { txn7d: number; txnAvg28d: number; lastTxnAt: string | null };
  openIncidentId: string | null; openHandoffs: number; orchestration: OrchestrationView | null; aiNote: AiNote | null;
  /** Teams holding an unfinished ticket for this merchant, earliest deadline first (team = business name, dueAt = that team's nearest SLA). */
  openTeams: { team: string; dueAt: string }[];
  deviceConfirmation: DeviceConfirmation | null; shopClosed: ShopClosed | null;
  onboardedAt?: string | null; // Điều phối: when the merchant bought / registered the speaker ("Mới onboard trước")
  /** Danh sách Merchant: lúc tạo hồ sơ và lần cập nhật gần nhất (lượt chăm sóc, việc AI làm, hoặc lúc tạo) để sắp xếp. */
  createdAt?: string | null; updatedAt?: string | null;
  /** Urgency pill (lane A fills from profile.urgency; null = kill switch off). */
  urgency?: UrgencyPill | null;
}
/** Merchant list "AI đã xử lý": the newest agent action and its outcome in plain words; `agent` is the step's name in the care flow as shown in the Hub (e.g. Lên kế hoạch chăm sóc, cuộc gọi AI, Giao Sale/FO; rows written before the four-agent names may carry the old labels). `at` empty = nothing done yet. */
export interface AiNote { agent: string; text: string; at: string }
/** A guidance notification in the activity history (in-app or speaker), next to calls. */
export interface NotificationView { id: number; merchantId: string; storeName: string; at: string; channel: "in_app" | "soundbox"; trigger: string; summary: string | null; outcome: string | null; resolution?: CallOutcome | null }
/** Create-time run of the orchestrator agent: pending until the agent answers; "fallback" = actions ran by rule without the agent's note. */
export interface OrchestrationView { status: "pending" | "done" | "fallback"; headline: string | null; note: string | null; steps: { agent: string; text: string }[]; createdAt: string; finishedAt: string | null }
export interface DeviceView { id: string; serial: string; model: string; connection: "SIM" | "WIFI"; online: boolean; offlineSince: string | null; batteryPct: number | null; simProvider: string | null; simExpiresAt: string | null; firmware: string | null; lastHeartbeatAt: string | null }
export interface TouchpointView { id: number; at: string; channel: "ai_call" | "in_app" | "soundbox" | "telesale" | "field"; trigger: string; proactive: boolean; countsTowardCap: boolean; outcome: string | null; sentiment: Sentiment | null; summary: string | null; callId: string | null; incidentId: string | null }
export interface CallSummary { id: string; merchantId: string; direction: "outbound" | "inbound"; trigger: string; reason: string; startedAt: string; endedAt: string | null; ended: boolean; summary: string | null; sentiment: Sentiment | null; satisfaction: number | null; needsHuman: boolean; source: "live" | "seed";
  outcome?: CallOutcome | null; rating?: number | null; insight?: string | null; reviewed?: boolean // điểm người chấm thắng điểm AI
  aiRating?: number | null; humanRating?: number | null } // điểm tổng AI (chấm độc lập, không có thì Enrich) và người chấm
/** Live board: a call still open. `state` approximates what a listener hears now (the newest agent lines are read out, then the merchant answers, then the agent works). */
export interface LiveCall { id: string; merchantId: string; storeName: string; group: Group | null; direction: "outbound" | "inbound"; trigger: string; reason: string; startedAt: string;
  turns: number; lastLine: { role: "agent" | "merchant"; text: string } | null; state: "agent" | "merchant" | "processing" }
export type ScheduleStatus = "pending" | "running" | "done" | "failed" | "skipped" | "cancelled";
/** An Ops-scheduled outbound call, auto-run as a simulated call when due. `note` = why skipped/failed. */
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
/** The incident channel plan (shared/src/incidentPlan.ts), computed by rule in the data service: shown in the Hub, read by the orchestrator agent, re-computed at approval.
 * Merchant ids go to the Hub and the approval step only; the model sees counts. */
export interface IncidentPlan {
  severity: IncidentSeverity; systemLabel: string; total: number;
  byGroup: { A: number; B: number; C: number };
  inApp: string[]; speaker: string[]; speakerOffline: number; noContact: number;
  call: { proposed: string[]; eligible: number; held: number; cap: number; reason: "severity" | "none_eligible" | null };
  handoffP1: boolean;
}
/** Public API: the profile has no CCCD digits (verify_caller's secret) and masked phones. */
export interface Merchant360 { merchant: Omit<MerchantProfile, "idLast4">; row: MerchantRow; segment: SegmentResult; decision: TouchDecision; nextNurtureAt: string | null;
  devices: DeviceView[]; txnDaily: { date: string; count: number; amount: number }[]; touchpoints: TouchpointView[]; calls: CallSummary[]; handoffs: HandoffRow[]; incidents: IncidentView[]; audit: AuditRow[];
  /** Owner-check lock: present only while locked; `fails` = the wrong 4-digit answers that set it. */
  verifyLock: { until: string; fails: number } | null;
  /** Newest prediction per model (lane A fills; absent until then). The score itself is merchant.urgency. */
  predictions?: Prediction[];
  /** Every prediction of the last 30 days, oldest first (the "Mức khẩn" chart); `now` = a "Chấm lại ngay" press, else the daily run. */
  predictionHistory?: { model: Prediction["model"]; p: number; scoredAt: string; now: boolean }[];
  /** Urgency score over the last 30 days, oldest first. `day`: rebuilt at 02:00 VN from that day's predictions, incidents and tickets (illustrative: device and onboarding as of today, no mutes);
   * a cause: a stored change (urgency_change) at its time, `before` = the score before it; `now`: the score now. */
  urgencyHistory?: { at: string; display: number; group: Group; kind: "day" | "now" | UrgencyCause; before?: number }[] }

export interface MerchantSummary { id: string; storeName: string; district: string; group: Group; rule: SegmentResult["rule"]; confidence: SegmentResult["confidence"]; overridden: boolean; doNotCall: boolean; touch: Touch | null; skipped?: string;
  /** Urgency pill for list pages (lane A fills from profile.urgency; absent = not filled / kill switch off). */
  urgency?: UrgencyPill | null }
/** The urgency fields a list row needs. */
export type UrgencyPill = Pick<UrgencyResult, "display" | "group" | "lead">;
export type AuditKind = "group_override" | "group_auto" | "dnc_on" | "dnc_off" | "settings_update" | "handoff_done" | "device_reset" | "sim_renewed" | "inapp_sent" | "ticket_created" | "merchant_created" | "orchestrated" | "insight_written" | "device_test_sound" | "device_confirmed" | "shop_closed" | "verify_locked" | "verify_unlocked" | "threshold_rejected" | "regroup_note";
export interface AuditRow { id: number; at: string; actor: string; entity: "merchant" | "settings" | "incident" | "handoff"; entityId: string; kind: AuditKind; before: string | null; after: string | null; reason: string }
export interface MerchantDetail { merchant: MerchantProfile; decision: TouchDecision; audit: AuditRow[] }
export interface DncRow { id: string; storeName: string; doNotCall: boolean; reason: string; at: string | null; by: string | null; unverified?: boolean } // by: who set it (null = before the system kept a log); unverified: an unverified inbound caller asked
/** The result Sale/FO/Telesale picks when closing a ticket on the portal; written back to master data (K1 ticketResult, K5 FO visits) by the rule write-back (insight repo). */
export const HANDOFF_RESULTS = ["fixed_on_site", "done_for_merchant", "merchant_guided", "not_done"] as const;
export type HandoffResult = typeof HANDOFF_RESULTS[number];
export const HANDOFF_RESULT_LABEL: Record<HandoffResult, string> = { fixed_on_site: "Đã xử lý tại quán", done_for_merchant: "Làm thay", merchant_guided: "Merchant tự làm khi được hướng dẫn", not_done: "Chưa xong" };
export interface HandoffRow { id: number; merchantId: string; storeName: string; address: string | null; /* địa chỉ cửa hàng (merchants.address), cột Địa chỉ ở Sale/FO */ group: Group | null; callId: string | null; to: HandoffTeam; team: string; reason: string; summary: string;
  createdAt: string; slaDueAt: string; escalateTo: string; overdue: boolean; escalatedAt: string | null; takenAt: string | null; takenBy: string | null; doneAt: string | null;
  notifications: { at: string; recipients: string[]; message: string }[]; priority: HandoffPriority; dossier: Dossier | null; doneResult: HandoffResult | null; doneNote: string | null;
  insight?: TicketInsight | null; // insight cuộc gọi của ticket (hoặc cuộc gọi mới nhất của merchant)
  forwardedToFo?: "created" | "already_open"; // only on the close response of a CS ca "Chưa xong": a new Sale/FO ca, or one was already open
  /** Signals recorded on the ticket when it was created (handoffs.urgency_signals): what a successful close withdraws. */
  urgencySignals?: UrgencyCode[];
  /** What closing this ticket did to the urgency score (handoffs.urgency_change), note filled in later by Điều phối. Absent = not closed / kill switch off. */
  urgencyChange?: UrgencyChange | null } // only on the close response of a CS ca "Chưa xong": a new Sale/FO ca, or one was already open
export interface TicketInsight { callId: string; at: string; text: string; outcome: CallOutcome; sentiment: Sentiment | null; rating: number; own: boolean } // own: the call that opened / joined this ticket
export interface CallFinished { enrich: EnrichResult; groupBefore: Group; groupAfter: Group;
  /** What this call did to the urgency score (calls.urgency_change); stored, so a repeat finish returns it too. Absent = kill switch off / no profile. */
  urgency?: UrgencyChange;
  regroup?: CallRegroup } // only on the first finish response, only when the rules changed something that matters: the orchestrator's call_regrouped signal
/** `closed`: the call is over and no Enrich will come (closed incomplete: deadline, failure or budget; or abandoned open past the call time limit). */
export interface CallView { seq: number; ended: boolean; closed: boolean; transcript: CallRecord["transcript"]; finished?: CallFinished; merchantId: string; direction: "outbound" | "inbound"; trigger: string; reason: string; startedAt: string; actions: CallRecord["actions"]; enrich?: EnrichResult;
  quality?: CallQuality | null; review?: CallReview | null; judge?: CallJudge | null; ring?: RingStatus } // giờ từng câu: transcript[i].at; review undefined = cuộc gọi chưa lưu (chưa chấm lại được)
export interface DashboardView { groups: Record<Group, number>; review: number; coverage30: { cared: number; eligible: number };
  coverageByStage: Partial<Record<Stage, { cared: number; eligible: number }>>; handoffs: { open: number; overdue: number };
  incidentsActive: number; touchesPlanned: Record<Touch["channel"], number>;
  affected: { merchants: number; reached: number; cared: number }; resolution: ResolutionRow[]; quality: QualityStats }
/** 30 ngày, theo kênh (noti, AI call, Telesale, Sale/FO). */
export interface ResolutionRow { channel: "notice" | "ai_call" | "telesale" | "field"; resolved: number; inProgress: number; unresolved: number }
export interface QualityStats { scored: number; reviewed: number; rating: number | null; handling: number | null; communication: number | null; satisfaction: number | null;
  sentiment: Record<Sentiment, number>; agreement?: JudgeAgreement }
/** Trang Insight: chủ đề hay gặp, cảm xúc theo ngày, merchant cần chú ý, insight mới nhất. */
export interface InsightsView { quality: QualityStats; topics: { topic: CallTopic; calls: number; negative: number; unresolved: number }[];
  sentimentDaily: ({ date: string } & Record<Sentiment, number>)[];
  watch: { merchantId: string; storeName: string; callId: string; at: string; reasons: string[]; insight: string }[];
  watchTotal: number; // every watched merchant; `watch` lists the first 8
  recent: { merchantId: string; storeName: string; callId: string; at: string; insight: string; topic: CallTopic; outcome: CallOutcome; sentiment: Sentiment | null; rating: number }[] }
export interface User { id: string; name: string; email: string; role: "OPS_TEAM" | "TELESALE" | "FIELD_SALE" | "ADMIN"; team: string | null; region: string | null; active: boolean }
export interface SettingsView { rules: RuleConfig; updatedAt: string | null; updatedBy: string | null }
/** A review-threshold proposal ("Hệ thống đề xuất"); the agent only writes `rationale`. `illustrative`: its numbers included seeded labels. */
export interface ThresholdProposalView {
  id: number; status: "pending" | "approved" | "rejected" | "superseded" | "reverted";
  from: number; to: number; direction: "lower" | "raise"; deciding: ThresholdAgentInput["deciding"];
  rationale: string; rationaleBy: "template" | "agent"; agentStatus: "pending" | "done" | "fallback";
  illustrative: boolean;
  createdAt: string; decidedAt: string | null; decidedBy: string | null; note: string | null; revertedAt: string | null; revertedBy: string | null;
}
/** GET /threshold: the live calibration (sources ops + seed), the pending proposal with its live queue impact, history (no superseded rows), today's audit sample. */
export interface ThresholdView {
  current: number; updatedAt: string | null;
  calibration: Calibration;
  illustrative: boolean;                                                                  // calibration.seeded > 0
  pending: ThresholdProposalView | null;
  impact: { now: number; after: number; moved: number; changePct: number | null } | null; // queue size now vs under pending.to
  history: ThresholdProposalView[];                                                       // approved / rejected / reverted, newest first, ≤ 10
  revertableId: number | null;                                                            // latest approved whose `to` is the current value
  audit: { ratePct: number; today: number };
}

export interface MasterRow {
  id: string; storeName: string; source: "Minh họa" | "Đăng ký từ form" | null; group: Group; lean: SegmentResult["lean"] | null; confidence: SegmentResult["confidence"] | null; phoneMasked: string;
  /** every catalog key → display string; multi-store values joined as "CH-…-01: x · CH-…-02: y" (the master data export format) */
  values: Record<MasterKey, string>;
  stores: { code: string; values: Record<MasterKey, string> }[];
}
export interface MasterPage { items: MasterRow[]; total: number; page: number; size: number }
export interface MasterCatalogView { groups: readonly MasterGroup[]; fields: readonly MasterField[] }

/** M4B registration form choices (OnboardingInput); the data service's zod body and the form's selects share these. */
export const NEW_MERCHANT_OPTIONS = {
  industry: ["Ăn uống", "Tạp hóa", "Bán lẻ", "Nhà thuốc", "Dịch vụ"], businessType: ["Hộ kinh doanh", "Doanh nghiệp"],
  addressType: ["Địa chỉ cố định", "Địa chỉ không cố định"], operator: ["Chủ cửa hàng", "Nhân viên", "Người nhà"],
  purchaseChannel: ["Tự mua in-app", "Qua Sale", "Đại lý", "Chưa mua loa"], model: ["MT", "WL", "Y6W", "Y6G"],
} as const;
/** The registration form picks province and district from this list, never free text ("Quận 7" vs "Q.7"), so incident scope by province matches.
 * The data service stores "TP. Hồ Chí Minh" as "TP.HCM", like the seed. */
export const ADDRESS_OPTIONS = {
  "TP. Hồ Chí Minh": ["Quận 1", "Quận 3", "Quận 5", "Quận 7", "Quận 10", "Quận Bình Thạnh", "Quận Gò Vấp", "Quận Phú Nhuận", "Quận Tân Bình", "TP. Thủ Đức"],
  "Hà Nội": ["Quận Ba Đình", "Quận Cầu Giấy", "Quận Đống Đa", "Quận Hai Bà Trưng", "Quận Hoàn Kiếm", "Quận Long Biên", "Quận Thanh Xuân"],
  "Đà Nẵng": ["Quận Hải Châu", "Quận Liên Chiểu", "Quận Ngũ Hành Sơn", "Quận Sơn Trà", "Quận Thanh Khê"],
  "Hải Phòng": ["Quận Hồng Bàng", "Quận Lê Chân", "Quận Ngô Quyền"],
  "Cần Thơ": ["Quận Bình Thủy", "Quận Cái Răng", "Quận Ninh Kiều"],
  "Huế": ["Quận Phú Xuân", "Quận Thuận Hóa"],
  "Bình Dương": ["TP. Dĩ An", "TP. Thủ Dầu Một", "TP. Thuận An"],
  "Đồng Nai": ["TP. Biên Hòa", "TP. Long Khánh"],
  "Khánh Hòa": ["TP. Cam Ranh", "TP. Nha Trang"],
} as const;
type Opt<K extends keyof typeof NEW_MERCHANT_OPTIONS> = (typeof NEW_MERCHANT_OPTIONS)[K][number];
/** POST /api/v1/merchants body. 201 { id }; 409 { error: "exists", id } (same phone); 400 { error: "bad_request", fields: { <field>: message } }. */
export interface NewMerchantBody {
  storeName: string; industry: Opt<"industry">; businessType: Opt<"businessType">; ownerName: string; phone: string;
  province: string; district: string; ward: string; street: string; houseNumber: string; addressType: Opt<"addressType">; operator: Opt<"operator">;
  purchaseChannel: Opt<"purchaseChannel">; serial?: string; model?: Opt<"model">; acceptedTerms: true; by?: string;
  cccdLast4?: string; // 4 digits; what verify_caller asks for on this merchant's calls (absent → random). Stored only, never returned

}

/** Kênh tiếp cận › Thông báo: a notice sent (in-app with 2 action buttons, or speaker), the merchant's tap and the result. `kind`/`title` arrive in Vietnamese. */
export interface NotiButtons { yes: string; no: string }
export interface NotiLogRow { id: number; merchantId: string; storeName: string; at: string; channel: "in_app" | "soundbox"; trigger: string; kind: string; title: string; text: string | null; ask: string | null;
  buttons: NotiButtons | null; response: "yes" | "no" | null; responseLabel: string | null; responseAt: string | null; outcome: string | null; incidentId: string | null }
export interface NotiCounts { sent: number; withButtons: number; tapped: number; yes: number; no: number; selfDone: number; agentDone: number; callBooked: number }
export interface NotiTypeStat extends NotiCounts { key: string; title: string; kind: string }
export interface NotiStats { days: number; totals: NotiCounts; byType: NotiTypeStat[]; byKind: NotiTypeStat[]; byDay: { date: string; counts: Record<string, number> }[] }
export interface NotiLogView { items: NotiLogRow[]; stats: NotiStats; kinds: string[]; serverNow: string }
/** One planned notice wave (Cấu hình › Tin nhắn chăm sóc). `followUp`: the system checks after `waitMinutes` (null = the global wait) whether the merchant did it. */
export interface NotiWave { trigger: string; kind: string; title: string; when: string; enabled: boolean; followUp: boolean; waitMinutes: number | null; text: string; ask: string; yes: string; no: string; effect: string }
export interface IncidentNotiTemplate { system: string; systemLabel: string; title: string; body: string; speaker: string; yes: string; no: string }
export interface NotiConfigView { waves: NotiWave[]; incidents: IncidentNotiTemplate[]; defaultWaitMinutes: number; updatedAt: string | null; updatedBy: string | null }
export interface NotiWaveInput { trigger: string; enabled: boolean; waitMinutes: number | null; text: string; ask: string; yes: string; no: string }
/** Kênh tiếp cận › Thông báo › Loa thông báo: one kind of sentence the speaker reads. `options` = the approved sentences to pick from, `selected` = index of the one in use.
 * `locked` = stays first in the play order (the payment announcement is never queued behind a reminder). */
export interface SpeakerMessage { key: string; kind: string; title: string; when: string; options: string[]; selected: number; locked: boolean }
/** `messages` arrive in play priority order: when several sentences wait at once, the speaker plays them top to bottom. */
export interface SpeakerConfigView { messages: SpeakerMessage[]; updatedAt: string | null; updatedBy: string | null }
/** PUT body item; the array order is the new priority order. */
export interface SpeakerMessageInput { key: string; selected: number }

/** Trang Thống kê: chăm sóc của nhóm merchant onboard trong khoảng ngày lọc, tính đến hiện tại. Không tính nhóm đối chứng.
 * Chủ động = MoMo liên hệ trước (mọi trigger trừ `inbound`); bị động = merchant tự liên hệ (`inbound`). */
export type CareMode = "all" | "active" | "passive";
export type CareReason = "incident" | "device" | "txn" | "onboarding" | "nurturing" | "other";
/** telesale = CS và nhóm chuyên môn (mọi ca chuyển người trừ Sale/FO); field = Sale/FO. */
export type CareChannel = "notice" | "ai_call" | "telesale" | "field";
/** Một kênh: tiếp nhận → đến được merchant → xong → chuyển bước sau, kèm chỉ số riêng của kênh. null = kênh không đo bước đó. */
export interface CareChannelRow {
  channel: CareChannel; handled: number; reached: number | null; resolved: number; forwarded: number | null;
  /** Chia 100% số kênh nhận: xong ngay ở kênh này, chuyển bước sau, chưa xong, không liên lạc được. done + forwarded + open + missed = handled. */
  split: { done: number; forwarded: number; open: number; missed: number };
  /** Thông báo: merchant tự làm theo hướng dẫn. */ selfDone?: number;
  /** AI gọi: điểm (người chấm, rồi AI chấm độc lập, rồi điểm tự chấm trong Enrich), cảm xúc tích cực trên số cuộc đã chấm, độ khớp AI chấm với người chấm. */ rating?: number | null; positive?: number; scored?: number; agreement?: JudgeAgreement;
  /** CS, Sale/FO: ca đã đóng, đóng đúng SLA, số giờ xử lý trung vị. */ closed?: number; onTime?: number; medianHours?: number | null;
}
/** Bấm một lý do ở tầng 2: hiệu suất từng sự cố (key inc:<mã>) hoặc từng loại chăm sóc (key tr:<trigger>).
 * merchants = merchant đã được liên hệ; done = lượt gần nhất đã có kết quả; doneBy = kênh của lượt chốt. Sự cố có thêm số merchant bị ảnh hưởng trong bộ lọc. */
export interface CareItem {
  key: string; trigger: string | null; merchants: number; done: number; doneBy: { notice: number; ai_call: number; field: number };
  incident: { id: string; title: string; severity: string; status: string; createdAt: string; affected: number } | null;
}
/** Bị động: cuộc gọi vào tổng đài AI, nhóm theo chủ đề AI chấm (quality.topic). Kết quả của merchant = cuộc gọi gần nhất của chủ đề đó:
 * ai = AI xử lý xong ngay; human = chuyển người và người đã xử lý xong; waiting = chuyển người, ca chưa xong; open = chưa xong; missed = gọi nhỡ. */
export type CarePassiveGroup = "device" | "money" | "incident" | "account" | "complaint" | "question" | "other";
export type CarePassiveOutcome = "ai" | "human" | "waiting" | "open" | "missed";
export interface CarePassiveItem {
  topic: string; merchants: number; done: number; calls: number; split: Record<CarePassiveOutcome, number>;
  recent: { callId: string; merchantId: string; storeName: string; at: string; outcome: CarePassiveOutcome; summary: string }[];
}
export type CareStatus = "done" | "inProgress" | "waitingHuman" | "notContacted";
/** lastAt = lượt chủ động gần nhất đến được merchant; openReasons = lý do còn chưa xong; teams = đội đang giữ ca chưa xong. calledIn = merchant đã tự gọi vào. */
export interface CareMerchant { id: string; storeName: string; phoneMasked: string; province: string; stage: Stage; onboardedAt: string | null; calledIn: boolean; lastAt: string | null; openReasons: CareReason[]; teams: string[] }
export type CareListSort = "recent" | "oldest" | "name";
/** GET /views/care/list: một ô ở chỉ số chính, lọc và phân trang ở server (chịu được hàng ngàn merchant).
 * facets đếm trên cả ô (chưa áp bộ lọc chặng / lý do / đội / tìm kiếm) để bộ lọc hiện số lượng. */
export interface CareListPage {
  status: CareStatus; total: number; page: number; size: number; items: CareMerchant[];
  facets: { stages: Partial<Record<Stage, number>>; reasons: Partial<Record<CareReason, number>>; teams: Record<string, number>; calledIn: number };
}
export interface CareView {
  from: string | null; to: string | null; asOf: string;
  /** merchant trong bộ lọc, không tính nhóm đối chứng */ merchants: number; holdout: number;
  /** được MoMo chủ động liên hệ (ít nhất một lượt đến được merchant) */ proactive: number;
  /** done + inProgress + waitingHuman = proactive; notContacted = merchants − proactive */
  status: { done: number; inProgress: number; waitingHuman: number; notContacted: number };
  active: { merchants: number; reasons: { reason: CareReason; merchants: number; done: number; items: CareItem[] }[] };
  passive: { merchants: number; beforeProactive: number; afterProactive: number; calls: number; groups: { group: CarePassiveGroup; merchants: number; done: number; calls: number; items: CarePassiveItem[] }[] };
  channels: Record<CareMode, CareChannelRow[]>;
}

/** Trang Insight khách hàng: tiếng nói của merchant trong kỳ, đếm theo merchant, so với kỳ trước.
 * today = từ 0 giờ hôm nay (giờ Việt Nam) đến hiện tại, so với cùng khoảng giờ hôm qua; 7/30 = cửa sổ trượt, so với cửa sổ liền trước.
 * Chạy được ở quy mô lớn: trang chỉ có số tổng và danh sách vấn đề; danh sách merchant lấy theo trang khi bấm vào. before = null khi kỳ trước chưa có dữ liệu. */
/** all = toàn bộ thời gian (không có kỳ để so); custom = khoảng from–to (ngày VN), so với khoảng liền trước cùng độ dài. */
export type InsightPeriod = "all" | "today" | "7" | "30" | "custom";
export interface InsightPair { now: number; base: number; before: number | null; beforeBase: number }
export type ChurnReason = "leave" | "complaint" | "revenue";
export interface MerchantInsightsView {
  period: InsightPeriod; asOf: string; merchants: number; provinces: string[]; hasBefore: boolean;
  /** spoke: có phản hồi (nói chuyện với AI hoặc trả lời thông báo) / mọi merchant; negative: cuộc gọi gần nhất tiêu cực / merchant đã nói chuyện;
   * churn: có tín hiệu rời bỏ / mọi merchant; open: còn vấn đề chưa xong / merchant đã nêu vấn đề. */
  health: { spoke: InsightPair; negative: InsightPair; churn: InsightPair; open: InsightPair };
  /** Vấn đề merchant nêu ra (bỏ cuộc gọi hỏi thăm không có vấn đề): số merchant, kỳ trước, tiêu cực, chưa xong, một câu insight mẫu. */
  problems: { topic: CallTopic; merchants: number; before: number | null; negative: number; unresolved: number; sample: string | null }[];
  checkInOnly: number;
  churn: { reason: ChurnReason; merchants: number; before: number | null; sample: string | null }[];
}
/** Bấm một vấn đề hoặc một lý do rời bỏ: merchant trong kỳ, mới nhất trước, lấy theo trang. */
export interface MerchantInsightRow { merchantId: string; storeName: string; province: string; group: Group; at: string; outcome: CallOutcome | null; sentiment: Sentiment | null; insight: string | null; callId: string | null }
export interface MerchantInsightsList { items: MerchantInsightRow[]; total: number; page: number; size: number }

/** Tab Hành trình: các lần chăm sóc của một merchant, mỗi lần một khối (một sự cố, một lý do chủ động, một lần merchant gọi vào),
 * bên trong là các bước theo thời gian: ai làm gì, kết quả ra sao. Không tính lượt loa phát. */
export type TimelineTone = "green" | "orange" | "blue" | "gray";
export interface TimelineStep { at: string; actor: string; text: string; result: string | null; tone: TimelineTone; callId: string | null }
export interface TimelineCase { key: string; kind: "incident" | "proactive" | "inbound" | "handoff"; title: string; status: "done" | "open" | "watch"; from: string; to: string; steps: TimelineStep[] }
export interface TimelineView { cases: TimelineCase[] }
/** The merchant whose calls ring a real phone (/phone): a person answers, never the simulated merchant. One merchant, so one code allows only its endpoints. */
export const LIVE_DEMO_ID = "M-H00005";
export const isLiveDemo = (merchantId: string) => merchantId === LIVE_DEMO_ID;
/** How long the phone rings before the call counts as "Không nghe máy". */
export const RING_MS = 45_000;
export type RingStatus = "ringing" | "answered" | "declined" | "missed";
/** GET /api/v1/phone/state: what the merchant's phone shows. `ring`: a call ringing now; `notices`: the newest in-app notices (newest first). */
export interface PhoneState {
  now: string;
  ring: { callId: string; reason: string; expiresAt: string } | null;
  notices: { id: number; at: string; text: string }[];
}
/** Gọi trực tiếp · lý do gọi ra chọn trước (Ops chọn): chỉ những việc chăm sóc có thật trong dữ liệu luật đã biết. Không có tình huống "sự cố": sự cố chỉ đến từ trang Sự cố đã duyệt. */
export const CALL_SCENARIOS = {
  sim_expiring: { kind: "nurture", label: "SIM sắp hết hạn", trigger: "sim_expiring", note: "SIM trong loa của quán sắp hết hạn, nhắc merchant gia hạn để loa không mất kết nối." },
  checkin: { kind: "nurture", label: "Hỏi thăm", trigger: "nurturing", note: "Hỏi thăm định kỳ tình hình kinh doanh và việc dùng loa của quán." },
} as const satisfies Record<string, { kind: "nurture"; label: string; trigger: TouchTrigger; note: string }>;
export type CallScenario = keyof typeof CALL_SCENARIOS;
export const CALL_SCENARIO_KEYS = Object.keys(CALL_SCENARIOS) as CallScenario[];

/** POST /api/v1/merchants/:id/rescore ("Chấm lại ngay"): runs the illustrative scorer, stores both predictions, recomputes. */
export interface RescoreBody { by: string }
export interface RescoreResult { predictions: Prediction[]; change: UrgencyChange | null; urgency: UrgencyResult | null }
