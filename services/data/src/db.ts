import { LIVE_DEMO_ID } from "@mca/shared";
import { ringsRepo } from "./repos/rings.js";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { migrate } from "./migrate.js";
import { clearAll, seed } from "../seed/seed.js";
import { LATE_HEROES } from "../seed/heroes.js";
import { seedReviewLabels } from "../seed/reviewLabels.js";
import { auditRepo } from "./repos/audit.js";
import { callsRepo } from "./repos/calls.js";
import type { Ctx } from "./repos/ctx.js";
import { insightRepo } from "./repos/insight.js";
import { handoffsRepo } from "./repos/handoffs.js";
import { incidentsRepo } from "./repos/incidents.js";
import { masterRepo } from "./repos/master.js";
import { merchantsRepo } from "./repos/merchants.js";
import { profileRepo } from "./repos/profile.js";
import { replayRepo } from "./repos/replay.js";
import { schedulesRepo } from "./repos/schedules.js";
import { settingsRepo } from "./repos/settings.js";
import { orchestrationsRepo } from "./repos/orchestrations.js";
import { spendRepo } from "./repos/spend.js";
import { viewsRepo } from "./repos/views.js";
import { notiRepo } from "./repos/noti.js";
import { speakerRepo } from "./repos/speakerConfig.js";
import { qualityRepo } from "./repos/quality.js";
import { thresholdsRepo } from "./repos/thresholds.js";

// vitest 2 (vite 5) strips the node: prefix of a static import → "Failed to load url sqlite"; getBuiltinModule bypasses the bundler.
const { DatabaseSync: Sqlite } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");

/** Turso returns unquoted keyword names upper-cased (`replay AS key` → "KEY", `max(at) AS last` → "LAST"; local SQLite keeps "key"); no column or alias here is upper-case, so lower-case those back. Also drops libsql's `_metadata`. */
export function remoteRow<T>(r: T): T {
  if (!r || typeof r !== "object") return r;
  const o = r as Record<string, unknown>;
  if (!("_metadata" in o) && !Object.keys(o).some(k => /^[A-Z][A-Z_]+$/.test(k))) return r;
  return Object.fromEntries(Object.entries(o).filter(([k]) => k !== "_metadata").map(([k, v]) => [/^[A-Z][A-Z_]+$/.test(k) ? k.toLowerCase() : k, v])) as T;
}
function normalizeRows(db: DatabaseSync) {
  const prepare = db.prepare.bind(db);
  db.prepare = (sql: string) => {
    const s = prepare(sql) as unknown as Record<"get" | "all", (...a: unknown[]) => unknown>, get = s.get.bind(s), all = s.all.bind(s);
    s.get = (...a) => remoteRow(get(...a));
    s.all = (...a) => (all(...a) as unknown[]).map(remoteRow);
    return s as unknown as ReturnType<typeof prepare>;
  };
}

