import type { AbcRule, AskNext, Confidence, SignalNote, StoreLabel } from "./abc.js";
import type { MasterData } from "./master.js";
import type { CallQuality } from "./quality.js";
import type { UrgencyCode, UrgencyPart, UrgencyResult } from "./urgency.js";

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
  idLast4: string;                      // 4 số cuối CCCD giả lập, dùng cho verify_caller
  district: string;
  purchaseChannel: "in_app" | "sale" | "marketplace";
  appOpenDays30: number;
  selfServe: { success180: number; fail180: number; foVisits180: number };
  device: { soundboxOnline: boolean; offlineSinceDays: number; simExpiresInDays: number; batteryPct: number; simExpiresAt?: string }; // simExpiresAt: earliest SIM expiry (renew_sim extends it)
  lifecycle: { purchasedAt: string; deliveredAt?: string; mappedAt?: string; firstTxnAt?: string; churnedAt?: string };
  transactions: Transaction[];
  openIncident?: { id: string; title: string; approvedMessage: string; etaText: string; inapp?: { title: string; body: string }; notified?: boolean }; // inapp: the PIC-approved in-app notice; notified: the merchant already heard of this incident (an answered incident call; a merchant not on its call list: the in-app notice)
  lastIncidentClosedAt?: string;
  lastIncident?: { id: string; title: string; approvedMessage: string }; // the newest resolved incident: what a recovery call says was fixed
  lastRecoveryAt?: string;              // newest post-incident (recovery) touch; pauses nurturing
  lastProactiveTouchAt?: string;
  proactiveCalls30d?: number;
  lastNegativeAt?: string;
  salutation?: string;
  province?: string;
  industry?: string;
  sentimentHistory: Sentiment;
  flags: { doNotCall: boolean; holdout: boolean; suspectedFraud: boolean };
  ownerBirthYear?: number;
  groupOverride?: { group: Group; reason: string; at: string }; // Care-lead decision, wins over rules until cleared
  groupReview?: { group: Group; pct: number; at: string; by: string }; // Ops reviewed and kept the AI group (no pin); void once the engine group differs
  segment?: SegmentResult;
  /** Điểm khẩn, computed on every profile read next to `segment` (services/data profile.ts, lane A). null = kill switch off (URGENCY_CONFIG.enabled); absent = not computed. */
  urgency?: UrgencyResult | null;
  callLog: CallRecord[];
  master?: MasterData;                     // v13 master data; absent = none yet
  deviceConfirmation?: DeviceConfirmation; // the latest thing the merchant (or a test sound) confirmed about the speaker
  shopClosed?: ShopClosed;                 // present only while the pause runs
  verifyLockedUntil?: string;              // 3 wrong owner-check answers across calls lock the check until then (present only while locked)
}

/** What the merchant said about the speaker in a call, or the test-sound result. */
export const DEVICE_CONFIRMATIONS = ["still_works", "not_working", "unsure", "test_sound_heard", "test_sound_not_heard"] as const;
export type DeviceConfirmationValue = (typeof DEVICE_CONFIRMATIONS)[number];
/** `source`: ready-to-show line; `mismatch`: merchant-only "still works" while the device is offline (same offline episode). */
export interface DeviceConfirmation { value: DeviceConfirmationValue; at: string; source: string; mismatch: boolean }
export const DEVICE_MISMATCH_LABEL = "Lệch dữ liệu – cần kiểm tra kỹ thuật";
/** `until`: ISO instant the pause ends (reopen day 00:00 VN). */
export interface ShopClosed { reason: string; until: string }

