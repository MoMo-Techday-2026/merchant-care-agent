export type Group = "A" | "B" | "C";
export type Sentiment = "positive" | "neutral" | "negative";
export type Stage = "ORDERED" | "UNMAPPED" | "MAPPED_NO_TXN" | "ACTIVATED" | "ACTIVE" | "AT_RISK" | "DORMANT" | "CHURNED";
export type Channel = "in_app" | "ai_call";

export interface Transaction { at: string; amount: number; status: "success" | "pending" | "failed" }

export interface MerchantProfile {
  id: string;
  storeName: string;
  ownerName: string;
  phone: string;
  idLast4: string;                      // 4 số cuối CCCD giả lập, dùng cho verify_caller (G8)
  district: string;
  purchaseChannel: "in_app" | "sale" | "marketplace";
  appOpenDays30: number;
  selfServe: { success180: number; fail180: number; foVisits180: number };
  device: { soundboxOnline: boolean; offlineSinceDays: number; simExpiresInDays: number; batteryPct: number };
  lifecycle: { purchasedAt: string; deliveredAt?: string; mappedAt?: string; firstTxnAt?: string; churnedAt?: string };
  transactions: Transaction[];
  openIncident?: { id: string; title: string; approvedMessage: string; etaText: string };
  lastIncidentClosedAt?: string;
  lastProactiveTouchAt?: string;
  proactiveCalls30d?: number;
  lastNegativeAt?: string;
  salutation?: string;
  province?: string;
  industry?: string;
  sentimentHistory: Sentiment;
  flags: { doNotCall: boolean; holdout: boolean; suspectedFraud: boolean };
  ownerBirthYear?: number;
  groupOverride?: { group: Group; reason: string; at: string }; // FR-04: Care-lead decision, wins over rules until cleared
  segment?: SegmentResult;
  callLog: CallRecord[];
}

export interface SegmentResult {
  group: Group;
  rule: "S1" | "S2" | "S3" | "S4" | "S5" | "NEW";
  reasons: string[];
  confidence: number;
  insufficientData: boolean;
}

export interface ToolAction { tool: string; input: unknown; result: unknown }

export interface CallRecord {
  id: string;
  direction: "outbound" | "inbound";
  startedAt: string;
  trigger: string;
  reason?: string;                       // human-readable why (trigger holds the TouchTrigger code or "inbound")
  transcript: { role: "agent" | "merchant"; text: string }[];
  actions: ToolAction[];
  enrich?: EnrichResult;
  handedOff?: Handoff;
}

export interface Handoff { to: "CS" | "CS_PAYMENT" | "RETENTION" | "RISK" | "TELESALE" | "FO"; reason: string; summary?: string; slaMinutes?: number }

export interface EnrichResult {
  issue: "payment_status" | "soundbox" | "account_hkd" | "complaint" | "none";
  actionTaken: string;
  selfResolved: boolean;
  selfServiceOutcome?: "not_attempted" | "succeeded" | "failed";
  needsHuman: boolean;
  summary: string;
  sentiment: Sentiment;
  satisfaction1to5: number | null;
  doNotCallRequested: boolean;
}

export type TouchTrigger =
  | "incident" | "recovery" | "soundbox_offline_while_selling" | "sim_expiring" | "battery_low" | "txn_drop"
  | "welcome" | "map_reminder" | "first_txn_check" | "nurturing";

export interface Touch { trigger: TouchTrigger; channel: Channel; reason: string; countsTowardCap: boolean }
export interface TouchDecision { touch: Touch | null; skipped?: string }
