import { nextNurtureAt, planTouch, stageOf, type DeviceView, type DncRow, type Group, type Merchant360, type MerchantFlag, type MerchantProfile, type MerchantRow, type RuleConfig, type TouchpointView, type User } from "@mca/shared";
import { row, rows, run, type Ctx } from "./ctx.js";
import type { AuditRepo } from "./audit.js";
import type { CallsRepo } from "./calls.js";
import type { HandoffsRepo } from "./handoffs.js";
import type { IncidentsRepo } from "./incidents.js";
import type { ProfileRepo } from "./profile.js";

const DAY = 86400000;
const HUB_FLAG: Record<string, MerchantFlag> = { do_not_call: "DO_NOT_CALL", holdout: "HOLDOUT", suspected_fraud: "SUSPENDED", high_value: "HIGH_VALUE", open_complaint: "OPEN_COMPLAINT", churn_intent: "CHURN_INTENT" };
export interface RowFilter { review?: boolean; group?: Group; q?: string }

export function merchantsRepo(ctx: Ctx, profile: ProfileRepo, audit: AuditRepo, calls: CallsRepo, handoffs: HandoffsRepo, incidents: IncidentsRepo, cfg: () => RuleConfig) {
  const { db, now, tx } = ctx;
  const hasDnc = (id: string) => !!row(db, "SELECT 1 FROM merchant_flags WHERE merchant_id = ? AND flag = 'do_not_call'", id);

  function rowOf(p: MerchantProfile, c: RuleConfig, at: Date): MerchantRow {
    const m = row<{ owner_name: string; phone_masked: string | null; industry: string | null; province: string | null }>(db, "SELECT owner_name, phone_masked, industry, province FROM merchants WHERE id = ?", p.id)!;
    const t = (days: number) => new Date(at.getTime() - days * DAY).toISOString();
    const s = row<{ n7: number | null; n28: number | null; last: string | null }>(db, `SELECT sum(at >= ?) AS n7, sum(at >= ?) AS n28, max(at) AS last FROM transactions WHERE merchant_id = ? AND status = 'success' AND at <= ?`, t(7), t(28), p.id, at.toISOString())!;
    const flags = rows<{ flag: string }>(db, "SELECT flag FROM merchant_flags WHERE merchant_id = ?", p.id).map(r => HUB_FLAG[r.flag]!);
    const d = planTouch(p, at, c), seg = p.segment!;
    return { id: p.id, storeName: p.storeName, ownerName: m.owner_name, salutation: p.salutation ?? "anh/chị", phoneMasked: m.phone_masked ?? "", industry: p.industry ?? "", province: p.province ?? "", district: p.district,
      stage: stageOf(p, at), group: seg.group, rule: seg.rule, confidence: seg.confidence, needsReview: seg.confidence < c.lowConfidence && !p.groupOverride, overridden: !!p.groupOverride, careOverride: p.groupOverride?.group ?? null,
      flags: p.openIncident ? [...flags, "INCIDENT_AFFECTED"] : flags, sentiment: p.sentimentHistory, touch: d.touch, ...(d.skipped ? { skipped: d.skipped } : {}),
      lastTouchAt: row<{ at: string | null }>(db, "SELECT max(at) AS at FROM touchpoints WHERE merchant_id = ? AND \"trigger\" != 'sentiment_history'", p.id)!.at,
      stats: { txn7d: s.n7 ?? 0, txnAvg28d: Math.round((s.n28 ?? 0) / 4), lastTxnAt: s.last }, openIncidentId: p.openIncident?.id ?? null,
      openHandoffs: row<{ n: number }>(db, "SELECT count(*) AS n FROM handoffs WHERE merchant_id = ? AND status != 'done'", p.id)!.n };
  }
  const rowsOf = (f: RowFilter = {}): MerchantRow[] => {
    const c = cfg(), at = now(), q = f.q?.trim().toLowerCase();
    return profile.list().map(p => rowOf(p, c, at)).filter(r => (!f.review || r.needsReview) && (!f.group || r.group === f.group)
      && (!q || r.id.toLowerCase().includes(q) || r.storeName.toLowerCase().includes(q) || r.phoneMasked.includes(q)));
  };

  return {
    rows: rowsOf, rowOf,
    /** id, phone, or last 3 phone digits; at most 5. */
    lookup: (q: string) => rows<{ id: string; storeName: string; phoneMasked: string }>(db,
      "SELECT id, store_name AS storeName, coalesce(phone_masked, '') AS phoneMasked FROM merchants WHERE lower(id) = lower(?1) OR phone = ?1 OR (length(?1) = 3 AND substr(phone, -3) = ?1) ORDER BY id LIKE 'M-H%' DESC, id LIMIT 5", q.trim()),
    exists: (id: string) => !!row(db, "SELECT 1 FROM merchants WHERE id = ?", id),

    /** FR-04: Care-lead override (null clears it); the audit row keeps the reason as a learning label. */
    setGroup(id: string, group: Group | null, reason: string, by: string): void {
      tx(() => {
        const before = profile.get(id)!.segment!.group;
        if (group) run(db, `INSERT INTO group_overrides(merchant_id, grp, reason, "by", at) VALUES(?,?,?,?,?) ON CONFLICT(merchant_id) DO UPDATE SET grp = excluded.grp, reason = excluded.reason, "by" = excluded."by", at = excluded.at`, id, group, reason, by, now().toISOString());
        else run(db, "DELETE FROM group_overrides WHERE merchant_id = ?", id);
        audit.add({ actor: by, entity: "merchant", entityId: id, action: "group_override", before, after: group ?? `auto ${profile.get(id)!.segment!.group}`, reason });
      });
    },
    /** FR-19: false when the flag already had that value (no audit row, the shown reason stays). */
    setDnc(id: string, on: boolean, reason: string, by: string): boolean {
      if (hasDnc(id) === on) return false;
      tx(() => {
        if (on) run(db, "INSERT INTO merchant_flags(merchant_id, flag, set_at, reason) VALUES(?, 'do_not_call', ?, ?)", id, now().toISOString(), reason);
        else run(db, "DELETE FROM merchant_flags WHERE merchant_id = ? AND flag = 'do_not_call'", id);
        audit.add({ actor: by, entity: "merchant", entityId: id, action: on ? "dnc_on" : "dnc_off", before: String(!on), after: String(on), reason });
      });
      return true;
    },
    /** Merchants on the list now plus every merchant whose DNC was ever toggled; reason = the latest audit row. */
    dncList(): DncRow[] {
      const log = audit.list("merchant").filter(a => a.kind === "dnc_on" || a.kind === "dnc_off"); // newest first
      const ids = new Set([...rows<{ merchant_id: string }>(db, "SELECT merchant_id FROM merchant_flags WHERE flag = 'do_not_call'").map(r => r.merchant_id), ...log.map(a => a.entityId)]);
      return [...ids].flatMap(id => {
        const m = row<{ store_name: string }>(db, "SELECT store_name FROM merchants WHERE id = ?", id); if (!m) return [];
        const last = log.find(a => a.entityId === id);
        return [{ id, storeName: m.store_name, doNotCall: hasDnc(id), reason: last?.reason ?? "Dữ liệu seed: merchant đã yêu cầu trước đây", at: last?.at ?? null }];
      });
    },

    detail(id: string): Merchant360 | undefined {
      const p = profile.get(id); if (!p) return undefined;
      const c = cfg(), at = now();
      const devices = rows<Omit<DeviceView, "online"> & { online: number }>(db, `SELECT id, serial, model, connection, online, offline_since AS offlineSince, battery_pct AS batteryPct, sim_provider AS simProvider, sim_expires_at AS simExpiresAt,
        firmware, last_heartbeat_at AS lastHeartbeatAt FROM devices WHERE merchant_id = ? ORDER BY id`, id).map(d => ({ ...d, online: !!d.online }));
      const touchpoints = rows<Omit<TouchpointView, "proactive" | "countsTowardCap"> & { proactive: number; countsTowardCap: number }>(db, `SELECT id, at, channel, "trigger", proactive, counts_toward_cap AS countsTowardCap, outcome, sentiment, summary, call_id AS callId,
        incident_id AS incidentId FROM touchpoints WHERE merchant_id = ? AND "trigger" != 'sentiment_history' ORDER BY at DESC, id DESC LIMIT 50`, id).map(t => ({ ...t, proactive: !!t.proactive, countsTowardCap: !!t.countsTowardCap }));
      const txnDaily = rows<{ date: string; count: number; amount: number }>(db, `SELECT date(at, '+7 hours') AS date, count(*) AS count, sum(amount) AS amount FROM transactions
        WHERE merchant_id = ? AND status = 'success' AND at BETWEEN ? AND ? GROUP BY date ORDER BY date`, id, new Date(at.getTime() - 90 * DAY).toISOString(), at.toISOString());
      return { merchant: { ...p, transactions: p.transactions.slice(-50) }, // the 30-day ledger drives the rules; the screen only needs the recent tail (+ txnDaily)
        row: rowOf(p, c, at), segment: p.segment!, decision: planTouch(p, at, c), nextNurtureAt: p.lastProactiveTouchAt ? nextNurtureAt(p, c).toISOString() : null,
        devices, txnDaily, touchpoints, calls: calls.list({ merchantId: id, limit: 20 }), handoffs: handoffs.forMerchant(id), incidents: incidents.forMerchant(id), audit: audit.list("merchant", id) };
    },
    users: (): User[] => rows<Omit<User, "active"> & { active: number }>(db, "SELECT id, name, email, role, team, region, active FROM users ORDER BY id").map(u => ({ ...u, active: !!u.active })),
  };
}
export type MerchantsRepo = ReturnType<typeof merchantsRepo>;
