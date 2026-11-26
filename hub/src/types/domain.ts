// ===== Enums =====
export type Role = 'OPS_TEAM' | 'TELESALE' | 'FIELD_SALE' | 'ADMIN';
export type LifecycleStage = 'ORDERED' | 'UNMAPPED' | 'MAPPED_NO_TXN' | 'ACTIVATED' | 'ACTIVE' | 'AT_RISK' | 'DORMANT' | 'CHURNED';
export type MerchantFlag = 'INCIDENT_AFFECTED' | 'CHURN_INTENT' | 'OPEN_COMPLAINT' | 'DO_NOT_CALL' | 'HIGH_VALUE' | 'HOLDOUT' | 'REPEATED_ISSUE' | 'SUSPENDED';
export type TrustBand = 'HIGH' | 'MEDIUM' | 'LOW';
export type RiskLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export type Segment = 'LOYAL' | 'FRAGILE' | 'SILENT_ALARM' | 'RESCUE';
export type Channel = 'AI_CALL' | 'TELESALE' | 'FIELD' | 'SOUNDBOX' | 'INAPP';
export type Industry = 'FNB' | 'GROCERY' | 'BEAUTY' | 'RETAIL' | 'SERVICE';
export type Priority = 'P1' | 'P2' | 'P3';
export type TriggerType =
  | 'DELIVERED_UNMAPPED' | 'MAPPED_NO_TXN' | 'FIRST_TXN' | 'CHECKIN_DUE' | 'TXN_DROP'
  | 'DEVICE_OFFLINE' | 'NO_TXN_7D' | 'CHURN_SIGNAL' | 'INCIDENT_STARTED' | 'INCIDENT_RESOLVED'
  | 'ACTION_REQUESTED' | 'INBOUND_CONTACT' | 'ORDER_DELIVERED' | 'SIM_EXPIRING' | 'BATTERY_LOW';
export type PlaybookCode = 'ONB_UNMAPPED' | 'ONB_NO_TXN' | 'ONB_FIRST_TXN' | 'CHECKIN' | 'INCIDENT_NOTICE' | 'POST_INCIDENT' | 'WELCOME' | 'ANOMALY';
export type ChurnSignal =
  | 'COMPETITOR_MENTION' | 'DEVICE_UNRELIABLE' | 'MISSED_NOTIFICATION' | 'BAD_SUPPORT_EXPERIENCE'
  | 'FEE_CONCERN' | 'LOW_QR_USAGE' | 'BUSINESS_CLOSING';
export type ActionType =
  | 'SIM_LOOKUP' | 'RESEND_SETUP_GUIDE' | 'RESET_DEVICE' | 'WARRANTY_REQUEST' | 'SIM_RENEW'
  | 'UNLINK_DEVICE' | 'RELINK_DEVICE' | 'SCHEDULE_FIELD_VISIT' | 'UPDATE_CONTACT_PREF' | 'REQUEST_HUMAN_CALLBACK';
export type CallOutcome = 'COMPLETED' | 'PARTIAL' | 'NO_ANSWER' | 'BUSY' | 'WRONG_NUMBER' | 'CALLBACK_REQUESTED' | 'ESCALATED' | 'DNC_REQUESTED';
export type DecisionStatus = 'PLANNED' | 'QUEUED' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED' | 'OVERRIDDEN' | 'CANCELLED' | 'NEEDS_REVIEW' | 'RETURNED';
export type IncidentStatus = 'DETECTED' | 'AUTO_NOTIFYING' | 'PENDING_APPROVAL' | 'REJECTED' | 'NOTIFYING' | 'MITIGATED' | 'RESOLVED' | 'FOLLOWING_UP' | 'CLOSED';
export type ActionStatus = 'DETECTED' | 'CONFIRMED' | 'EXECUTING' | 'SUCCEEDED' | 'FAILED' | 'NOTIFIED' | 'CANCELLED';
export type TaskStatus = 'NEW' | 'IN_PROGRESS' | 'CALLBACK_SCHEDULED' | 'DONE';

