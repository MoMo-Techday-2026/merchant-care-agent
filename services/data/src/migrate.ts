import { readdirSync, readFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";

const DIR = new URL("../migrations/", import.meta.url);

/** Applies every unapplied migrations/NNN_*.sql in order, all in one tx (BEGIN IMMEDIATE via openDb) sent as one script: a remote DB pays one round trip per statement. Returns the versions applied now. */
export function migrate(db: DatabaseSync, tx: <T>(fn: () => T) => T): string[] {
  db.exec("CREATE TABLE IF NOT EXISTS schema_migrations(version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)");
  const doneNow = () => new Set(db.prepare("SELECT version FROM schema_migrations").all().map(r => (r as { version: string }).version));
  const files = readdirSync(DIR).filter(f => f.endsWith(".sql")).sort().map(f => ({ f, version: f.split("_")[0]! })), done = doneNow();
  if (files.every(m => done.has(m.version))) return [];
  return tx(() => {
    // Re-check under the write lock: another instance sharing the DB may have applied some since `done` was read.
    const again = doneNow(), todo = files.filter(m => !again.has(m.version)), at = new Date().toISOString();
    if (todo.length) db.exec(todo.map(m => `${readFileSync(new URL(m.f, DIR), "utf8")};\nINSERT INTO schema_migrations(version, applied_at) VALUES('${m.version}', '${at}');`).join("\n"));
    return todo.map(m => m.version);
  });
}
