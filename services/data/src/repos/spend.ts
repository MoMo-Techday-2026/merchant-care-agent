import { row, type Ctx } from "./ctx.js";

export const SPEND_KINDS = ["live", "auto", "tts", "stt"] as const;
export type SpendKind = (typeof SPEND_KINDS)[number];

/** Daily spend counters in the shared DB (migration 013): every instance draws on one budget and a restart keeps the count. Day = Vietnam calendar day. */
export function spendRepo({ db, now }: Ctx) {
  const day = () => new Date(now().getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
  const used = (d: string, kind: SpendKind) => row<{ used: number }>(db, "SELECT used FROM spend WHERE day = ? AND kind = ?", d, kind)?.used ?? 0;
  return {
    /** Adds `n` to today's `kind` unless that passes `cap` (no cap = always adds); n = 0 only reads. One atomic statement, plus a read when refused. */
    take(kind: SpendKind, n: number, cap?: number): { ok: boolean; left: number } {
      const d = day(), limit = cap ?? Number.MAX_SAFE_INTEGER;
      if (n > 0) {
        const r = row<{ used: number }>(db, `INSERT INTO spend(day, kind, used) SELECT ?1, ?2, ?3 WHERE ?3 <= ?4
          ON CONFLICT(day, kind) DO UPDATE SET used = used + excluded.used WHERE used + excluded.used <= ?4 RETURNING used`, d, kind, n, limit);
        if (r) return { ok: true, left: limit - r.used };
      }
      const u = used(d, kind);
      return { ok: n <= 0 && u < limit, left: limit - u };
    },
  };
}
export type SpendRepo = ReturnType<typeof spendRepo>;
