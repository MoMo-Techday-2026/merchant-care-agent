import { describe, it, expect } from "vitest";
import { mkdtempSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { migrate } from "./migrate.js";
import { clearAll, seed } from "../seed/seed.js";
import { EXTRA_CALLS } from "../seed/callHistoryExtra.js";
const EXTRA_LINES = EXTRA_CALLS.reduce((n, c) => n + c.lines.length, 0), EXTRA_TICKETS = EXTRA_CALLS.filter(c => c.ticket).length;

// Shared DB on Turso: every prepare and every execution is a network round trip. First cold start = migrate + seed under one write lock. Runs under both drivers (DB_DRIVER=libsql too).
const NOW = new Date("2026-11-27T05:00:00Z");
const { DatabaseSync: Sqlite } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
const open = (): DatabaseSync => {
  if (process.env.DB_DRIVER !== "libsql") return new Sqlite(":memory:");
  const Libsql = createRequire(import.meta.url)("libsql");
  return new Libsql(join(mkdtempSync(join(tmpdir(), "mca-")), "b.db")) as DatabaseSync;
};

/** The raw connection behind a counter: prepare + get/all/run + exec each count as one round trip. */
function counted(raw: DatabaseSync) {
  const c = { n: 0 }, wrap = (s: ReturnType<DatabaseSync["prepare"]>) => ({
    run: (...a: never[]) => (c.n++, s.run(...a)), get: (...a: never[]) => (c.n++, s.get(...a)), all: (...a: never[]) => (c.n++, s.all(...a)) });
  const db = { prepare: (sql: string) => (c.n++, wrap(raw.prepare(sql))), exec: (sql: string) => { c.n++; raw.exec(sql); } } as unknown as DatabaseSync;
  const tx = <T>(fn: () => T): T => { db.exec("BEGIN IMMEDIATE"); try { const r = fn(); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; } };
  return { c, db, tx };
}

describe("seed round-trip budget", () => {
  it("cold start: migrate < 15, seed (clear + insert, one tx) < 60 round trips; same rows as one-insert-per-row", () => {
    const raw = open(), { c, db, tx } = counted(raw);
    expect(migrate(db, tx)).toHaveLength(readdirSync(new URL("../migrations/", import.meta.url)).filter(f => f.endsWith(".sql")).length);
    const migrateTrips = c.n; c.n = 0;
    expect(tx(() => { clearAll(db); return seed(db, NOW); })).toBe(67);
    const seedTrips = c.n;
    console.log(JSON.stringify({ migrateTrips, seedTrips }));
    expect(migrateTrips).toBeLessThan(15);
    expect(seedTrips).toBeLessThan(60);
    const n = (t: string) => (raw.prepare(`SELECT count(*) AS n FROM ${t}`).get() as { n: number }).n;
    expect([n("merchants"), n("transactions"), n("call_lines"), n("touchpoints"), n("handoffs"), n("handoff_notifications")]).toEqual([67, 43264, 438 + EXTRA_LINES, 400, 19 + EXTRA_TICKETS, 4]); // touchpoints: + 14 days of notices and taps (seed/noti.ts); + callHistoryExtra; + 3 threshold-story merchants (35 receipts); anh Tân: 142 receipts (sales fell this week) + his unhappy call
    expect([n("review_labels"), n("threshold_proposals"), n("review_samples")]).toEqual([180, 0, 0]); // the illustrative review history; seeding never proposes nor samples
    // notifications hang off the seeded handoffs' real rowids (computed from each multi-row INSERT's lastInsertRowid)
    expect(raw.prepare("SELECT count(*) AS n FROM handoff_notifications n JOIN handoffs h ON h.id = n.handoff_id WHERE h.dossier IS NULL").get()).toMatchObject({ n: 4 });
    expect(raw.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    raw.close();
  });
});
