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
import { ILLUSTRATIVE_VERSION, lastRunAt, urgencyRepo, type Recompute } from "./repos/urgency.js";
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
/** Turso dropped the Hrana stream (idle): the server ran nothing, safe to send again. */
const GONE = /stream not found/;
/** The HTTP connection closed mid-request: the request may have run. */
const CLOSED = /connection closed before message completed/;
const text = (e: unknown) => (e instanceof Error ? e.message : String(e));
type Stmt = Record<"get" | "all" | "run", (...a: unknown[]) => unknown>;

/**
 * One connection and its `tx`. `retry` (libsql): one more try on a fresh connection after a dead Turso stream; the driver keeps a dead stream's baton,
 * so the old Database would keep failing. Outside a transaction a statement goes again if the server ran nothing (stream not found) or it is a SELECT.
 * Inside one, never a single statement: `tx` runs the whole function again once if the stream died before COMMIT went out, or COMMIT never reached it.
 * A COMMIT cut by a closed connection may have landed: thrown, never run twice.
 */
export function connect(open: () => DatabaseSync, retry: boolean) {
  let cur = open(), gen = 0, depth = 0, committing = false, dead: { e: unknown; commit: boolean } | undefined;
  const reopen = () => { try { cur.close(); } catch { /* already broken */ } cur = open(); gen++; };
  function call<T>(read: boolean, f: () => T): T {
    if (dead) throw dead.e; // this transaction's stream is gone: a statement now would autocommit outside it
    try { return f(); } catch (e) {
      const m = text(e);
      if (!GONE.test(m) && !CLOSED.test(m)) throw e;
      if (depth) { dead = { e, commit: committing }; throw e; }
      if (!GONE.test(m) && !read) throw e; // a write that may have run: never twice
      reopen(); return f();
    }
  }
  // libsql rows also get remoteRow (upper-cased keyword names, _metadata); a statement prepared before a reopen is prepared again on the new connection
  const db: DatabaseSync = !retry ? cur : {
    prepare(sql: string) {
      const read = /^\s*select\b/i.test(sql), prep = () => cur.prepare(sql) as unknown as Stmt;
      let s = call(true, prep), g = gen;
      const st = () => { if (g !== gen) { s = prep(); g = gen; } return s; };
      return { get: (...a: unknown[]) => remoteRow(call(read, () => st().get(...a))), all: (...a: unknown[]) => (call(read, () => st().all(...a)) as unknown[]).map(remoteRow), run: (...a: unknown[]) => call(read, () => st().run(...a)) };
    },
    exec: (sql: string) => call(false, () => cur.exec(sql)),
    close: () => cur.close(),
  } as unknown as DatabaseSync;
  function attempt<T>(fn: () => T): T {
    db.exec("BEGIN IMMEDIATE"); // take the write lock up front: claims stay read-then-write atomic across instances on a shared DB
    try { const r = fn(); committing = true; db.exec("COMMIT"); return r; } catch (e) {
      const d = dead; dead = undefined;
      try { db.exec("ROLLBACK"); } catch (r) { if (!d) throw r; } finally { dead = d; } // a dead stream's ROLLBACK fails too: keep its first error
      throw e;
    } finally { committing = false; }
  }
  /** BEGIN/COMMIT around fn, ROLLBACK if it throws. Re-entrant: a nested call just joins the outer transaction. */
  function tx<T>(fn: () => T): T {
    if (depth++ > 0) try { return fn(); } finally { depth--; }
    try {
      try { return attempt(fn); } catch (e) {
        if (!dead || (dead.commit && !GONE.test(text(dead.e)))) throw e; // not a dead stream, or a COMMIT that may have landed
        dead = undefined; reopen(); return attempt(fn); // nothing committed: the whole transaction once more
      }
    } finally { depth--; dead = undefined; }
  }
  return { db, tx };
}

