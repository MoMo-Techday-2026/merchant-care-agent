import { applyEnrich, CALL_SCENARIOS, type CallScenario, callRegroup, HKD_TICKET, planTouch, type CallPurpose, type CallRegroup, randomTraffic, vnTime, type AgentWrite, type CallFinished, type CallRecord, type CallSummary, type CallView, type CallJudge, type CallQuality, type CallReview, type EnrichResult, type Group, type Handoff, type LiveCall, type MerchantProfile, type RuleConfig, type Sentiment, type ToolAction, type MutableCode, type UrgencyChange, type UrgencyCode } from "@mca/shared";
import type { DatabaseSync } from "node:sqlite";
import { HttpErr, row, rows, run, type Ctx, type Param } from "./ctx.js";
import { VERIFY_LOCK, type RingStatus } from "@mca/shared";
import type { AuditInput, AuditRepo } from "./audit.js";
import type { HandoffsRepo } from "./handoffs.js";
import type { ProfileRepo } from "./profile.js";
import type { Recompute } from "./urgency.js";
import { clean, maskSecrets, maskSecretsDeep, redactEnrich } from "../pii.js";
import { confirmationSource, shopClosedFrom } from "./careFacts.js";
import { dispatchSignal } from "../signals.js";
import { EFFECTIVE } from "./quality.js";
import { retryIncidentCalls } from "./incidents.js";

/** What the ai-service sees through /internal/v1/calls/:id (agentState is opaque to data: the ai-service owns its shape). */
export interface StoredCall {
  merchantId: string; direction: "outbound" | "inbound"; trigger: string; reason: string; startedAt: string;
  seq: number; ended: boolean; agentState: Record<string, unknown>;
  transcript: CallRecord["transcript"]; actions: ToolAction[]; finished?: CallFinished;
  purpose: CallPurpose | null; // why the outbound call happens; null = inbound
  ring?: RingStatus; // a call to the live phone (/phone): ringing until it is answered
}
export interface TurnInput {
  expectedSeq: number; merchantId: string; direction: "outbound" | "inbound"; trigger: string; reason: string; startedAt: string; agentState: Record<string, unknown>;
  lines: CallRecord["transcript"]; actions: ToolAction[]; ended: boolean; handoff?: Handoff; patch: { deviceReset?: true; doNotCall?: { reason: string }; writes?: AgentWrite[] };
}
export interface FinishInput { enrich: EnrichResult; enrichFailed: boolean; handoff?: Handoff }

interface CRow { ended_at: string | null; merchant_id: string; direction: StoredCall["direction"]; trigger: string; reason: string; started_at: string; seq: number; ended: number; agent_state: string; issue: EnrichResult["issue"] | null;
  action_taken: string | null; self_resolved: number | null; self_service_outcome: EnrichResult["selfServiceOutcome"] | null; needs_human: number | null; summary: string | null; sentiment: Sentiment | null; satisfaction: number | null; dnc_requested: number | null;
  group_before: Group | null; group_after: Group | null; purpose: string | null; ring_status: RingStatus | null; enrich_more: string | null; outbound_slot: number; quality: string | null; review: string | null; judge: string | null;
  urgency_change: string | null }
const js = (v: unknown): Param => (v === undefined ? null : JSON.stringify(v));
const IN = "IN (SELECT value FROM json_each(?))"; // one bound JSON array instead of N placeholders
/** The tool result (a JSON string) gains what the commit decided (ticket id, real SIM expiry); anything else is stored as sent. */
const withCommit = (result: unknown, extra: object) => { try { return JSON.stringify({ ...JSON.parse(String(result)), ...extra }); } catch { return result; } };
const renewedResult = (stored: string | null) => { try { return JSON.parse(JSON.parse(stored!)).renewed === true; } catch { return false; } };
const vnDate = (iso: string) => new Date(iso).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric" });
const NOT_COUNTED = ["incident", "recovery"];
/** The remote reset's data write: the speaker is back online, except a SIM speaker whose SIM has expired (only a renewal brings that back). true = a device changed.
 * Also a handled ticket close on L1 (handoffs.done). */
export const resetDevice = (db: DatabaseSync, merchantId: string, at: string) =>
  Number(run(db, "UPDATE devices SET online = 1, offline_since = NULL, last_heartbeat_at = ?1 WHERE merchant_id = ?2 AND NOT (connection = 'SIM' AND sim_expires_at <= ?1)", at, merchantId).changes) > 0;
/** The SIM renewal's data write: the earliest SIM runs `months` more from max(expiry, now) and reconnects (mock delay 0). undefined = no SIM. Also a handled ticket close on L2. */
export function renewSim(db: DatabaseSync, merchantId: string, at: Date, months: number): { before: string; expiresAt: string } | undefined {
  const d = row<{ id: string; exp: string }>(db, "SELECT id, sim_expires_at AS exp FROM devices WHERE merchant_id = ? AND connection = 'SIM' AND sim_expires_at IS NOT NULL ORDER BY sim_expires_at LIMIT 1", merchantId);
  if (!d) return undefined;
  const next = new Date(Math.max(Date.parse(d.exp), at.getTime())); // re-read in the tx: a renewal committed meanwhile is extended, not lost
  next.setUTCMonth(next.getUTCMonth() + months);
  const expiresAt = next.toISOString();
  run(db, "UPDATE devices SET sim_expires_at = ?, online = CASE WHEN coalesce(battery_pct, 1) > 0 THEN 1 ELSE online END, offline_since = CASE WHEN coalesce(battery_pct, 1) > 0 THEN NULL ELSE offline_since END, last_heartbeat_at = ? WHERE id = ?", expiresAt, at.toISOString(), d.id);
  return { before: d.exp, expiresAt };
}
export const INBOUND_REASON = "Merchant gọi tổng đài";
// Live board estimate of how long a listener hears the newest agent lines (Vietnamese TTS ≈ 14 chars/s), then the merchant's answer.
const speakMs = (chars: number) => 800 + chars * 70, ANSWER_MS = 3000;
const ENRICH_WAIT_MS = 60_000;
const IDLE_MS = 90_000; // a live turn (agent speech + merchant reply + model) commits well inside this

