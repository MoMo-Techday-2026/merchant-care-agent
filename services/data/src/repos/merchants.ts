import { randomUUID } from "node:crypto";
import { ABC_MODEL_VERSION, VERIFY_LOCK, vnTime, MISMATCH_PAUSE_DAYS, MISMATCH_TICKET_DAYS, auditPick, cutPct, inReviewQueue, nextNurtureAt, normalizeVi, planTouch, segment, stageOf, vnDay, type DeviceView, type DncRow, type Group, type Merchant360, type MerchantFlag, type MerchantProfile, type MerchantRow, type NewMerchantBody, type NotificationView, type RuleConfig, type TouchpointView, type User } from "@mca/shared";
import { HttpErr, row, rows, run, type Ctx } from "./ctx.js";
import type { AuditRepo } from "./audit.js";
import type { CallsRepo } from "./calls.js";
import type { HandoffsRepo } from "./handoffs.js";
import type { IncidentsRepo } from "./incidents.js";
import type { ProfileRepo } from "./profile.js";
import { orchestrationsOf } from "./orchestrations.js";
import { aiNotesFor } from "./aiNote.js";
import { phoneQuery, publicProfile } from "../pii.js";
import { confirmationSource } from "./careFacts.js";
import { HERO_IDS } from "../../seed/heroes.js";
import { predictionsOf, urgencyHistoryOf } from "./urgency.js";

const DAY = 86400000;
const INDUSTRY: Record<NewMerchantBody["industry"], string> = { "Ăn uống": "FNB", "Tạp hóa": "GROCERY", "Bán lẻ": "RETAIL", "Nhà thuốc": "RETAIL", "Dịch vụ": "SERVICE" };
const HUB_FLAG: Record<string, MerchantFlag> = { do_not_call: "DO_NOT_CALL", holdout: "HOLDOUT", suspected_fraud: "SUSPENDED", high_value: "HIGH_VALUE", open_complaint: "OPEN_COMPLAINT", churn_intent: "CHURN_INTENT" };
/** The do-not-call audit reads as words, not true/false. */
export const DNC_ON = "Không gọi", DNC_OFF = "Cho phép gọi";
export const TECH_CHECK_REASON = "Lệch dữ liệu loa – cần kiểm tra kỹ thuật";
/** "Kế hoạch tiếp theo" names the team holding the case, in the Hub's words. */
const TEAM_NAME: Record<string, string> = { CS: "CS chung", CS_PAYMENT: "CS thanh toán", RISK: "Rủi ro", RETENTION: "Giữ chân", TELESALE: "CS", FO: "Sale / FO", INCIDENT_P1: "Ops trực sự cố" };
export interface RowFilter { review?: boolean; group?: Group; q?: string }
/** Ops kept the AI group and the engine still says so (the marker lapses as soon as the engine group changes). */
export const reviewedOf = (p: MerchantProfile) => !!p.groupReview && !p.groupOverride && p.groupReview.group === p.segment!.group;
/** The review-queue rule on a built profile; `audit` = in today's random sample. */
export const queuedOf = (p: MerchantProfile, cut: number, audit: boolean) =>
  inReviewQueue({ level: p.segment!.confidence.level, pct: p.segment!.confidence.pct, pinned: !!p.groupOverride, reviewed: reviewedOf(p), audit }, cut);
/** What setGroup already loaded, so the response (detail) does not load the profile again. */
export interface GroupPre { p: MerchantProfile; cfg: RuleConfig; sample: ReadonlySet<string> }

