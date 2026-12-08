import type { DatabaseSync } from "node:sqlite";
import { randomTraffic, segment, sentimentFrom, urgencyOf, type CallRecord, type DeviceConfirmation, type ShopClosed, type EnrichResult, type Group, type MasterData, type MerchantProfile, type RuleConfig, type Sentiment, type UrgencyInput, type HandoffResult, type HandoffTeam, type MutableCode, type PredictionModel } from "@mca/shared";
import { row, rows, type Ctx } from "./ctx.js";

const DAY = 86400000;
interface MRow { id: string; store_name: string; owner_name: string; salutation: string | null; phone: string; id_last4: string; industry: string | null; province: string | null; district: string; owner_birth_year: number | null;
  purchase_channel: MerchantProfile["purchaseChannel"]; app_open_days30: number; purchased_at: string; delivered_at: string | null; mapped_at: string | null; first_txn_at: string | null; churned_at: string | null; master_data: string | null;
  device_confirmation: string | null; shop_closed: string | null; verify_locked_until?: string | null; group_review?: string | null;
  u_preds: string; u_mutes: string; u_tickets: string; // urgency inputs as JSON arrays (folded into the merchants read: no extra statement)
  j_flags: string; j_ov: string | null; j_evs: string; last_pro: string | null; last_rec: string | null; n_slots: number; n_capped: number }
interface DevRow { online: number; offline_since: string | null; battery_pct: number | null; connection: string; sim_expires_at: string | null }
const opt = <K extends string>(k: K, v: string | null) => (v ? { [k]: v } : {}) as { [P in K]?: string };

const IN = "IN (SELECT value FROM json_each(?))"; // one bound JSON array instead of N placeholders
/** Rows grouped by merchant id, in query order. */
function by<T extends { mid: string }>(rs: T[]): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const { mid, ...r } of rs) { const l = m.get(mid); if (l) l.push(r as T); else m.set(mid, [r as T]); }
  return m;
}
const one = <T extends { mid: string }>(rs: T[]) => new Map(rs.map(({ mid, ...r }) => [mid, r as Omit<T, "mid">]));

/** The only place a MerchantProfile is built: merchant row + flags + override + care events + worst device + 30-day transactions + incident + touchpoints. */
export function profileOf(db: DatabaseSync, id: string, now: Date, cfg: RuleConfig): MerchantProfile | undefined {
  return profilesOf(db, [id], now, cfg)[0];
}

