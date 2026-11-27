import type { MasterData } from "./master.js";

export type Group = "A" | "B" | "C";
export type Sentiment = "positive" | "neutral" | "negative";
export type Stage = "REGISTERED" | "UNMAPPED" | "MAPPED_NO_TXN" | "ACTIVATED" | "ACTIVE" | "AT_RISK" | "DORMANT" | "CHURNED";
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
  device: { soundboxOnline: boolean; offlineSinceDays: number; simExpiresInDays: number; batteryPct: number; simExpiresAt?: string }; // simExpiresAt: earliest SIM expiry (renew_sim extends it)
  lifecycle: { purchasedAt: string; deliveredAt?: string; mappedAt?: string; firstTxnAt?: string; churnedAt?: string };
  transactions: Transaction[];
  openIncident?: { id: string; title: string; approvedMessage: string; etaText: string };
  lastIncidentClosedAt?: string;
  lastRecoveryAt?: string;              // newest post-incident (recovery) touch; pauses nurturing (Mc-flow GĐ4)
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
  master?: MasterData;                     // P4: v13 master data (team 28/11); absent = none yet
}

export interface SegmentResult {
  group: Group;
  rule: "C1" | "C2" | "C3" | "SCORE" | "DEFAULT";
  band?: "B+" | "B-"; score?: number; coverage?: number; coverage12?: number; provisional?: boolean;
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
  background?: boolean;                  // F7 traffic (agentState.guards.noCharge): logged, never counted as a merchant contact (K4/C3)
}

/** F6: a data write asked for by a successful agent tool; the data-service applies it with the turn's commit (R18/R34). */
export type AgentWriteBody =
  | { kind: "sim_renewal"; months: number; price: number } // the new expiry is computed in the commit tx
  | { kind: "inapp_link"; screen: string }
  | { kind: "ticket"; to: Handoff["to"]; reason: string; summary: string; priority?: HandoffPriority; dossier?: DossierInput };
/** `action`: index of the tool call in the turn's actions (the ticket id is written back into that action's result). */
export type AgentWrite = AgentWriteBody & { action: number };

/** Flow v2: what a person picking up the ticket needs, written by the agent that hands off. The data-service stamps who the merchant is (name, id, label) and the call id. */
export interface DossierInput { issue: string; tried: string[]; whyFailed: string; nextStep: string; contact?: string }
export interface Dossier extends DossierInput { merchantId: string; storeName: string; label: string; callId: string | null }
export type HandoffPriority = "urgent" | "normal";
export interface Handoff { to: "CS" | "CS_PAYMENT" | "RETENTION" | "RISK" | "TELESALE" | "FO"; reason: string; summary?: string; slaMinutes?: number; priority?: HandoffPriority; dossier?: DossierInput }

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
  // P4 §13 scoring write-back (filled by A6, read by D2b)
  listener?: "owner" | "family" | "staff" | "unknown";
  stepsDone?: number; stepsTotal?: number;
  helpPhrase?: "self" | "guided" | "cannot";
  issueDescription?: "specific" | "symptom" | "vague";
}

export const TOUCH_TRIGGERS = ["incident", "recovery", "soundbox_offline_while_selling", "sim_expiring", "battery_low", "txn_drop",
  "welcome", "map_reminder", "first_txn_check", "nurturing", "first_txn_followup"] as const;
export type TouchTrigger = (typeof TOUCH_TRIGGERS)[number];
/** F7: random background traffic = a no-charge call (agentState.guards.noCharge) that does NOT execute a planned care touch.
 * The traffic queue starts outbound calls only for planTouch → ai_call and stores that plan trigger on the call, so an outbound call with a journey trigger is a planned touch:
 * it measures (write-back, K4/C3) like any call. Only the simulated inbound traffic stays unmeasured. */
export const randomTraffic = (noCharge: unknown, c: { direction: string; trigger: string }) =>
  (noCharge === true || noCharge === 1) && !(c.direction === "outbound" && (TOUCH_TRIGGERS as readonly string[]).includes(c.trigger));

export interface Touch { trigger: TouchTrigger; channel: Channel; reason: string; countsTowardCap: boolean }
export interface TouchDecision { touch: Touch | null; skipped?: string }