// shortcut: one file per instance (Cloud Run /tmp is memory-backed); state lives as long as the instance, move to Cloud SQL for anything durable.
export function openDb(path = process.env.DB_PATH ?? join(tmpdir(), "mca-p3.db"), now: () => Date = () => new Date()) {
  // Opt-in only: production already carries TURSO_* vars, so the URL alone must never switch drivers.
  const libsql = process.env.DB_DRIVER === "libsql", url = libsql ? process.env.TURSO_DATABASE_URL : undefined; // libsql + URL → one shared Turso DB, DB_PATH ignored
  // a Vercel instance asked for the shared DB must never fall back to its own file (that is the per-instance bug the shared DB fixes)
  if (libsql && !url && process.env.VERCEL) throw new Error("DB_DRIVER=libsql needs TURSO_DATABASE_URL");
  if (process.env.VERCEL) console.log(JSON.stringify({ db: libsql ? "turso" : "node:sqlite", host: url ? new URL(url).hostname.split(".").slice(-3).join(".") : null })); // which store this instance uses (region suffix only)
  if (!url && path !== ":memory:") mkdirSync(dirname(path), { recursive: true }); // DB_PATH may point into a dir that does not exist yet
  // shortcut: the sync `libsql` driver is cast to DatabaseSync (same prepare/get/all/run/exec/close API); every statement is a blocking round trip remotely, go async if latency hurts.
  // Loaded lazily so node:sqlite runs never touch the native module; DB_DRIVER=libsql without a URL runs it on the local file (parity tests, offline).
  const db: DatabaseSync = libsql
    ? new (createRequire(import.meta.url)("libsql"))(url || path, { authToken: process.env.TURSO_AUTH_TOKEN }) as DatabaseSync
    : new Sqlite(path);
  if (libsql) normalizeRows(db);
  db.exec("PRAGMA foreign_keys = ON"); // per connection; a no-op inside a transaction, so before any BEGIN
  let depth = 0;
  /** BEGIN/COMMIT around fn, ROLLBACK if it throws. Re-entrant: a nested call just joins the outer transaction. */
  function tx<T>(fn: () => T): T {
    if (depth++ > 0) try { return fn(); } finally { depth--; }
    db.exec("BEGIN IMMEDIATE"); // take the write lock up front: claims stay read-then-write atomic across instances on a shared DB
    try { const r = fn(); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; } finally { depth--; }
  }
  migrate(db, tx);

  const ctx: Ctx = { db, now, tx };
  const audit = auditRepo(ctx), settings = settingsRepo(ctx, audit), profile = profileRepo(ctx, settings.get);
  const insight = insightRepo(ctx, profile, audit), quality = qualityRepo(ctx);
  const handoffs = handoffsRepo(ctx, audit, ids => new Map(profile.many(ids).map(p => [p.id, p.segment?.group ?? null])), settings.get, insight, quality.ticketInsights);
  const calls = callsRepo(ctx, profile, handoffs, audit, settings.get), incidents = incidentsRepo(ctx, handoffs, profile, settings.get), rings = ringsRepo(ctx, calls, profile, handoffs);
  const merchants = merchantsRepo(ctx, profile, audit, calls, handoffs, incidents, settings.get);
  const master = masterRepo(ctx, profile.list);
  const views = viewsRepo(ctx, merchants, handoffs, incidents, quality), replay = replayRepo(ctx, profile, settings.get), schedules = schedulesRepo(ctx, profile, calls, settings.get, replay.busy, insight, rings);
  const orchestrations = orchestrationsRepo(ctx, profile, schedules, audit, settings.get), spend = spendRepo(ctx);
  const noti = notiRepo(ctx, profile, audit, insight, settings.get);
  const thresholds = thresholdsRepo(ctx, { profile, settings, audit, merchants });
  const speaker = speakerRepo(ctx, audit);

  const day = () => now().toISOString().slice(0, 10);
  /** Re-seeds merchants and everything under them; settings (and their audit) survive. Returns the merchant count. */
  function reset(): number {
    return tx(() => { clearAll(db); const n = seed(db, now()); db.prepare("INSERT OR REPLACE INTO meta(k, v) VALUES('seedDay', ?), ('seedAt', ?)").run(day(), now().toISOString()); return n; });
  }
  /** Between two tries on the live phone: the liveDemo merchant back to its seed (its calls, notices, flags, verify lock and schedules go with it; the cascade deletes them). */
  function resetLive(): void {
    tx(() => { db.prepare("DELETE FROM merchants WHERE id = ?").run(LIVE_DEMO_ID); seed(db, now(), undefined, new Set([LIVE_DEMO_ID])); });
  }
  // Seed once per DB, never again automatically: reopening keeps users' writes, future appointments and DNC flags. Re-checked under the write lock so concurrent cold starts seed once.
  // A hero added to the seed later is inserted on its own into a DB seeded before it existed (one read when nothing is missing).
  tx(() => {
    if (!db.prepare("SELECT 1 FROM meta WHERE k = 'seedDay'").get()) { reset(); return; }
    const missing = (db.prepare("SELECT value AS id FROM json_each(?) WHERE value NOT IN (SELECT id FROM merchants)").all(JSON.stringify(LATE_HEROES)) as { id: string }[]).map(r => r.id);
    if (missing.length) seed(db, now(), undefined, new Set(missing));
    // the illustrative review history arrived after the first seed: inserted once (1 read per cold start, 1 insert the first time)
    if (!db.prepare("SELECT 1 FROM review_labels WHERE source = 'seed' LIMIT 1").get()) seedReviewLabels(db, now());
  });

  return { tx, reset, resetLive, now, raw: db, repos: { rings, master, merchants, profile, calls, handoffs, incidents, settings, audit, views, schedules, replay, orchestrations, insight, spend, noti, speaker, quality, thresholds }, close: () => db.close() };
}
export type Db = ReturnType<typeof openDb>;