/** Set-based: the same fixed number of queries for 1 or N merchants (a shared remote DB pays one round trip per statement). Unknown ids are dropped; order follows `ids`. */
export function profilesOf(db: DatabaseSync, ids: string[], now: Date, cfg: RuleConfig): MerchantProfile[] {
  if (!ids.length) return [];
  const j = JSON.stringify(ids), ago = (days: number) => new Date(now.getTime() - days * DAY).toISOString(), at = now.toISOString();
  // per-merchant scalars and small lists as correlated subqueries of the merchants read (one statement instead of seven on a remote DB).
  // Urgency inputs: newest prediction per model, newest mute per code, every ticket (urgencyOf reads S2 from them).
  // Live reservations (n_slots) represent issued attempts, including legacy rows written ahead of the wall clock.
  const ms = new Map(rows<MRow>(db, `SELECT m.*,
    (SELECT json_group_array(flag) FROM merchant_flags WHERE merchant_id = m.id) AS j_flags,
    (SELECT json_object('group', grp, 'reason', reason, 'at', at) FROM group_overrides WHERE merchant_id = m.id) AS j_ov,
    (SELECT json_group_object(kind, n) FROM (SELECT kind, count(*) AS n FROM care_events WHERE merchant_id = m.id AND at >= ?2 GROUP BY kind)) AS j_evs,
    (SELECT max(CASE WHEN proactive = 1 THEN at END) FROM touchpoints WHERE merchant_id = m.id) AS last_pro,
    (SELECT max(CASE WHEN "trigger" = 'recovery' THEN at END) FROM touchpoints WHERE merchant_id = m.id) AS last_rec,
    (SELECT count(*) FROM calls WHERE merchant_id = m.id AND outbound_slot = 1 AND started_at >= ?3) AS n_slots,
    (SELECT count(*) FROM touchpoints t WHERE t.merchant_id = m.id AND t.counts_toward_cap = 1 AND t.at BETWEEN ?3 AND ?4
      AND NOT EXISTS (SELECT 1 FROM calls c WHERE c.id = t.call_id AND c.outbound_slot = 1)) AS n_capped,
    (SELECT json_group_array(json_array(model, p, scored_at)) FROM (SELECT model, p, scored_at, row_number() OVER (PARTITION BY model ORDER BY scored_at DESC, id DESC) AS rn FROM predictions WHERE merchant_id = m.id) WHERE rn = 1) AS u_preds,
    (SELECT json_group_array(json_array(code, at)) FROM (SELECT code, max(at) AS at FROM urgency_mutes WHERE merchant_id = m.id GROUP BY code)) AS u_mutes,
    (SELECT json_group_array(json_array(to_team, reason, created_at, done_at, done_result)) FROM handoffs WHERE merchant_id = m.id) AS u_tickets
    FROM merchants m WHERE m.id IN (SELECT value FROM json_each(?1))`, j, ago(cfg.historyDays), ago(30), at).map(m => [m.id, m]));
  const devsOf = by(rows<DevRow & { mid: string }>(db, `SELECT merchant_id AS mid, online, offline_since, battery_pct, connection, sim_expires_at FROM devices WHERE merchant_id ${IN} ORDER BY rowid`, j));
  const txns = by(rows<MerchantProfile["transactions"][number] & { mid: string }>(db,
    `SELECT merchant_id AS mid, at, amount, status FROM transactions WHERE merchant_id ${IN} AND at BETWEEN ? AND ? ORDER BY merchant_id, at, rowid`, j, ago(30), at));
  // notified: an answered call about this incident reached the merchant; a merchant the incident did not put on its call list (no incident schedule,
  // cancelled or skipped ones aside) is notified by the in-app notice. A declined or missed ring writes no call touchpoint (rings.ts close), so it never counts.
  const incs = one(rows<{ mid: string; id: string; title: string; approvedMessage: string; etaText: string; inappTitle: string; inappBody: string; notified: number }>(db, `SELECT mid, id, title, approvedMessage, etaText, inappTitle, inappBody,
    EXISTS(SELECT 1 FROM touchpoints t WHERE t.merchant_id = x.mid AND t.incident_id = x.id AND (t.channel = 'ai_call' AND coalesce(t.outcome, '') != 'no_answer'
      OR t.channel = 'in_app' AND NOT EXISTS(SELECT 1 FROM schedules s WHERE s.merchant_id = x.mid AND s.status NOT IN ('cancelled', 'skipped')
        AND json_extract(s.purpose, '$.trigger') = 'incident' AND json_extract(s.purpose, '$.incidentId') = x.id))) AS notified FROM (
    SELECT im.merchant_id AS mid, i.id, i.title, i.approved_message AS approvedMessage, i.eta_text AS etaText, i.inapp_title AS inappTitle, i.inapp_body AS inappBody, row_number() OVER (PARTITION BY im.merchant_id ORDER BY i.created_at DESC, i.rowid DESC) AS rn
    FROM incidents i JOIN incident_merchants im ON im.incident_id = i.id WHERE im.merchant_id ${IN} AND i.status IN ('NOTIFYING','MITIGATED')) x WHERE rn = 1`, j));
  const closedOf = one(rows<{ mid: string; at: string; id: string; title: string; approvedMessage: string }>(db, `SELECT mid, at, id, title, approvedMessage FROM (SELECT im.merchant_id AS mid, i.resolved_at AS at, i.id, i.title,
    i.approved_message AS approvedMessage, row_number() OVER (PARTITION BY im.merchant_id ORDER BY i.resolved_at DESC) AS rn FROM incidents i JOIN incident_merchants im ON im.incident_id = i.id
    WHERE im.merchant_id ${IN} AND i.resolved_at IS NOT NULL) WHERE rn = 1`, j));
  const sents = by(rows<{ mid: string; at: string; sentiment: Sentiment }>(db, `SELECT merchant_id AS mid, at, sentiment FROM touchpoints WHERE merchant_id ${IN} AND sentiment IS NOT NULL ORDER BY merchant_id, at, id`, j));
  const logs = by(rows<{ mid: string; id: string; direction: CallRecord["direction"]; at: string; trigger: string; reason: string; tsum: string | null; tsent: Sentiment | null; issue: string | null; action: string | null;
    self: number | null; outcome: EnrichResult["selfServiceOutcome"] | null; human: number | null; csum: string | null; sat: number | null; dnc: number | null; bg: number | null; tout: string | null }>(db,
    `SELECT * FROM (SELECT t.merchant_id AS mid, t.call_id AS id, c.direction, t.at, t."trigger", c.reason, t.summary AS tsum, coalesce(t.sentiment, c.sentiment) AS tsent, c.issue, c.action_taken AS action, c.self_resolved AS self,
       c.self_service_outcome AS outcome, c.needs_human AS human, c.summary AS csum, c.satisfaction AS sat, c.dnc_requested AS dnc, json_extract(c.agent_state, '$.guards.noCharge') AS bg, t.outcome AS tout,
       row_number() OVER (PARTITION BY t.merchant_id ORDER BY t.at DESC, t.id DESC) AS rn
     FROM touchpoints t JOIN calls c ON c.id = t.call_id WHERE t.merchant_id ${IN}) WHERE rn <= 10 ORDER BY mid, rn DESC`, j));
  return ids.flatMap(id => {
    const m = ms.get(id); if (!m) return [];
    const flags = new Set(JSON.parse(m.j_flags) as string[]), ov = m.j_ov ? JSON.parse(m.j_ov) as { group: Group; reason: string; at: string } : undefined, devs = devsOf.get(id) ?? [], transactions = txns.get(id) ?? [];
    const ev = JSON.parse(m.j_evs) as Record<string, number>, inc = incs.get(id), closed = closedOf.get(id), sent = sentimentFrom(sents.get(id) ?? [], now, cfg);
    const lastPro = m.last_pro, lastRec = m.last_rec, proactiveCalls30d = m.n_slots + m.n_capped;
    const answered = new Set((logs.get(id) ?? []).filter(r => r.tout && r.tout !== "no_answer").map(r => r.id));
    const callLog: CallRecord[] = (logs.get(id) ?? []).map(r => ({ id: r.id, direction: r.direction, startedAt: r.at, trigger: r.trigger, reason: r.reason, transcript: [], actions: [], ...(randomTraffic(r.bg, r) ? { background: true } : {}),
      enrich: { issue: (r.issue ?? "none") as EnrichResult["issue"], actionTaken: r.action ?? "", selfResolved: !!r.self, ...(r.outcome ? { selfServiceOutcome: r.outcome } : {}), needsHuman: !!r.human,
        summary: r.csum ?? r.tsum ?? "", sentiment: r.tsent ?? "neutral", satisfaction1to5: r.sat, doNotCallRequested: !!r.dnc } }));
    const p = build(m, flags, ov, ev, devs, transactions, inc, closed, sent, lastPro, lastRec, proactiveCalls30d, callLog, now, cfg);
    return [{ ...p, urgency: urgencyOf(urgencyInput(p, m, answered, now)) }];
  });
}