// ===== Merchant =====
export interface Merchant {
  id: string;                    // 'M-000001'
  storeName: string;
  ownerName: string;             // tên giả
  salutation: string;            // 'chị Ba'
  phoneMasked: string;           // '09xx xxx 123'
  industry: Industry;
  province: string;              // 'TP.HCM' | 'Hà Nội' | 'Đà Nẵng'
  area: string;                  // nhãn khu vực, vd 'Q.3', 'Bình Thạnh'
  address: string;
  phoneFull?: string;
  birthYear?: number;
  accountOpenedAt?: string;
  careData?: CareData;
  careOverride?: {type:CareType;reason:string;by:string;at:string};
  stage: LifecycleStage;
  flags: MerchantFlag[];
  trust: {
    score: number; band: TrustBand;
    breakdown: { careCoverage: number; sentiment: number; incidentExperience: number; usageHealth: number };
    history: { date: string; score: number }[];
  };
  churnRisk: { score: number; level: RiskLevel; drivers: { label: string; impact: number }[] };
  segment: Segment;
  milestones: { orderedAt: string; deliveredAt?: string; mappedAt?: string; firstTxnAt?: string; activeAt?: string; churnedAt?: string };
  contactPreference: {
    preferredWindow?: { from: string; to: string };   // '14:00'–'16:00'
    preferredChannel?: Channel;
    cadenceDays?: number;
    primaryContact?: string;
    doNotCall: boolean;
  };
  ownerUserId?: string;          // Sale/FO phụ trách
  deviceIds: string[];
  stats: {
    txn7d: number; txnAvg28d: number; lastTxnAt?: string;
    incidents30d: number; proactiveTouches90d: number;
    lastTouchAt?: string; lastTouchChannel?: Channel; proactiveCallsLast7d: number;
  };
  nextBestActionId?: string;     // Decision đang đề xuất
  notes: { id: string; authorId: string; text: string; createdAt: string }[];
}

export interface Device {
  id: string; merchantId: string; serial: string;
  model: 'MD711' | 'Y6W' | 'Y6G';
  connection: 'SIM' | 'WIFI';
  batteryPct?:number;
  online: boolean; lastHeartbeatAt: string; firmware: string; storeId: string;
  sim?: { provider: 'Viettel' | 'Vinaphone' | 'Mobifone'; plan: string; expiresAt: string; dataRemainingMB: number };
  warranty: { activatedAt: string; endsAt: string; claims: number };
  order: { orderId: string; orderedAt: string; channel: 'INAPP' | 'ECOM' | 'SALE' | 'PARTNER'; paymentMethod: 'PREPAID' | 'COD'; deliveredAt?: string };
}

export interface DailyTxn { merchantId: string; date: string; count: number; amount: number }

// ===== Chăm sóc & cuộc gọi =====
export interface Touchpoint {
  id: string; merchantId: string; channel: Channel;
  type: 'ONBOARDING' | 'CHECK_IN' | 'INCIDENT_NOTICE' | 'POST_INCIDENT' | 'INBOUND' | 'VISIT' | 'BROADCAST' | 'WELCOME' | 'ANOMALY';
  proactive: boolean;
  actor: { kind: 'AI' | 'HUMAN' | 'SYSTEM'; userId?: string; name: string };
  startedAt: string; durationSec?: number;
  outcome?: CallOutcome | 'VISITED' | 'NOT_MET' | 'SENT' | 'PLAYED' | 'OPENED' | 'FAILED';
  sentiment?: number;            // -1..1
  satisfaction?: 1 | 2 | 3 | 4 | 5;
  summary?: string;
  callId?: string; incidentId?: string; decisionId?: string;
}

export interface TranscriptLine {
  t: number;                     // giây từ đầu cuộc gọi
  speaker: 'AI' | 'MERCHANT' | 'HUMAN_AGENT';
  text: string;
  tags?: ('CHURN_SIGNAL' | 'ACTION' | 'CONFIRMATION')[];
  churnSignal?: ChurnSignal;
}

export interface AgentContext {
  merchant: Pick<Merchant, 'storeName' | 'salutation' | 'industry' | 'address' | 'contactPreference'>;
  devices: Device[];
  recentIncidents: { id: string; title: string; at: string }[];
  recentTouches: { at: string; channel: Channel; summary: string }[];
  openComplaints: string[];
}

