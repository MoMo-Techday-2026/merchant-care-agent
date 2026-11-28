import type { AuditRow } from "@mca/shared";
import { rows, run, type Ctx } from "./ctx.js";

export interface AuditInput { actor: string; entity: AuditRow["entity"]; entityId: string; action: AuditRow["kind"]; before?: string | null; after?: string | null; reason: string }
const COLS = "id, at, actor, entity, entity_id AS entityId, action AS kind, before, after, reason";

export function auditRepo({ db, now }: Ctx) {
  return {
    add: (a: AuditInput) => { run(db, "INSERT INTO audit(at, actor, entity, entity_id, action, before, after, reason) VALUES(?,?,?,?,?,?,?,?)", now().toISOString(), a.actor, a.entity, a.entityId, a.action, a.before ?? null, a.after ?? null, a.reason); },
    /** Several rows in one statement, ids in list order. */
    addMany: (list: AuditInput[]) => {
      if (list.length) run(db, `INSERT INTO audit(at, actor, entity, entity_id, action, before, after, reason) SELECT ?, json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'),
        json_extract(value, '$[3]'), json_extract(value, '$[4]'), json_extract(value, '$[5]'), json_extract(value, '$[6]') FROM json_each(?) ORDER BY key`,
        now().toISOString(), JSON.stringify(list.map(a => [a.actor, a.entity, a.entityId, a.action, a.before ?? null, a.after ?? null, a.reason])));
    },
    /** Newest first. */
    list: (entity?: AuditRow["entity"], id?: string): AuditRow[] => entity
      ? rows(db, `SELECT ${COLS} FROM audit WHERE entity = ?${id ? " AND entity_id = ?" : ""} ORDER BY id DESC`, entity, ...(id ? [id] : []))
      : rows(db, `SELECT ${COLS} FROM audit ORDER BY id DESC`),
  };
}
export type AuditRepo = ReturnType<typeof auditRepo>;