/** The scorer's input from a built profile and its merchants row. The profile's call log has no transcript: an answered call gets a marker line so S2 "Chưa xong" ends at it. */
function urgencyInput(p: MerchantProfile, m: MRow, answered: Set<string>, now: Date): UrgencyInput {
  const preds = JSON.parse(m.u_preds) as [PredictionModel, number, string][], mutes = JSON.parse(m.u_mutes) as [MutableCode, string][];
  const tickets = JSON.parse(m.u_tickets) as [HandoffTeam, string, string, string | null, HandoffResult | null][];
  return { merchant: { ...p, callLog: p.callLog.map(c => (answered.has(c.id) ? { ...c, transcript: [{ role: "merchant" as const, text: "" }] } : c)) }, label: p.segment!.group, now,
    predictions: Object.fromEntries(preds.map(([model, pr, scoredAt]) => [model === "churn" ? "M1" : "M2", { p: pr, scoredAt }])),
    mutes: mutes.map(([code, at]) => ({ code, at })),
    tickets: tickets.map(([to, reason, createdAt, doneAt, doneResult]) => ({ to, reason, createdAt, doneAt, doneResult })) };
}

function build(m: MRow, flags: Set<string>, ov: { group: Group; reason: string; at: string } | undefined, ev: Record<string, number>, devs: DevRow[], transactions: MerchantProfile["transactions"],
  inc: { id: string; title: string; approvedMessage: string; etaText: string; inappTitle: string; inappBody: string; notified: number } | undefined, closed: { at: string; id: string; title: string; approvedMessage: string } | undefined, sent: ReturnType<typeof sentimentFrom>,
  lastPro: string | null | undefined, lastRec: string | null | undefined, proactiveCalls30d: number, callLog: CallRecord[], now: Date, cfg: RuleConfig): MerchantProfile {
  const off = devs.filter(d => !d.online), sims = devs.filter(d => d.connection === "SIM" && d.sim_expires_at), bats = devs.flatMap(d => (d.battery_pct == null ? [] : [d.battery_pct]));
  const offSince = Math.min(...off.map(d => (d.offline_since ? new Date(d.offline_since).getTime() : now.getTime())));
  // a "still works" claim is about the offline episode it was made in: back online, or offline again later, clears the mismatch
  const confirmed = m.device_confirmation ? JSON.parse(m.device_confirmation) as Omit<DeviceConfirmation, "mismatch"> : undefined;
  const closedShop = m.shop_closed ? JSON.parse(m.shop_closed) as ShopClosed : undefined;
  const p: MerchantProfile = {
    id: m.id, storeName: m.store_name, ownerName: m.owner_name, phone: m.phone, idLast4: m.id_last4, district: m.district, purchaseChannel: m.purchase_channel, appOpenDays30: m.app_open_days30,
    selfServe: { success180: ev.self_success ?? 0, fail180: ev.guidance_failed ?? 0, foVisits180: ev.fo_visit ?? 0 },
    device: { soundboxOnline: off.length === 0, offlineSinceDays: off.length ? Math.max(0, Math.floor((now.getTime() - offSince) / DAY)) : 0,
      simExpiresInDays: sims.length ? Math.min(...sims.map(d => Math.floor((new Date(d.sim_expires_at!).getTime() - now.getTime()) / DAY))) : 9999, // no SIM device: never "expiring"
      batteryPct: bats.length ? Math.min(...bats) : 100, ...(sims.length ? { simExpiresAt: sims.map(d => d.sim_expires_at!).sort()[0] } : {}) },
    lifecycle: { purchasedAt: m.purchased_at, ...opt("deliveredAt", m.delivered_at), ...opt("mappedAt", m.mapped_at), ...opt("firstTxnAt", m.first_txn_at), ...opt("churnedAt", m.churned_at) },
    transactions, proactiveCalls30d, ...(inc ? { openIncident: { id: inc.id, title: inc.title, approvedMessage: inc.approvedMessage, etaText: inc.etaText, ...(inc.inappTitle || inc.inappBody ? { inapp: { title: inc.inappTitle, body: inc.inappBody } } : {}), ...(inc.notified ? { notified: true } : {}) } } : {}), ...(closed ? { lastIncidentClosedAt: closed.at, lastIncident: { id: closed.id, title: closed.title, approvedMessage: closed.approvedMessage } } : {}), ...(lastPro ? { lastProactiveTouchAt: lastPro } : {}), ...(lastRec ? { lastRecoveryAt: lastRec } : {}), ...(sent.lastNegativeAt ? { lastNegativeAt: sent.lastNegativeAt } : {}),
    ...(m.salutation ? { salutation: m.salutation } : {}), ...(m.province ? { province: m.province } : {}), ...(m.industry ? { industry: m.industry } : {}), ...(m.owner_birth_year ? { ownerBirthYear: m.owner_birth_year } : {}),
    sentimentHistory: sent.value, flags: { doNotCall: flags.has("do_not_call"), holdout: flags.has("holdout"), suspectedFraud: flags.has("suspected_fraud") },
    ...(ov ? { groupOverride: ov } : {}), ...(m.group_review ? { groupReview: JSON.parse(m.group_review) as NonNullable<MerchantProfile["groupReview"]> } : {}), callLog, ...(m.master_data ? { master: JSON.parse(m.master_data) as MasterData } : {}),
    ...(confirmed ? { deviceConfirmation: { ...confirmed, mismatch: confirmed.value === "still_works" && off.length > 0 && Date.parse(confirmed.at) >= offSince } } : {}),
    ...(closedShop && closedShop.until > now.toISOString() ? { shopClosed: closedShop } : {}),
    ...(m.verify_locked_until && m.verify_locked_until > now.toISOString() ? { verifyLockedUntil: m.verify_locked_until } : {}),
  };
  return { ...p, segment: segment(p, now, cfg) };
}

export function profileRepo({ db, now }: Ctx, cfg: () => RuleConfig) {
  return {
    get: (id: string) => profileOf(db, id, now(), cfg()),
    /** Heroes (M-H*) first. */
    list: (): MerchantProfile[] => profilesOf(db, rows<{ id: string }>(db, "SELECT id FROM merchants ORDER BY id NOT LIKE 'M-H%', id").map(r => r.id), now(), cfg()),
    /** Several merchants in one fixed set of queries; unknown ids are dropped. */
    many: (ids: string[]): MerchantProfile[] => profilesOf(db, [...new Set(ids)], now(), cfg()),
  };
}
export type ProfileRepo = ReturnType<typeof profileRepo>;