export const UNRESOLVED_REASON = "AI chưa xử lý được qua điện thoại";
export const SPEAKER_DOWN_REASON = "Merchant báo loa không kêu";
const CUT_OFF = "Cuộc gọi bị gián đoạn, chưa có kết quả";
const UNRESOLVED_TEAM: Record<EnrichResult["issue"], "FO" | "TELESALE" | "CS_PAYMENT" | "CS"> = { soundbox: "FO", account_hkd: "TELESALE", payment_status: "CS_PAYMENT", complaint: "CS", none: "CS" };
const TOOL_DONE: Record<string, string> = { get_device_status: "Kiểm tra trạng thái loa", remote_reset_device: "Khởi động lại loa từ xa", send_self_service_link: "Gửi link tự xử lý", search_kb: "Tra cứu hướng dẫn", get_recent_transactions: "Tra giao dịch gần đây", verify_caller: "Xác minh chủ cửa hàng", renew_sim: "Báo giá gia hạn SIM" };

/** `recompute`: urgency.recompute, bound late (the urgency repo is built after this one). */
export function callsRepo({ db, now, tx }: Ctx, profile: ProfileRepo, handoffs: HandoffsRepo, audit: AuditRepo, cfg: () => RuleConfig, recompute?: Recompute) {
  /** The call row and what the ai-service sees of it. */
  function read(id: string): { c: CRow; lines: CallView["transcript"]; call: StoredCall } | undefined {
    const c = row<CRow>(db, "SELECT c.*, r.status AS ring_status FROM calls c LEFT JOIN ring_invites r ON r.id = c.id WHERE c.id = ?", id); if (!c) return undefined;
    // the Hub's view shows when each line was said; the ai-service reads the lines without times
    const lines = rows<{ role: "agent" | "merchant"; text: string; at: string | null }>(db, "SELECT role, text, at FROM call_lines WHERE call_id = ? ORDER BY idx", id)
      .map(({ at, ...l }) => (at ? { ...l, at } : l));
    const finished: CallFinished | undefined = c.group_before && c.group_after && c.issue ? { groupBefore: c.group_before, groupAfter: c.group_after,
      enrich: { issue: c.issue, actionTaken: c.action_taken ?? "", selfResolved: !!c.self_resolved, ...(c.self_service_outcome ? { selfServiceOutcome: c.self_service_outcome } : {}), needsHuman: !!c.needs_human, summary: c.summary ?? "", sentiment: c.sentiment ?? "neutral", satisfaction1to5: c.satisfaction, doNotCallRequested: !!c.dnc_requested,
        ...(c.enrich_more ? JSON.parse(c.enrich_more) as Pick<EnrichResult, "deviceConfirmation" | "shopClosed"> : {}), ...(c.quality ? { quality: JSON.parse(c.quality) as CallQuality } : {}) }, ...(c.urgency_change ? { urgency: JSON.parse(c.urgency_change) as UrgencyChange } : {}) } : undefined;
    return { c, lines, call: { merchantId: c.merchant_id, direction: c.direction, trigger: c.trigger, reason: c.reason, startedAt: c.started_at, seq: c.seq, ended: !!c.ended, agentState: JSON.parse(c.agent_state),
      transcript: lines.map(({ role, text }) => ({ role, text })),
      actions: rows<{ tool: string; input: string | null; result: string | null }>(db, "SELECT tool, input, result FROM call_actions WHERE call_id = ? ORDER BY idx", id)
        .map(a => ({ tool: a.tool, input: a.input === null ? undefined : JSON.parse(a.input), result: a.result === null ? undefined : JSON.parse(a.result) })),
      purpose: c.purpose ? JSON.parse(c.purpose) as CallPurpose : null, ...(finished ? { finished } : {}), ...(c.ring_status ? { ring: c.ring_status } : {}) } };
  }
  const get = (id: string): StoredCall | undefined => read(id)?.call;
  /** Sets the flag; the caller writes the returned audit row (with the rest of its tx's audit rows, one statement). */
  const setDnc = (merchantId: string, actor: string, reason: string): AuditInput => {
    run(db, "INSERT OR IGNORE INTO merchant_flags(merchant_id, flag, set_at, reason) VALUES(?, 'do_not_call', ?, ?)", merchantId, now().toISOString(), reason);
    return { actor, entity: "merchant", entityId: merchantId, action: "dnc_on", before: "Cho phép gọi", after: "Không gọi", reason }; // same words as merchants.setDnc
  };

  /** Caller holds the tx and has checked the guardrails. Agent state frozen here. */
  function insertCall(id: string, merchant: MerchantProfile, direction: StoredCall["direction"], trigger: string, reason: string, countsTowardCap: boolean, purpose: CallPurpose | null): StoredCall {
    const rules = cfg(), startedAt = now().toISOString();
    const agentState = { profile: { ...merchant, transactions: merchant.transactions.slice(-50) },
      rules, now: startedAt, llmMessages: [], verified: false, verifyFails: 0, misunderstandCount: 0 };
    const state = JSON.stringify(agentState);
    run(db, `INSERT INTO calls(id,merchant_id,direction,"trigger",reason,started_at,agent_state,outbound_slot,purpose)
      VALUES(?,?,?,?,?,?,?,?,?)`, id, merchant.id, direction, trigger, reason, startedAt, state, Number(countsTowardCap), js(purpose ?? undefined));
    return { merchantId: merchant.id, direction, trigger, reason, startedAt, seq: 0, ended: false, agentState: JSON.parse(state), transcript: [], actions: [], purpose }; // what get(id) reads back
  }
  const insertOutbound = (id: string, merchant: MerchantProfile, trigger: string, reason: string, countsTowardCap: boolean, purpose: CallPurpose | null = null) => insertCall(id, merchant, "outbound", trigger, reason, countsTowardCap, purpose);
  /** Open calls younger than the call time limit (older open rows are abandoned tabs or dead runs). */
  const openSince = () => new Date(now().getTime() - cfg().maxCallMinutes * 60_000).toISOString();
  /** One live call per merchant; two at once overwrite each other's results. Background calls already skip busy merchants (schedules onCall). */
  // A call silent for IDLE_MS (no committed line since it started) lost its tab without /end: it no longer holds the merchant.
  const busyCheck = (merchantId: string, id: string) => {
    if (row(db, `SELECT 1 FROM calls c WHERE c.merchant_id = ? AND c.id != ? AND c.ended = 0 AND c.started_at >= ?
      AND coalesce((SELECT max(at) FROM call_lines WHERE call_id = c.id), c.started_at) >= ?`, merchantId, id, openSince(), new Date(now().getTime() - IDLE_MS).toISOString()))
      throw new HttpErr(409, "merchant_busy", "Merchant đang trong một cuộc gọi khác, thử lại sau ít phút");
  };

  return {
    get, busyCheck,
    /** scenario: a demo situation picked on the portal (Gọi trực tiếp); the call opens as an Ops-noted call with that trigger instead of the plan. */
    startOutbound(id: string, merchantId: string, scenario?: CallScenario): StoredCall {
      return tx(() => {
        const existing = get(id);
        if (existing) {
          if (existing.merchantId !== merchantId || existing.direction !== "outbound") throw new HttpErr(409, "call_mismatch");
          if (existing.ended) throw new HttpErr(409, "call_ended");
          if (existing.seq !== 0) throw new HttpErr(409, "stale_seq");
          return existing;
        }
        const merchant = profile.get(merchantId);
        if (!merchant) throw new HttpErr(404, "not_found");
        busyCheck(merchantId, id);
        if (scenario && (merchant.flags.doNotCall || merchant.flags.suspectedFraud || merchant.flags.holdout)) throw new HttpErr(409, "no_call_planned"); // the control group is never called
        const sc = scenario ? CALL_SCENARIOS[scenario] : undefined;
        if (sc) return dispatchSignal({ type: sc.trigger, merchantId }, { rule: () => insertOutbound(id, merchant, sc.trigger, sc.label, false, { source: "ops", trigger: sc.trigger, reason: sc.note }) });
        const plan = planTouch(merchant, now(), cfg()).touch;
        // "MoMo gọi ra" from the portal: the journey signal the rules pick (rule path; the Callbot then talks)
        if (plan?.channel === "ai_call") return dispatchSignal({ type: plan.trigger, merchantId }, { rule: () => insertOutbound(id, merchant, plan.trigger, plan.reason, plan.countsTowardCap, { source: "plan", trigger: plan.trigger, reason: plan.reason }) });
        // A portal call tests the outbound flow: no planned AI call → a routine check-in outside the 30-day cap. DNC / risk hold are never called.
        if (merchant.flags.doNotCall || merchant.flags.suspectedFraud) throw new HttpErr(409, "no_call_planned");
        const inc = merchant.openIncident; // an open incident holds the route until it closes (journey.ts): a manual call is about it too; once heard, the Callbot gives an update
        if (inc) { const reason = `Sự cố đang mở: ${inc.title}`; return dispatchSignal({ type: "incident", merchantId }, { rule: () => insertOutbound(id, merchant, "incident", reason, false, { source: "manual", trigger: "incident", reason, incidentId: inc.id }) }); }
        // just after an incident was resolved (a group-A merchant's recovery goes in-app first): a manual call is the post-incident check-in, never a routine one
        if (plan?.trigger === "recovery") return dispatchSignal({ type: "recovery", merchantId }, { rule: () => insertOutbound(id, merchant, "recovery", plan.reason, false, { source: "manual", trigger: "recovery", reason: plan.reason }) });
        return dispatchSignal({ type: "nurturing", merchantId }, { rule: () => insertOutbound(id, merchant, "nurturing", "Hỏi thăm định kỳ", false, { source: "manual", trigger: "nurturing", reason: "Hỏi thăm định kỳ" }) });
      });
    },
    insertOutbound,
    /** Background traffic: the inbound row exists from the first ring, so the live board shows it before the first turn commits. */
    insertInbound: (id: string, merchant: MerchantProfile) => insertCall(id, merchant, "inbound", "inbound", INBOUND_REASON, false, null),
    openSince,
    /** Live board: every open call, both directions. */
    active(): LiveCall[] {
      const t = now().getTime();
      const open = rows<Omit<LiveCall, "group" | "lastLine" | "state">>(db, `SELECT c.id, c.merchant_id AS merchantId, m.store_name AS storeName, c.direction, c."trigger", c.reason, c.started_at AS startedAt, c.seq AS turns
        FROM calls c JOIN merchants m ON m.id = c.merchant_id WHERE c.ended = 0 AND c.started_at >= ? ORDER BY c.started_at DESC, c.id`, openSince());
      if (!open.length) return [];
      const j = JSON.stringify(open.map(c => c.id)), tails = new Map<string, { role: "agent" | "merchant"; text: string; at: string | null }[]>();
      for (const { cid, ...l } of rows<{ cid: string; role: "agent" | "merchant"; text: string; at: string | null }>(db, `SELECT cid, role, text, at FROM (SELECT call_id AS cid, idx, role, text, at,
        row_number() OVER (PARTITION BY call_id ORDER BY idx DESC) AS rn FROM call_lines WHERE call_id ${IN}) WHERE rn <= 12 ORDER BY cid, idx DESC`, j)) tails.set(cid, [...tails.get(cid) ?? [], l]);
      const groups = new Map(profile.many(open.map(c => c.merchantId)).map(p => [p.id, p.segment?.group ?? null]));
      return open.map(c => {
        const lines = tails.get(c.id) ?? [];
        const last = lines[0], spoken = lines.findIndex(l => l.role !== "agent" || l.at !== last?.at); // the newest turn's agent lines
        const since = last?.at ? t - Date.parse(last.at) : Infinity, speak = speakMs(lines.slice(0, spoken < 0 ? lines.length : spoken).reduce((n, l) => n + l.text.length, 0));
        const state = last?.role !== "agent" ? "processing" : since < speak ? "agent" : since < speak + ANSWER_MS ? "merchant" : "processing";
        return { ...c, group: groups.get(c.merchantId) ?? null, lastLine: last ? { role: last.role, text: last.text } : null, state };
      });
    },
    /** One call or several (one statement). */
    closeIncomplete(ids: string | string[], summary: string) {
      const at = now().toISOString();
      run(db, `UPDATE calls SET ended = 1, ended_at = coalesce(ended_at, ?), summary = coalesce(summary, ?) WHERE id ${IN} AND finished_at IS NULL`, at, summary, JSON.stringify([ids].flat()));
    },
    view(id: string): CallView | undefined {
      const rc = read(id); if (!rc) return undefined;
      const { c: r, lines, call: c } = rc;
      // closeIncomplete writes its note as the summary; an Enrich that has not landed a minute after the last turn is not coming
      const closed = !c.finished && (c.ended ? r.summary !== null || (r.ended_at ?? "") <= new Date(now().getTime() - ENRICH_WAIT_MS).toISOString() : c.startedAt < openSince());
      return { seq: c.seq, ended: c.ended, closed, transcript: lines, finished: c.finished, merchantId: c.merchantId, direction: c.direction, trigger: c.trigger, reason: c.reason, startedAt: c.startedAt, actions: c.actions, enrich: c.finished?.enrich, ...(c.ring ? { ring: c.ring } : {}),
        quality: r.quality ? JSON.parse(r.quality) as CallQuality : null, review: r.review ? JSON.parse(r.review) as CallReview : null, judge: r.judge ? JSON.parse(r.judge) as CallJudge : null };
    },
    // an open call older than the call time limit was cut off (restart, closed tab): it shows as ended, never "Đang gọi" forever
    list: (o: { merchantId?: string; limit?: number }): CallSummary[] => rows<Omit<CallSummary, "ended" | "needsHuman" | "reviewed"> & { ended: number; needsHuman: number; reviewed: number }>(db,
      `SELECT id, merchant_id AS merchantId, direction, "trigger", reason, started_at AS startedAt, ended_at AS endedAt, (ended = 1 OR started_at < ?1) AS ended,
         CASE WHEN ended = 0 AND started_at < ?1 THEN coalesce(summary, ?2) ELSE summary END AS summary, sentiment, satisfaction, needs_human AS needsHuman, source,
         ${EFFECTIVE("outcome")} AS outcome, ${EFFECTIVE("rating")} AS rating, json_extract(quality, '$.insight') AS insight, review IS NOT NULL AS reviewed,
         coalesce(json_extract(judge, '$.overall'), json_extract(quality, '$.rating')) AS aiRating, json_extract(review, '$.rating') AS humanRating FROM calls
       ${o.merchantId ? "WHERE merchant_id = ?4" : ""} ORDER BY started_at DESC, id LIMIT ?3`, openSince(), CUT_OFF, Math.min(o.limit ?? 50, 500), ...(o.merchantId ? [o.merchantId] : []))
      .map(r => ({ ...r, ended: !!r.ended, needsHuman: !!r.needsHuman, reviewed: !!r.reviewed })),

    /** Seq check + device/DNC patch + audit + call row + lines + actions commit together. Throws HttpErr (409 stale_seq/call_ended/call_mismatch, 404). */
    commitTurn(id: string, b: TurnInput): { seq: number } {
      return tx(() => {
        // every read the turn needs, in one statement (inside the write lock, so the DNC re-check and counts stay current)
        const r = row<{ merchant_id: string | null; direction: StoredCall["direction"]; seq: number; ended: number; known: number; last4: string | null; dnc: number; vf: number | null; nLines: number; nActions: number; renews: string;
          ucode: UrgencyCode | null }>(db,
          `SELECT c.merchant_id, c.direction, c.seq, c.ended, json_extract(c.purpose, '$.urgent.code') AS ucode, EXISTS(SELECT 1 FROM merchants WHERE id = ?2) AS known, (SELECT id_last4 FROM merchants WHERE id = ?2) AS last4, EXISTS(SELECT 1 FROM merchant_flags WHERE merchant_id = ?2 AND flag = 'do_not_call') AS dnc, (SELECT verify_fails FROM merchants WHERE id = ?2) AS vf,
             (SELECT count(*) FROM call_lines WHERE call_id = ?1) AS nLines, (SELECT count(*) FROM call_actions WHERE call_id = ?1) AS nActions,
             (SELECT json_group_array(result) FROM call_actions WHERE call_id = ?1 AND tool = 'renew_sim') AS renews
           FROM (SELECT 1) LEFT JOIN calls c ON c.id = ?1`, id, b.merchantId)!;
        const c = r.merchant_id === null ? undefined : r, audits: AuditInput[] = [];
        if (c && (c.merchant_id !== b.merchantId || c.direction !== b.direction)) throw new HttpErr(409, "call_mismatch");
        if (c?.ended) throw new HttpErr(409, "call_ended");
        if ((c?.seq ?? 0) !== b.expectedSeq) throw new HttpErr(409, "stale_seq");
        if (!r.known) throw new HttpErr(404, "not_found");
        if (!c && b.direction === "outbound") throw new HttpErr(409, "no_call_planned");
        if (!c) busyCheck(b.merchantId, id); // a portal inbound call starts with its first turn
        const seq = b.expectedSeq + 1, at = now().toISOString();
        // a reset never brings back a speaker whose SIM has expired (only a renewal does)
        if (b.patch.deviceReset && resetDevice(db, b.merchantId, at))
          audits.push({ actor: "agent", entity: "merchant", entityId: b.merchantId, action: "device_reset", before: "Mất kết nối", after: "Đã kết nối", reason: "Khởi động lại loa từ xa trong cuộc gọi" });
        // re-check inside the tx: the ai-service read the flag before its LLM await (/dnc shows the agent's reason)
        if (b.patch.doNotCall && !r.dnc) audits.push(setDnc(b.merchantId, "agent", `Cuộc gọi AI: ${clean(b.patch.doNotCall.reason, r.last4 ?? undefined)}`)); // model text: no phone / CCCD on the Không gọi tab
        if (!c) run(db, `INSERT INTO calls(id, merchant_id, direction, "trigger", reason, started_at, seq, ended, ended_at, agent_state, source) VALUES(?,?,?,?,?,?,?,?,?,?, 'live')`,
          id, b.merchantId, b.direction, b.trigger, b.reason, b.startedAt, seq, b.ended ? 1 : 0, b.ended ? at : null, JSON.stringify(b.agentState));
        else run(db, "UPDATE calls SET seq = ?, ended = ?, ended_at = ?, agent_state = ? WHERE id = ?", seq, b.ended ? 1 : 0, b.ended ? at : null, JSON.stringify(b.agentState), id);
        if (b.lines.length) run(db, "INSERT INTO call_lines(call_id, idx, role, text, at) SELECT ?, ? + key, json_extract(value, '$[0]'), json_extract(value, '$[1]'), ? FROM json_each(?)",
          id, r.nLines, at, JSON.stringify(b.lines.map(l => [l.role, maskSecrets(l.text)]))); // no OTP or account number is ever stored
        const commits = new Map<number, object>(); // action index → what the commit decided
        let renewed = (JSON.parse(r.renews) as (string | null)[]).some(renewedResult);
        for (const w of b.patch.writes ?? []) {
          if (w.kind === "sim_renewal") {
            if (renewed) throw new HttpErr(409, "already_renewed"); // one charge per call, whatever the ai-service state says
            renewed = true;
            // the renewed SIM reconnects in this commit (mock delay 0); the AI may promise "khoảng 1 phút", never more
            const d = renewSim(db, b.merchantId, now(), w.months);
            if (!d) throw new HttpErr(409, "no_sim");
            const { expiresAt } = d;
            commits.set(w.action, { expiresAt, newExpiry: vnDate(expiresAt), reconnectMinutes: 1 });
            audits.push({ actor: "agent", entity: "merchant", entityId: b.merchantId, action: "sim_renewed", before: d.before, after: expiresAt, reason: `Gia hạn SIM ${w.months} tháng, ${w.price.toLocaleString("vi-VN")}đ trừ ví MoMo` });
          } else if (w.kind === "inapp_link") {
            run(db, `INSERT INTO touchpoints(merchant_id, at, channel, "trigger", outcome, summary) VALUES(?,?, 'in_app', 'self_service_link', 'sent', ?)`, b.merchantId, at, `AI gửi link tự xử lý trong cuộc gọi: ${w.screen}`);
            audits.push({ actor: "agent", entity: "merchant", entityId: b.merchantId, action: "inapp_sent", after: w.screen, reason: "Gửi link tự xử lý trong cuộc gọi" });
          } else {
            // an unfinished (open or taken) ticket for the same merchant, team and reason is linked, and gets this call's details appended
            const { ticket, existing } = handoffs.addOrLink({ merchantId: b.merchantId, callId: id, to: w.to, reason: w.reason, summary: w.summary, priority: w.priority, dossier: w.dossier, ...(r.ucode && { signals: [r.ucode] }),
              ...(w.to === "TELESALE" && w.reason === HKD_TICKET.reason && { slaMinutes: HKD_TICKET.slaMinutes }) }); // HKD: the agent promised 3–7 days
            commits.set(w.action, existing ? { ticketId: ticket.id, existing: true } : { ticketId: ticket.id });
            if (!existing) audits.push({ actor: "agent", entity: "handoff", entityId: String(ticket.id), action: "ticket_created", after: w.to, reason: w.reason });
          }
        }
        if (b.actions.length) run(db, "INSERT INTO call_actions(call_id, idx, tool, input, result) SELECT ?, ? + key, json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]') FROM json_each(?)",
          id, r.nActions, JSON.stringify(b.actions.map((a, k) => { const c = commits.get(k); return [a.tool, js(maskSecretsDeep(a.input)), js(c ? withCommit(a.result, c) : a.result)]; })));
        // wrong owner-check digits add up across calls; 3 in a row lock the check for VERIFY_LOCK.minutes, a right answer resets the count
        const checks = b.actions.filter(a => a.tool === "verify_caller").map(a => /"verified":\s*true/.test(typeof a.result === "string" ? a.result : JSON.stringify(a.result ?? null)));
        // a lock another call set meanwhile stands (this call's checks raced it); a right answer clears the count and any old lock
        const lockedNow = checks.length && row<{ u: string | null }>(db, "SELECT verify_locked_until AS u FROM merchants WHERE id = ?", b.merchantId)?.u, nowIso = now().toISOString();
        if (checks.length && !(lockedNow && lockedNow > nowIso)) {
          let fails = r.vf ?? 0, lockedUntil: string | null = null;
          for (const okCheck of checks) { fails = okCheck ? 0 : fails + 1; if (fails >= VERIFY_LOCK.fails) { fails = 0; lockedUntil = new Date(now().getTime() + VERIFY_LOCK.minutes * 60_000).toISOString(); } }
          run(db, "UPDATE merchants SET verify_fails = ?, verify_locked_until = CASE WHEN ? IS NOT NULL THEN ? WHEN ? THEN NULL ELSE verify_locked_until END WHERE id = ?", fails, lockedUntil, lockedUntil, checks.at(-1) ? 1 : 0, b.merchantId);
          if (lockedUntil) audits.push({ actor: "agent", entity: "merchant", entityId: b.merchantId, action: "verify_locked", after: lockedUntil, reason: `Đọc sai 4 số cuối căn cước ${VERIFY_LOCK.fails} lần: tạm khoá xác minh qua điện thoại ${VERIFY_LOCK.minutes} phút` });
        }
        audit.addMany(audits);
        if (b.handoff) handoffs.addOrLink({ ...b.handoff, merchantId: b.merchantId, callId: id, summary: b.handoff.summary || b.handoff.reason, ...(r.ucode && { signals: [r.ucode] }) }); // a repeat "xin gặp người" joins the open ticket; queued in the turn its "đã ghi nhận" is said, also when the call goes on
        return { seq };
      });
    },

    /** One tx: assemble the profile → applyEnrich → diff into rows (care events, touchpoint, DNC + audits, handoff, Enrich columns). Idempotent. undefined = unknown call. */
    /** `onRegroup`: the after-call compare when something that matters changed (Điều phối, call_regrouped); the stored result never carries it. */
    finish(id: string, f: FinishInput, onRegroup?: (g: CallRegroup) => void): CallFinished | undefined {
      const rc = read(id); if (!rc) return undefined;
      const c = rc.call;
      if (c.finished) return c.finished;
      return tx(() => {
        if (c.trigger === "scheduled" && row(db, "SELECT 1 FROM schedules WHERE call_id = ? AND status = 'failed'", id)) return undefined;
        const m = profile.get(c.merchantId); if (!m) throw new Error("merchant vanished");
        const e = redactEnrich(f.enrich, m.idLast4), h = (c.agentState.handoff as Handoff | undefined) ?? f.handoff, rules = cfg(); // Enrich read the raw transcript: its text can repeat the CCCD digits or a phone
        const call: CallRecord = { id, direction: c.direction, startedAt: c.startedAt, trigger: c.trigger, reason: c.reason, transcript: c.transcript, actions: c.actions, handedOff: h };
        // random background traffic is logged but never moves master data or labels; a planned touch run by the traffic queue (still noCharge) measures
        const background = randomTraffic((c.agentState.guards as { noCharge?: boolean } | undefined)?.noCharge, c);
        const after = applyEnrich(m, call, e, now(), rules, !background);
        // the docx "mỗi lần chạm là một lần đo": the outcome lands in master_data in this tx, so the next read re-scores from it
        if (after.master && JSON.stringify(after.master) !== JSON.stringify(m.master)) run(db, "UPDATE merchants SET master_data = ? WHERE id = ?", JSON.stringify(after.master), m.id);
        const finished: CallFinished = { enrich: e, groupBefore: m.segment!.group, groupAfter: after.segment!.group };
        const ev = (kind: string, n: number) => Array.from({ length: Math.max(0, n) }, () => kind);
        const kinds = [...ev("self_success", after.selfServe.success180 - m.selfServe.success180), ...ev("guidance_failed", after.selfServe.fail180 - m.selfServe.fail180)];
        if (kinds.length) run(db, "INSERT INTO care_events(merchant_id, at, kind, source_call_id) SELECT ?, ?, value, ? FROM json_each(?)", m.id, c.startedAt, id, JSON.stringify(kinds));
        // the purpose decides (a scheduled call's own trigger is "scheduled"): an incident or recovery call never restarts the care cadence
        const proactive = c.direction === "outbound" && !NOT_COUNTED.includes(c.purpose?.trigger ?? c.trigger);
        // only a call that reserved a cap slot at start counts toward the 30-day cap (a portal check-in did not)
        const counted = proactive && rc.c.outbound_slot === 1;
        const startedProfile = c.agentState.profile as MerchantProfile | undefined;
        const incidentId = c.trigger === "incident" ? startedProfile?.openIncident?.id ?? m.openIncident?.id : c.purpose?.trigger === "incident" ? c.purpose.incidentId : undefined; // an Ops call about the incident counts for it too (a recovery call does not)
        const incident = incidentId && row(db, "SELECT 1 FROM incident_merchants WHERE incident_id = ? AND merchant_id = ?", incidentId, m.id) ? incidentId : null;
        const reached = c.transcript.some(line => line.role === "merchant");
        // the Callbot could not solve it, so a person takes over: Enrich says a person is needed but the call left no transfer and no ticket → one task with a dossier
        // a ticket this call filed, or linked to (an open one for the same team + reason carries no call id), already covers it
        const ticketed = () => c.actions.some(a => /"ticketId"/.test(typeof a.result === "string" ? a.result : JSON.stringify(a.result ?? null))) || !!row(db, "SELECT 1 FROM handoffs WHERE call_id = ?", id);
        const open = reached && !h && !f.enrichFailed && !background && !ticketed();
        // "resolved" = the call's quality outcome (selfResolved only says the merchant fixed it alone; an answered "tiền về chưa" is resolved too)
        const resolved = e.quality ? e.quality.outcome === "resolved" : e.selfResolved;
        // a money question left open always reaches CS thanh toán, whatever Enrich said about needing a person
        const unresolved = open && (e.needsHuman || (e.issue === "payment_status" && !resolved));
        // the bot reset the speaker or a test sound reached it in this call: fixed, unless the merchant then did not hear the test sound
        const fixedByAi = e.deviceConfirmation !== "test_sound_not_heard" && c.actions.some(a => (a.tool === "remote_reset_device" || a.tool === "play_test_sound")
          && /"(ok|delivered)":\s*true/.test(typeof a.result === "string" ? a.result : JSON.stringify(a.result ?? null)));
        // a speaker the merchant says is silent (or the test sound not heard) that the call did not fix → Sale/FO with a dossier (Tạp Hóa Minh Anh)
        const speakerDown = open && !resolved && !fixedByAi && (e.deviceConfirmation === "not_working" || e.deviceConfirmation === "test_sound_not_heard")
          && !(unresolved && UNRESOLVED_TEAM[e.issue] === "FO");
        const outcome = reached ? (h || unresolved || speakerDown ? "escalated" : "completed") : "no_answer";
        run(db, `INSERT INTO touchpoints(merchant_id, at, channel, "trigger", proactive, counts_toward_cap, outcome, sentiment, summary, call_id, incident_id) VALUES(?,?, 'ai_call', ?,?,?,?,?,?,?,?)`,
          m.id, c.startedAt, c.purpose?.trigger === "recovery" ? "recovery" : c.trigger, proactive ? 1 : 0, counted ? 1 : 0, outcome, reached && !f.enrichFailed ? e.sentiment : null, e.summary, id, incident); // a scheduled recovery call ("scheduled") ends the recovery window too (journey.ts reads it here)
        if (!reached && incident) retryIncidentCalls(db, now(), [id]); // picked up with no word: the incident is still untold, Điều phối plans the next call
        if (!reached && !background && c.direction === "outbound") handoffs.noAnswer([id]); // NO_ANSWER_TO_CS unanswered calls in a row → one CS ticket (only our calls count: the merchant's own silent dial is not "unreachable")
        const audits: AuditInput[] = [], at = now().toISOString();
        // the speaker confirmation and a shop closure (simulated background traffic writes neither)
        const said = background ? undefined : e.deviceConfirmation, saved = m.deviceConfirmation;
        const tested = saved?.value === "test_sound_heard" && saved.at >= c.startedAt; // a test sound played during this call: keep that system evidence
        if (said && !(tested && (said === "test_sound_heard" || said === "still_works"))) {
          const value = said === "test_sound_heard" ? "still_works" : said, source = confirmationSource(value, at); // "heard" with no test sound played = the merchant's word only
          run(db, "UPDATE merchants SET device_confirmation = ? WHERE id = ?", JSON.stringify({ value, at, source }), m.id);
          audits.push({ actor: "agent", entity: "merchant", entityId: m.id, action: "device_confirmed", after: value, reason: source });
        }
        if (e.shopClosed && !background) {
          const sc = shopClosedFrom(e.shopClosed, now());
          run(db, "UPDATE merchants SET shop_closed = ? WHERE id = ?", JSON.stringify(sc), m.id);
          audits.push({ actor: "agent", entity: "merchant", entityId: m.id, action: "shop_closed", after: sc.until, reason: `Quán tạm nghỉ đến ${vnTime(sc.until).slice(6)}: ${sc.reason}` });
        }
        if (after.flags.doNotCall && !m.flags.doNotCall) audits.push(setDnc(m.id, "agent", "Merchant yêu cầu không gọi nữa (qua cuộc gọi AI)"));
        if (finished.groupBefore !== finished.groupAfter) // group change history
          audits.push({ actor: "agent", entity: "merchant", entityId: m.id, action: "group_auto", before: finished.groupBefore, after: finished.groupAfter, reason: `Sau cuộc gọi: ${e.summary}` });
        // the queue gets the Enrich summary, not the raw utterance
        const tried = [...new Set([e.actionTaken, ...c.actions.map(x => TOOL_DONE[x.tool]).filter((t): t is string => !!t)].filter(Boolean))].slice(0, 10).map(x => x.slice(0, 200));
        // a ticket filed for an urgent call carries the signal the call was for (a money ticket is S2 in handoffs.add)
        const signals: UrgencyCode[] = c.purpose?.urgent ? [c.purpose.urgent.code] : [];
        const ticket = (to: Handoff["to"], reason: string, issue: string, whyFailed: string) => {
          const { ticket: t, existing } = handoffs.addOrLink({ merchantId: m.id, callId: id, to, reason, summary: e.summary || c.reason, group: after.segment!.group, signals,
            dossier: { issue: issue.slice(0, 300), tried, whyFailed, nextStep: to === "FO" ? "Ghé quán kiểm tra và xử lý tại chỗ" : "Gọi lại merchant, xử lý tiếp theo hồ sơ" } });
          if (!existing) audits.push({ actor: "agent", entity: "handoff", entityId: String(t.id), action: "ticket_created", after: to, reason });
        };
        if (unresolved) ticket(UNRESOLVED_TEAM[e.issue], UNRESOLVED_REASON, e.summary || c.reason, e.needsHuman ? "Merchant cần người hỗ trợ, AI chưa xử lý xong trong cuộc gọi" : "Câu hỏi về tiền chưa được giải quyết xong trong cuộc gọi");
        if (speakerDown) ticket("FO", SPEAKER_DOWN_REASON, `${SPEAKER_DOWN_REASON}${e.summary ? `: ${e.summary}` : ""}`, "AI chưa khắc phục được loa qua điện thoại");
        if (h) {
          const summary = (!f.enrichFailed && e.summary) || h.summary || h.reason;
          if (!handoffs.updateCallSummary(id, h.to, summary)) handoffs.addOrLink({ ...h, merchantId: m.id, callId: id, summary, group: after.segment!.group, signals });
        }
        const more = e.deviceConfirmation || e.shopClosed ? JSON.stringify({ deviceConfirmation: e.deviceConfirmation ?? null, shopClosed: e.shopClosed ?? null }) : null;
        run(db, `UPDATE calls SET ended = 1, ended_at = coalesce(ended_at, ?), issue = ?, action_taken = ?, self_resolved = ?, self_service_outcome = ?, needs_human = ?, summary = ?, sentiment = ?, satisfaction = ?, dnc_requested = ?,
          group_before = ?, group_after = ?, finished_at = ?, enrich_more = ?, quality = ? WHERE id = ?`, now().toISOString(), e.issue, e.actionTaken, e.selfResolved ? 1 : 0, e.selfServiceOutcome ?? null, e.needsHuman ? 1 : 0, e.summary, e.sentiment, e.satisfaction1to5,
          e.doNotCallRequested ? 1 : 0, finished.groupBefore, finished.groupAfter, now().toISOString(), more, !f.enrichFailed && e.quality ? JSON.stringify({ ...e.quality, insight: clean(e.quality.insight, m.idLast4) }) : null, id);
        audit.addMany(audits);
        // Urgency (plan "Việc đã làm nối với tín hiệu nào"): tool-log facts withdraw the data rules (the data already changed in the turn); the two merchant-statement rows
        // (charged; churn reason handled) read Enrich. A failed or unanswered call withdraws nothing. Random background traffic is not scored.
        if (!background) {
          const ok = reached && !f.enrichFailed, about = (code: UrgencyCode) => c.purpose?.urgent?.code === code || m.urgency?.lead === code;
          const done = (tool: string, re: RegExp) => ok && c.actions.some(a => a.tool === tool && re.test(typeof a.result === "string" ? a.result : JSON.stringify(a.result ?? null)));
          const reset = done("remote_reset_device", /"ok":\s*true/), renewed = done("renew_sim", /"renewed":\s*true/);
          // shortcut: Enrich has no "đã cắm sạc" flag yet, so "charged" = a resolved speaker call about the battery; add the flag to Enrich when lane B's prompt can set it
          const charged = ok && resolved && e.issue === "soundbox" && (about("M2") || about("L3") || (c.purpose?.trigger ?? c.trigger) === "battery_low");
          const churnFixed = ok && about("M1") && (fixedByAi || renewed) && (resolved || e.deviceConfirmation === "test_sound_heard");
          const mutes: MutableCode[] = [...(charged ? ["M2", "L3"] as const : []), ...(churnFixed ? ["M1"] as const : [])];
          // before = the profile frozen at call start: a ticket the call filed in a turn (escalation rule) already counts in m.urgency
          const u = recompute?.(m.id, startedProfile?.urgency ?? m.urgency ?? null, { ref: { cause: "call", callId: id }, mutes, withdrawn: [...mutes, ...(reset ? ["L1"] as const : []), ...(renewed ? ["L2"] as const : [])],
            answeredUrgent: reached && !!c.purpose?.urgent });
          if (u) finished.urgency = u;
        }
        // Điều phối, signal call_regrouped: the rules just re-scored (applyEnrich above); compare before/after in code, no SQL, no model.
        // Only a reached, measured, unpinned call with Enrich ok; a compare error never fails the call write.
        if (!background && !f.enrichFailed && !m.groupOverride && c.transcript.some(l => l.role === "merchant")) {
          try { const g = callRegroup(m, after, now(), rules); if (g) dispatchSignal({ type: "call_regrouped", callId: id, regroup: g }, { agent: () => onRegroup?.(g) }); } catch (err) { console.error("regroup_compare_failed", id, err instanceof Error ? err.message : err); }
        }
        return finished;
      });
    },
    /** The orchestrator's after-call explanation (or the rule template). First write wins; only that one adds a "regroup_note" line to the merchant's change log. */
    saveRegroupNote(id: string, b: { note: string; by: "agent" | "system"; before: string; after: string }): { saved: boolean } | undefined {
      return tx(() => {
        const c = row<{ m: string; l: string }>(db, "SELECT c.merchant_id AS m, mm.id_last4 AS l FROM calls c JOIN merchants mm ON mm.id = c.merchant_id WHERE c.id = ?", id);
        if (!c) return undefined;
        const note = clean(b.note, c.l);
        const r = run(db, "UPDATE calls SET regroup_note = ? WHERE id = ? AND ended = 1 AND regroup_note IS NULL", note, id);
        if (r.changes !== 1) return { saved: false };
        audit.add({ actor: b.by === "agent" ? "AI điều phối" : "Hệ thống", entity: "merchant", entityId: c.m, action: "regroup_note", before: b.before, after: b.after, reason: note });
        return { saved: true };
      });
    },
  };
}
export type CallsRepo = ReturnType<typeof callsRepo>;
