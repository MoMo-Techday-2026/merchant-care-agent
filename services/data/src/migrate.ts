import { readdirSync, readFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";

const DIR = new URL("../migrations/", import.meta.url);

/** Applies every unapplied migrations/NNN_*.sql in order, each in its own tx. Returns the versions applied now. */
export function migrate(db: DatabaseSync, tx: <T>(fn: () => T) => T): string[] {
  db.exec("CREATE TABLE IF NOT EXISTS schema_migrations(version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)");
  const done = new Set(db.prepare("SELECT version FROM schema_migrations").all().map(r => (r as { version: string }).version));
  const applied: string[] = [];
  for (const f of readdirSync(DIR).filter(f => f.endsWith(".sql")).sort()) {
    const version = f.split("_")[0]!;
    if (done.has(version)) continue;
    tx(() => { db.exec(readFileSync(new URL(f, DIR), "utf8")); db.prepare("INSERT INTO schema_migrations(version, applied_at) VALUES(?, ?)").run(version, new Date().toISOString()); });
    applied.push(version);
  }
  return applied;
}
