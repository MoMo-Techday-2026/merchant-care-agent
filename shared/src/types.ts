import type { AbcRule, AskNext, Confidence, SignalNote, StoreLabel } from "./abc.js";
import type { MasterData } from "./master.js";
import type { CallQuality } from "./quality.js";

export type Group = "A" | "B" | "C";
export type Sentiment = "positive" | "neutral" | "negative";
export type Stage = "REGISTERED" | "UNMAPPED" | "MAPPED_NO_TXN" | "ACTIVATED" | "ACTIVE" | "AT_RISK" | "DORMANT" | "CHURNED";
/** How a planned touch reaches the merchant: in-app (+ speaker), an AI call, or a CS (Telesale) task — group C is never called proactively by the AI (incident notices excepted). */
export type Channel = "in_app" | "ai_call" | "telesale";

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
  openIncident?: { id: string; title: string; approvedMessage: string; etaText: string; inapp?: { title: string; body: string }; notified?: boolean }; // inapp: the PIC-approved in-app notice (QC B2); notified: the merchant already got this incident's notice (QC D1)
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
  deviceConfirmation?: DeviceConfirmation; // QC 28/11: the latest thing the merchant (or a test sound) confirmed about the speaker
  shopClosed?: ShopClosed;                 // present only while the pause runs
  verifyLockedUntil?: string;              // 29/11: 3 wrong owner-check answers across calls lock the check until then (present only while locked)
}

/** QC 28/11 (qcfix-contract.md §1–3): what the merchant said about the speaker in a call, or the test-sound result. */
export const DEVICE_CONFIRMATIONS = ["still_works", "not_working", "unsure", "test_sound_heard", "test_sound_not_heard"] as const;
export type DeviceConfirmationValue = (typeof DEVICE_CONFIRMATIONS)[number];
/** `source`: ready-to-show line; `mismatch`: merchant-only "still works" while the device is offline (same offline episode). */
export interface DeviceConfirmation { value: DeviceConfirmationValue; at: string; source: string; mismatch: boolean }
export const DEVICE_MISMATCH_LABEL = "Lệch dữ liệu – cần kiểm tra kỹ thuật";
/** `until`: ISO instant the pause ends (reopen day 00:00 VN). */
export interface ShopClosed { reason: string; until: string }

/** A merchant's self-handling label (model v2: shared/src/abc.ts, doc "Nhãn A/B/C" 29/11). The one contract the Hub, the data service and the AI agents read.
 * Every merchant has a label; little data only lowers the confidence (no "tạm tính", no "chưa phân nhóm", no B+ / B−).
 * - `group`: the label (A tự xử lý được · B tự xử lý được nếu được hỗ trợ · C không tự xử lý được). A Care-lead override wins.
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
  deviceConfirmation?: DeviceConfirmationValue | null;          // QC 28/11: null/absent = not discussed
  shopClosed?: { reason: string; until: string | null } | null; // until = reopen date "YYYY-MM-DD" (VN) or null = unknown
  quality?: CallQuality;                                         // chất lượng 29/11: AI chấm cùng lượt Enrich
  answers?: SignalAnswers;                                       // voice guideline v2 §5/§9: answers to the "Nên hỏi thêm" questions
}

/** Voice guideline v2 §5: the answer values per asked signal (K3 map result, H12 operator, H1 self Wi-Fi setup, K2 SIM renewal, H5 self money operations, H9 HKD link). */
export const SIGNAL_ANSWERS = {
  mapping: ["self_same_day", "self", "guided", "sale", "fo"], operator: ["owner", "family", "staff"], wifiSelf: ["yes", "sometimes", "no"],
  simRenewal: ["self_before", "self_after", "helped"], moneySelf: ["withdraw", "dynamic_qr", "auto_withdraw"], hkdLink: ["self", "guided", "helped"],
} as const;
type Answer<K extends keyof typeof SIGNAL_ANSWERS> = (typeof SIGNAL_ANSWERS)[K][number];
/** What the merchant said in the call about each asked signal; applyEnrich writes it into the master fields it feeds, so the label re-scores. Absent = not discussed.
 * `moneySelf`: the money operations the merchant does alone (empty = none). */
export interface SignalAnswers { mapping?: Answer<"mapping">; operator?: Answer<"operator">; wifiSelf?: Answer<"wifiSelf">; simRenewal?: Answer<"simRenewal">; moneySelf?: Answer<"moneySelf">[]; hkdLink?: Answer<"hkdLink"> }

/** qcfix-contract.md §4: why an outbound call happens, for the opening line (call.trigger is "scheduled" for reminder/Ops calls). null on inbound calls. */
export interface CallPurpose { source: "plan" | "reminder" | "ops" | "manual"; trigger: TouchTrigger; reason: string; incidentId?: string }

export const TOUCH_TRIGGERS = ["incident", "recovery", "soundbox_offline_while_selling", "sim_expiring", "battery_low", "txn_drop",
  "welcome", "map_reminder", "first_txn_check", "nurturing", "first_txn_followup", "win_back"] as const; // win_back: peer review 2.4, a churned merchant gets a retention call, not a check-in
export type TouchTrigger = (typeof TOUCH_TRIGGERS)[number];
/** F7: random background traffic = a no-charge call (agentState.guards.noCharge) that does NOT execute a planned care touch.
 * The traffic queue starts outbound calls only for planTouch → ai_call and stores that plan trigger on the call, so an outbound call with a journey trigger is a planned touch:
 * it measures (write-back, K4/C3) like any call. Only the simulated inbound traffic stays unmeasured. */
export const randomTraffic = (noCharge: unknown, c: { direction: string; trigger: string }) =>
  (noCharge === true || noCharge === 1) && !(c.direction === "outbound" && (TOUCH_TRIGGERS as readonly string[]).includes(c.trigger));

export interface Touch { trigger: TouchTrigger; channel: Channel; reason: string; countsTowardCap: boolean }
export interface TouchDecision { touch: Touch | null; skipped?: string }
