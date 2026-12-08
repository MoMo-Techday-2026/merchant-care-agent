import { HANDOFF_RESULT_LABEL, isMoneyTicket, NO_ANSWER_TO_CS, slaFor, URGENCY_CONFIG, vnTime, type TicketInsight, type Dossier, type HandoffResult, type DossierInput, type Group, type HandoffPriority, type HandoffRow, type HandoffTeam,
  type MerchantProfile, type MutableCode, type RuleConfig, type UrgencyChange, type UrgencyCode } from "@mca/shared";
import type { Recompute } from "./urgency.js";
import { renewSim, resetDevice } from "./calls.js";
import { row, rows, run, type Ctx } from "./ctx.js";
import type { AuditRepo } from "./audit.js";
import type { InsightRepo } from "./insight.js";
import { clean } from "../pii.js";
import { ruleSignal } from "../signals.js";
import { TITLE } from "./timeline.js";

interface HRow { id: number; merchantId: string; storeName: string; address: string | null; callId: string | null; to: HandoffTeam; reason: string; summary: string; createdAt: string; slaDueAt: string; escalateTo: string;
  escalatedAt: string | null; takenAt: string | null; takenBy: string | null; doneAt: string | null; status: "open" | "taken" | "done"; priority: HandoffPriority; dossier: string | null; doneResult: HandoffResult | null; doneNote: string | null;
  urgencySignals: string | null; urgencyChange: string | null }
const SELECT = `SELECT h.id, h.merchant_id AS merchantId, m.store_name AS storeName, m.address, h.call_id AS callId, h.to_team AS "to", h.reason, h.summary, h.created_at AS createdAt, h.sla_due_at AS slaDueAt,
  h.escalate_to AS escalateTo, h.escalated_at AS escalatedAt, h.taken_at AS takenAt, h.taken_by AS takenBy, h.done_at AS doneAt, h.status, h.priority, h.dossier, h.done_result AS doneResult, h.done_note AS doneNote,
  h.urgency_signals AS urgencySignals, h.urgency_change AS urgencyChange FROM handoffs h JOIN merchants m ON m.id = h.merchant_id`;

/** The Hub prints the recipients right after it (the old text began with the ticket number, read as a count). */
export const FO_NEXT_STEP = "Đến quán hỗ trợ trực tiếp";
export const ESCALATED_NOTE = "Quá SLA chưa có người nhận, đã tự báo:";
type AddInput = { merchantId: string; callId?: string; incidentId?: string; to: HandoffTeam; reason: string; summary: string; slaMinutes?: number; priority?: HandoffPriority; dossier?: DossierInput;
  group?: Group | null; // group: the caller already read the profile (saves a profile read on a shared DB)
  signals?: UrgencyCode[] }; // the urgency signals this ticket is about (a money ticket is always S2): what a successful close withdraws
const SEGMENT = / \| Cuộc gọi \d{2}:\d{2} \d{2}\/\d{2}: /;

