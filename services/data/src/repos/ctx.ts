import type { DatabaseSync } from "node:sqlite";

export interface Ctx { db: DatabaseSync; now: () => Date; tx: <T>(fn: () => T) => T }
export type Param = string | number | null;
/** node:sqlite rows have a null prototype: copy into plain objects. */
export const rows = <T>(db: DatabaseSync, sql: string, ...a: Param[]): T[] => db.prepare(sql).all(...a).map(r => ({ ...r }) as T);
export const row = <T>(db: DatabaseSync, sql: string, ...a: Param[]): T | undefined => { const r = db.prepare(sql).get(...a); return r ? ({ ...r } as T) : undefined; };
export const run = (db: DatabaseSync, sql: string, ...a: Param[]) => db.prepare(sql).run(...a);
export class HttpErr extends Error { constructor(readonly status: number, readonly code: string) { super(code); } }