export function merchantsRepo(ctx: Ctx, profile: ProfileRepo, audit: AuditRepo, calls: CallsRepo, handoffs: HandoffsRepo, incidents: IncidentsRepo, cfg: () => RuleConfig) {
  const { db, now, tx } = ctx;
  const hasDnc = (id: string) => !!row(db, "SELECT 1 FROM merchant_flags WHERE merchant_id = ? AND flag = 'do_not_call'", id);

  const sampleOf = (day: string) => new Set(rows<{ id: string }>(db, "SELECT merchant_id AS id FROM review_samples WHERE day = ?", day).map(r => r.id));
  /** Today's "Kiểm ngẫu nhiên" sample: picked on the first full list read of the VN day and then fixed for the day (a threshold change does not re-pick it). */
  function dailySample(ps: MerchantProfile[], c: RuleConfig, at: Date): ReadonlySet<string> {
    const day = vnDay(at.getTime()), have = sampleOf(day);
    if (have.size || !(c.auditRatePct > 0)) return have;
    const cut = cutPct(c.lowConfidence), pick = auditPick(day, ps.filter(p => !HERO_IDS.has(p.id) && !queuedOf(p, cut, false) && !p.groupOverride && !reviewedOf(p))
      .map(p => ({ id: p.id, pct: p.segment!.confidence.pct })), cut, c.auditRatePct);
    if (!pick.length) return have;
    // NOT EXISTS: two instances racing on slightly different data still end up with one set, never the union
    run(db, "INSERT OR IGNORE INTO review_samples(day, merchant_id) SELECT ?1, value FROM json_each(?2) WHERE NOT EXISTS (SELECT 1 FROM review_samples WHERE day = ?1)", day, JSON.stringify(pick));
    return sampleOf(day);
  }

  /** List rows for many profiles in a fixed number of queries (no per-merchant SQL). `sample`: today's random review sample (read when not given). */
  function rowsFor(ps: MerchantProfile[], c: RuleConfig, at: Date, sample?: ReadonlySet<string>): MerchantRow[] {
    if (!ps.length) return [];
    const ids = ps.map(p => p.id), j = JSON.stringify(ids), IN = "IN (SELECT value FROM json_each(?))", t = (days: number) => new Date(at.getTime() - days * DAY).toISOString();
    const audit = sample ?? sampleOf(vnDay(at.getTime())), cut = cutPct(c.lowConfidence);
    const ms = new Map(rows<{ id: string; owner_name: string; phone_masked: string | null; created_at: string | null }>(db, `SELECT id, owner_name, phone_masked, created_at FROM merchants WHERE id ${IN}`, j).map(r => [r.id, r]));
    const stats = new Map(rows<{ mid: string; n7: number | null; n28: number | null; last: string | null }>(db,
      `SELECT merchant_id AS mid, sum(at >= ?) AS n7, sum(at >= ?) AS n28, max(at) AS last FROM transactions WHERE merchant_id ${IN} AND status = 'success' AND at <= ? GROUP BY merchant_id`, t(7), t(28), j, at.toISOString()).map(r => [r.mid, r]));
    const flags = new Map<string, MerchantFlag[]>();
    for (const r of rows<{ mid: string; flag: string }>(db, `SELECT merchant_id AS mid, flag FROM merchant_flags WHERE merchant_id ${IN} ORDER BY merchant_id, flag`, j)) flags.set(r.mid, [...flags.get(r.mid) ?? [], HUB_FLAG[r.flag]!]);
    const lastTouch = new Map(rows<{ mid: string; at: string | null }>(db, `SELECT merchant_id AS mid, max(at) AS at FROM touchpoints WHERE merchant_id ${IN} AND "trigger" NOT IN ('sentiment_history', 'verify_unlocked') GROUP BY merchant_id`, j).map(r => [r.mid, r.at]));
    const open = new Map<string, { n: number; teams: MerchantRow["openTeams"] }>();
    for (const r of rows<{ mid: string; to: string; n: number; due: string }>(db, `SELECT merchant_id AS mid, to_team AS "to", count(*) AS n, min(sla_due_at) AS due FROM handoffs
      WHERE merchant_id ${IN} AND status != 'done' GROUP BY merchant_id, to_team ORDER BY merchant_id, due`, j)) {
      const o = open.get(r.mid) ?? { n: 0, teams: [] };
      open.set(r.mid, { n: o.n + r.n, teams: [...o.teams, { team: TEAM_NAME[r.to] ?? r.to, dueAt: r.due }] });
    }
    const orch = orchestrationsOf(db, ids), incident = new Set(ps.filter(p => p.openIncident).map(p => p.id)), notes = aiNotesFor(db, ids, id => incident.has(id));
    return ps.map(p => {
      const m = ms.get(p.id)!, s = stats.get(p.id), f = flags.get(p.id) ?? [], d = planTouch(p, at, c), seg = p.segment!, low = queuedOf(p, cut, false), needsReview = low || queuedOf(p, cut, audit.has(p.id));
      return { id: p.id, storeName: p.storeName, ownerName: m.owner_name, salutation: p.salutation ?? "anh/chị", phoneMasked: m.phone_masked ?? "", industry: p.industry ?? "", province: p.province ?? "", district: p.district,
        stage: stageOf(p, at), group: seg.group, lean: seg.lean ?? null, rule: seg.rule, confidence: seg.confidence,
        // low confidence ("Thấp", or under the Settings threshold) or today's random sample, unless pinned or already reviewed
        needsReview, ...(needsReview && !low ? { reviewAudit: true as const } : {}), overridden: !!p.groupOverride, careOverride: p.groupOverride?.group ?? null,
        flags: p.openIncident ? [...f, "INCIDENT_AFFECTED"] : f, sentiment: p.sentimentHistory, touch: d.touch, ...(d.skipped ? { skipped: d.skipped } : {}),
        lastTouchAt: lastTouch.get(p.id) ?? null, onboardedAt: p.lifecycle.purchasedAt ?? null, createdAt: m.created_at ?? null,
        updatedAt: [lastTouch.get(p.id), notes.get(p.id)?.at, m.created_at].filter((x): x is string => !!x).sort().at(-1) ?? null,
        stats: { txn7d: s?.n7 ?? 0, txnAvg28d: Math.round((s?.n28 ?? 0) / 4), lastTxnAt: s?.last ?? null }, openIncidentId: p.openIncident?.id ?? null,
        openHandoffs: open.get(p.id)?.n ?? 0, openTeams: open.get(p.id)?.teams ?? [], orchestration: orch.get(p.id) ?? null, aiNote: notes.get(p.id) ?? null,
        deviceConfirmation: p.deviceConfirmation ?? null, shopClosed: p.shopClosed ?? null, urgency: p.urgency ? { display: p.urgency.display, group: p.urgency.group, lead: p.urgency.lead } : null };
    });
  }
  /** Never writes (the daily sample is only picked by a full list read). */
  const rowOf = (p: MerchantProfile, c: RuleConfig, at: Date, sample?: ReadonlySet<string>): MerchantRow => rowsFor([p], c, at, sample)[0]!;
  const rowsOf = (f: RowFilter = {}): MerchantRow[] => {
    const c = cfg(), at = now(), q = f.q?.trim().toLowerCase(), qn = q && normalizeVi(q), byPhone = q ? phoneQuery(q) : undefined, ps = profile.list(), phone = new Map(ps.map(p => [p.id, p.phone]));
    return rowsFor(ps, c, at, dailySample(ps, c, at)).filter(r => (!f.review || r.needsReview) && (!f.group || r.group === f.group)
      && (!q || r.id.toLowerCase().includes(q) || normalizeVi(r.storeName).includes(qn!) || r.phoneMasked.includes(q) || !!byPhone?.(phone.get(r.id)!)));
  };

  return {
    rows: rowsOf, rowOf, sampleOf,
    /** Activity history: guidance notifications (in-app, speaker) newest first, next to calls. */
    notifications: (limit: number): NotificationView[] => rows(db, `SELECT t.id, t.merchant_id AS merchantId, m.store_name AS storeName, t.at, t.channel, t."trigger", t.summary, t.outcome FROM touchpoints t
      JOIN merchants m ON m.id = t.merchant_id WHERE t.channel IN ('in_app','soundbox') AND t.at <= ? ORDER BY t.at DESC, t.id DESC LIMIT ?`, now().toISOString(), limit),
    /** id, phone, or last 3 phone digits; at most 5. */
    lookup: (q: string) => rows<{ id: string; storeName: string; phoneMasked: string }>(db,
      "SELECT id, store_name AS storeName, coalesce(phone_masked, '') AS phoneMasked FROM merchants WHERE lower(id) = lower(?1) OR phone = ?1 OR phone = ?2 OR (length(?1) = 3 AND substr(phone, -3) = ?1) ORDER BY id LIKE 'M-H%' DESC, id LIMIT 5",
      q.trim(), phoneQuery(q) ? q.replace(/\D/g, "").replace(/^84(?=\d{9}$)/, "0") : null),
    exists: (id: string) => !!row(db, "SELECT 1 FROM merchants WHERE id = ?", id),

    /** M4B registration → merchant + device + master data + audit in one tx. 409 "exists" (with the id) when the phone is already registered. */
    create({ by, ...b }: NewMerchantBody): { id: string } {
      return tx(() => {
        const dup = row<{ id: string }>(db, "SELECT id FROM merchants WHERE phone = ? ORDER BY id LIMIT 1", b.phone);
        if (dup) throw Object.assign(new HttpErr(409, "exists"), { id: dup.id });
        // one speaker belongs to one store (catalog: "Serial duy nhất")
        if (b.serial && row(db, "SELECT 1 FROM devices WHERE upper(serial) = upper(?)", b.serial)) throw Object.assign(new HttpErr(400, "bad_request"), { fields: { serial: "Serial loa này đã gắn với một cửa hàng khác" } });
        const id = `M4B-${randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase()}`, at = now().toISOString();
        const address = `${b.houseNumber} ${b.street}, ${b.ward}, ${b.district}, ${b.province}`;
        const { ownerName, phone, serial, model, acceptedTerms: _, cccdLast4, ...store } = b;
        const idLast4 = cccdLast4 ?? String(Math.floor(Math.random() * 10_000)).padStart(4, "0"); // verify_caller asks for these digits; no form value → nobody can pass it
        const master = { source: "Đăng ký từ form", createdAt: at, profile: { ownerName, phone, acceptedTerms: true, storeCount: 1, walletId: `WALLET-${id}` },
          stores: [{ code: `CH-${id.slice(4)}`, data: { storeCode: `CH-${id.slice(4)}`, ...store, address, ...(serial && { serial, model }) } }] };
        run(db, `INSERT INTO merchants(id, store_name, owner_name, salutation, phone, phone_masked, id_last4, industry, province, district, address, purchase_channel, app_open_days30,
          purchased_at, delivered_at, created_at, master_data) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?,?)`,
          id, b.storeName, ownerName, `${ownerName.includes(" Thị ") ? "chị" : "anh"} ${ownerName.split(/\s+/).at(-1)}`, phone, `09xx xxx ${phone.slice(-3)}`, idLast4, INDUSTRY[b.industry],
          b.province === "TP. Hồ Chí Minh" ? "TP.HCM" : b.province, b.district, address, b.purchaseChannel === "Tự mua in-app" ? "in_app" : "sale", at, serial ? at : null, at, JSON.stringify(master));
        if (serial) {
          const sim = model === "Y6G" || model === "MT";
          run(db, `INSERT INTO devices(id, merchant_id, serial, model, connection, online, battery_pct, sim_provider, sim_expires_at, firmware, last_heartbeat_at) VALUES(?,?,?,?,?,1,100,?,?,'v2.6.1',?)`,
            `DEV-${id}`, id, serial, model!, sim ? "SIM" : "WIFI", sim ? "Viettel" : null, sim ? new Date(now().getTime() + 365 * DAY).toISOString() : null, at);
        }
        audit.add({ actor: by ?? "M4B", entity: "merchant", entityId: id, action: "merchant_created", after: b.storeName, reason: "Đăng ký từ form" });
        return { id };
      });
    },
    /** Ops / Admin group decision. Same group as the engine → "reviewed" marker, no pin (the group keeps following the model); another group → pinned as before; null → back to the engine.
     * Every pick also stores a review label with the engine's own group and confidence taken BEFORE the decision. `explicit`: the person picked a group themselves (counts for calibration
     * only when the merchant was in the review queue). null = unknown merchant. */
    setGroup(id: string, group: Group | null, reason: string, by: string, explicit = false): { pre: GroupPre; counted: boolean } | null {
      const p = profile.get(id); if (!p) return null;
      const c = cfg(), at = now(), iso = at.toISOString(), cut = cutPct(c.lowConfidence);
      const inSample = !!row(db, "SELECT 1 FROM review_samples WHERE day = ? AND merchant_id = ?", vnDay(at.getTime()), id);
      const eng = segment({ ...p, groupOverride: undefined }, at, c), pinned = !!p.groupOverride, reviewedNow = !pinned && !!p.groupReview && p.groupReview.group === eng.group;
      const queue = pinned || reviewedNow ? "none" : eng.confidence.level === "Thấp" || eng.confidence.pct < cut ? "low" : inSample ? "audit" : "none";
      const counted = !!group && explicit && queue !== "none", agree = group === eng.group;
      const review = agree ? { group: group!, pct: eng.confidence.pct, at: iso, by } : undefined, override = group && !agree ? { group, reason, at: iso } : undefined;
      tx(() => {
        if (review) run(db, "UPDATE merchants SET group_review = ? WHERE id = ?", JSON.stringify(review), id);
        else if (p.groupReview) run(db, "UPDATE merchants SET group_review = NULL WHERE id = ?", id);
        if (override) run(db, `INSERT INTO group_overrides(merchant_id, grp, reason, "by", at) VALUES(?,?,?,?,?) ON CONFLICT(merchant_id) DO UPDATE SET grp = excluded.grp, reason = excluded.reason, "by" = excluded."by", at = excluded.at`, id, group, reason, by, iso);
        else if (pinned) run(db, "DELETE FROM group_overrides WHERE merchant_id = ?", id);
        if (group) run(db, `INSERT INTO review_labels(merchant_id, at, "by", ai_group, ai_pct, ops_group, explicit, queue, threshold_at, model_version, reason, source) VALUES(?,?,?,?,?,?,?,?,?,?,?, 'ops')`,
          id, iso, by, eng.group, eng.confidence.pct, group, counted ? 1 : 0, queue, c.lowConfidence, ABC_MODEL_VERSION, reason);
        audit.add({ actor: by, entity: "merchant", entityId: id, action: "group_override", before: p.segment!.group, after: group ?? `auto ${eng.group}`, reason });
      });
      const { groupOverride: _o, groupReview: _r, segment: _s, ...rest } = p, next: MerchantProfile = { ...rest, ...(override && { groupOverride: override }), ...(review && { groupReview: review }) };
      return { pre: { p: { ...next, segment: segment(next, at, c) }, cfg: c, sample: new Set(inSample ? [id] : []) }, counted };
    },
    /** False when the flag already had that value (no audit row, the shown reason stays). */
    setDnc(id: string, on: boolean, reason: string, by: string, unverified = false): boolean { // unverified: an inbound caller who never passed the owner check
      if (hasDnc(id) === on) return false;
      tx(() => {
        if (on) run(db, "INSERT INTO merchant_flags(merchant_id, flag, set_at, reason, unverified) VALUES(?, 'do_not_call', ?, ?, ?)", id, now().toISOString(), reason, unverified ? 1 : 0);
        else run(db, "DELETE FROM merchant_flags WHERE merchant_id = ? AND flag = 'do_not_call'", id);
        audit.add({ actor: by, entity: "merchant", entityId: id, action: on ? "dnc_on" : "dnc_off", before: on ? DNC_OFF : DNC_ON, after: on ? DNC_ON : DNC_OFF, reason });
      });
      return true;
    },
    /** Ops/Admin lift the owner-check lock early (the call step only; account and speaker were never locked). false = not locked now. */
    unlockVerify(id: string, reason: string, by: string): boolean {
      const until = row<{ u: string | null }>(db, "SELECT verify_locked_until AS u FROM merchants WHERE id = ?", id)?.u, at = now().toISOString();
      if (!until || until <= at) return false;
      tx(() => {
        run(db, "UPDATE merchants SET verify_fails = 0, verify_locked_until = NULL WHERE id = ?", id);
        audit.add({ actor: by, entity: "merchant", entityId: id, action: "verify_unlocked", before: `Tạm khoá đến ${vnTime(until)}`, after: "Đã mở khoá", reason });
        run(db, `INSERT INTO touchpoints(merchant_id, at, channel, "trigger", outcome, summary) VALUES(?,?, 'ai_call', 'verify_unlocked', 'unlocked', ?)`, id, at, `${by} mở khoá bước xác minh chủ quán: ${reason}`);
      });
      return true;
    },
    /** Merchants on the list now plus every merchant whose DNC was ever toggled; reason = the latest audit row. */
    dncList(): DncRow[] {
      const log = audit.list("merchant").filter(a => a.kind === "dnc_on" || a.kind === "dnc_off"); // newest first
      const ids = new Set([...rows<{ merchant_id: string }>(db, "SELECT merchant_id FROM merchant_flags WHERE flag = 'do_not_call'").map(r => r.merchant_id), ...log.map(a => a.entityId)]);
      return [...ids].flatMap(id => {
        const m = row<{ store_name: string }>(db, "SELECT store_name FROM merchants WHERE id = ?", id); if (!m) return [];
        const last = log.find(a => a.entityId === id), flag = row<{ at: string; unverified: number }>(db, "SELECT set_at AS at, unverified FROM merchant_flags WHERE merchant_id = ? AND flag = 'do_not_call'", id);
        return [{ id, storeName: m.store_name, doNotCall: !!flag, reason: last?.reason ?? "Merchant đã yêu cầu không gọi", at: last?.at ?? flag?.at ?? null, by: last ? (last.actor === "agent" ? "Cuộc gọi AI" : last.actor) : null, ...(flag?.unverified ? { unverified: true } : {}) }];
      });
    },

    /** `pre`: the profile, rules and sample setGroup already loaded (saves the profile reads on the group-decision path). */
    detail(id: string, pre?: GroupPre): Merchant360 | undefined {
      const p = pre?.p ?? profile.get(id); if (!p) return undefined;
      const c = pre?.cfg ?? cfg(), at = now();
      const devices = rows<Omit<DeviceView, "online"> & { online: number }>(db, `SELECT id, serial, model, connection, online, offline_since AS offlineSince, battery_pct AS batteryPct, sim_provider AS simProvider, sim_expires_at AS simExpiresAt,
        firmware, last_heartbeat_at AS lastHeartbeatAt FROM devices WHERE merchant_id = ? ORDER BY id`, id).map(d => ({ ...d, online: !!d.online }));
      const touchpoints = rows<Omit<TouchpointView, "proactive" | "countsTowardCap"> & { proactive: number; countsTowardCap: number }>(db, `SELECT id, at, channel, "trigger", proactive, counts_toward_cap AS countsTowardCap, outcome, sentiment, summary, call_id AS callId,
        incident_id AS incidentId FROM touchpoints WHERE merchant_id = ? AND "trigger" != 'sentiment_history' ORDER BY at DESC, id DESC LIMIT 50`, id).map(t => ({ ...t, proactive: !!t.proactive, countsTowardCap: !!t.countsTowardCap }));
      const txnDaily = rows<{ date: string; count: number; amount: number }>(db, `SELECT date(at, '+7 hours') AS date, count(*) AS count, sum(amount) AS amount FROM transactions
        WHERE merchant_id = ? AND status = 'success' AND at BETWEEN ? AND ? GROUP BY date ORDER BY date`, id, new Date(at.getTime() - 90 * DAY).toISOString(), at.toISOString());
      const r = rowOf(p, c, at, pre?.sample), hs = handoffs.forMerchant(id), incs = incidents.forMerchant(id), preds = predictionsOf(db, id, at);
      return { merchant: publicProfile({ ...p, transactions: p.transactions.slice(-50) }, r.phoneMasked), // the 30-day ledger drives the rules; the screen only needs the recent tail (+ txnDaily)
        row: r, segment: p.segment!, decision: planTouch(p, at, c), nextNurtureAt: p.lastProactiveTouchAt ? nextNurtureAt(p, c).toISOString() : null,
        devices, txnDaily, touchpoints, calls: calls.list({ merchantId: id, limit: 20 }), handoffs: hs, incidents: incs, audit: audit.list("merchant", id),
        verifyLock: p.verifyLockedUntil ? { until: p.verifyLockedUntil, fails: VERIFY_LOCK.fails } : null, ...preds,
        urgencyHistory: urgencyHistoryOf(db, p, [...preds.predictions, ...preds.predictionHistory], hs, incs, txnDaily, devices, at) };
    },
    /** Mock: the speaker plays a test sound when its SIM is valid and it has power; played = system evidence → online + confirmation + audit. undefined = unknown merchant. */
    testSound(id: string): { delivered: boolean; reason: "played" | "no_device" | "sim_expired" | "no_power" } | undefined {
      return tx(() => {
        if (!row(db, "SELECT 1 FROM merchants WHERE id = ?", id)) return undefined;
        const d = row<{ id: string; online: number; connection: string; exp: string | null; bat: number | null }>(db,
          "SELECT id, online, connection, sim_expires_at AS exp, battery_pct AS bat FROM devices WHERE merchant_id = ? ORDER BY online, rowid LIMIT 1", id); // the offline speaker first
        if (!d) return { delivered: false, reason: "no_device" };
        const at = now().toISOString();
        if (d.connection === "SIM" && d.exp && d.exp <= at) return { delivered: false, reason: "sim_expired" };
        if (d.bat === 0) return { delivered: false, reason: "no_power" };
        const source = confirmationSource("test_sound_heard", at);
        run(db, "UPDATE devices SET online = 1, offline_since = NULL, last_heartbeat_at = ? WHERE id = ?", at, d.id);
        run(db, "UPDATE merchants SET device_confirmation = ? WHERE id = ?", JSON.stringify({ value: "test_sound_heard", at, source }), id);
        audit.add({ actor: "agent", entity: "merchant", entityId: id, action: "device_test_sound", before: d.online ? "Đã kết nối" : "Mất kết nối", after: "Đã kết nối", reason: source });
        return { delivered: true, reason: "played" };
      });
    },
    /** Still offline MISMATCH_TICKET_DAYS after a merchant-only "still works" → one FO ticket with a dossier, once per claim. Runs on the Hub's schedules poll. */
    mismatchTickets(at: Date = now()): number {
      return tx(() => {
        const due = rows<{ id: string; since: string }>(db, `SELECT id, json_extract(device_confirmation, '$.at') AS since FROM merchants WHERE json_extract(device_confirmation, '$.value') = 'still_works'
          AND json_extract(device_confirmation, '$.at') <= ? AND NOT EXISTS (SELECT 1 FROM handoffs h WHERE h.merchant_id = merchants.id AND h.reason = ? AND h.created_at >= json_extract(merchants.device_confirmation, '$.at'))`,
          new Date(at.getTime() - MISMATCH_TICKET_DAYS * DAY).toISOString(), TECH_CHECK_REASON);
        let n = 0;
        for (const p of profile.many(due.map(d => d.id))) {
          const c = p.deviceConfirmation; if (!c?.mismatch) continue; // back online, or offline again since: no ticket
          const issue = `${c.source}, nhưng loa vẫn mất kết nối với hệ thống ${p.device.offlineSinceDays} ngày`;
          const t = handoffs.add({ merchantId: p.id, to: "FO", reason: TECH_CHECK_REASON, summary: issue,
            dossier: { issue, tried: ["Merchant xác nhận qua cuộc gọi AI", `Tạm dừng nhắc loa mất kết nối ${MISMATCH_PAUSE_DAYS} ngày`],
              whyFailed: `Sau ${MISMATCH_TICKET_DAYS} ngày loa vẫn không gửi tín hiệu về hệ thống`, nextStep: "Kiểm tra loa tại quán (SIM, mạng, phần mềm) và đồng bộ lại trạng thái" } });
          audit.add({ actor: "Lên kế hoạch chăm sóc", entity: "handoff", entityId: String(t.id), action: "ticket_created", after: "FO", reason: TECH_CHECK_REASON });
          n++;
        }
        return n;
      });
    },
    users: (): User[] => rows<Omit<User, "active"> & { active: number }>(db, "SELECT id, name, email, role, team, region, active FROM users ORDER BY id").map(u => ({ ...u, active: !!u.active })),
  };
}
export type MerchantsRepo = ReturnType<typeof merchantsRepo>;