/** `recompute`: urgency.recompute, bound late (the urgency repo is built after this one). */
export function handoffsRepo({ db, now, tx }: Ctx, audit: AuditRepo, profilesOf: (merchantIds: string[]) => MerchantProfile[], cfg: () => RuleConfig, insight?: InsightRepo, ticketInsights?: (hs: { id: number }[]) => Map<number, TicketInsight>,
  recompute?: Recompute) {
  const groupsOf = (ids: string[]) => new Map(profilesOf(ids).map(p => [p.id, p.segment?.group ?? null]));
  const groupOf = (merchantId: string) => groupsOf([merchantId]).get(merchantId) ?? null;
  const last4Of = (merchantId: string) => row<{ l: string }>(db, "SELECT id_last4 AS l FROM merchants WHERE id = ?", merchantId)?.l;
  const toRows = (rs: HRow[], at: Date, known?: Map<string, Group | null>): HandoffRow[] => {
    if (!rs.length) return [];
    const groups = known ?? groupsOf([...new Set(rs.map(r => r.merchantId))]), c = cfg(), notes = new Map<number, HandoffRow["notifications"]>();
    for (const n of rows<{ hid: number; at: string; recipients: string; message: string }>(db, "SELECT handoff_id AS hid, at, recipients, message FROM handoff_notifications WHERE handoff_id IN (SELECT value FROM json_each(?)) ORDER BY id", JSON.stringify(rs.map(r => r.id))))
      notes.set(n.hid, [...notes.get(n.hid) ?? [], { at: n.at, recipients: JSON.parse(n.recipients) as string[], message: n.message }]);
    const insights = ticketInsights?.(rs) ?? new Map<number, TicketInsight>(); // insight trong hồ sơ ticket
    return rs.map(({ status, dossier, urgencySignals, urgencyChange, ...r }) =>
      // overdue = unfinished past its SLA (a claimed case still runs late; "done" never is)
      ({ ...r, group: groups.get(r.merchantId) ?? null, team: slaFor(r.to, c).team, overdue: status !== "done" && r.slaDueAt < at.toISOString(), notifications: notes.get(r.id) ?? [], dossier: dossier ? JSON.parse(dossier) as Dossier : null, insight: insights.get(r.id) ?? null,
        urgencySignals: urgencySignals ? JSON.parse(urgencySignals) as UrgencyCode[] : [], urgencyChange: urgencyChange ? JSON.parse(urgencyChange) as UrgencyChange : null }));
  };
  const get = (id: number) => toRows(rows<HRow>(db, `${SELECT} WHERE h.id = ?`, id), now())[0];

  /** An open case past `sla_due_at` and never escalated: log one notification to [team, escalateTo] and stamp `escalated_at`, once. */
  function escalateOverdue(at: Date): void {
    tx(() => {
      for (const r of rows<{ id: number; to: HandoffTeam; escalateTo: string }>(db, "SELECT id, to_team AS \"to\", escalate_to AS escalateTo FROM handoffs WHERE status = 'open' AND escalated_at IS NULL AND sla_due_at < ?", at.toISOString())) {
        run(db, "UPDATE handoffs SET escalated_at = ? WHERE id = ?", at.toISOString(), r.id);
        run(db, "INSERT INTO handoff_notifications(handoff_id, at, recipients, message) VALUES(?,?,?,?)", r.id, at.toISOString(), JSON.stringify([slaFor(r.to, cfg()).team, r.escalateTo]), ESCALATED_NOTE);
      }
    });
  }
  const repo = {
    get,
    /** The call's transfer: its newest handoff to that team (tickets the agent filed during the call commit before it and keep their own summary); a ticket this call was linked into gets its own segment replaced. */
    updateCallSummary(callId: string, to: HandoffTeam, summary: string): boolean {
      const s = (merchantId: string) => clean(summary, last4Of(merchantId));
      const own = row<{ id: number; m: string }>(db, "SELECT id, merchant_id AS m FROM handoffs WHERE id = (SELECT max(id) FROM handoffs WHERE call_id = ? AND to_team = ?)", callId, to);
      if (own) return run(db, "UPDATE handoffs SET summary = ? WHERE id = ?", s(own.m), own.id), true;
      const linked = row<{ id: number; m: string; summary: string }>(db, "SELECT id, merchant_id AS m, summary FROM handoffs WHERE linked_call_id = ? AND to_team = ? ORDER BY id DESC LIMIT 1", callId, to);
      if (!linked) return false;
      run(db, "UPDATE handoffs SET summary = ? WHERE id = ?", linked.summary.replace(new RegExp(`(${SEGMENT.source})(?![\\s\\S]*${SEGMENT.source})[\\s\\S]*$`), (_, k: string) => k + s(linked.m)), linked.id);
      return true;
    },
    /** One unfinished ticket per merchant + team + reason. An open (or taken) one gets " | Cuộc gọi HH:MM: <summary>" appended (and an urgent upgrade) instead of a second ticket. */
    addOrLink(h: AddInput): { ticket: HandoffRow; existing: boolean } {
      const open = row<{ id: number }>(db, "SELECT id FROM handoffs WHERE merchant_id = ? AND to_team = ? AND reason = ? AND status != 'done' ORDER BY id DESC LIMIT 1", h.merchantId, h.to, h.reason);
      if (!open) return { ticket: repo.add(h), existing: false };
      const at = now();
      // an upgrade to urgent also gets the urgent deadline (never a later one than it had)
      run(db, "UPDATE handoffs SET summary = summary || ?1, priority = CASE WHEN ?2 = 'urgent' THEN 'urgent' ELSE priority END, sla_due_at = CASE WHEN ?2 = 'urgent' THEN min(sla_due_at, ?3) ELSE sla_due_at END, linked_call_id = coalesce(?4, linked_call_id) WHERE id = ?5",
        ` | Cuộc gọi ${vnTime(at)}: ${clean(h.summary, last4Of(h.merchantId))}`, h.priority ?? "normal", new Date(at.getTime() + cfg().urgentSlaMinutes * 60_000).toISOString(), h.callId ?? null, open.id); // shortcut: grows per linked call; cap it if a ticket links many calls
      return { ticket: get(open.id)!, existing: true };
    },
    /** sla_due_at = created + slaMinutes[to] (settings), escalate_to from the PIC table. Urgent: the SLA is capped at urgentSlaMinutes. The dossier gets the merchant's name, label and the call id stamped here. */
    add(h: AddInput): HandoffRow {
      const at = now(), c = cfg(), sla = slaFor(h.to, c), priority = h.priority ?? "normal";
      const minutes = priority === "urgent" ? Math.min(h.slaMinutes ?? sla.minutes, c.urgentSlaMinutes) : h.slaMinutes ?? sla.minutes;
      const group = h.group !== undefined ? h.group : groupOf(h.merchantId); // once: the dossier label and the returned row share it
      const m = row<{ n: string; l: string }>(db, "SELECT store_name AS n, id_last4 AS l FROM merchants WHERE id = ?", h.merchantId), t = (x: string) => clean(x, m?.l);
      const dossier = h.dossier && JSON.stringify({ issue: t(h.dossier.issue), tried: h.dossier.tried.map(t), whyFailed: t(h.dossier.whyFailed), nextStep: t(h.dossier.nextStep), ...(h.dossier.contact && { contact: t(h.dossier.contact) }),
        merchantId: h.merchantId, storeName: m?.n ?? "", label: group ?? "", callId: h.callId ?? null } satisfies Dossier);
      const r = run(db, "INSERT INTO handoffs(merchant_id, call_id, incident_id, to_team, reason, summary, created_at, sla_due_at, escalate_to, priority, dossier, urgency_signals) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
        h.merchantId, h.callId ?? null, h.incidentId ?? null, h.to, h.reason, t(h.summary), at.toISOString(), new Date(at.getTime() + minutes * 60000).toISOString(), sla.escalateTo, priority, dossier ?? null,
        JSON.stringify(isMoneyTicket(h) ? ["S2"] : h.signals ?? []));
      return toRows(rows<HRow>(db, `${SELECT} WHERE h.id = ?`, Number(r.lastInsertRowid)), at, new Map([[h.merchantId, group]]))[0]!;
    },
    /** Điều phối, rule path (no model), after a call among `callIds` was not answered: the merchant's last NO_ANSWER_TO_CS decided outbound AI calls all unanswered
     * (picked up with no word, ring declined or missed; calls still running or cut off do not count either way) → one CS ticket, unless an unfinished CS ticket exists.
     * The last call names it: an incident call → the incident (none if that incident was resolved first), else the care step. Returns how many tickets were opened. */
    noAnswer(callIds: string[]): number {
      let opened = 0;
      for (const { m } of rows<{ m: string }>(db, "SELECT DISTINCT merchant_id AS m FROM calls WHERE id IN (SELECT value FROM json_each(?))", JSON.stringify(callIds))) {
        const last = rows<{ id: string; trigger: string; reason: string; incidentId: string | null; urgent: number; answered: number }>(db, `SELECT c.id, coalesce(json_extract(c.purpose, '$.trigger'), c."trigger") AS "trigger",
            c.reason, json_extract(c.purpose, '$.incidentId') AS incidentId, json_extract(c.purpose, '$.urgent') IS NOT NULL AS urgent, EXISTS(SELECT 1 FROM touchpoints t WHERE t.call_id = c.id AND t.channel = 'ai_call' AND t.outcome != 'no_answer') AS answered
          FROM calls c WHERE c.merchant_id = ? AND c.direction = 'outbound' AND (EXISTS(SELECT 1 FROM touchpoints t WHERE t.call_id = c.id AND t.channel = 'ai_call')
            OR EXISTS(SELECT 1 FROM ring_invites r WHERE r.id = c.id AND r.status IN ('missed', 'declined'))) ORDER BY c.started_at DESC, c.rowid DESC LIMIT ?`, m, NO_ANSWER_TO_CS);
        // group A (urgency) and the newest call not answered → Sale/FO goes to the shop at once (one open FO ticket). An open incident keeps its own flow (retries, 3 missed → CS),
        // never a visit. B/C: the rule below.
        const pm = last[0] && !last[0].answered && last[0].trigger !== "incident" ? profilesOf([m])[0] : undefined, u = pm?.urgency;
        if (u?.group === "A" && u.lead && !pm!.openIncident) {
          if (row(db, "SELECT 1 FROM handoffs WHERE merchant_id = ? AND to_team = 'FO' AND status != 'done'", m)) continue;
          const name = URGENCY_CONFIG.signals[u.lead].name, c = last[0]!;
          ruleSignal(c.trigger, m, () => repo.add({ merchantId: m, callId: c.id, to: "FO", reason: c.urgent ? `Không liên lạc được sau cuộc gọi khẩn: ${name}` : `Không liên lạc được, quán đang ở mức khẩn A: ${name}`,
            signals: [u.lead!], group: pm!.segment?.group ?? null, summary: `Quán ở nhóm A (điểm khẩn ${u.display}) nhưng không nghe máy. Sale/FO đến tận quán.`,
            dossier: { issue: name, tried: [c.urgent ? "AI gọi khẩn, quán không nghe máy" : "AI gọi, quán không nghe máy"], whyFailed: "Không liên lạc được qua điện thoại", nextStep: FO_NEXT_STEP } }));
          opened++;
          continue;
        }
        if (last.length < NO_ANSWER_TO_CS || last.some(c => c.answered) || row(db, "SELECT 1 FROM handoffs WHERE merchant_id = ? AND to_team = 'CS' AND status != 'done'", m)) continue;
        const c = last[0]!, inc = c.trigger === "incident" ? row<{ id: string; title: string }>(db, c.incidentId
          ? "SELECT id, title FROM incidents WHERE id = ? AND status IN ('NOTIFYING','MITIGATED')"
          : "SELECT i.id, i.title FROM incidents i JOIN incident_merchants im ON im.incident_id = i.id WHERE im.merchant_id = ? AND i.status IN ('NOTIFYING','MITIGATED') ORDER BY i.created_at DESC LIMIT 1", c.incidentId ?? m) : undefined;
        if (c.trigger === "incident" && !inc) continue; // the incident was resolved first: the recovery call takes over, no ticket
        const reason = inc ? `Không liên lạc được sau ${NO_ANSWER_TO_CS} cuộc gọi báo sự cố: ${inc.title}` : `Không liên lạc được sau ${NO_ANSWER_TO_CS} cuộc gọi chăm sóc (${TITLE[c.trigger] ?? c.reason})`;
        ruleSignal(c.trigger, m, () => repo.add({ merchantId: m, callId: c.id, ...(inc ? { incidentId: inc.id } : {}), to: "CS", reason,
          summary: `AI gọi ${NO_ANSWER_TO_CS} lần liền, quán không nghe máy hoặc không trả lời. CS liên hệ lại quán qua kênh khác.` }));
        opened++;
      }
      return opened;
    },
    /** Unfinished urgent cases first, then newest first; applies escalation before reading. `team` filters on the Handoff.to code. */
    list(openOnly: boolean, team?: string, at: Date = now()): HandoffRow[] {
      escalateOverdue(at);
      const where = [openOnly ? "h.status = 'open'" : "", team ? "h.to_team = ?" : ""].filter(Boolean).join(" AND ");
      return toRows(rows<HRow>(db, `${SELECT}${where ? ` WHERE ${where}` : ""} ORDER BY (h.priority = 'urgent' AND h.status != 'done') DESC, h.id DESC`, ...(team ? [team] : [])), at);
    },
    forMerchant: (merchantId: string): HandoffRow[] => toRows(rows<HRow>(db, `${SELECT} WHERE h.merchant_id = ? ORDER BY h.id DESC`, merchantId), now()),
    take(id: number, by: string): HandoffRow | "taken" | undefined {
      const r = run(db, "UPDATE handoffs SET status = 'taken', taken_at = ?, taken_by = ? WHERE id = ? AND status = 'open'", now().toISOString(), by, id);
      return r.changes === 0 ? (get(id) ? "taken" : undefined) : get(id);
    },
    /** Close with the portal result: K1 ticketResult (+ K5 foGuideVisits and an FO visit for FO), a field/telesale touchpoint, then the insight write-back re-scores. One tx. */
    done(id: number, by: string, note: string, result?: HandoffResult): HandoffRow | "not_taken" | undefined {
      const raw = rows<HRow>(db, `${SELECT} WHERE h.id = ?`, id)[0]; if (!raw) return undefined;
      const before = profilesOf([raw.merchantId])[0], h = toRows([raw], now(), new Map([[raw.merchantId, before?.segment?.group ?? null]]))[0]!; // one profile read: the group and the urgency before
      return tx(() => {
        const at = now().toISOString();
        const r = run(db, "UPDATE handoffs SET status = 'done', done_at = ?, done_by = ?, done_note = ?, done_result = ? WHERE id = ? AND status = 'taken'", at, by, note, result ?? null, id);
        if (r.changes === 0) return "not_taken";
        audit.add({ actor: by, entity: "handoff", entityId: String(id), action: "handoff_done", before: "taken", after: result ? HANDOFF_RESULT_LABEL[result] : "done", reason: note });
        // Only Sale/Telesale and FO closes write back (K1 ticket result, K5 FO guidance visits); Risk/CS/CS_PAYMENT/RETENTION closes are logged (done_result + audit) only.
        const fo = h.to === "FO";
        if (result && (fo || h.to === "TELESALE")) {
          const label = HANDOFF_RESULT_LABEL[result], visited = fo && result !== "not_done"; // an unfinished FO close is not a guidance visit (C1/C2/K5)
          // the v13 K1 strings: "Cần FO" / "Làm thay từ xa" score −2, "Theo hướng dẫn" 0; an unfinished case measures nothing
          const ticketResult = { fixed_on_site: fo ? "Cần FO" : "Làm thay từ xa", done_for_merchant: "Làm thay từ xa", merchant_guided: "Theo hướng dẫn", not_done: undefined }[result];
          if (visited) run(db, "INSERT INTO care_events(merchant_id, at, kind, note) VALUES(?,?, 'fo_visit', ?)", h.merchantId, at, label);
          run(db, `INSERT INTO touchpoints(merchant_id, at, channel, "trigger", outcome, summary) VALUES(?,?,?, 'handoff', ?, ?)`,
            h.merchantId, at, fo ? "field" : "telesale", result === "not_done" ? "ticket_not_done" : result, `${h.reason} · ${label}: ${note}`.slice(0, 500));
          if (ticketResult || visited) insight?.write(h.merchantId, { ...(ticketResult && { set: { ticketResult } }), ...(visited && { inc: { foGuideVisits: 1 } }) }, `Đóng ca ${h.team} (${by}): ${label} · ${note}`);
        }
        // CS (TELESALE) called back but could not finish → Sale/FO visits the shop, unless a Sale/FO ticket is already open for this merchant
        const toFo = h.to === "TELESALE" && result === "not_done" ? row(db, "SELECT 1 FROM handoffs WHERE merchant_id = ? AND to_team = 'FO' AND status != 'done'", h.merchantId) ? "already_open" as const : "created" as const : undefined;
        if (toFo === "created") {
          const d = h.dossier, called = `CS đã gọi lại: ${note}`;
          const fo = repo.add({ merchantId: h.merchantId, callId: h.callId ?? undefined, to: "FO", reason: h.reason, summary: `${h.summary} | ${called}`,
            dossier: { issue: d?.issue ?? h.summary, tried: [...d?.tried ?? [], called], whyFailed: note, nextStep: FO_NEXT_STEP, ...(d?.contact && { contact: d.contact }) } });
          audit.add({ actor: "Lên kế hoạch chăm sóc", entity: "handoff", entityId: String(fo.id), action: "ticket_created", after: "FO", reason: h.reason });
        }
        // a handled close takes the ticket's own signals out of the sum (ML and battery muted 24 h); "Chưa xong" withdraws nothing
        const out = result && result !== "not_done" ? h.urgencySignals ?? [] : [];
        // data-confirmed rules turn off through the data, written as the call tools write it (plan "Luật có dữ liệu xác nhận ngay")
        if (out.includes("L1") && resetDevice(db, h.merchantId, at))
          audit.add({ actor: by, entity: "merchant", entityId: h.merchantId, action: "device_reset", before: "Mất kết nối", after: "Đã kết nối", reason: `Đóng ticket: ${note}` });
        const sim = out.includes("L2") ? renewSim(db, h.merchantId, now(), 12) : undefined; // shortcut: the shortest SIM_PLANS package; take the months from the close form if FO sells longer ones
        if (sim) audit.add({ actor: by, entity: "merchant", entityId: h.merchantId, action: "sim_renewed", before: sim.before, after: sim.expiresAt, reason: `Đóng ticket: ${note}` });
        recompute?.(h.merchantId, before?.urgency ?? null, { ref: { cause: "ticket", handoffId: id }, mutes: out.filter((c): c is MutableCode => c === "M1" || c === "M2" || c === "L3"), withdrawn: out });
        return { ...get(id)!, ...(toFo && { forwardedToFo: toFo }) };
      });
    },
    escalateOverdue,
    counts: (at: Date = now()) => row<{ open: number; overdue: number }>(db, "SELECT coalesce(sum(status = 'open'), 0) AS open, coalesce(sum(sla_due_at < ?), 0) AS overdue FROM handoffs WHERE status != 'done'", at.toISOString())!,
  };
  return repo;
}
export type HandoffsRepo = ReturnType<typeof handoffsRepo>;
