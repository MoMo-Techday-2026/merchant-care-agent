import { applyEnrich, planTouch, type CallFinished, type CallRecord, type CallSummary, type CallView, type EnrichResult, type Group, type Handoff, type MerchantProfile, type RuleConfig, type Sentiment, type ToolAction } from "@mca/shared";
import { HttpErr, row, rows, run, type Ctx, type Param } from "./ctx.js";
import type { AuditRepo } from "./audit.js";
import type { HandoffsRepo } from "./handoffs.js";
import type { ProfileRepo } from "./profile.js";

/** What the ai-service sees through /internal/v1/calls/:id (agentState is opaque to data: the ai-service owns its shape). */
export interface StoredCall {
  merchantId: string; direction: "outbound" | "inbound"; trigger: string; reason: string; startedAt: string;
  seq: number; ended: boolean; agentState: Record<string, unknown>;
  transcript: CallRecord["transcript"]; actions: ToolAction[]; finished?: CallFinished;
}
export interface TurnInput {
  expectedSeq: number; merchantId: string; direction: "outbound" | "inbound"; trigger: string; reason: string; startedAt: string; agentState: Record<string, unknown>;
  lines: CallRecord["transcript"]; actions: ToolAction[]; ended: boolean; handoff?: Handoff; patch: { deviceReset?: true; doNotCall?: { reason: string } };
}
export interface FinishInput { enrich: EnrichResult; enrichFailed: boolean; handoff?: Handoff }

interface CRow { merchant_id: string; direction: StoredCall["direction"]; trigger: string; reason: string; started_at: string; seq: number; ended: number; agent_state: string; issue: EnrichResult["issue"] | null;
  action_taken: string | null; self_resolved: number | null; self_service_outcome: EnrichResult["selfServiceOutcome"] | null; needs_human: number | null; summary: string | null; sentiment: Sentiment | null; satisfaction: number | null; dnc_requested: number | null;
  group_before: Group | null; group_after: Group | null }
const js = (v: unknown): Param => (v === undefined ? null : JSON.stringify(v));
const NOT_COUNTED = ["incident", "recovery"];

