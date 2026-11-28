import { CONFIG, type RuleConfig } from "./config.js";
import { segment } from "./segment.js";
import type { MasterData, MasterValues } from "./master.js";
import type { CallRecord, EnrichResult, MerchantProfile } from "./types.js";

const COUNTED: EnrichResult["issue"][] = ["soundbox", "account_hkd"]; // CR-B#1: a payment question or complaint is not a self-serve attempt
const DAY = 86_400_000;
const SYSTEM = ["incident", "recovery"]; // CR-B#3: system-initiated calls (MoMo's outage), not a measure of the merchant's capability
const outcomeOf = (e: EnrichResult) => e.selfServiceOutcome ?? (e.selfResolved ? "succeeded" : "not_attempted");
// §13 write-back values: the exact v13 strings the model scores (K6, H10, H11, H12)
const HELP = { self: "Tôi đã tự kết nối lại", guided: "Hướng dẫn giúp tôi bước tiếp theo", cannot: "Không biết làm, để con làm" } as const;
const DESCRIBED = { specific: "Mô tả lỗi cụ thể", symptom: "Nêu được hiện tượng", vague: "Mô tả chung: “nó dở”" } as const;
const RECEIVER = { owner: "Chủ", family: "Người nhà", staff: "Nhân viên" } as const;
/** Tools return JSON on success and a plain "code: …" string on error (services/ai/src/tools.ts). */
const okJson = (r: unknown): Record<string, unknown> | undefined => { try { const v = JSON.parse(String(r)); return v && typeof v === "object" ? v : undefined; } catch { return undefined; } };

/** "Mỗi lần chạm là một lần đo": the call outcome written into the master fields the v13 model reads (docx K1/K2/K4/K6/H10/H11/H12, guideline §13).
 * Returns a new object; never mutates `m.master`. */
export function writeBack(m: MerchantProfile, call: CallRecord, e: EnrichResult, now: Date = new Date()): MasterData | undefined {
  if (!m.master) return undefined; // shortcut: every seeded/registered merchant has master data
  const ok = (tool: string) => call.actions.flatMap(a => { const r = a.tool === tool ? okJson(a.result) : undefined; return r ? [r] : []; });
  // a merchant fault this call measures: not a payment question/complaint/none, not an incident/recovery call, not an inbound call during an open incident
  const measured = !SYSTEM.includes(call.trigger) && !(call.direction === "inbound" && m.openIncident), fault = measured && COUNTED.includes(e.issue);
  const renewed = ok("renew_sim").some(r => r.renewed === true); // K2 only: one behaviour counts once (docx), so no K1
  const selfFixed = fault && outcomeOf(e) === "succeeded", links = call.actions.filter(a => a.tool === "send_self_service_link" && okJson(a.result));
  const simLink = links.some(a => (a.input as { screen?: string } | undefined)?.screen === "renew_sim");
  const ticketResult = !measured ? undefined : ok("schedule_fo").length || call.handedOff?.to === "FO" ? "Cần FO"
    : ok("remote_reset_device").length ? "Làm thay từ xa"
    : selfFixed && !simLink ? (links.length ? "Tự xử lý" : "Theo hướng dẫn") : undefined;
  const simRenewal = renewed ? "Được gia hạn hộ" : selfFixed && simLink ? (m.device.simExpiresInDays >= 0 ? "Tự trước hạn" : "Tự sau hạn") : undefined;
  // K4/C3 "gọi lại CÙNG LỖI trong 7 ngày": contacts per fault in the window (this call included) − 1, max over faults; system and background calls never count.
  // shortcut: SIM and speaker faults share the Enrich issue "soundbox"; split once Enrich returns a fault type
  // shortcut: never decays without event dates (only rises are stored); a reset re-seeds it
  // `background`: F7 traffic, flagged by the profile loader
  const log = (m.callLog as (CallRecord & { background?: boolean })[]).filter(c => c.id !== call.id && !c.background && !SYSTEM.includes(c.trigger) && now.getTime() - Date.parse(c.startedAt) <= 7 * DAY);
  const faults = [...log.map(c => c.enrich?.issue), fault ? e.issue : undefined].filter(i => i !== undefined && COUNTED.includes(i));
  const recalls = Math.max(0, ...faults.map(f => faults.filter(x => x === f).length)) - 1;
  const set: MasterValues = {
    ...(ticketResult && { ticketResult }),
    ...(simRenewal && { simRenewal }),
    ...(fault && typeof e.stepsDone === "number" && typeof e.stepsTotal === "number" && e.stepsTotal > 0 && { stepsCompleted: `${e.stepsDone} / ${e.stepsTotal}` }),
    ...(fault && e.helpPhrase && { helpPhrase: HELP[e.helpPhrase] }),
    ...(fault && e.issueDescription && { issueDescription: DESCRIBED[e.issueDescription] }),
    ...(e.listener && e.listener !== "unknown" && { callReceiver: RECEIVER[e.listener] }),
  };
  // shortcut: multi-store merchants get the call outcome on every store; route per store once calls carry a store code
  return { ...m.master, stores: (m.master.stores ?? []).map(s => ({ ...s, data: { ...s.data, ...set, ...(recalls > (Number(s.data.repeatCalls7) || 0) && { repeatCalls7: recalls }) } })) };
}

/** `measure` false (F7 background traffic): the call is logged but its outcome does not move the master data or the label. */
export function applyEnrich(m: MerchantProfile, call: CallRecord, e: EnrichResult, now: Date = new Date(), cfg: RuleConfig = CONFIG, measure = true): MerchantProfile {
  const selfServe = { ...m.selfServe };
  if (COUNTED.includes(e.issue)) {
    const outcome = outcomeOf(e);
    if (outcome === "succeeded") selfServe.success180++;
    if (outcome === "failed") selfServe.fail180++;
  }
  // CR-B#3: incident/recovery calls are system-initiated, so they must not reset the nurture cadence
  const proactive = call.direction === "outbound" && call.trigger !== "incident" && call.trigger !== "recovery";
  const next: MerchantProfile = {
    ...m,
    selfServe,
    sentimentHistory: e.sentiment,
    flags: { ...m.flags, doNotCall: m.flags.doNotCall || e.doNotCallRequested },
    lastProactiveTouchAt: proactive ? call.startedAt : m.lastProactiveTouchAt,
    ...(m.proactiveCalls30d !== undefined && proactive && Date.parse(call.startedAt) >= now.getTime() - 30 * 86400000 && Date.parse(call.startedAt) <= now.getTime()
      ? { proactiveCalls30d: m.proactiveCalls30d + 1 } : {}),
    callLog: [...m.callLog, { ...call, enrich: e }],
    master: measure ? writeBack(m, call, e, now) : m.master,
  };
  return { ...next, segment: segment(next, now, cfg) };
}
