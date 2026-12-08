import { randomUUID } from "node:crypto";
import { envNum, FOLLOW_UP_TRIGGERS, inCallWindow, isLiveDemo, LIVE_DEMO_ID, outboundExclusion, planTouch, proactiveCalls30d, stillOpen, URGENCY_CONFIG, URGENT_TRIGGER, type CallPurpose, type MerchantProfile, type RuleConfig, type ScheduleRow, type TouchTrigger, type UrgencyCode } from "@mca/shared";
import { HERO_IDS } from "../../seed/heroes.js";
import { HttpErr, row, rows, run, type Ctx, type Param } from "./ctx.js";
import type { CallsRepo } from "./calls.js";
import type { RingsRepo } from "./rings.js";
import type { ProfileRepo } from "./profile.js";
import type { InsightRepo, InsightWrite } from "./insight.js";
import { readNoti, type NotiOverrides } from "./notiConfig.js";
import { dispatchSignal, ruleSignal } from "../signals.js";

const COLS = `s.id, s.merchant_id AS merchantId, m.store_name AS storeName, s.due_at AS dueAt, s.reason, s.status, s.note, s.call_id AS callId,
  s.created_by AS createdBy, s.created_at AS createdAt, s.updated_at AS updatedAt FROM schedules s JOIN merchants m ON m.id = s.merchant_id`;
const STALE_MS = 5 * 60_000; // API function hard limit; the runner's own deadline is shorter
const EXCLUSION_LABEL = { suspected_fraud: "Nghi gian lận", do_not_call: "Không gọi", holdout: "Nhóm đối chứng (holdout)" };
export const SCHEDULED_TRIGGER = "scheduled";
export const DEFAULT_SCHEDULE_REASON = "Ops hẹn gọi";
/** What the merchant sees in the MoMo app for a planned in-app touch (merchant-safe, no internal reason). */
export const IN_APP_TEXT: Record<string, string> = {
  welcome: "Chào mừng anh/chị dùng loa MoMo: hướng dẫn gắn loa vào cửa hàng", map_reminder: "Nhắc gắn loa vào cửa hàng, kèm hướng dẫn từng bước",
  first_txn_check: "Hướng dẫn nhận giao dịch đầu tiên qua loa", first_txn_followup: "Chúc mừng giao dịch đầu tiên, hỏi thăm trải nghiệm", nurturing: "Hỏi thăm định kỳ và mẹo dùng loa",
  soundbox_offline_while_selling: "Loa đang không có mạng: cách kết nối lại", sim_expiring: "Mạng của loa sắp hết hạn: gia hạn trong app", battery_low: "Pin loa yếu: nhắc sạc loa",
  txn_drop: "Hỏi thăm tình hình buôn bán", incident: "Thông báo sự cố đã được duyệt", recovery: "Hỏi thăm sau sự cố", win_back: "MoMo mời quán dùng lại loa báo tiền, kèm cách bắt đầu lại",
};
/** REGISTERED (no speaker yet): welcome + how to get a speaker instead of "gắn loa". */
const NO_SPEAKER_TEXT: Record<string, string> = {
  welcome: "Chào mừng anh/chị đến với MoMo: hướng dẫn đặt loa báo tiền cho cửa hàng", map_reminder: "Gợi ý đặt loa báo tiền trong app MoMo, kèm hướng dẫn từng bước",
};
const IN_APP_PER_TICK = 5; // shortcut: 5 in-app sends per tick; a queue when volume grows
/** Plan "Hàng đợi gọi": at most 5 urgent auto calls an hour (the demo phone not counted) and 2 urgent calls per merchant per signal in 7 days. */
const URGENT_PER_HOUR = 5, URGENT_PER_SIGNAL_7D = 2;
/** The demo phone's urgent row rings at any hour and whatever the auto budget: it rings a phone in hand on the live lane (plan "Hàng đợi gọi"). */
const demoUrgent = (s: { merchantId: string; urgency: number | null }) => isLiveDemo(s.merchantId) && s.urgency !== null;
export interface TrafficClaim { callId: string; merchantId: string; direction: "outbound" | "inbound" }
export const FOLLOW_UP_ACTOR = "Lên kế hoạch chăm sóc";
const FOLLOW_UP_PER_READ = 20;
// shortcut: seeded merchants "follow the link" at these rates (A ~70%, B leaning A ~40%) so done comes from data; real deep-link events replace it
const FOLLOW_RATE = (m: MerchantProfile) => m.segment?.group === "A" ? 70 : m.segment?.lean === "A" ? 40 : 25;
const IN = "IN (SELECT value FROM json_each(?))"; // one bound JSON array instead of N placeholders
const DAY = 86_400_000;
/** The fix a seeded merchant makes after reading the guidance (simulated follow-through, see FOLLOW_RATE): one update for a batch of merchants (?1 = ids, ?2 = value),
 * and the same change on a loaded profile, limited to what stillOpen reads, so the loop needs no re-read. */
