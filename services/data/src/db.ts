import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { demoNow } from "@mca/shared";
import { migrate } from "./migrate.js";
import { clearAll, seed } from "../seed/seed.js";
import { auditRepo } from "./repos/audit.js";
import { callsRepo } from "./repos/calls.js";
import type { Ctx } from "./repos/ctx.js";
import { handoffsRepo } from "./repos/handoffs.js";
import { incidentsRepo } from "./repos/incidents.js";
import { merchantsRepo } from "./repos/merchants.js";
import { profileRepo } from "./repos/profile.js";
import { schedulesRepo } from "./repos/schedules.js";
import { settingsRepo } from "./repos/settings.js";
import { viewsRepo } from "./repos/views.js";

// vitest 2 (vite 5) strips the node: prefix of a static import → "Failed to load url sqlite"; getBuiltinModule bypasses the bundler.
const { DatabaseSync: Sqlite } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");

// shortcut: one file per instance (Cloud Run /tmp is memory-backed); state lives as long as the instance, move to Cloud SQL for anything durable.
export function openDb(path = process.env.DB_PATH ?? join(tmpdir(), "mca-p3.db"), now: () => Date = demoNow) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true }); // DB_PATH may point into a dir that does not exist yet
  const db: DatabaseSync = new Sqlite(path);
  db.exec("PRAGMA foreign_keys = ON"); // per connection; a no-op inside a transaction, so before any BEGIN
  let depth = 0;
  /** BEGIN/COMMIT around fn, ROLLBACK if it throws. Re-entrant: a nested call just joins the outer transaction. */
  function tx<T>(fn: () => T): T {
    if (depth++ > 0) try { return fn(); } finally { depth--; }
    db.exec("BEGIN");
    try { const r = fn(); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; } finally { depth--; }
  }
  migrate(db, tx);

  const ctx: Ctx = { db, now, tx };
  const audit = auditRepo(ctx), settings = settingsRepo(ctx, audit), profile = profileRepo(ctx, settings.get);
  const handoffs = handoffsRepo(ctx, audit, id => profile.get(id)?.segment?.group ?? null, settings.get);
  const calls = callsRepo(ctx, profile, handoffs, audit, settings.get), incidents = incidentsRepo(ctx, handoffs);
  const merchants = merchantsRepo(ctx, profile, audit, calls, handoffs, incidents, settings.get);
  const views = viewsRepo(ctx, merchants, handoffs, incidents), schedules = schedulesRepo(ctx, profile, calls, settings.get);

  const day = () => now().toISOString().slice(0, 10);
  /** Re-seeds merchants and everything under them; settings (and their audit) survive. Returns the merchant count. */
  function reset(): number {
    return tx(() => { clearAll(db); const n = seed(db, now()); db.prepare("INSERT OR REPLACE INTO meta(k, v) VALUES('seedDay', ?)").run(day()); return n; });
  }
  // empty DB, or one seeded on another day (seed timestamps are relative to that day's demo clock)
  if ((db.prepare("SELECT v FROM meta WHERE k = 'seedDay'").get() as { v: string } | undefined)?.v !== day()) reset();

  return { tx, reset, now, raw: db, repos: { merchants, profile, calls, handoffs, incidents, settings, audit, views, schedules }, close: () => db.close() };
}
export type Db = ReturnType<typeof openDb>;