/** A merchant's self-handling label (model v2: shared/src/abc.ts, doc "Nhãn A/B/C"). The one contract the Hub, the data service and the AI agents read.
 * Every merchant has a label; little data only lowers the confidence (no "tạm tính", no "chưa phân nhóm", no B+ / B−).
 * - `group`: the label (A tự làm được · B cần hướng dẫn · C cần làm giúp). A Care-lead override wins.
 * - `rule`: what decided the model label: "C1" | "C2" | "C3" hard rule, "SCORE" highest group score, "CAP30" an A held at B by a C event in the last 30 days.
 * - `probs`: the model's P(A), P(B), P(C), summing to 1 (unchanged by an override).
 * - `confidence`: of `group` = its probability, `pct` 0–100; level "Cao" ≥ 85 · "Trung bình" 60–84 · "Thấp" < 60. Override → { "Cao", 100 }.
 *   Anything that used to branch on "tạm tính" / unclassified now branches on level "Thấp".
 * - `lean`: present iff `group` is B: "A" when P(A) > P(C), else "C" (replaces B+ / B−; AI calls pick their pacing from it).
 * - `M`: tilt −2…+2 (positive = towards A); `E`: evidence 0…12 (sum of the weights with data, capped).
 * - `reasons`: plain Vietnamese lines, ready to show: the override line, a hard-rule / 30-day / little-data line, then the top signals. Never a signal code.
 * - `top`: ≤ 3 signals behind the model label (`code` for logic, `name` / `text` for people).
 * - `askNext`: ≤ 2 blank signals worth asking in the next call or CS contact, only when confidence is not "Cao", in the doc's order; an answer means re-score.
 * - `stores`: stores whose own label differs from the MID label (a speaker / SIM issue of that store uses it; wallet, account, money issues use `group`). */
export interface SegmentResult {
  group: Group;
  rule: AbcRule;
  probs: Record<Group, number>;
  confidence: Confidence;
  lean?: "A" | "C";
  M: number; E: number;
  reasons: string[];
  top: SignalNote[];
  askNext: AskNext[];
  stores: StoreLabel[];
}

export interface ToolAction { tool: string; input: unknown; result: unknown }

export interface CallRecord {
  id: string;
  direction: "outbound" | "inbound";
  startedAt: string;
  trigger: string;
  reason?: string;                       // human-readable why (trigger holds the TouchTrigger code or "inbound")
  transcript: { role: "agent" | "merchant"; text: string; at?: string }[]; // at (ISO): when the line was said; on the Hub's call views, absent when the line has no stored time
  actions: ToolAction[];
  enrich?: EnrichResult;
  handedOff?: Handoff;
  background?: boolean;                  // background traffic (agentState.guards.noCharge): logged, never counted as a merchant contact (K4/C3)
}

/** A data write asked for by a successful agent tool; the data-service applies it with the turn's commit. */
export type AgentWriteBody =
  | { kind: "sim_renewal"; months: number; price: number } // the new expiry is computed in the commit tx
  | { kind: "inapp_link"; screen: string }
  | { kind: "ticket"; to: Handoff["to"]; reason: string; summary: string; priority?: HandoffPriority; dossier?: DossierInput };
/** `action`: index of the tool call in the turn's actions (the ticket id is written back into that action's result). */
export type AgentWrite = AgentWriteBody & { action: number };

/** What a person picking up the ticket needs, written by the agent that hands off. The data-service stamps who the merchant is (name, id, label) and the call id. */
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
  // scoring write-back (filled by Enrich, written to master data by applyEnrich)
  listener?: "owner" | "family" | "staff" | "unknown";
  stepsDone?: number; stepsTotal?: number;
  helpPhrase?: "self" | "guided" | "cannot";
  issueDescription?: "specific" | "symptom" | "vague";
  deviceConfirmation?: DeviceConfirmationValue | null;          // null/absent = not discussed
  shopClosed?: { reason: string; until: string | null } | null; // until = reopen date "YYYY-MM-DD" (VN) or null = unknown
  quality?: CallQuality;                                         // AI chấm chất lượng cùng lượt Enrich
  answers?: SignalAnswers;                                       // answers to the "Nên hỏi thêm" questions
}

/** The answer values per asked signal (K3 map result, H12 operator, H1 self Wi-Fi setup, K2 SIM renewal, H5 self money operations, H9 HKD link). */
export const SIGNAL_ANSWERS = {
  mapping: ["self_same_day", "self", "guided", "sale", "fo"], operator: ["owner", "family", "staff"], wifiSelf: ["yes", "sometimes", "no"],
  simRenewal: ["self_before", "self_after", "helped"], moneySelf: ["withdraw", "dynamic_qr", "auto_withdraw"], hkdLink: ["self", "guided", "helped"],
} as const;
type Answer<K extends keyof typeof SIGNAL_ANSWERS> = (typeof SIGNAL_ANSWERS)[K][number];
/** What the merchant said in the call about each asked signal; applyEnrich writes it into the master fields it feeds, so the label re-scores. Absent = not discussed.
 * `moneySelf`: the money operations the merchant does alone (empty = none). */