export function callsRepo({ db, now, tx }: Ctx, profile: ProfileRepo, handoffs: HandoffsRepo, audit: AuditRepo, cfg: () => RuleConfig) {
  function get(id: string): StoredCall | undefined {
    const c = row<CRow>(db, "SELECT * FROM calls WHERE id = ?", id); if (!c) return undefined;
    const finished: CallFinished | undefined = c.group_before && c.group_after && c.issue ? { groupBefore: c.group_before, groupAfter: c.group_after,
      enrich: { issue: c.issue, actionTaken: c.action_taken ?? "", selfResolved: !!c.self_resolved, ...(c.self_service_outcome ? { selfServiceOutcome: c.self_service_outcome } : {}), needsHuman: !!c.needs_human, summary: c.summary ?? "", sentiment: c.sentiment ?? "neutral", satisfaction1to5: c.satisfaction, doNotCallRequested: !!c.dnc_requested } } : undefined;
    return { merchantId: c.merchant_id, direction: c.direction, trigger: c.trigger, reason: c.reason, startedAt: c.started_at, seq: c.seq, ended: !!c.ended, agentState: JSON.parse(c.agent_state),
      transcript: rows<{ role: "agent" | "merchant"; text: string }>(db, "SELECT role, text FROM call_lines WHERE call_id = ? ORDER BY idx", id),
      actions: rows<{ tool: string; input: string | null; result: string | null }>(db, "SELECT tool, input, result FROM call_actions WHERE call_id = ? ORDER BY idx", id)
        .map(a => ({ tool: a.tool, input: a.input === null ? undefined : JSON.parse(a.input), result: a.result === null ? undefined : JSON.parse(a.result) })),
      ...(finished ? { finished } : {}) };
  }
  const setDnc = (merchantId: string, actor: string, reason: string) => {
    run(db, "INSERT OR IGNORE INTO merchant_flags(merchant_id, flag, set_at, reason) VALUES(?, 'do_not_call', ?, ?)", merchantId, now().toISOString(), reason);
    audit.add({ actor, entity: "merchant", entityId: merchantId, action: "dnc_on", before: "false", after: "true", reason });
  };
  const hasDnc = (id: string) => !!row(db, "SELECT 1 FROM merchant_flags WHERE merchant_id = ? AND flag = 'do_not_call'", id);

  /** Caller holds the tx and has checked the guardrails. Agent state frozen here (R20b/R31). */
  function insertOutbound(id: string, merchant: MerchantProfile, trigger: string, reason: string, countsTowardCap: boolean): StoredCall {
    const rules = cfg(), startedAt = now().toISOString();
    const agentState = { profile: { ...merchant, transactions: merchant.transactions.slice(-50) },
      rules, now: startedAt, llmMessages: [], verified: false, verifyFails: 0, misunderstandCount: 0 };
    run(db, `INSERT INTO calls(id,merchant_id,direction,"trigger",reason,started_at,agent_state,outbound_slot)
      VALUES(?,?,'outbound',?,?,?,?,?)`, id, merchant.id, trigger, reason, startedAt, JSON.stringify(agentState), Number(countsTowardCap));
    return get(id)!;
  }

  return {
    get,
    startOutbound(id: string, merchantId: string): StoredCall {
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
        const plan = planTouch(merchant, now(), cfg()).touch;
        if (plan?.channel !== "ai_call") throw new HttpErr(409, "no_call_planned");
        return insertOutbound(id, merchant, plan.trigger, plan.reason, plan.countsTowardCap);
      });
    },
    insertOutbound,
    closeIncomplete(id: string, summary: string) {
      const at = now().toISOString();
      run(db, "UPDATE calls SET ended = 1, ended_at = coalesce(ended_at, ?), summary = coalesce(summary, ?) WHERE id = ? AND finished_at IS NULL", at, summary, id);
    },
    view(id: string): CallView | undefined {
      const c = get(id); if (!c) return undefined;
      return { seq: c.seq, ended: c.ended, transcript: c.transcript, finished: c.finished, merchantId: c.merchantId, direction: c.direction, trigger: c.trigger, reason: c.reason, startedAt: c.startedAt, actions: c.actions, enrich: c.finished?.enrich };
    },
    list: (o: { merchantId?: string; limit?: number }): CallSummary[] => rows<Omit<CallSummary, "ended" | "needsHuman"> & { ended: number; needsHuman: number }>(db,
      `SELECT id, merchant_id AS merchantId, direction, "trigger", reason, started_at AS startedAt, ended_at AS endedAt, ended, summary, sentiment, satisfaction, needs_human AS needsHuman, source FROM calls
       ${o.merchantId ? "WHERE merchant_id = ?" : ""} ORDER BY started_at DESC, id LIMIT ?`, ...(o.merchantId ? [o.merchantId] : []), Math.min(o.limit ?? 50, 100))
      .map(r => ({ ...r, ended: !!r.ended, needsHuman: !!r.needsHuman })),

    /** R34: seq check + device/DNC patch + audit + call row + lines + actions commit together. Throws HttpErr (409 stale_seq/call_ended/call_mismatch, 404). */
    commitTurn(id: string, b: TurnInput): { seq: number } {
      return tx(() => {
        const c = row<{ merchant_id: string; direction: StoredCall["direction"]; seq: number; ended: number }>(db,
          "SELECT merchant_id, direction, seq, ended FROM calls WHERE id = ?", id);
        if (c && (c.merchant_id !== b.merchantId || c.direction !== b.direction)) throw new HttpErr(409, "call_mismatch");
        if (c?.ended) throw new HttpErr(409, "call_ended");
        if ((c?.seq ?? 0) !== b.expectedSeq) throw new HttpErr(409, "stale_seq");
        if (!row(db, "SELECT 1 FROM merchants WHERE id = ?", b.merchantId)) throw new HttpErr(404, "not_found");
        if (!c && b.direction === "outbound") throw new HttpErr(409, "no_call_planned");
        if (b.patch.deviceReset) run(db, "UPDATE devices SET online = 1, offline_since = NULL WHERE merchant_id = ?", b.merchantId);
        // re-check inside the tx: the ai-service read the flag before its LLM await (FR-19: /dnc shows the agent's reason)
        if (b.patch.doNotCall && !hasDnc(b.merchantId)) setDnc(b.merchantId, "agent", `Agent: ${b.patch.doNotCall.reason}`);
        const seq = b.expectedSeq + 1, at = now().toISOString();
        if (!c) run(db, `INSERT INTO calls(id, merchant_id, direction, "trigger", reason, started_at, seq, ended, ended_at, agent_state, source) VALUES(?,?,?,?,?,?,?,?,?,?, 'live')`,
          id, b.merchantId, b.direction, b.trigger, b.reason, b.startedAt, seq, b.ended ? 1 : 0, b.ended ? at : null, JSON.stringify(b.agentState));
        else run(db, "UPDATE calls SET seq = ?, ended = ?, ended_at = ?, agent_state = ? WHERE id = ?", seq, b.ended ? 1 : 0, b.ended ? at : null, JSON.stringify(b.agentState), id);
        const n = (t: string) => row<{ n: number }>(db, `SELECT count(*) AS n FROM ${t} WHERE call_id = ?`, id)!.n;
        let i = n("call_lines"); for (const l of b.lines) run(db, "INSERT INTO call_lines(call_id, idx, role, text, at) VALUES(?,?,?,?,?)", id, i++, l.role, l.text, at);
        i = n("call_actions"); for (const a of b.actions) run(db, "INSERT INTO call_actions(call_id, idx, tool, input, result) VALUES(?,?,?,?,?)", id, i++, a.tool, js(a.input), js(a.result));
        if (b.ended && b.handoff) handoffs.add({ ...b.handoff, merchantId: b.merchantId, callId: id,
          summary: b.handoff.summary || b.handoff.reason });
        return { seq };
      });
    },

    /** One tx: assemble the profile → applyEnrich → diff into rows (care events, touchpoint, DNC + audits, handoff, Enrich columns). Idempotent. undefined = unknown call. */
    finish(id: string, f: FinishInput): CallFinished | undefined {
      const c = get(id); if (!c) return undefined;
      if (c.finished) return c.finished;
      return tx(() => {
        if (c.trigger === "scheduled" && row(db, "SELECT 1 FROM schedules WHERE call_id = ? AND status = 'failed'", id)) return undefined;
        const e = f.enrich, h = (c.agentState.handoff as Handoff | undefined) ?? f.handoff, rules = cfg();
        const m = profile.get(c.merchantId); if (!m) throw new Error("merchant vanished");
        const call: CallRecord = { id, direction: c.direction, startedAt: c.startedAt, trigger: c.trigger, reason: c.reason, transcript: c.transcript, actions: c.actions, handedOff: h };
        const after = applyEnrich(m, call, e, now(), rules);
        const finished: CallFinished = { enrich: e, groupBefore: m.segment!.group, groupAfter: after.segment!.group };
        const ev = (kind: string, n: number) => { for (let k = 0; k < n; k++) run(db, "INSERT INTO care_events(merchant_id, at, kind, source_call_id) VALUES(?,?,?,?)", m.id, c.startedAt, kind, id); };
        ev("self_success", after.selfServe.success180 - m.selfServe.success180); ev("guidance_failed", after.selfServe.fail180 - m.selfServe.fail180);
        const proactive = c.direction === "outbound" && !NOT_COUNTED.includes(c.trigger);
        const startedProfile = c.agentState.profile as MerchantProfile | undefined;
        const incidentId = c.trigger === "incident" ? startedProfile?.openIncident?.id ?? m.openIncident?.id : undefined;
        const incident = incidentId && row(db, "SELECT 1 FROM incident_merchants WHERE incident_id = ? AND merchant_id = ?", incidentId, m.id) ? incidentId : null;
        const reached = c.transcript.some(line => line.role === "merchant");
        const outcome = reached ? (h ? "escalated" : "completed") : "no_answer";
        run(db, `INSERT INTO touchpoints(merchant_id, at, channel, "trigger", proactive, counts_toward_cap, outcome, sentiment, summary, call_id, incident_id) VALUES(?,?, 'ai_call', ?,?,?,?,?,?,?,?)`,
          m.id, c.startedAt, c.trigger, proactive ? 1 : 0, proactive ? 1 : 0, outcome, reached && !f.enrichFailed ? e.sentiment : null, e.summary, id, incident);
        if (after.flags.doNotCall && !m.flags.doNotCall) setDnc(m.id, "agent", "Enrich: merchant yêu cầu không gọi");
        if (finished.groupBefore !== finished.groupAfter) // FR-05: group change history
          audit.add({ actor: "agent", entity: "merchant", entityId: m.id, action: "group_auto", before: finished.groupBefore, after: finished.groupAfter, reason: `Sau cuộc gọi: ${e.summary}` });
        // US-08 / CR-B#8: the queue gets the Enrich summary, not the raw utterance
        if (h) {
          const summary = (!f.enrichFailed && e.summary) || h.summary || h.reason;
          if (!handoffs.updateCallSummary(id, summary)) handoffs.add({ ...h, merchantId: m.id, callId: id, summary });
        }
        run(db, `UPDATE calls SET ended = 1, ended_at = coalesce(ended_at, ?), issue = ?, action_taken = ?, self_resolved = ?, self_service_outcome = ?, needs_human = ?, summary = ?, sentiment = ?, satisfaction = ?, dnc_requested = ?,
          group_before = ?, group_after = ?, finished_at = ? WHERE id = ?`, now().toISOString(), e.issue, e.actionTaken, e.selfResolved ? 1 : 0, e.selfServiceOutcome ?? null, e.needsHuman ? 1 : 0, e.summary, e.sentiment, e.satisfaction1to5,
          e.doNotCallRequested ? 1 : 0, finished.groupBefore, finished.groupAfter, now().toISOString(), id);
        return finished;
      });
    },
  };
}
export type CallsRepo = ReturnType<typeof callsRepo>;