const IDS = "IN (SELECT value FROM json_each(?1))";
const FIXES: Record<string, { sql: string; value?: (at: Date) => string; patch: (p: MerchantProfile, at: Date) => MerchantProfile }> = {
  map: { sql: `UPDATE merchants SET mapped_at = ?2 WHERE id ${IDS} AND mapped_at IS NULL AND delivered_at IS NOT NULL`, value: at => at.toISOString(),
    patch: (p, at) => (p.lifecycle.deliveredAt && !p.lifecycle.mappedAt ? { ...p, lifecycle: { ...p.lifecycle, mappedAt: at.toISOString() } } : p) },
  sim: { sql: `UPDATE devices SET sim_expires_at = ?2 WHERE merchant_id ${IDS} AND connection = 'SIM'`, value: at => new Date(at.getTime() + 365 * DAY).toISOString(),
    patch: (p, at) => ({ ...p, device: { ...p.device, simExpiresInDays: 365, simExpiresAt: new Date(at.getTime() + 365 * DAY).toISOString() } }) },
  online: { sql: `UPDATE devices SET online = 1, offline_since = NULL, last_heartbeat_at = ?2 WHERE merchant_id ${IDS}`, value: at => at.toISOString(),
    patch: p => ({ ...p, device: { ...p.device, soundboxOnline: true, offlineSinceDays: 0 } }) },
  battery: { sql: `UPDATE devices SET battery_pct = 100 WHERE merchant_id ${IDS}`, patch: p => ({ ...p, device: { ...p.device, batteryPct: 100 } }) },
};
const FIX_OF: Record<string, keyof typeof FIXES> = { welcome: "map", map_reminder: "map", sim_expiring: "sim", soundbox_offline_while_selling: "online", battery_low: "battery" };

/** An Ops call is about what the plan would do now, else a routine check-in. It never brings the first notice of an incident: that comes only from the
 * approved incident plan (incidents.ts approve → schedules with purpose.trigger "incident"), or from the merchant's own "Gọi cho tôi".
 * A merchant already told about a still-open incident stays on the incident route: the call is an incident update, never a check-in. */
const opsPurpose = (m: MerchantProfile, reason: string, at: Date, rules: RuleConfig): CallPurpose => {
  const inc = m.openIncident;
  if (inc?.notified) return dispatchSignal({ type: "incident", merchantId: m.id }, { rule: (): CallPurpose => ({ source: "ops", trigger: "incident", reason, incidentId: inc.id }) });
  const t = planTouch(m, at, rules).touch?.trigger;
  const purpose = (): CallPurpose => ({ source: "ops", trigger: t && t !== "incident" ? t : "nurturing", reason });
  return t ? dispatchSignal({ type: t, merchantId: m.id }, { rule: purpose }) : purpose(); // journey signal: rule path, no model
};
/** What claim() hands the runner: `purpose` lets it run an incident call with the decline-paid persona (the simulated merchant never agrees to pay). */
/** Why an urgent call was not scheduled. off = feature/stub; open_case = an open incident or ticket; cap_7d = 2 urgent calls for this signal in 7 days;
 * hourly_cap = 5 urgent auto calls this hour (the row is not created; the merchant just shows at A); do_not_call / outside_window = cannot call → the caller opens a ticket. */
export type UrgentSkip = "off" | "already_scheduled" | "open_case" | "cap_7d" | "hourly_cap" | "do_not_call" | "outside_window";
export type UrgentScheduleResult = { schedule: ScheduleRow } | { skipped: UrgentSkip; note: string };
export interface UrgentRequest { score: number; uncapped: number; code: UrgencyCode; reason: string }
export interface ScheduleClaim { id: number; callId: string; merchantId: string; purpose: CallPurpose; ring?: true } // ring: the live phone rings; nobody is simulated

