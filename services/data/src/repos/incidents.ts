import type { IncidentView } from "@mca/shared";
import { row, rows, run, type Ctx } from "./ctx.js";

interface IRow { id: string; title: string; description: string; severity: IncidentView["severity"]; system: string; status: string; scope: string; etaText: string; approvedMessage: string; soundboxText: string;
  inappTitle: string; inappBody: string; createdBy: string; createdAt: string; updatedAt: string; version: number; startedAt: string | null; mitigatedAt: string | null; resolvedAt: string | null; closedAt: string | null; affected: number }
const SELECT = `SELECT i.id, i.title, i.description, i.severity, i.system, i.status, i.scope, i.eta_text AS etaText, i.approved_message AS approvedMessage, i.soundbox_text AS soundboxText, i.inapp_title AS inappTitle,
  i.inapp_body AS inappBody, i.created_by AS createdBy, i.created_at AS createdAt, i.updated_at AS updatedAt, i.version, i.started_at AS startedAt, i.mitigated_at AS mitigatedAt, i.resolved_at AS resolvedAt, i.closed_at AS closedAt,
  (SELECT count(*) FROM incident_merchants im WHERE im.incident_id = i.id) AS affected FROM incidents i`;
const view = ({ scope, inappTitle, inappBody, ...r }: IRow): IncidentView => ({ ...r, scope: JSON.parse(scope), inapp: { title: inappTitle, body: inappBody } });

/** Reads for the Merchant 360 + the Phase 2 broadcast-all pair; T7 replaces the writes with the scoped / approved lifecycle. */
export function incidentsRepo({ db, now, tx }: Ctx) {
  return {
    list: (): IncidentView[] => rows<IRow>(db, `${SELECT} ORDER BY i.created_at DESC`).map(view),
    forMerchant: (merchantId: string): IncidentView[] => rows<IRow>(db, `${SELECT} WHERE i.id IN (SELECT incident_id FROM incident_merchants WHERE merchant_id = ?) ORDER BY i.created_at DESC`, merchantId).map(view),
    active: () => row<{ n: number }>(db, "SELECT count(*) AS n FROM incidents WHERE status IN ('NOTIFYING','MITIGATED')")!.n,
    /** PIC approved a draft: every merchant is notified (planTouch then proposes "incident"). */
    openAll(b: { title: string; approvedMessage: string; etaText: string }): { id: string; affected: number } {
      const id = `INC-${Date.now()}`, at = now().toISOString(); // Date.now(): the demo clock is frozen within a day, ids must still differ
      return tx(() => {
        run(db, `INSERT INTO incidents(id, title, severity, system, status, eta_text, approved_message, created_by, created_at, updated_at, started_at) VALUES(?, ?, 'P2', 'SOUNDBOX_NOTIFY', 'NOTIFYING', ?, ?, 'ops', ?, ?, ?)`,
          id, b.title, b.etaText, b.approvedMessage, at, at, at);
        return { id, affected: Number(run(db, "INSERT INTO incident_merchants(incident_id, merchant_id) SELECT ?, id FROM merchants", id).changes) };
      });
    },
    /** Resolves every open incident; returns how many merchants were being notified. */
    closeAll(): number {
      const at = now().toISOString();
      return tx(() => {
        const n = row<{ n: number }>(db, "SELECT count(DISTINCT im.merchant_id) AS n FROM incident_merchants im JOIN incidents i ON i.id = im.incident_id WHERE i.status IN ('NOTIFYING','MITIGATED')")!.n;
        run(db, "UPDATE incidents SET status = 'RESOLVED', resolved_at = ?, updated_at = ?, version = version + 1 WHERE status IN ('NOTIFYING','MITIGATED')", at, at);
        return n;
      });
    },
  };
}
export type IncidentsRepo = ReturnType<typeof incidentsRepo>;
