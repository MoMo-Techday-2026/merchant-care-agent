import { labelText, segment, type MasterData, type MasterKey, type MasterValues, type MerchantProfile, type SegmentResult } from "@mca/shared";
import { run, type Ctx } from "./ctx.js";
import type { AuditInput, AuditRepo } from "./audit.js";
import type { ProfileRepo } from "./profile.js";

export const INSIGHT_ACTOR = "Cập nhật hồ sơ";
const tag = (s: SegmentResult) => labelText(s);
export interface InsightChange { set?: MasterValues; inc?: Partial<Record<MasterKey, number>> }
export interface InsightWrite { merchantId: string; master: MasterData; audits: AuditInput[] }

/** Insight write-back (rules, not an agent): merge an outcome into every store's master data → re-score → audit (and a group change row when the label moves). Joins the caller's tx. */
export function insightRepo({ db, now, tx }: Ctx, profile: ProfileRepo, audit: AuditRepo) {
  /** No DB access: the merged master, the profile as a re-read would see it, and the rows save() writes. undefined = no master data. */
  function apply(m: MerchantProfile, change: InsightChange, reason: string): { profile: MerchantProfile; before: SegmentResult; after: SegmentResult; write: InsightWrite } | undefined {
    if (!m.master) return undefined; // shortcut: every seeded/registered merchant has master data
    const inc = Object.entries(change.inc ?? {}) as [MasterKey, number][];
    // shortcut: multi-store merchants get the outcome on every store; route per store once tickets carry a store code
    const merged = { ...m.master, stores: m.master.stores.map(s => ({ ...s, data: { ...s.data, ...change.set, ...Object.fromEntries(inc.map(([k, n]) => [k, (Number(s.data[k]) || 0) + n])) } })) };
    const master = JSON.parse(JSON.stringify(merged)) as MasterData; // exactly what the stored JSON reads back as
    const before = m.segment!, after = segment({ ...m, master }, now()); // segment() scores master + override only: the same result as re-reading the profile
    const audits: AuditInput[] = [{ actor: INSIGHT_ACTOR, entity: "merchant", entityId: m.id, action: "insight_written", before: tag(before), after: tag(after), reason: reason.slice(0, 300) }];
    if (before.group !== after.group) audits.push({ actor: INSIGHT_ACTOR, entity: "merchant", entityId: m.id, action: "group_auto", before: before.group, after: after.group, reason: reason.slice(0, 300) });
    return { profile: { ...m, master, segment: after }, before, after, write: { merchantId: m.id, master, audits } };
  }
  /** Two statements for any number of writes: each merchant's last master, then every audit row in order. */
  function save(ws: InsightWrite[]): void {
    if (!ws.length) return;
    const last = Object.fromEntries(ws.map(w => [w.merchantId, JSON.stringify(w.master)]));
    run(db, "UPDATE merchants SET master_data = (SELECT value FROM json_each(?1) WHERE key = merchants.id) WHERE id IN (SELECT key FROM json_each(?1))", JSON.stringify(last));
    audit.addMany(ws.flatMap(w => w.audits));
  }
  return {
    apply, save,
    write(merchantId: string, change: InsightChange, reason: string): { before: SegmentResult; after: SegmentResult } | undefined {
      return tx(() => {
        const m = profile.get(merchantId), r = m && apply(m, change, reason);
        if (!r) return undefined;
        save([r.write]);
        return { before: r.before, after: r.after };
      });
    },
  };
}
export type InsightRepo = ReturnType<typeof insightRepo>;
