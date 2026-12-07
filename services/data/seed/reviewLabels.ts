import type { DatabaseSync } from "node:sqlite";
import { ABC_MODEL_VERSION, type Group, type LabelQueue } from "@mca/shared";

/** Illustrative history of Ops group reviews ("lượt duyệt") over the last 60 days, shown only as band totals under a "minh họa" badge.
 * Merchants: non-hero, 120+ days old, not in today's queue (so no label predates its merchant and no queued merchant shows a past decision). */
export const LABEL_MERCHANTS: readonly string[] = [
  ...[2, 3, 4, 5, 6, ...Array.from({ length: 19 }, (_, i) => 11 + i)].map(n => `M-${String(n).padStart(6, "0")}`),
  ...Array.from({ length: 28 }, (_, i) => i + 1).filter(n => ![9, 10, 14].includes(n)).map(n => `M4B-${String(n).padStart(6, "0")}`)];
const BY = ["ĐINH QUỐC BẢO", "TRẦN BẢO VY", "ĐINH QUỐC BẢO", "TRẦN BẢO VY", "VŨ THANH HÀ"];
/** [band, labels, kept by Ops, queue]. At and above 70% the merchants were only reviewed through the random sample, so those labels are 'audit'; 'none' = Đổi nhóm outside the queue (reference only).
 * At 0,70 this yields "hạ xuống 0,65" (65–69%: 48/50, Wilson 0,865); at 0,65 it yields "giữ" (60–64%: Wilson 0,69), so an approval does not flip back. */
export const LABEL_SHAPE: readonly [band: number, n: number, kept: number, queue: LabelQueue][] = [[50, 18, 12, "low"], [55, 14, 10, "low"], [60, 33, 28, "low"], [65, 50, 48, "low"],
  [70, 31, 30, "audit"], [75, 18, 18, "audit"], [80, 6, 6, "audit"], [85, 4, 4, "audit"], [70, 3, 1, "none"], [75, 2, 0, "none"], [80, 1, 0, "none"]];

/** 180 deterministic labels relative to `now`, inserted in one statement; the JOIN skips any merchant this DB lacks, so a cold start never trips a foreign key. Returns the rows inserted. */
export function seedReviewLabels(db: DatabaseSync, now: Date): number {
  const rows: unknown[][] = [];
  let i = 0;
  for (const [band, n, kept, queue] of LABEL_SHAPE) for (let k = 0; k < n; k++, i++) {
    const keep = k < kept, ai: Group = band < 75 ? (i % 6 === 0 ? "A" : "B") : (["A", "B", "C"] as const)[i % 3]!, ops: Group = keep ? ai : ai === "B" ? (i % 2 ? "A" : "C") : "B";
    const at = new Date(now.getTime() - (1 + (i * 13) % 59) * 86_400_000 - (i % 8) * 3_600_000).toISOString();
    const reason = queue === "none" ? "Đổi nhóm sau khi gặp chủ quán" : keep ? "Đồng ý nhóm AI đề xuất" : "Ops chốt lại sau khi gọi xác minh";
    rows.push([LABEL_MERCHANTS[i % LABEL_MERCHANTS.length], at, BY[i % BY.length], ai, band + (i % 5), ops, queue === "none" ? 0 : 1, queue, reason]);
  }
  const v = (k: number) => `json_extract(j.value, '$[${k}]')`;
  return Number(db.prepare(`INSERT INTO review_labels(merchant_id, at, "by", ai_group, ai_pct, ops_group, explicit, queue, threshold_at, model_version, reason, source)
    SELECT ${[0, 1, 2, 3, 4, 5, 6, 7].map(v).join(", ")}, 0.7, ?, ${v(8)}, 'seed' FROM json_each(?) j JOIN merchants m ON m.id = ${v(0)} ORDER BY j.key`)
    .run(ABC_MODEL_VERSION, JSON.stringify(rows)).changes);
}
