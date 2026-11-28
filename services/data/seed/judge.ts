import { readFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import type { CallJudge, CallReview } from "@mca/shared";

/** Đánh giá độc lập 29/11: the judge's scores for seeded calls and a set of human re-scores on the same criteria, generated once by gen-judge.ts.
 * Reset reads this file: it never calls the LLM. `at` is stamped from each call's own time. */
export const SEED_JUDGE: { judges: Record<string, Omit<CallJudge, "at">>; reviews: Record<string, Omit<CallReview, "at">> } = JSON.parse(readFileSync(new URL("./judge.json", import.meta.url), "utf8"));

const lit = (v: unknown) => `'${JSON.stringify(v).replaceAll("'", "''")}'`; // our own seed JSON as an SQL literal
/** One script = one round trip on a remote DB. Calls the seed did not insert (window, time of day) are skipped by the WHERE. */
export function seedJudge(db: DatabaseSync): void {
  const j = lit(SEED_JUDGE.judges), r = lit(SEED_JUDGE.reviews);
  db.exec(`UPDATE calls SET judge = json_set((SELECT value FROM json_each(${j}) WHERE key = calls.id), '$.at', coalesce(finished_at, ended_at, started_at)) WHERE quality IS NOT NULL AND id IN (SELECT key FROM json_each(${j}));
    UPDATE calls SET review = json_set((SELECT value FROM json_each(${r}) WHERE key = calls.id), '$.at', strftime('%Y-%m-%dT%H:%M:%fZ', coalesce(finished_at, ended_at, started_at), '+25 minutes')) WHERE judge IS NOT NULL AND id IN (SELECT key FROM json_each(${r}));`);
}