/** Ops-scheduled outbound calls. The ai-service claims one due row per tick and runs it as a simulated call. */
export function schedulesRepo({ db, now, tx }: Ctx, profile: ProfileRepo, calls: CallsRepo, cfg: () => RuleConfig, onReplay: () => Set<string> = () => new Set(), insight?: InsightRepo, rings?: RingsRepo) {
  const get = (id: number) => row<ScheduleRow>(db, `SELECT ${COLS} WHERE s.id = ?`, id);
  const setMany = (ids: number[], status: ScheduleRow["status"], note: string | null, callId?: string) =>
    run(db, `UPDATE schedules SET status = ?, note = ?, call_id = coalesce(?, call_id), updated_at = ? WHERE id ${IN}`, status, note, callId ?? null, now().toISOString(), JSON.stringify(ids));
  const set = (id: number, status: ScheduleRow["status"], note: string | null, callId?: string) => setMany([id], status, note, callId);
  // claim order: the demo phone first, then the urgency score (NULL = not urgent sorts last), then the oldest
  const dueRows = () => rows<{ id: number; merchantId: string; reason: string; purpose: string | null; urgency: number | null }>(db,
    "SELECT id, merchant_id AS merchantId, reason, purpose, urgency FROM schedules WHERE status = 'pending' AND due_at <= ? ORDER BY merchant_id = ? DESC, urgency DESC, due_at, id", now().toISOString(), LIVE_DEMO_ID);
  const failRun = (ids: number[], callIds: string[], note: string) => {
    setMany(ids, "failed", note);
    if (callIds.length) calls.closeIncomplete(callIds, note);
  };
  const meta = (k: string) => row<{ v: string }>(db, "SELECT v FROM meta WHERE k = ?", k)?.v;
  /** Merchants (of `ids`) on an open call that started at or after `since`. */
  const onCall = (ids: string[], since: string) => new Set(rows<{ id: string }>(db, `SELECT DISTINCT merchant_id AS id FROM calls WHERE merchant_id ${IN} AND ended = 0 AND started_at >= ?`, JSON.stringify(ids), since).map(r => r.id));
  /** Hub lag: at most SCHEDULE_MAX_ACTIVE (default 3) open simulated calls on the live board (any direction); the live phone neither counts nor waits. */
  const simFull = () => row<{ n: number }>(db, "SELECT count(*) AS n FROM calls WHERE ended = 0 AND started_at >= ? AND merchant_id <> ?", calls.openSince(), LIVE_DEMO_ID)!.n >= envNum(process.env.SCHEDULE_MAX_ACTIVE, 3);
  /** Background traffic: on unless SIM_TRAFFIC=off; fewer than SIM_MAX_ACTIVE open calls (any call), the simulated cap not reached, and SIM_INTERVAL_SEC since the last traffic call ended (or the last start/hold). */
  function trafficDue(): boolean {
    if (process.env.SIM_TRAFFIC === "off") return false;
    const { open, at, ended } = row<{ open: number; at: string | null; ended: string | null }>(db, `SELECT (SELECT count(*) FROM calls WHERE ended = 0 AND started_at >= ?) AS open,
      (SELECT v FROM meta WHERE k = 'trafficAt') AS at, (SELECT ended_at FROM calls WHERE id = (SELECT v FROM meta WHERE k = 'trafficCall')) AS ended`, calls.openSince())!;
    const last = [at, ended].filter(Boolean).sort().at(-1);
    return open < envNum(process.env.SIM_MAX_ACTIVE, 1) && !simFull() && (!last || now().getTime() - Date.parse(last) >= envNum(process.env.SIM_INTERVAL_SEC, 120) * 1000);
  }
  /** A merchant's planned in-app touch (planTouch → in_app), unless `sentBefore(trigger)` (one per trigger per neutral cadence). proactive = 1 restarts the cadence like a call.
   * An incident notice is one per incident (`sentBefore("incident:<id>")`), carries the PIC-approved in-app text and the incident id (its "Đã gửi in-app" counter), and like an incident call does not restart the cadence. */
  function inAppRow(p: MerchantProfile, at: Date, rules: RuleConfig, sentBefore: (key: string) => boolean, waves: NotiOverrides = {}): Param[] | null {
    const touch = planTouch(p, at, rules).touch, inc = touch?.trigger === "incident" ? p.openIncident : undefined;
    // an incident approved since the channel plan went in has already notified its whole scope; for an older one, the notice goes in-app whatever the channel (no background incident call)
    if (!touch) return null;
    // the journey signal the rules picked enters Điều phối's gateway on the rule path: the existing in-app code below, no model
    return dispatchSignal({ type: touch.trigger, merchantId: p.id }, { rule: () => {
      if ((touch.channel !== "in_app" && !inc) || waves[touch.trigger]?.enabled === false || sentBefore(inc ? `incident:${inc.id}` : touch.trigger)) return null; // Cấu hình › Tin nhắn chăm sóc: a wave switched off sends nothing
      const approved = inc && ([inc.inapp?.title, inc.inapp?.body].filter(Boolean).join(": ") || inc.approvedMessage);
      const text = approved || (!p.lifecycle.deliveredAt && NO_SPEAKER_TEXT[touch.trigger]) || (waves[touch.trigger]?.text || IN_APP_TEXT[touch.trigger] || "Tin nhắn chăm sóc trong app MoMo");
      return [p.id, at.toISOString(), touch.trigger, text, (FOLLOW_UP_TRIGGERS as readonly string[]).includes(touch.trigger) ? 1 : 0, inc?.id ?? null, touch.trigger === "incident" || touch.trigger === "recovery" ? 0 : 1];
    } });
  }
  const insertInApp = (rs: Param[][]) => { if (rs.length) run(db, `INSERT INTO touchpoints(merchant_id, at, channel, "trigger", proactive, counts_toward_cap, outcome, summary, follow_up, incident_id)
    SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), 'in_app', json_extract(value, '$[2]'), json_extract(value, '$[6]'), 0, 'sent', json_extract(value, '$[3]'), json_extract(value, '$[4]'), json_extract(value, '$[5]') FROM json_each(?) ORDER BY key`, JSON.stringify(rs)); };
  const cadenceStart = (at: Date, rules: RuleConfig) => new Date(at.getTime() - rules.cadenceDays.neutral * DAY).toISOString();
  /** One merchant's planned in-app touch, unless already sent this cadence; returns the text sent (orchestrator: the welcome goes out at registration). */
  function sendInApp(id: string, at: Date, rules: RuleConfig, p: MerchantProfile = profile.get(id)!): string | null {
    const r = inAppRow(p, at, rules, key => key.startsWith("incident:") ? !!row(db, "SELECT 1 FROM touchpoints WHERE merchant_id = ? AND channel = 'in_app' AND incident_id = ?", id, key.slice(9))
      : !!row(db, "SELECT 1 FROM touchpoints WHERE merchant_id = ? AND \"trigger\" = ? AND at >= ?", id, key, cadenceStart(at, rules)), readNoti(db).waves);
    insertInApp(r ? [r] : []);
    return r ? String(r[3]) : null;
  }
  /** Done check: a guidance notification older than inAppFollowupMinutes is checked against the data once.
   * Done → outcome self_done + insight write-back K8 (pushOpens, deepLinkCompleted) + re-score, unless the bot or FO fixed it after the notification (remote reset, SIM renewal, an AI call or a
   * field visit): done_by_agent, no K8. Not done → outcome not_done + an AI reminder call queued (guardrails apply at claim), only for merchants registered through M4B: a seeded
   * merchant's reminder would be an unattended call that can charge or file urgent tickets, so it ends at not_done_no_call.
   * Every read happens first and the decisions run in memory in notification order (a merchant's later notification sees its earlier fix / re-score); the writes then go out batched. */
  function followUp(at: Date = now(), rules: RuleConfig = cfg()): number {
    return tx(() => {
      // Cấu hình › Tin nhắn chăm sóc: a wave may wait less or more than the global inAppFollowupMinutes before the check
      // shortcut: rows not yet due for their own (longer) wait still take LIMIT slots; fine at current volume, filter per trigger in SQL if waits diverge a lot
      const waves = readNoti(db).waves, waitOf = (trigger: string) => waves[trigger]?.waitMinutes ?? rules.inAppFollowupMinutes;
      const due = rows<{ id: number; merchantId: string; trigger: string; summary: string | null; at: string }>(db,
        `SELECT id, merchant_id AS merchantId, "trigger", summary, at FROM touchpoints WHERE follow_up = 1 AND outcome = 'sent' AND at <= ?
         AND "trigger" IN (${FOLLOW_UP_TRIGGERS.map(() => "?").join(",")}) ORDER BY at, id LIMIT ?`, // hero merchants too (the A-group SIM story); only background calls skip them
        new Date(at.getTime() - Math.min(...FOLLOW_UP_TRIGGERS.map(waitOf)) * 60_000).toISOString(), ...FOLLOW_UP_TRIGGERS, FOLLOW_UP_PER_READ)
        .filter(t => Date.parse(t.at) <= at.getTime() - waitOf(t.trigger) * 60_000);
      if (!due.length) return 0;
      const mids = [...new Set(due.map(t => t.merchantId))], ps = new Map(profile.many(mids).map(p => [p.id, p]));
      const facts = new Map(rows<{ id: string; registered: number; queued: number; agentAt: string | null }>(db, `SELECT value AS id,
        EXISTS(SELECT 1 FROM audit WHERE entity = 'merchant' AND entity_id = value AND action = 'merchant_created') AS registered,
        EXISTS(SELECT 1 FROM schedules WHERE merchant_id = value AND status IN ('pending','running')) AS queued,
        max(coalesce((SELECT max(at) FROM audit WHERE entity = 'merchant' AND entity_id = value AND action IN ('device_reset','sim_renewed')), ''),
            coalesce((SELECT max(at) FROM touchpoints WHERE merchant_id = value AND channel IN ('ai_call','field') AND "trigger" != 'verify_unlocked'), '')) AS agentAt FROM json_each(?)`, JSON.stringify(mids)).map(r => [r.id, r]));
      const queued = new Set(mids.filter(id => facts.get(id)?.queued)), fixes = new Map<keyof typeof FIXES, Set<string>>(), outcomes = new Map<string, number[]>();
      const writes: InsightWrite[] = [], reminders: Param[][] = [], iso = at.toISOString();
      const outcome = (o: string, id: number) => outcomes.set(o, [...outcomes.get(o) ?? [], id]);
      // each due notice is its journey signal re-checked on the rule path (done, or a reminder call queued); no model
      for (const t of due) ruleSignal(t.trigger, t.merchantId, () => {
        let p = ps.get(t.merchantId)!;
        const fix = FIX_OF[t.trigger];
        if (stillOpen(t.trigger, p, rules) && !facts.get(t.merchantId)?.registered && (t.id * 2654435761) % 100 < FOLLOW_RATE(p)) {
          if (fix) { fixes.set(fix, (fixes.get(fix) ?? new Set()).add(t.merchantId)); p = FIXES[fix]!.patch(p, at); ps.set(p.id, p); }
        }
        if (!stillOpen(t.trigger, p, rules)) {
          const simulated = !!fix && !!fixes.get(fix)?.has(t.merchantId); // the merchant's own (simulated) fix, this pass
          if (!simulated && (facts.get(t.merchantId)?.agentAt ?? "") > t.at) { outcome("done_by_agent", t.id); return; } // not the merchant's doing: no K8 credit
          outcome("self_done", t.id);
          const r = insight?.apply(p, { inc: { pushOpens: 1, deepLinkCompleted: 1 }, ...(t.trigger === "sim_expiring" && { set: { simRenewal: "Tự trước hạn" } }) },
            `Merchant làm xong từ thông báo hướng dẫn: ${t.summary ?? t.trigger}`);
          if (r) { ps.set(p.id, r.profile); writes.push(r.write); }
          return;
        }
        const exclusion = outboundExclusion(p), call = !exclusion && !!facts.get(t.merchantId)?.registered;
        outcome(call ? "not_done" : "not_done_no_call", t.id); // DNC / holdout / fraud hear only in-app (docx guardrail); seeded merchants get no unattended reminder call
        if (!call || queued.has(t.merchantId)) return;
        queued.add(t.merchantId);
        reminders.push([t.merchantId, `Gọi nhắc sau thông báo chưa làm: ${t.summary ?? t.trigger}`.slice(0, 300),
          JSON.stringify({ source: "reminder", trigger: t.trigger as TouchTrigger, reason: t.summary ?? t.trigger } satisfies CallPurpose)]);
      });
      for (const [fix, ids] of fixes) { const f = FIXES[fix]!; run(db, f.sql, JSON.stringify([...ids]), ...(f.value ? [f.value(at)] : [])); }
      for (const [o, ids] of outcomes) run(db, `UPDATE touchpoints SET outcome = ? WHERE id ${IN}`, o, JSON.stringify(ids));
      insight?.save(writes);
      if (reminders.length) run(db, "INSERT INTO schedules(merchant_id, due_at, reason, created_by, created_at, updated_at, purpose) SELECT json_extract(value, '$[0]'), ?1, json_extract(value, '$[1]'), ?2, ?1, ?1, json_extract(value, '$[2]') FROM json_each(?3) ORDER BY key",
        iso, FOLLOW_UP_ACTOR, JSON.stringify(reminders));
      return due.length;
    });
  }
  /** Up to IN_APP_PER_TICK planned in-app touches, newest merchant first, never a hero. Returns the profiles read (fresh unless in `sent`). */
  function sendDueInApp(at: Date, rules: RuleConfig): { ps: Map<string, MerchantProfile>; sent: Set<string> } {
    const ids = rows<{ id: string }>(db, "SELECT id FROM merchants ORDER BY created_at DESC, id").map(r => r.id); // in-app reaches hero merchants too; only background calls skip them
    const all = profile.many(ids), ps = new Map(all.map(p => [p.id, p])), sent = new Set<string>(), out: Param[][] = [];
    const before = new Set(rows<{ k: string }>(db, `SELECT DISTINCT merchant_id || char(9) || "trigger" AS k FROM touchpoints WHERE at >= ? AND merchant_id ${IN}
      UNION SELECT DISTINCT merchant_id || char(9) || 'incident:' || incident_id FROM touchpoints WHERE channel = 'in_app' AND incident_id IS NOT NULL AND merchant_id ${IN}`, cadenceStart(at, rules), JSON.stringify(ids), JSON.stringify(ids)).map(r => r.k));
    const waves = readNoti(db).waves;
    for (const p of all) {
      if (out.length >= IN_APP_PER_TICK) break;
      const r = inAppRow(p, at, rules, key => before.has(`${p.id}\t${key}`), waves);
      if (r) { out.push(r); sent.add(p.id); }
    }
    insertInApp(out);
    return { ps, sent };
  }
  function recoverExpired() {
    const before = new Date(now().getTime() - STALE_MS).toISOString();
    tx(() => {
      const stale = rows<{ id: number; callId: string | null; finishedAt: string | null }>(db,
        `SELECT s.id, s.call_id AS callId, c.finished_at AS finishedAt FROM schedules s LEFT JOIN calls c ON c.id = s.call_id
         WHERE s.status = 'running' AND s.updated_at <= ?`, before);
      const done = stale.filter(s => s.finishedAt), failed = stale.filter(s => !s.finishedAt);
      if (done.length) setMany(done.map(s => s.id), "done", null);
      if (failed.length) failRun(failed.map(s => s.id), failed.flatMap(s => (s.callId ? [s.callId] : [])), "Quá thời gian chạy");
    });
  }

  return {
    list: (): ScheduleRow[] => rows(db, `SELECT ${COLS} ORDER BY s.due_at DESC, s.id DESC LIMIT 200`),
    recoverExpired, sendInApp, followUp,
    /** Pending rows the next tick could run (0 outside the call window, so the Hub doesn't poll the ai-service for nothing). */
    // same purpose window as claim (a check-in is not counted after careEndHour)
    dueCount: () => { const at = now(), rules = cfg(); return inCallWindow(at, rules) ? dueRows().filter(s => !s.purpose || inCallWindow(at, rules, (JSON.parse(s.purpose) as CallPurpose).trigger)).length : 0; },
    /** All ids must exist (404 lists the missing ones). Duplicates collapse. */
    /** `purpose`: set by the system's own calls (orchestrator); Ops calls get theirs at claim time. */
    create(merchantIds: string[], dueAt: string, reason: string, by: string, purpose?: CallPurpose): ScheduleRow[] {
      return tx(() => {
        const ids = [...new Set(merchantIds)], j = JSON.stringify(ids);
        const known = new Set(rows<{ id: string }>(db, `SELECT id FROM merchants WHERE id ${IN}`, j).map(r => r.id)), missing = ids.filter(id => !known.has(id));
        if (missing.length) throw Object.assign(new HttpErr(404, "not_found"), { missing });
        const at = now().toISOString();
        const made = rows<{ id: number }>(db, "INSERT INTO schedules(merchant_id, due_at, reason, created_by, created_at, updated_at, purpose) SELECT value, ?, ?, ?, ?, ?, ? FROM json_each(?) ORDER BY key RETURNING id",
          dueAt, reason, by, at, at, purpose ? JSON.stringify(purpose) : null, j).map(r => r.id).sort((a, b) => a - b); // ids grow in insert order = `ids` order
        return rows<ScheduleRow>(db, `SELECT ${COLS} WHERE s.id ${IN} ORDER BY s.id`, JSON.stringify(made));
      });
    },
    cancel(id: number, by: string): ScheduleRow {
      return tx(() => {
        const s = get(id); if (!s) throw new HttpErr(404, "not_found");
        if (s.status !== "pending") throw new HttpErr(409, "not_pending");
        set(id, "cancelled", `Hủy bởi ${by}`);
        return get(id)!;
      });
    },
    /** Reserve the call and claim the schedule in one SQLite transaction. `hold`: the runner has no budget, so runnable rows stay pending with this note.
     * `only`: this merchant's due rows only (the live phone's own poll claims its ring at once, without waiting for a Hub tab or the care-tick). */
    claim(hold?: string, only?: string): ScheduleClaim | null {
      return tx(() => {
        const at = now(), rules = cfg(), open = inCallWindow(at, rules);
        recoverExpired();
        rings?.expire(); // an unanswered ring closes its schedule ("Không nghe máy")
        if (open && !hold) run(db, "UPDATE schedules SET note = NULL WHERE status = 'pending' AND note IS NOT NULL"); // budget is back: drop old hold notes
        // outside the window only the demo phone's urgent row runs; the rest stays pending until the window opens. Simulated cap reached: only the live phone runs, the rest waits untouched (same tx: no overshoot)
        const full = simFull(), due = dueRows().filter(s => (!only || s.merchantId === only) && (open || demoUrgent(s)) && (!full || isLiveDemo(s.merchantId))); if (!due.length) return null;
        const mids = [...new Set(due.map(s => s.merchantId))], ps = new Map(profile.many(mids).map(p => [p.id, p]));
        const busy = onCall(mids, new Date(at.getTime() - rules.maxCallMinutes * 60_000).toISOString());
        // the schedule's own incident still open? (the profile's openIncident is the newest one: a merchant in a later incident still gets the earlier incident's call)
        const incidentOpen = (m: MerchantProfile, id?: string) => id ? !!row(db, "SELECT 1 FROM incidents WHERE id = ? AND status IN ('NOTIFYING','MITIGATED')", id) : !!m.openIncident;
        const marks = new Map<string, number[]>(); // [status, note] → schedule ids, one UPDATE each
        const mark = (id: number, status: ScheduleRow["status"], note: string) => { const k = JSON.stringify([status, note]); marks.set(k, [...marks.get(k) ?? [], id]); };
        const flush = () => { for (const [k, ids] of marks) { const [status, note] = JSON.parse(k) as [ScheduleRow["status"], string]; setMany(ids, status, note); } };
        for (const s of due) {
          const m = ps.get(s.merchantId)!; // FK cascade: the merchant exists
          const purpose = s.purpose ? JSON.parse(s.purpose) as CallPurpose : null;
          // an approved incident's call (incidents.ts approve): outside the 30-day cap like any incident call (journey.ts NOT_COUNTED), and only while that incident is still open (the Callbot speaks its approved message)
          const incident = purpose?.trigger === "incident", recovery = purpose?.trigger === "recovery"; // system calls (MoMo's outage): outside the 30-day cap
          const exclusion = outboundExclusion(m);
          const skip = exclusion ? EXCLUSION_LABEL[exclusion]
            : incident ? (!incidentOpen(m, purpose!.incidentId) ? "Sự cố đã xử lý xong" : m.openIncident?.id === purpose!.incidentId && m.openIncident?.notified ? "Merchant đã nghe báo sự cố" : null) // heard meanwhile (e.g. a Hub call): no repeat
            : recovery ? (m.lastRecoveryAt && m.lastIncidentClosedAt && m.lastRecoveryAt >= m.lastIncidentClosedAt ? "Đã hỏi lại sau sự cố" : null) // checked in meanwhile (e.g. a Hub call)
            // an urgent row rings only while the merchant is still urgent: an open incident takes its own route; a call or ticket meanwhile may have fixed it
            : purpose?.urgent && m.openIncident ? "Đang có sự cố mở" : purpose?.urgent && m.urgency?.group !== "A" ? "Quán đã hết khẩn"
            : !isLiveDemo(m.id) && proactiveCalls30d(m, at) >= rules.maxProactiveCalls30d ? `Đã đủ ${rules.maxProactiveCalls30d} cuộc gọi chủ động trong 30 ngày` : null;
          if (skip) { mark(s.id, "skipped", skip); continue; }
          // merchant busy on another live call: leave pending, retry next tick
          if (busy.has(m.id)) continue;
          // a system check-in (stored purpose) keeps its own window and waits for the next morning; an Ops callback keeps the wider window
          if (purpose && !demoUrgent(s) && !inCallWindow(at, rules, purpose.trigger)) continue;
          if (hold && !demoUrgent(s)) { mark(s.id, "pending", hold); continue; }
          flush();
          const callId = randomUUID(), why = purpose ?? opsPurpose(m, s.reason, at, rules);
          calls.insertOutbound(callId, m, SCHEDULED_TRIGGER, s.reason, !incident && !recovery, why); // an incident or recovery call holds no cap slot
          set(s.id, "running", null, callId);
          if (rings && isLiveDemo(m.id)) { rings.invite(callId, m.id); return { id: s.id, callId, merchantId: m.id, purpose: why, ring: true }; } // answered → done, unanswered → "Không nghe máy"
          return { id: s.id, callId, merchantId: m.id, purpose: why };
        }
        flush();
        return null;
      });
    },
    trafficDue,
    /** One read: does this merchant have a due pending schedule (the phone's poll claims only then). False while the merchant is on an open call:
     * claim would skip it anyway (busy), so the phone's 1 s poll does not take the write lock during a call. */
    hasDue: (merchantId: string) => !!row(db, "SELECT 1 FROM schedules WHERE merchant_id = ?1 AND status = 'pending' AND due_at <= ?2 AND NOT EXISTS(SELECT 1 FROM calls WHERE merchant_id = ?1 AND ended = 0 AND started_at >= ?3) LIMIT 1",
      merchantId, now().toISOString(), calls.openSince()),
    /** Server-side scheduler idempotency: true only for the first delivery of an executionId. */
    tickOnce(executionId: string, scheduledAt: string): boolean {
      return tx(() => {
        run(db, "DELETE FROM meta WHERE k LIKE 'tick:%' AND v < ?", new Date(now().getTime() - DAY).toISOString());
        return run(db, "INSERT OR IGNORE INTO meta(k, v) VALUES(?, ?)", `tick:${executionId}`, scheduledAt).changes === 1;
      });
    },
    /** One tx: send due in-app touches, then start a background call like real traffic, alternating directions, least recently called merchant first, never a hero.
     * Outbound follows the shared plan + guardrails (planTouch: DNC, holdout, cap, call window) or falls back to inbound. `hold`: no budget, only advance the clock. */
    claimTraffic(hold: boolean): TrafficClaim | null {
      return tx(() => {
        if (!trafficDue()) return null;
        const at = now(), rules = cfg();
        run(db, "INSERT OR REPLACE INTO meta(k, v) VALUES('trafficAt', ?)", at.toISOString());
        const { ps, sent } = sendDueInApp(at, rules); // no LLM: runs on a held tick too
        if (hold) return null;
        const replaying = onReplay(); // a merchant on a replayed call is busy too
        const all = rows<{ id: string }>(db, "SELECT m.id FROM merchants m LEFT JOIN calls c ON c.merchant_id = m.id AND c.replay IS NULL GROUP BY m.id ORDER BY coalesce(max(c.started_at), ''), m.created_at DESC, m.id") // never called: newest (just registered) first
          .map(r => r.id).filter(id => !HERO_IDS.has(id) && !replaying.has(id)), busy = onCall(all, calls.openSince()), ids = all.filter(id => !busy.has(id));
        // a merchant that just got an in-app touch is re-read (its cadence moved), once and only if reached
        let fresh: Map<string, MerchantProfile> | undefined;
        const profileOf = (id: string) => sent.has(id) ? (fresh ??= new Map(profile.many([...sent]).map(p => [p.id, p]))).get(id)! : ps.get(id)!;
        const callId = randomUUID();
        for (const direction of meta("trafficDir") === "inbound" ? ["outbound", "inbound"] as const : ["inbound", "outbound"] as const) {
          for (const id of ids) {
            const m = profileOf(id);
            if (direction === "inbound") calls.insertInbound(callId, m);
            else {
              const plan = planTouch(m, at, rules).touch;
              if (plan?.channel !== "ai_call" || plan.trigger === "incident") continue; // incident calls come only from the approved plan's schedules
              // journey signal, rule path: the background call row (the Callbot then runs it on the auto lane); Điều phối never wakes a model for it
              dispatchSignal({ type: plan.trigger, merchantId: m.id }, { rule: () => calls.insertOutbound(callId, m, plan.trigger, plan.reason, plan.countsTowardCap, { source: "plan", trigger: plan.trigger, reason: plan.reason }) });
            }
            run(db, "INSERT OR REPLACE INTO meta(k, v) VALUES('trafficDir', ?), ('trafficCall', ?)", direction, callId);
            return { callId, merchantId: m.id, direction };
          }
        }
        return null;
      });
    },
    /** An urgent call schedule for a merchant that just reached A, due now; called by urgency.recompute INSIDE its tx (the nested tx joins it).
     * Writes schedules.urgency = u.uncapped and urgent_code = u.code, purpose.urgent = { code, score }. One read decides every skip, first match wins:
     * off · already_scheduled (an urgent row pending / running) · open_case (open incident or ticket) · do_not_call (any outbound exclusion) · cap_7d · outside_window · hourly_cap.
     * The demo phone skips the last two: it rings at any hour and its calls do not count toward the hourly cap. */
    createUrgentSchedule(merchantId: string, u: UrgentRequest, by: string): UrgentScheduleResult {
      return tx(() => {
        const at = now(), iso = at.toISOString(), demo = isLiveDemo(merchantId), trigger = URGENT_TRIGGER[u.code];
        const skip = (skipped: UrgentSkip, note: string): UrgentScheduleResult => ({ skipped, note });
        if (!URGENCY_CONFIG.enabled) return skip("off", "Điểm khẩn đang tắt");
        const f = row<{ queued: number; incident: number; ticket: number; flags: string | null; same7d: number; hour: number }>(db, `SELECT
          EXISTS(SELECT 1 FROM schedules WHERE merchant_id = ?1 AND urgent_code IS NOT NULL AND status IN ('pending','running')) AS queued,
          EXISTS(SELECT 1 FROM incident_merchants im JOIN incidents i ON i.id = im.incident_id WHERE im.merchant_id = ?1 AND i.status IN ('NOTIFYING','MITIGATED')) AS incident,
          EXISTS(SELECT 1 FROM handoffs WHERE merchant_id = ?1 AND status != 'done') AS ticket,
          (SELECT group_concat(flag) FROM merchant_flags WHERE merchant_id = ?1) AS flags,
          (SELECT count(*) FROM schedules WHERE merchant_id = ?1 AND urgent_code = ?2 AND created_at >= ?3 AND status NOT IN ('skipped','cancelled')) AS same7d,
          (SELECT count(*) FROM schedules WHERE urgent_code IS NOT NULL AND merchant_id != ?4 AND created_at >= ?5 AND status NOT IN ('skipped','cancelled')) AS hour`,
          merchantId, u.code, new Date(at.getTime() - 7 * DAY).toISOString(), LIVE_DEMO_ID, new Date(at.getTime() - 3_600_000).toISOString())!;
        if (f.queued) return skip("already_scheduled", "Đã có lịch gọi khẩn đang chờ");
        if (f.incident || f.ticket) return skip("open_case", f.incident ? "Đang có sự cố mở" : "Đang có ticket mở");
        const flags = new Set(f.flags?.split(",")), ex = (["suspected_fraud", "do_not_call", "holdout"] as const).find(x => flags.has(x)); // outboundExclusion's order, from the flags row
        if (ex) return skip("do_not_call", EXCLUSION_LABEL[ex]);
        if (f.same7d >= URGENT_PER_SIGNAL_7D) return skip("cap_7d", `Đã gọi khẩn ${URGENT_PER_SIGNAL_7D} lần trong 7 ngày cho cùng tín hiệu`);
        if (!demo && !inCallWindow(at, cfg(), trigger)) return skip("outside_window", "Ngoài khung giờ gọi");
        if (!demo && f.hour >= URGENT_PER_HOUR) return skip("hourly_cap", `Đã đủ ${URGENT_PER_HOUR} cuộc gọi khẩn trong giờ, quán chờ ở nhóm A`);
        const reason = u.reason.slice(0, 300), purpose: CallPurpose = { source: "plan", trigger, reason, urgent: { code: u.code, score: u.score } };
        const r = run(db, `INSERT INTO schedules(merchant_id, due_at, reason, created_by, created_at, updated_at, purpose, urgency, urgent_code)
          VALUES(?1, ?2, ?3, ?4, ?2, ?2, ?5, ?6, ?7)`, merchantId, iso, reason, by, JSON.stringify(purpose), u.uncapped, u.code);
        return { schedule: get(Number(r.lastInsertRowid))! };
      });
    },
    result(id: number, callId: string, status: "done" | "failed", note: string | null): ScheduleRow | undefined {
      return tx(() => {
        const s = get(id);
        if (!s || s.callId !== callId) return undefined;
        if (s.status !== "running") return s; // expired or already finalized
        if (status === "failed") failRun([id], [callId], note ?? "Cuộc gọi lỗi");
        else set(id, status, null);
        return get(id);
      });
    },
  };
}
export type SchedulesRepo = ReturnType<typeof schedulesRepo>;
