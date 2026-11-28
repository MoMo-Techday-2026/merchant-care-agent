import type { DatabaseSync, StatementSync } from "node:sqlite";

export interface Ctx { db: DatabaseSync; now: () => Date; tx: <T>(fn: () => T) => T }
export type Param = string | number | null;
/** node:sqlite rows have a null prototype: copy into plain objects. The libsql driver adds `_metadata` to get() rows: drop it so it never reaches JSON. */
export const rows = <T>(db: DatabaseSync, sql: string, ...a: Param[]): T[] => stmt(db, sql).all(...a).map(r => ({ ...r }) as T);
export const row = <T>(db: DatabaseSync, sql: string, ...a: Param[]): T | undefined => { const r = stmt(db, sql).get(...a); if (!r) return undefined; const { _metadata, ...o } = r; return o as T; };
export const run = (db: DatabaseSync, sql: string, ...a: Param[]) => stmt(db, sql).run(...a);
/** Prepared once per connection and SQL text: on a remote libsql DB, prepare is its own round trip. */
const prepared = new WeakMap<DatabaseSync, Map<string, StatementSync>>();
function stmt(db: DatabaseSync, sql: string): StatementSync {
  let m = prepared.get(db); if (!m) prepared.set(db, m = new Map());
  let s = m.get(sql); if (!s) m.set(sql, s = db.prepare(sql));
  return s;
}
/** `detail`: a Vietnamese line the Hub can show as is. */
export class HttpErr extends Error { constructor(readonly status: number, readonly code: string, readonly detail?: string) { super(code); } }