export interface CallRecord {
  finishedAt?:string;direction?:'INBOUND'|'OUTBOUND';transport?:'VOICE'|'CHAT';live?:boolean;resolvedByAgent?:boolean;careTypeAtCall?:CareType;handoffId?:string;
  id: string;                    // 'CALL-88213'
  merchantId: string;
  channel: 'AI_CALL' | 'TELESALE';
  playbook?: PlaybookCode;
  startedAt: string; durationSec: number; outcome: CallOutcome;
  transcript: TranscriptLine[];
  summary: string;
  captured: Record<string, string | number | boolean | string[]>;
  churnSignals: ChurnSignal[];
  sentimentTimeline: { t: number; v: number }[];
  riskBefore: number; riskAfter: number;
  actionRequestIds: string[];
  nextDecisionId?: string;
  agentContextSnapshot: AgentContext;
  qa?: { correct: boolean; note?: string; reviewerId: string; at: string };
}

// ===== Incident =====
export interface Incident {
  description?:string;source?:'SEED'|'CONSOLE'|'HUB';createdAt?:string;createdBy?:string;updatedAt?:string;version?:number;persisted?:boolean;
  id: string;                    // 'INC-2026-1125-03'
  title: string;
  type: 'BAU' | 'ADHOC';
  severity: 'P1' | 'P2' | 'P3' | 'P4';
  system: 'SOUNDBOX_NOTIFY' | 'QR_PAYMENT' | 'TELCO_SIM' | 'APP' | 'FIRMWARE';
  status: IncidentStatus;
  startedAt: string; mitigatedAt?: string; resolvedAt?: string; closedAt?: string;
  scope: { models?: string[]; provinces?: string[]; providers?: string[]; merchantIds?: string[] };
  affectedMerchantIds: string[];
  merchantOutcomes?: IncidentMerchantOutcome[];
  templateId?: string;
  message?: {
    aiScript: string; soundboxText: string;
    inapp: { title: string; body: string; cta: string };
    channels: Channel[]; scheduledAt?: string; expectedRecoveryAt?:string;
  };
  approval?: { status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CHANGES_REQUESTED'; by?: string; at?: string; reason?: string };
  progress: {
    notify: { called: number; connected: number; acknowledged: number; soundboxPlayed: number; inappSent: number; inappOpened: number };
    followUp: { scheduled: number; done: number; avgSatisfaction?: number };
  };
  timeline: { at: string; label: string; by?: string }[];
}

export interface IncidentTemplate {
  id: string; name: string; system: Incident['system']; detectionHint: string;
  aiScript: string; soundboxText: string; inapp: { title: string; body: string; cta: string };
  autoNotify: boolean;
}

// ===== Agent tổng =====
export interface Decision {
  id: string; merchantId: string; trigger: TriggerType; createdAt: string;
  channel: Channel; extraChannels?: Channel[];   // vd incident: + SOUNDBOX + INAPP
  playbook?: PlaybookCode;
  scheduledAt: string;
  assignee?: { kind: 'AI' | 'USER'; userId?: string };
  priority?: Priority;
  matchedRuleId: string;         // 'R1'..'R8'
  reasons: string[];             // hiển thị bằng ReasonChips
  confidence: number;            // 0..1
  status: DecisionStatus;
  guardrailsApplied: string[];   // vd 'QUIET_HOURS_SHIFTED', 'PEAK_HOURS_FNB'
  override?: { by: string; at: string; reason: string; from: Partial<Decision> };
  resultTouchpointId?: string;
  careSnapshot?: CareAssessment;
  careRuleId?: string;
  approvedAt?: string;
  executedAt?: string;
}

export interface RoutingRule {
  id: string; name: string; priority: number; enabled: boolean;
  conditions: { logic: 'AND' | 'OR'; items: { field: string; op: 'eq' | 'neq' | 'in' | 'gte' | 'lte' | 'has'; value: unknown }[] };
  then: { channels: Channel[]; playbook?: PlaybookCode; priority?: Priority; slaHours?: number; noAction?: boolean };
}

export interface AuditLog { id: string; at: string; userId: string; entity: 'DECISION' | 'RULE' | 'SETTINGS' | 'INCIDENT' | 'CARE_STYLE' | 'CARE_POLICY'; entityId: string; action: string; before?: unknown; after?: unknown; reason?: string }

// ===== Playbook =====
export interface Playbook {
  code: PlaybookCode; name: string; triggers: TriggerType[]; enabled: boolean;
  steps: { id: string; name: string; script: string }[];
  captureFields: { key: string; question: string; type: 'RATING' | 'YES_NO' | 'MULTI' | 'TEXT'; options?: string[] }[];
  branches: { condition: string; action: 'ASK_MORE' | 'CREATE_ACTION' | 'ESCALATE_P1' | 'ESCALATE_P2' | 'SET_DNC' }[];
  voice: { accent: 'SOUTH' | 'NORTH'; gender: 'FEMALE' | 'MALE'; speed: number };
  callWindow: { from: string; to: string };
  retry: { max: number; gapHours: number };
  goal: string;
  statsToday: { called: number; connected: number; goalMet: number; avgDurationSec: number; avgSatisfaction: number; escalationRate: number };
}

// ===== Thực thi & hàng đợi =====
export interface ActionRequest {
  id: string;                    // 'AR-1023'
  merchantId: string; type: ActionType; risk: 'LOW' | 'MEDIUM' | 'HIGH';
  params: Record<string, string>;
  source: 'AI_CALL' | 'TELESALE' | 'FIELD' | 'MANUAL';
  callId?: string;
  confirmation?: { t: number; quote: string };
  status: ActionStatus;
  executionLog: { at: string; step: string; ok: boolean; detail?: string }[];
  resultNotice?: { channel: Channel; text: string };
  createdAt: string; completedAt?: string;
}

export interface HumanTask {
  clock?:'REAL'|'DEMO';id: string; queue: 'TELESALE' | 'FIELD' | 'SPECIALIST'; merchantId: string;
  priority: Priority; reasonRuleId: string; reasons: string[];
  createdAt: string; slaDueAt: string; status: TaskStatus; assigneeId?: string;
  handoff?:{kind:HandoffKind;team:string;escalateTo:string;acceptedAt?:string;escalatedAt?:string;notifications:{at:string;recipients:string[];message:string}[]};
  aiSummary?: string; talkingPoints?: string[]; sourceCallId?: string; decisionId?: string;
  visit?: { address: string; windowFrom: string; windowTo: string; checklist: { key: string; label: string; done: boolean }[] };
  result?: {
    reached: 'YES' | 'NO_ANSWER' | 'CALLBACK'; callbackAt?: string;
    issues: string[]; resolved: boolean; satisfaction?: 1 | 2 | 3 | 4 | 5; churnSignals: ChurnSignal[];
    nextStep: 'BACK_TO_AI' | 'TO_FIELD' | 'CREATE_ACTION' | 'CLOSE'; note?: string; photos?: string[];
  };
}

// ===== Nội dung, người dùng, cấu hình =====
export interface CommsTemplate {
  id: string; channel: 'SOUNDBOX' | 'INAPP'; name: string; purpose: 'INCIDENT' | 'CELEBRATE' | 'REMIND' | 'GUIDE';
  text?: string;                                  // SOUNDBOX
  title?: string; body?: string; cta?: string; deeplink?: string;   // INAPP
  variables: string[];
}

export interface User { id: string; name: string; email: string; department?: string; jobTitle?: string; role: Role; region?: string; active: boolean }

export interface Settings {
  careRouting?: CarePolicy;
  outbound?:{positiveDays:number;neutralDays:number;negativeDays:number;negativeRetryDays:number;postIncidentMinHours:number;postIncidentMaxHours:number};
  paymentEscalationThreshold?:number;
  trustWeights: { careCoverage: number; sentiment: number; incidentExperience: number; usageHealth: number }; // tổng = 100
  trustBands: { highMin: number; mediumMin: number };          // 70, 40
  riskLevels: { mediumMin: number; highMin: number; criticalMin: number }; // 25, 50, 75
  cadenceDays: Record<Segment | 'DEFAULT', number | null>;      // RESCUE = null (không check-in)
  triggerThresholds: { unmappedDays: number; mappedNoTxnDays: number; txnDropPct: number; offlineHours: number; dormantDays: number; churnDays: number };
  guardrails: {
    maxProactiveCalls7d: number; maxProactiveCalls30d: number;
    quietHours: { from: string; to: string };
    peakHoursByIndustry: Partial<Record<Industry, { from: string; to: string }[]>>;
    maxRetry: number; retryGapHours: number;
    reviewConfidenceThreshold: number; holdoutPercent: number;
  };
  actions: Record<ActionType, { enabled: boolean; requireAppConfirm: boolean }>;
}

export type CareType='A'|'B'|'C';
export interface AppEvent {id:string;at:string;screen:string;action:string;result:'SUCCESS'|'FAILED'|'INFO';kind?:'OPEN'|'SELF_RESET'|'FAQ'|'MONI'|'CHANGE_ACCOUNT'|'AUTO_WITHDRAW'|'REPORT';issueId?:string}
export interface SupportTicket {id:string;type:string;createdAt:string;updatedAt:string;status:'NEW'|'IN_PROGRESS'|'RESOLVED'|'REOPENED';reopenCount:number;slaHours:number;resolvedAt?:string;errorId?:string;incidentId?:string}
export interface SupportCall {id:string;at:string;reason:string;resolved:boolean;ticketId?:string}
export interface MerchantError {id:string;at:string;kind:'LOGIN_FAIL'|'FACE_FAIL'|'WITHDRAW_FAIL'|'DEVICE_OFFLINE'|'MISSED_SOUND';resolved:boolean;incidentId?:string;ticketId?:string}
export type HistoricalSentiment='POSITIVE'|'NEUTRAL'|'NEGATIVE';
export type HandoffKind='FRAUD'|'P1_INCIDENT'|'PAYMENT'|'COMPLAINT'|'RETENTION'|'FIELD_HELP'|'HKD'|'GENERAL';
export interface CareLearning {id:string;at:string;result:'SELF_SUCCESS'|'GUIDANCE_FAILED'|'FO_REQUIRED'|'AGENT_RESOLVED'|'UNRESOLVED';sourceCallId?:string;typeAtTime?:CareType}
export interface CareData {learning?:CareLearning[];sentiments?:{id:string;at:string;value:HistoricalSentiment;reason:string;sourceCallId?:string}[];purchasedInApp?:boolean;foRequired?:boolean;observedSince:string;events:AppEvent[];tickets:SupportTicket[];supportCalls:SupportCall[];errors:MerchantError[];history:{at:string;from:CareType;to:CareType;reason:string}[];outcomes:{id:string;at:string;type:CareType;channel:Channel;resolvedFirst:boolean;escalated:boolean;selfResolved?:boolean}[]}
export interface CarePolicy {failureThreshold:number;elderAge:number;rareAppDays:number;successThreshold:number;frequentAppDays:number;historyDays:number;proposalStatus?:'PENDING'|'APPROVED'|'REJECTED'}
export interface CareAssessment {matchedRule:'S1'|'S2'|'S3'|'S4'|'S5';guidanceFailures:number;everNeededFO:boolean;age?:number;type:CareType;algorithmType:CareType;a:number;b:number;confidence:number;reasons:string[];contributions:{axis:'A'|'B';label:string;points:number}[];insufficient:boolean;needsReview:boolean;appDays:number;selfSuccess:number;csCalls:number;ticketCount:number;resolvedTickets:number;reopenedTickets:number;reopenCount:number;errorCount:number;repeatedIssue:boolean;overridden:boolean}

/** Historical, per-merchant observation retained at the time of an incident. */
export interface IncidentMerchantOutcome {
  merchantId: string;
  holdout: boolean;
  careCountBefore: number;
  notifiedBefore: boolean;
  trustBefore: number;
  trustAfter: number;
  trustRecovery: { day: number; score: number }[];
  churnedAt?: string;
}