export interface SignalAnswers { mapping?: Answer<"mapping">; operator?: Answer<"operator">; wifiSelf?: Answer<"wifiSelf">; simRenewal?: Answer<"simRenewal">; moneySelf?: Answer<"moneySelf">[]; hkdLink?: Answer<"hkdLink"> }

/** Why an outbound call happens, for the opening line (call.trigger is "scheduled" for reminder/Ops calls). null on inbound calls. */
export interface CallPurpose { source: "plan" | "reminder" | "ops" | "manual"; trigger: TouchTrigger; reason: string; incidentId?: string;
  /** An urgent call (group A): the lead signal the opening line is built from and the score it was scheduled at (lane B). */
  urgent?: { code: UrgencyCode; score: number } }

export const TOUCH_TRIGGERS = ["incident", "recovery", "soundbox_offline_while_selling", "sim_expiring", "battery_low", "txn_drop",
  "welcome", "map_reminder", "first_txn_check", "nurturing", "first_txn_followup", "win_back"] as const; // win_back: a churned merchant gets a retention call, not a check-in
export type TouchTrigger = (typeof TOUCH_TRIGGERS)[number];
/** Random background traffic = a no-charge call (agentState.guards.noCharge) that does NOT execute a planned care touch.
 * The traffic queue starts outbound calls only for planTouch → ai_call and stores that plan trigger on the call, so an outbound call with a journey trigger is a planned touch:
 * it measures (write-back, K4/C3) like any call. Only the simulated inbound traffic stays unmeasured. */
export const randomTraffic = (noCharge: unknown, c: { direction: string; trigger: string }) =>
  (noCharge === true || noCharge === 1) && !(c.direction === "outbound" && (TOUCH_TRIGGERS as readonly string[]).includes(c.trigger));

export interface Touch { trigger: TouchTrigger; channel: Channel; reason: string; countsTowardCap: boolean }
export interface TouchDecision { touch: Touch | null; skipped?: string }

// ── Urgency seams (URGENCY-CONTRACT.md). Pure types; the scorer is shared/src/urgency.ts. ──
/** The two illustrative models: churn → signal M1, battery → signal M2. */
export type PredictionModel = "churn" | "battery";
/** One model score as stored in `predictions`. `reasons`: the 3 inputs shown under "Chấm lại ngay"; `scoredAt` ISO. */
export interface Prediction { model: PredictionModel; p: number; reasons: string[]; version: string; scoredAt: string }
export type UrgencyCause = "rescore" | "call" | "ticket";
/** One side of an urgency change. `score` unrounded (compare thresholds on it), `display` = Math.round(score). */
export interface UrgencySide { score: number; display: number; group: Group; lead: UrgencyCode | null }
/** Điều phối's explanation of a change (agent) or the rule template (system, urgencyChangeTemplate). */
export interface UrgencyNote { text: string; by: "agent" | "system"; at: string }
/** What one event did to the urgency score. Stored as JSON on calls.urgency_change, handoffs.urgency_change, urgency_rescores.urgency_change.
 * `withdrawn`: signal codes taken out of the sum by this event (data-confirmed rules drop by themselves and are listed too when they were present before).
 * `parts`: the after formula, heaviest first (what the Hub prints). `scheduleId`: the urgent call schedule created in the same write, if any. */
export interface UrgencyChange { cause: UrgencyCause; merchantId: string; before: UrgencySide; after: UrgencySide; withdrawn: UrgencyCode[]; parts: UrgencyPart[];
  at: string; scheduleId?: number | null; note?: UrgencyNote | null }
/** Where an UrgencyChange lives, so its note can be written back (first write wins). */
export type UrgencyChangeRef = { cause: "call"; callId: string } | { cause: "ticket"; handoffId: number } | { cause: "rescore"; rescoreId: number };
