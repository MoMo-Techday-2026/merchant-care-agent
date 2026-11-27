import type { DatabaseSync } from "node:sqlite";
import { segment, sentimentFrom, type CallRecord, type EnrichResult, type Group, type MerchantProfile, type RuleConfig, type Sentiment } from "@mca/shared";
import { row, rows, type Ctx } from "./ctx.js";

const DAY = 86400000;
interface MRow { id: string; store_name: string; owner_name: string; salutation: string | null; phone: string; id_last4: string; industry: string | null; province: string | null; district: string; owner_birth_year: number | null;
  purchase_channel: MerchantProfile["purchaseChannel"]; app_open_days30: number; purchased_at: string; delivered_at: string | null; mapped_at: string | null; first_txn_at: string | null; churned_at: string | null }
interface DevRow { online: number; offline_since: string | null; battery_pct: number | null; connection: string; sim_expires_at: string | null }
const opt = <K extends string>(k: K, v: string | null) => (v ? { [k]: v } : {}) as { [P in K]?: string };

/** The only place a MerchantProfile is built: merchant row + flags + override + care events + worst device + 30-day transactions + incident + touchpoints. */
export function profileOf(db: DatabaseSync, id: string, now: Date, cfg: RuleConfig): MerchantProfile | undefined {
  const m = row<MRow>(db, "SELECT * FROM merchants WHERE id = ?", id); if (!m) return undefined;
  const ago = (days: number) => new Date(now.getTime() - days * DAY).toISOString();
  const flags = new Set(rows<{ flag: string }>(db, "SELECT flag FROM merchant_flags WHERE merchant_id = ?", id).map(r => r.flag));
  const ov = row<{ group: Group; reason: string; at: string }>(db, "SELECT grp AS \"group\", reason, at FROM group_overrides WHERE merchant_id = ?", id);
  const ev = Object.fromEntries(rows<{ kind: string; n: number }>(db, "SELECT kind, count(*) AS n FROM care_events WHERE merchant_id = ? AND at >= ? GROUP BY kind", id, ago(cfg.historyDays)).map(r => [r.kind, r.n]));
  const devs = rows<DevRow>(db, "SELECT online, offline_since, battery_pct, connection, sim_expires_at FROM devices WHERE merchant_id = ?", id);
  const transactions = rows<MerchantProfile["transactions"][number]>(db,
    "SELECT at, amount, status FROM transactions WHERE merchant_id = ? AND at BETWEEN ? AND ? ORDER BY at", id, ago(30), now.toISOString());
  const inc = row<{ id: string; title: string; approvedMessage: string; etaText: string }>(db, `SELECT i.id, i.title, i.approved_message AS approvedMessage, i.eta_text AS etaText FROM incidents i
    JOIN incident_merchants im ON im.incident_id = i.id WHERE im.merchant_id = ? AND i.status IN ('NOTIFYING','MITIGATED') ORDER BY i.created_at DESC, i.rowid DESC LIMIT 1`, id);
  const closed = row<{ at: string | null }>(db, "SELECT max(i.resolved_at) AS at FROM incidents i JOIN incident_merchants im ON im.incident_id = i.id WHERE im.merchant_id = ?", id)?.at;
  const sent = sentimentFrom(rows<{ at: string; sentiment: Sentiment }>(db, "SELECT at, sentiment FROM touchpoints WHERE merchant_id = ? AND sentiment IS NOT NULL", id), now, cfg);
  const lastPro = row<{ at: string | null }>(db, "SELECT max(at) AS at FROM touchpoints WHERE merchant_id = ? AND proactive = 1", id)?.at;
  // Live reservations represent issued attempts, including legacy rows written ahead of the wall clock.
  const proactiveCalls30d = row<{ n: number }>(db,
    `SELECT (SELECT count(*) FROM calls WHERE merchant_id = ?1 AND outbound_slot = 1 AND started_at >= ?2) +
      (SELECT count(*) FROM touchpoints t WHERE t.merchant_id = ?1 AND t.counts_toward_cap = 1 AND t.at BETWEEN ?2 AND ?3
        AND NOT EXISTS (SELECT 1 FROM calls c WHERE c.id = t.call_id AND c.outbound_slot = 1)) AS n`,
    id, ago(30), now.toISOString())!.n;
  const callLog: CallRecord[] = rows<{ id: string; direction: CallRecord["direction"]; at: string; trigger: string; reason: string; tsum: string | null; tsent: Sentiment | null; issue: string | null; action: string | null;
    self: number | null; outcome: EnrichResult["selfServiceOutcome"] | null; human: number | null; csum: string | null; sat: number | null; dnc: number | null }>(db,
    `SELECT t.call_id AS id, c.direction, t.at, t."trigger", c.reason, t.summary AS tsum, coalesce(t.sentiment, c.sentiment) AS tsent, c.issue, c.action_taken AS action, c.self_resolved AS self, c.self_service_outcome AS outcome, c.needs_human AS human,
       c.summary AS csum, c.satisfaction AS sat, c.dnc_requested AS dnc FROM touchpoints t JOIN calls c ON c.id = t.call_id WHERE t.merchant_id = ? ORDER BY t.at DESC LIMIT 10`, id)
    .reverse().map(r => ({ id: r.id, direction: r.direction, startedAt: r.at, trigger: r.trigger, reason: r.reason, transcript: [], actions: [],
      enrich: { issue: (r.issue ?? "none") as EnrichResult["issue"], actionTaken: r.action ?? "", selfResolved: !!r.self, ...(r.outcome ? { selfServiceOutcome: r.outcome } : {}), needsHuman: !!r.human,
        summary: r.csum ?? r.tsum ?? "", sentiment: r.tsent ?? "neutral", satisfaction1to5: r.sat, doNotCallRequested: !!r.dnc } }));

  const off = devs.filter(d => !d.online), sims = devs.filter(d => d.connection === "SIM" && d.sim_expires_at), bats = devs.flatMap(d => (d.battery_pct == null ? [] : [d.battery_pct]));
  const offSince = Math.min(...off.map(d => (d.offline_since ? new Date(d.offline_since).getTime() : now.getTime())));
  const p: MerchantProfile = {
    id: m.id, storeName: m.store_name, ownerName: m.owner_name, phone: m.phone, idLast4: m.id_last4, district: m.district, purchaseChannel: m.purchase_channel, appOpenDays30: m.app_open_days30,
    selfServe: { success180: ev.self_success ?? 0, fail180: ev.guidance_failed ?? 0, foVisits180: ev.fo_visit ?? 0 },
    device: { soundboxOnline: off.length === 0, offlineSinceDays: off.length ? Math.max(0, Math.floor((now.getTime() - offSince) / DAY)) : 0,
      simExpiresInDays: sims.length ? Math.min(...sims.map(d => Math.floor((new Date(d.sim_expires_at!).getTime() - now.getTime()) / DAY))) : 9999, // no SIM device: never "expiring"
      batteryPct: bats.length ? Math.min(...bats) : 100 },
    lifecycle: { purchasedAt: m.purchased_at, ...opt("deliveredAt", m.delivered_at), ...opt("mappedAt", m.mapped_at), ...opt("firstTxnAt", m.first_txn_at), ...opt("churnedAt", m.churned_at) },
    transactions, proactiveCalls30d, ...(inc ? { openIncident: inc } : {}), ...(closed ? { lastIncidentClosedAt: closed } : {}), ...(lastPro ? { lastProactiveTouchAt: lastPro } : {}), ...(sent.lastNegativeAt ? { lastNegativeAt: sent.lastNegativeAt } : {}),
    ...(m.salutation ? { salutation: m.salutation } : {}), ...(m.province ? { province: m.province } : {}), ...(m.industry ? { industry: m.industry } : {}), ...(m.owner_birth_year ? { ownerBirthYear: m.owner_birth_year } : {}),
    sentimentHistory: sent.value, flags: { doNotCall: flags.has("do_not_call"), holdout: flags.has("holdout"), suspectedFraud: flags.has("suspected_fraud") },
    ...(ov ? { groupOverride: ov } : {}), callLog,
  };
  return { ...p, segment: segment(p, now, cfg) };
}

export function profileRepo({ db, now }: Ctx, cfg: () => RuleConfig) {
  return {
    get: (id: string) => profileOf(db, id, now(), cfg()),
    /** Heroes (M-H*) first. */
    list: (): MerchantProfile[] => { const c = cfg(), t = now(); return rows<{ id: string }>(db, "SELECT id FROM merchants ORDER BY id NOT LIKE 'M-H%', id").map(r => profileOf(db, r.id, t, c)!); },
  };
}
export type ProfileRepo = ReturnType<typeof profileRepo>;
