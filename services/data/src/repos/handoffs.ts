import { slaFor, type Group, type HandoffRow, type HandoffTeam, type RuleConfig } from "@mca/shared";
import { row, rows, run, type Ctx } from "./ctx.js";
import type { AuditRepo } from "./audit.js";

interface HRow { id: number; merchantId: string; storeName: string; callId: string | null; to: HandoffTeam; reason: string; summary: string; createdAt: string; slaDueAt: string; escalateTo: string;
  escalatedAt: string | null; takenAt: string | null; takenBy: string | null; doneAt: string | null; status: "open" | "taken" | "done" }
const SELECT = `SELECT h.id, h.merchant_id AS merchantId, m.store_name AS storeName, h.call_id AS callId, h.to_team AS "to", h.reason, h.summary, h.created_at AS createdAt, h.sla_due_at AS slaDueAt,
  h.escalate_to AS escalateTo, h.escalated_at AS escalatedAt, h.taken_at AS takenAt, h.taken_by AS takenBy, h.done_at AS doneAt, h.status FROM handoffs h JOIN merchants m ON m.id = h.merchant_id`;

export function handoffsRepo({ db, now, tx }: Ctx, audit: AuditRepo, groupOf: (merchantId: string) => Group | null, cfg: () => RuleConfig) {
  const toRows = (rs: HRow[], at: Date): HandoffRow[] => {
    const groups = new Map<string, Group | null>(), c = cfg();
    return rs.map(({ status, ...r }) => {
      if (!groups.has(r.merchantId)) groups.set(r.merchantId, groupOf(r.merchantId));
      const notifications = rows<{ at: string; recipients: string; message: string }>(db, "SELECT at, recipients, message FROM handoff_notifications WHERE handoff_id = ? ORDER BY id", r.id)
        .map(n => ({ at: n.at, recipients: JSON.parse(n.recipients) as string[], message: n.message }));
      // overdue = still unclaimed past its SLA (a taken case is somebody's job; "done" never is)
      return { ...r, group: groups.get(r.merchantId)!, team: slaFor(r.to, c).team, overdue: status === "open" && r.slaDueAt < at.toISOString(), notifications };
    });
  };
  const get = (id: number) => toRows(rows<HRow>(db, `${SELECT} WHERE h.id = ?`, id), now())[0];

  /** An open case past `sla_due_at` and never escalated: log one notification to [team, escalateTo] and stamp `escalated_at`, once. */
  function escalateOverdue(at: Date): void {
    tx(() => {
      for (const r of rows<{ id: number; to: HandoffTeam; escalateTo: string }>(db, "SELECT id, to_team AS \"to\", escalate_to AS escalateTo FROM handoffs WHERE status = 'open' AND escalated_at IS NULL AND sla_due_at < ?", at.toISOString())) {
        run(db, "UPDATE handoffs SET escalated_at = ? WHERE id = ?", at.toISOString(), r.id);
        run(db, "INSERT INTO handoff_notifications(handoff_id, at, recipients, message) VALUES(?,?,?,?)", r.id, at.toISOString(), JSON.stringify([slaFor(r.to, cfg()).team, r.escalateTo]), `${r.id} quá SLA chưa nhận; tự leo thang.`);
      }
    });
  }
  return {
    get,
    updateCallSummary(callId: string, summary: string): boolean {
      return Number(run(db, "UPDATE handoffs SET summary = ? WHERE call_id = ?", summary, callId).changes) > 0;
    },
    /** sla_due_at = created + slaMinutes[to] (settings), escalate_to from the PIC table. */
    add(h: { merchantId: string; callId?: string; incidentId?: string; to: HandoffTeam; reason: string; summary: string; slaMinutes?: number }): HandoffRow {
      const at = now(), sla = slaFor(h.to, cfg());
      const r = run(db, "INSERT INTO handoffs(merchant_id, call_id, incident_id, to_team, reason, summary, created_at, sla_due_at, escalate_to) VALUES(?,?,?,?,?,?,?,?,?)",
        h.merchantId, h.callId ?? null, h.incidentId ?? null, h.to, h.reason, h.summary, at.toISOString(), new Date(at.getTime() + (h.slaMinutes ?? sla.minutes) * 60000).toISOString(), sla.escalateTo);
      return get(Number(r.lastInsertRowid))!;
    },
    /** Newest first; applies escalation before reading. `team` filters on the Handoff.to code. */
    list(openOnly: boolean, team?: string, at: Date = now()): HandoffRow[] {
      escalateOverdue(at);
      const where = [openOnly ? "h.status = 'open'" : "", team ? "h.to_team = ?" : ""].filter(Boolean).join(" AND ");
      return toRows(rows<HRow>(db, `${SELECT}${where ? ` WHERE ${where}` : ""} ORDER BY h.id DESC`, ...(team ? [team] : [])), at);
    },
    forMerchant: (merchantId: string): HandoffRow[] => toRows(rows<HRow>(db, `${SELECT} WHERE h.merchant_id = ? ORDER BY h.id DESC`, merchantId), now()),
    take(id: number, by: string): HandoffRow | "taken" | undefined {
      const r = run(db, "UPDATE handoffs SET status = 'taken', taken_at = ?, taken_by = ? WHERE id = ? AND status = 'open'", now().toISOString(), by, id);
      return r.changes === 0 ? (get(id) ? "taken" : undefined) : get(id);
    },
    done(id: number, by: string, note: string): HandoffRow | "not_taken" | undefined {
      if (!get(id)) return undefined;
      return tx(() => {
        const r = run(db, "UPDATE handoffs SET status = 'done', done_at = ?, done_by = ?, done_note = ? WHERE id = ? AND status = 'taken'", now().toISOString(), by, note, id);
        if (r.changes === 0) return "not_taken";
        audit.add({ actor: by, entity: "handoff", entityId: String(id), action: "handoff_done", before: "taken", after: "done", reason: note });
        return get(id)!;
      });
    },
    escalateOverdue,
    counts: (at: Date = now()) => row<{ open: number; overdue: number }>(db, "SELECT count(*) AS open, coalesce(sum(sla_due_at < ?), 0) AS overdue FROM handoffs WHERE status = 'open'", at.toISOString())!,
  };
}
export type HandoffsRepo = ReturnType<typeof handoffsRepo>;