// shortcut: one file per instance (Cloud Run /tmp is memory-backed); state lives as long as the instance, move to Cloud SQL for anything durable.
/** `openIncidents` false (SEED_OPEN_INCIDENTS=off): every full reset, the first seed included, runs no incident: the open ones wait for approval instead (seed/seed.ts). */
export function openDb(path = process.env.DB_PATH ?? join(tmpdir(), "mca-p3.db"), now: () => Date = () => new Date(), o: { openIncidents?: boolean } = {}) {
  // Opt-in only: production already carries TURSO_* vars, so the URL alone must never switch drivers.
  const libsql = process.env.DB_DRIVER === "libsql", url = libsql ? process.env.TURSO_DATABASE_URL : undefined; // libsql + URL → one shared Turso DB, DB_PATH ignored
  // a Vercel instance asked for the shared DB must never fall back to its own file (that is the per-instance bug the shared DB fixes)
  if (libsql && !url && process.env.VERCEL) throw new Error("DB_DRIVER=libsql needs TURSO_DATABASE_URL");
  if (process.env.VERCEL) console.log(JSON.stringify({ db: libsql ? "turso" : "node:sqlite", host: url ? new URL(url).hostname.split(".").slice(-3).join(".") : null })); // which store this instance uses (region suffix only)
  if (!url && path !== ":memory:") mkdirSync(dirname(path), { recursive: true }); // DB_PATH may point into a dir that does not exist yet
  // shortcut: the sync `libsql` driver is cast to DatabaseSync (same prepare/get/all/run/exec/close API); every statement is a blocking round trip remotely, go async if latency hurts.
  // Loaded lazily so node:sqlite runs never touch the native module; DB_DRIVER=libsql without a URL runs it on the local file (parity tests, offline).
  const { db, tx } = connect(() => {
    const d: DatabaseSync = libsql
      ? new (createRequire(import.meta.url)("libsql"))(url || path, { authToken: process.env.TURSO_AUTH_TOKEN }) as DatabaseSync
      : new Sqlite(path);
    d.exec("PRAGMA foreign_keys = ON"); // per connection; a no-op inside a transaction, so before any BEGIN
    return d;
  }, libsql);
  migrate(db, tx);

  const ctx: Ctx = { db, now, tx };
  const audit = auditRepo(ctx), settings = settingsRepo(ctx, audit), profile = profileRepo(ctx, settings.get);
  const insight = insightRepo(ctx, profile, audit), quality = qualityRepo(ctx);
  // urgency.recompute is bound late: the urgency repo needs schedules, which need calls (a call to it runs only after openDb returns)
  const recompute: Recompute = (id, before, e) => urgency.recompute(id, before, e);
  const handoffs = handoffsRepo(ctx, audit, profile.many, settings.get, insight, quality.ticketInsights, recompute);
  const calls = callsRepo(ctx, profile, handoffs, audit, settings.get, recompute), incidents = incidentsRepo(ctx, handoffs, profile, settings.get), rings = ringsRepo(ctx, calls, profile, handoffs);
  const merchants = merchantsRepo(ctx, profile, audit, calls, handoffs, incidents, settings.get);
  const master = masterRepo(ctx, profile.list);
  const views = viewsRepo(ctx, merchants, handoffs, incidents, quality), replay = replayRepo(ctx, profile, settings.get), schedules = schedulesRepo(ctx, profile, calls, settings.get, replay.busy, insight, rings);
  const orchestrations = orchestrationsRepo(ctx, profile, schedules, audit, settings.get), spend = spendRepo(ctx);
  const noti = notiRepo(ctx, profile, audit, insight, settings.get);
  const thresholds = thresholdsRepo(ctx, { profile, settings, audit, merchants });
  const speaker = speakerRepo(ctx, audit);
  const urgency = urgencyRepo(ctx, profile, schedules, audit, handoffs);

  const day = () => now().toISOString().slice(0, 10);
  /** Re-seeds merchants and everything under them; settings (and their audit) survive. Returns the merchant count. */
  function reset(): number {
    return tx(() => {
      clearAll(db); const n = seed(db, now(), undefined, undefined, o.openIncidents); urgency.seedHistory();
      // mlRunAt: the last daily run the history already holds (the next one is due at the next 02:00, urgency.daily); mlVersion: the scorer that wrote it
      db.prepare("INSERT OR REPLACE INTO meta(k, v) VALUES('seedDay', ?), ('seedAt', ?), ('mlRunAt', ?), ('mlVersion', ?)").run(day(), now().toISOString(), lastRunAt(now()).toISOString(), ILLUSTRATIVE_VERSION); return n;
    });
  }
  /** Between two tries on the live phone: the liveDemo merchant back to its seed (its calls, notices, flags, verify lock and schedules go with it; the cascade deletes them). */
  function resetLive(): void {
    tx(() => { db.prepare("DELETE FROM merchants WHERE id = ?").run(LIVE_DEMO_ID); seed(db, now(), undefined, new Set([LIVE_DEMO_ID])); urgency.seedHistory([LIVE_DEMO_ID]); });
  }
  // Seed once per DB, never again automatically: reopening keeps users' writes, future appointments and DNC flags. Re-checked under the write lock so concurrent cold starts seed once.
  // A hero added to the seed later is inserted on its own into a DB seeded before it existed (one read when nothing is missing).
  tx(() => {
    if (!db.prepare("SELECT 1 FROM meta WHERE k = 'seedDay'").get()) { reset(); return; }
    const missing = (db.prepare("SELECT value AS id FROM json_each(?) WHERE value NOT IN (SELECT id FROM merchants)").all(JSON.stringify(LATE_HEROES)) as { id: string }[]).map(r => r.id);
    if (missing.length) seed(db, now(), undefined, new Set(missing));
    // the daily score history arrived after the first seed: once, for every merchant with no daily score yet (anh Tân's seeded scores keep his live state;
    // his history comes with his next reset). 1 read per cold start; under the write lock, so concurrent cold starts write it once.
    // A history written by an older scorer (mlVersion) is rewritten once with this one: every daily row but anh Tân's (his series is hand-set, his live state
    // stays; /phone/reset re-seeds him). "Chấm lại ngay" rows stay. Otherwise a DB already backfilled keeps the rows it has.
    const stale = (db.prepare("SELECT v FROM meta WHERE k = 'mlVersion'").get() as { v: string } | undefined)?.v !== ILLUSTRATIVE_VERSION;
    if (stale || !db.prepare("SELECT 1 FROM meta WHERE k = 'mlRunAt'").get()) {
      if (stale) db.prepare("DELETE FROM predictions WHERE rescore_id IS NULL AND merchant_id <> ?").run(LIVE_DEMO_ID);
      urgency.seedHistory((db.prepare("SELECT id FROM merchants WHERE id NOT IN (SELECT merchant_id FROM predictions WHERE rescore_id IS NULL)").all() as { id: string }[]).map(r => r.id));
      db.prepare("INSERT OR REPLACE INTO meta(k, v) VALUES('mlRunAt', ?), ('mlVersion', ?)").run(lastRunAt(now()).toISOString(), ILLUSTRATIVE_VERSION);
    } else if (missing.length) urgency.seedHistory(missing);
    // the illustrative review history arrived after the first seed: inserted once (1 read per cold start, 1 insert the first time)
    if (!db.prepare("SELECT 1 FROM review_labels WHERE source = 'seed' LIMIT 1").get()) seedReviewLabels(db, now());
  });

  return { tx, reset, resetLive, now, raw: db, repos: { rings, master, merchants, profile, calls, handoffs, incidents, settings, audit, views, schedules, replay, orchestrations, insight, spend, noti, speaker, quality, thresholds, urgency }, close: () => db.close() };
}
export type Db = ReturnType<typeof openDb>;
