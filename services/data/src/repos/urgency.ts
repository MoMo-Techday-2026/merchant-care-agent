import { LIVE_DEMO_ID, URGENCY_CONFIG, urgencyChangeTemplate, urgencyOf, urgencySide, type DeviceView, type HandoffRow, type HandoffTeam, type IncidentView, type Merchant360, type MerchantProfile, type MutableCode, type Prediction, type RescoreResult, type UrgencyChange, type UrgencyChangeRef, type UrgencyCode, type UrgencyNote, type UrgencyResult, type UrgencyType, type MasterKey } from "@mca/shared";
import type { DatabaseSync } from "node:sqlite";
import { HttpErr, row, rows, run, type Ctx } from "./ctx.js";
import type { ProfileRepo } from "./profile.js";
import type { SchedulesRepo, UrgentSkip } from "./schedules.js";
import type { AuditRepo } from "./audit.js";
import type { HandoffsRepo } from "./handoffs.js";
import { clean } from "../pii.js";
import { HEROES } from "../../seed/heroes.js";

/** What an event withdraws (plan "Việc đã làm nối với tín hiệu nào"): `mutes` are written as urgency_mutes rows (m = 0 for 24 h);
 * `withdrawn` lists every code the event takes out, for the UrgencyChange record. */
export interface UrgencyEvent { ref: UrgencyChangeRef; mutes?: MutableCode[]; withdrawn?: UrgencyCode[]; /** the event is an urgent call the merchant answered */ answeredUrgent?: boolean }
/** urgency.recompute as the calls and handoffs repos see it (bound late in db.ts). */
export type Recompute = (merchantId: string, before: UrgencyResult | null, e: UrgencyEvent) => UrgencyChange | null;

/** Marks the illustrative scorer: not a trained model (plan "Hai điểm ML (minh họa)"). */
export const ILLUSTRATIVE_VERSION = "minh họa 1.1";
export const MUTABLE: readonly UrgencyCode[] = ["M1", "M2", "L3"];
const DAY = 86_400_000;
const r2 = (x: number) => Math.round(x * 100) / 100, unit = (x: number) => Math.min(1, Math.max(0, x)), vn = (x: number) => x.toFixed(2).replace(".", ",");
const TICKET: Record<string, number> = { "Theo hướng dẫn": 0.5, "Cần FO": 1, "Làm thay từ xa": 1 }, SENTIMENT: Record<string, number> = { "Lo lắng": 0.5, "Không hài lòng": 1 };
/** Hours of "07:00–09:00, 11:00–13:00" (4). */
const hoursOf = (s: string) => [...s.matchAll(/(\d{1,2}):(\d{2})\s*[–-]\s*(\d{1,2}):(\d{2})/g)].reduce((a, m) => a + (Number(m[3]) * 60 + Number(m[4]) - Number(m[1]) * 60 - Number(m[2])) / 60, 0);
/** One input: weight, value normalised to 0..1, the line people read. */
type Input = [w: number, x: number, text: string];
const scored = (model: Prediction["model"], base: number, xs: Input[], at: string): Prediction => ({
  model, p: r2(Math.min(0.99, Math.max(0.01, base + xs.reduce((a, [w, x]) => a + w * x, 0)))), version: ILLUSTRATIVE_VERSION, scoredAt: at,
  reasons: xs.map(([w, x, text]) => [w * x, text] as const).sort((a, b) => b[0] - a[0]).slice(0, 3).map(([c, text]) => `${text} (+${vn(c)})`) }); // stable sort: ties keep the formula's order

/** The illustrative scorer: a visible formula on the plan's inputs (master data and live data), the same every time on the same data. Each input x is cut to 0..1
 * and adds w × x; p = base + the sum, cut to 0,01..0,99; the reasons are the 3 heaviest inputs, each with its w × x.
 *   churn   = 0,05 + 0,6 × giảm giao dịch + 0,1 × giảm số ngày có giao dịch + 0,04 × (1 − doanh thu tháng / 50 triệu) + 0,04 × (1 − số tháng làm merchant / 12)
 *           + 0,04 × (1 − số tính năng đã dùng / 8) + 0,04 × (1 − tự rút tiền 28 ngày / 8) + 0,04 × kết quả ticket (Theo hướng dẫn 0,5 · Cần FO, Làm thay từ xa 1)
 *           + 0,08 × sentiment (cuộc gọi gần nhất tiêu cực hoặc Không hài lòng 1 · Lo lắng 0,5) + 0,04 × (1 − tỷ lệ bắt máy) + 0,1 × loa mất kết nối
 *     "giảm" = 1 − (7 ngày gần nhất) / (trung bình một tuần của 28 ngày gần nhất): giao dịch 7 và 28 ngày, số ngày có giao dịch 7 và 28 ngày.
 *   battery = 0,03 + 0,6 × (50% − mức pin thấp nhất) / 50% + 0,15 × pin tụt trong 3 ngày / 50% + 0,1 × loa mất kết nối + 0,04 × dòng loa Y6G (4G)
 *           + 0,06 × giờ cao điểm mỗi ngày / 8 giờ
 * Transactions, connectivity and battery are the profile's (dailyHistory passes the profile as of each run); battery 3 days back is batteryAt on `devices`
 * (`seriesNow` = the time its series ends on today's reading). Master fields carry no date: today's value. Several stores: revenue summed, features and
 * withdrawals the best store, pickup the worst, ticket and sentiment the worst, any Y6G, the longest peak hours.
 * An input the data lacks adds 0 (a blank master field, "Chưa phát sinh", no speaker, no battery series): Số tháng làm merchant is blank for every
 * merchant today (pending in the source). */
export function illustrativeScores(p: MerchantProfile, now: Date, devices: readonly DeviceAsOf[] = [], seriesNow = now.getTime()): Prediction[] {
  const at = now.toISOString(), t = now.getTime(), ages = p.transactions.filter(x => x.status === "success").map(x => (t - Date.parse(x.at)) / DAY).filter(a => a >= 0 && a < 28);
  const days = (xs: number[]) => new Set(xs.map(Math.floor)).size, recent = ages.filter(a => a < 7), week = ages.length / 4, dayWeek = days(ages) / 4;
  const all = (k: MasterKey) => (p.master?.stores ?? []).map(s => s.data[k]), nums = (k: MasterKey) => all(k).filter((v): v is number => typeof v === "number");
  const worst = (k: MasterKey, scale: Record<string, number>) => all(k).filter((v): v is string => typeof v === "string" && v in scale).sort((a, b) => scale[b]! - scale[a]!)[0];
  const rev = nums("monthlyRevenue"), revenue = rev.reduce((a, b) => a + b, 0), months = p.master?.profile.monthsAsMerchant, feat = nums("featuresUsed"), wd = nums("selfWithdraw"), pick = nums("pickupRate");
  const ticket = worst("ticketResult", TICKET), neg = p.sentimentHistory === "negative", mood = worst("sentiment", SENTIMENT), off = !p.device.soundboxOnline;
  const conn: Input = [0.1, off ? 1 : 0, `Loa ${off ? "đang mất kết nối" : "đang kết nối"}`];
  const churn: Input[] = [
    [0.6, week ? unit(1 - recent.length / week) : 0, `Giao dịch 7 ngày: ${recent.length}, trung bình ${Math.round(week)} một tuần trong 28 ngày`],
    [0.1, dayWeek ? unit(1 - days(recent) / dayWeek) : 0, `Số ngày có giao dịch trong 7 ngày: ${days(recent)}, trung bình ${Math.round(dayWeek)} một tuần trong 28 ngày`],
    [0.04, rev.length ? unit(1 - revenue / 50e6) : 0, rev.length ? `Doanh thu tháng: ${Math.round(revenue / 1e6)} triệu đồng` : "Doanh thu tháng: chưa có"],
    [0.04, typeof months === "number" ? unit(1 - months / 12) : 0, typeof months === "number" ? `Số tháng làm merchant: ${months}` : "Số tháng làm merchant: chưa có"],
    [0.04, feat.length ? unit(1 - Math.max(...feat) / 8) : 0, feat.length ? `Số tính năng đã dùng: ${Math.max(...feat)}` : "Số tính năng đã dùng: chưa có"],
    [0.04, wd.length ? unit(1 - Math.max(...wd) / 8) : 0, wd.length ? `Tự rút tiền 28 ngày: ${Math.max(...wd)} lần` : "Tự rút tiền: chưa có"],
    [0.04, ticket ? TICKET[ticket]! : 0, `Kết quả ticket: ${ticket ?? all("ticketResult").find(v => typeof v === "string") ?? "chưa có"}`],
    [0.08, neg ? 1 : mood ? SENTIMENT[mood]! : 0, neg ? "Sentiment cuộc gọi gần nhất: tiêu cực" : `Sentiment hội thoại: ${mood ?? "không tiêu cực"}`],
    [0.04, pick.length ? unit(1 - Math.min(...pick) / 100) : 0, pick.length ? `Tỷ lệ bắt máy: ${Math.min(...pick)}%` : "Tỷ lệ bắt máy: chưa có"],
    conn,
  ];
  const bat = p.device.batteryPct, back = devices.flatMap(d => { const b = batteryAt(d, t - 3 * DAY, seriesNow); return b == null ? [] : [b]; }), bat3 = back.length ? Math.min(...back) : null;
  const models = [...new Set(all("model").filter((v): v is string => typeof v === "string" && v !== "Chưa có loa"))], peak = Math.max(0, ...all("peakHours").map(v => (typeof v === "string" ? hoursOf(v) : 0)));
  const battery: Input[] = [
    [0.6, unit((50 - bat) / 50), `Mức pin thấp nhất: ${bat}%`],
    [0.15, bat3 == null ? 0 : unit((bat3 - bat) / 50), bat3 == null ? "Lịch sử pin: chưa có" : `Pin 3 ngày trước: ${bat3}%, nay ${bat}%`],
    conn,
    [0.04, models.includes("Y6G") ? 1 : 0, `Dòng loa: ${models.join(", ") || "chưa có"}`],
    [0.06, unit(peak / 8), peak ? `Giờ cao điểm: ${peak} giờ mỗi ngày` : "Giờ cao điểm: chưa có"],
  ];
  return [scored("churn", 0.05, churn, at), scored("battery", 0.03, battery, at)];
}

/** The daily run is at 02:00 VN (19:00 UTC): the most recent one at or before `t`. */
export function lastRunAt(t: Date): Date {
  const d = new Date(t); d.setUTCHours(19, 0, 0, 0);
  if (d > t) d.setUTCDate(d.getUTCDate() - 1);
  return d;
}
export const HISTORY_DAYS = 30;
/** Who a daily-run urgency change is stored as (urgency_rescores.created_by). */
export const DAILY_BY = "Model chấm hằng ngày";
/** Anh Tân's series is hand-set (his sales dropped this last week): churn about 0,08 until a week ago, then rising gently to his seeded 0,12; battery flat at 0,10. */
const TAN = HEROES.find(h => h.id === LIVE_DEMO_ID)!.predictions!;
const tanAt = (i: number, at: string): Prediction[] =>
  TAN.map(x => ({ model: x.model, p: x.model === "churn" && i ? r2(x.p - 0.04 * Math.min(i, 7) / 7 + (i > 7 ? 0.01 * Math.sin(i * 1.7) : 0)) : x.p, reasons: x.reasons, version: ILLUSTRATIVE_VERSION, scoredAt: at }));

/** The device fields the as-of view reads. */
export type DeviceAsOf = Pick<DeviceView, "id" | "online" | "offlineSince" | "batteryPct">;
/** When an offline device went silent (its last reading); no offline_since reads as "since now", as in the profile. */
const silentAt = (d: DeviceAsOf, now: number) => (d.online ? Infinity : d.offlineSince ? Date.parse(d.offlineSince) : now);
/** Illustrative battery % of a device at `t` (minh họa: no battery log is kept), a pure function of its id and today's reading, equal to that reading on the day
 * of it (an offline device keeps its last reading): above 50 % a daily wiggle of ±4 that stays above 50 %; at or below 50 % it ran down over the last 3–7 days
 * from a 75–94 % band. */
export function batteryAt(d: DeviceAsOf, t: number, now: number): number | null {
  if (d.batteryPct == null) return null;
  const n = Math.floor((Math.min(now, silentAt(d, now)) - t) / DAY);
  if (n <= 0) return d.batteryPct;
  const h = [...d.id].reduce((a, c) => (Math.imul(a, 31) + c.charCodeAt(0)) >>> 0, 7), wiggle = (Math.imul(h ^ n, 2654435761) >>> 0) % 9 - 4;
  if (d.batteryPct > 50) return Math.min(100, Math.max(51, d.batteryPct + wiggle));
  const days = 3 + (h % 5), high = 75 + (h % 20);
  return n < days ? Math.round(d.batteryPct + ((high - d.batteryPct) * n) / days) : Math.min(100, high + wiggle);
}
/** The profile as of `t`, from the dates it holds: a device offline only from offline_since, SIM days left counted from t, battery from batteryAt, an onboarding
 * step only once its date has passed. Everything without a date keeps today's value. At t = now it is the profile itself (the scorer gives the live score). */
export function asOf(p: MerchantProfile, devices: readonly DeviceAsOf[], t: number, now: number): MerchantProfile {
  const off = devices.filter(d => silentAt(d, now) <= t), bats = devices.flatMap(d => { const b = batteryAt(d, t, now); return b == null ? [] : [b]; });
  const { purchasedAt, deliveredAt, mappedAt, firstTxnAt, churnedAt } = p.lifecycle, done = (k: string, iso?: string) => (iso && Date.parse(iso) <= t ? { [k]: iso } : {});
  return { ...p,
    device: { ...p.device, soundboxOnline: !off.length, offlineSinceDays: off.length ? Math.max(0, Math.floor((t - Math.min(...off.map(d => silentAt(d, now)))) / DAY)) : 0, batteryPct: bats.length ? Math.min(...bats) : 100,
      ...(p.device.simExpiresAt ? { simExpiresInDays: Math.floor((Date.parse(p.device.simExpiresAt) - t) / DAY) } : {}) },
    lifecycle: { purchasedAt, ...done("deliveredAt", deliveredAt), ...done("mappedAt", mappedAt), ...done("firstTxnAt", firstTxnAt), ...done("churnedAt", churnedAt) } };
}

/** The HISTORY_DAYS daily runs up to the last one before `now`, oldest first: the illustrative scorer on the merchant's data as of each run (it drops
 * transactions after `at`; device as of then: asOf), the newest point on today's profile (the formula's value now, no jump at the next daily run).
 * Battery only for a merchant with a speaker. */
export function dailyHistory(p: MerchantProfile, devices: readonly DeviceAsOf[], now: Date): Prediction[] {
  const last = lastRunAt(now).getTime();
  return Array.from({ length: HISTORY_DAYS }, (_, k) => HISTORY_DAYS - 1 - k).flatMap(i => {
    const at = new Date(last - i * DAY);
    return (p.id === LIVE_DEMO_ID ? tanAt(i, at.toISOString()) : illustrativeScores(i ? asOf(p, devices, at.getTime(), now.getTime()) : p, at, devices, now.getTime())).filter(x => devices.length || x.model === "churn");
  });
}
/** The devices of these merchants (a speaker = a battery to score), by merchant. */
function devicesOf(db: DatabaseSync, ids: string[]): Map<string, DeviceAsOf[]> {
  const m = new Map<string, DeviceAsOf[]>();
  for (const { mid, online, ...d } of rows<Omit<DeviceAsOf, "online"> & { mid: string; online: number }>(db, `SELECT merchant_id AS mid, id, online, offline_since AS offlineSince, battery_pct AS batteryPct
    FROM devices WHERE merchant_id IN (SELECT value FROM json_each(?)) ORDER BY rowid`, JSON.stringify(ids))) m.set(mid, [...m.get(mid) ?? [], { ...d, online: !!online }]);
  return m;
}
/** Daily-run rows (rescore_id NULL), 500 per statement (a remote request stays a few hundred KB). */
function insertDaily(db: DatabaseSync, xs: [string, Prediction][]) {
  for (let i = 0; i < xs.length; i += 500) run(db, `INSERT INTO predictions(merchant_id, model, p, reasons, version, scored_at) SELECT json_extract(value, '$[0]'), json_extract(value, '$[1].model'),
    json_extract(value, '$[1].p'), json_extract(value, '$[1].reasons'), json_extract(value, '$[1].version'), json_extract(value, '$[1].scoredAt') FROM json_each(?)`, JSON.stringify(xs.slice(i, i + 500)));
}

/** Merchant360.predictions (newest per model, churn first: the "Chấm lại ngay" inputs) and predictionHistory (HISTORY_DAYS days, oldest first), one statement. */
export function predictionsOf(db: DatabaseSync, merchantId: string, now: Date): { predictions: Prediction[]; predictionHistory: NonNullable<Merchant360["predictionHistory"]> } {
  const xs = rows<Omit<Prediction, "reasons"> & { reasons: string; rn: number; now: number }>(db, `SELECT model, p, reasons, version, scored_at AS scoredAt, rn, rescore_id IS NOT NULL AS now
    FROM (SELECT *, row_number() OVER (PARTITION BY model ORDER BY scored_at DESC, id DESC) AS rn FROM predictions WHERE merchant_id = ?1) WHERE rn = 1 OR scored_at >= ?2 ORDER BY scored_at, id`,
    merchantId, new Date(now.getTime() - HISTORY_DAYS * DAY).toISOString());
  return { predictions: xs.filter(x => x.rn === 1).sort((a, b) => b.model.localeCompare(a.model)).map(({ rn: _, now: __, reasons, ...r }) => ({ ...r, reasons: JSON.parse(reasons) as string[] })),
    predictionHistory: xs.filter(x => Date.parse(x.scoredAt) >= now.getTime() - HISTORY_DAYS * DAY).map(x => ({ model: x.model, p: x.p, scoredAt: x.scoredAt, now: !!x.now })) };
}

const ML_CODE = { churn: "M1", battery: "M2" } as const;
type History = NonNullable<Merchant360["urgencyHistory"]>;
/** Merchant360.urgencyHistory: one point per day at 02:00 VN (the daily run time) scored with urgencyOf on that day's newest predictions, the incidents open then
 * (created/resolved time), the tickets as they stood then (created/closed time), the calls before then, the daily sales (txnDaily, 90 days: the profile's
 * 30-day ledger is too short for "no sale in 14 days" a month back) and the device and onboarding dates (asOf); no mutes. Then every stored change of the last HISTORY_DAYS days at its time (one statement) and the score now. Undefined when the kill switch is off. */
export function urgencyHistoryOf(db: DatabaseSync, p: MerchantProfile, preds: readonly Pick<Prediction, "model" | "p" | "scoredAt">[], tickets: readonly HandoffRow[], incidents: readonly IncidentView[], txnDaily: Merchant360["txnDaily"], devices: readonly DeviceAsOf[], now: Date): History | undefined {
  if (!p.urgency || !p.segment) return undefined;
  const last = lastRunAt(now).getTime(), born = Date.parse(p.lifecycle.purchasedAt), sorted = [...preds].sort((a, b) => a.scoredAt.localeCompare(b.scoredAt));
  const before = (iso: string | null | undefined, t: number) => !!iso && Date.parse(iso) <= t;
  const transactions = txnDaily.map(d => ({ at: `${d.date}T23:59:59+07:00`, amount: d.amount, status: "success" as const })); // shortcut: a day's sales count from its end (day granularity), read the ledger if a rule needs the hour
  const first = transactions[0]?.at;
  const days: History = Array.from({ length: HISTORY_DAYS }, (_, i) => last - (HISTORY_DAYS - 1 - i) * DAY).filter(t => !(t < born)).flatMap(t => {
    const predictions = Object.fromEntries(sorted.filter(x => before(x.scoredAt, t)).map(x => [ML_CODE[x.model], { p: x.p, scoredAt: x.scoredAt }])); // oldest first: the newest wins
    const inc = incidents.find(i => before(i.createdAt, t) && (i.resolvedAt ? !before(i.resolvedAt, t) : i.status === "NOTIFYING" || i.status === "MITIGATED"));
    const closed = incidents.filter(i => before(i.resolvedAt, t)).map(i => i.resolvedAt!).sort().at(-1);
    const then = asOf(p, devices, t, now.getTime()), lc = then.lifecycle;
    // sales before the ledger's first day are unknown, not absent: a merchant who sold earlier counts as selling up to that day
    const lifecycle = first && lc.firstTxnAt && Date.parse(lc.firstTxnAt) < Date.parse(first) ? { ...lc, firstTxnAt: first } : lc;
    const merchant = { ...then, transactions, lifecycle, openIncident: inc && { id: inc.id, title: inc.title, approvedMessage: inc.approvedMessage, etaText: inc.etaText }, lastIncidentClosedAt: closed,
      lastRecoveryAt: before(p.lastRecoveryAt, t) ? p.lastRecoveryAt : undefined, callLog: p.callLog.filter(c => before(c.startedAt, t)) };
    const asThen = tickets.filter(x => before(x.createdAt, t)).map(x => (before(x.doneAt, t) ? x : { ...x, doneAt: null, doneResult: null }));
    const u = urgencyOf({ merchant, label: p.segment!.group, now: new Date(t), tickets: asThen, predictions });
    return u ? [{ at: new Date(t).toISOString(), display: u.display, group: u.group, kind: "day" as const }] : [];
  });
  const changes = rows<{ c: string }>(db, `SELECT c FROM (SELECT urgency_change AS c FROM urgency_rescores WHERE merchant_id = ?1 UNION ALL SELECT urgency_change FROM calls WHERE merchant_id = ?1
    UNION ALL SELECT urgency_change FROM handoffs WHERE merchant_id = ?1) WHERE c IS NOT NULL AND json_extract(c, '$.at') >= ?2`, p.id, new Date(now.getTime() - HISTORY_DAYS * DAY).toISOString())
    .map(r => JSON.parse(r.c) as UrgencyChange).map(c => ({ at: c.at, display: c.after.display, group: c.after.group, kind: c.cause, before: c.before.display }));
  return [...days, ...changes, { at: now.toISOString(), display: p.urgency.display, group: p.urgency.group, kind: "now" as const }].sort((a, b) => a.at.localeCompare(b.at));
}

const TABLE = { call: "calls", ticket: "handoffs", rescore: "urgency_rescores" } as const;
const idOf = (ref: UrgencyChangeRef) => (ref.cause === "call" ? ref.callId : ref.cause === "ticket" ? ref.handoffId : ref.rescoreId);
/** Cannot call → a ticket (plan "Không gọi được ... thì tạo ticket"); hourly_cap and open_case open nothing. */
const TICKET_ON: readonly UrgentSkip[] = ["do_not_call", "outside_window", "cap_7d"];
/** Who takes an urgent case the Callbot cannot call: device and onboarding → Sale/FO, retention → telesale, the rest → CS. */
const TEAM_OF: Record<UrgencyType, HandoffTeam> = { "Thiết bị": "FO", "Làm quen": "FO", "Gắn bó": "TELESALE", "Hỗ trợ": "CS", "Theo dõi": "CS" };
const counted = (r: UrgencyResult | null, code: UrgencyCode) => !!r?.parts.some(x => x.code === code && x.r > 0);

/** Urgency score writes (URGENCY-CONTRACT.md). */
export function urgencyRepo({ db, now, tx }: Ctx, profile: ProfileRepo, schedules: SchedulesRepo, audit: AuditRepo, handoffs: HandoffsRepo) {
  /** recompute, also returning the profile it read (rescore answers with its urgency without a second read). */
  function recomputeOn(merchantId: string, before: UrgencyResult | null, e: UrgencyEvent): { change: UrgencyChange | null; after: UrgencyResult | null } {
    if (!URGENCY_CONFIG.enabled) return { change: null, after: null };
    return tx(() => {
      const at = now().toISOString(), source = e.ref.cause === "call" ? `call:${e.ref.callId}` : e.ref.cause === "ticket" ? `ticket:${e.ref.handoffId}` : `rescore:${e.ref.rescoreId}`;
      if (e.mutes?.length) run(db, "INSERT INTO urgency_mutes(merchant_id, code, at, source) SELECT ?, value, ?, ? FROM json_each(?)", merchantId, at, source, JSON.stringify(e.mutes));
      const p = profile.get(merchantId), after = p?.urgency ?? null;
      if (!p || !after) return { change: null, after };
      // listed when this event took it out of the sum: counted before, muted or gone after (a data rule still firing is not "withdrawn")
      const withdrawn = [...new Set([...e.withdrawn ?? [], ...e.mutes ?? []])].filter(c => counted(before, c) && !counted(after, c));
      const change: UrgencyChange = { cause: e.ref.cause, merchantId, before: urgencySide(before), after: urgencySide(after), withdrawn, parts: after.parts, at, scheduleId: null, note: null };
      const lead = after.parts.find(x => x.code === after.lead);
      // only a move up to A schedules the urgent call (plan "Lên A thì tạo lịch gọi khẩn"): a merchant already at A keeps its call, ticket or wait
      if (after.group === "A" && lead && (e.answeredUrgent || before?.group !== "A")) {
        // an answered urgent call that left the merchant at A: the AI could not finish → a ticket now, no new call (plan "chưa xử lý được → ticket ngay, quán vẫn ở A");
        // a ticket the call filed or linked already is that ticket
        const u = e.answeredUrgent ? { note: "Đã gọi khẩn, AI chưa xử lý xong trong cuộc gọi", ticket: !row(db, "SELECT 1 FROM handoffs WHERE ?1 IN (call_id, linked_call_id)", idOf(e.ref)) }
          : schedules.createUrgentSchedule(merchantId, { score: after.score, uncapped: after.uncapped, code: lead.code, reason: lead.text }, "Điều phối");
        if ("schedule" in u) change.scheduleId = u.schedule.id;
        else if (("ticket" in u ? u.ticket : TICKET_ON.includes(u.skipped)) && lead.code !== "S1") { // an open incident has its own flow
          const name = URGENCY_CONFIG.signals[lead.code].name, reason = `Cần xử lý khẩn: ${name}`;
          const { ticket, existing } = handoffs.addOrLink({ merchantId, to: TEAM_OF[lead.type], reason, summary: `${u.note}. ${lead.text}`, group: p.segment!.group, signals: [lead.code] });
          if (!existing) audit.add({ actor: "Điều phối", entity: "handoff", entityId: String(ticket.id), action: "ticket_created", after: ticket.to, reason });
        }
      }
      run(db, `UPDATE ${TABLE[e.ref.cause]} SET urgency_change = ? WHERE id = ?`, JSON.stringify(change), idOf(e.ref));
      return { change, after };
    });
  }
  /** Store Điều phối's note (or the template) on the stored change; first write wins. false = no such change. */
  function saveNote(ref: UrgencyChangeRef, note: UrgencyNote): boolean {
    const t = TABLE[ref.cause], r = row<{ l: string }>(db, `SELECT mm.id_last4 AS l FROM ${t} x JOIN merchants mm ON mm.id = x.merchant_id WHERE x.id = ? AND x.urgency_change IS NOT NULL`, idOf(ref));
    if (!r) return false;
    // the note-is-null guard keeps the first write without a transaction
    run(db, `UPDATE ${t} SET urgency_change = json_set(urgency_change, '$.note', json(?)) WHERE id = ? AND json_extract(urgency_change, '$.note') IS NULL`, JSON.stringify({ ...note, text: clean(note.text, r.l) }), idOf(ref));
    return true;
  }
  return {
    /** Newest prediction per model for the merchant (Merchant360.predictions), churn first. */
    predictions: (merchantId: string) => predictionsOf(db, merchantId, now()).predictions,
    /** Seed and the one-time backfill: the HISTORY_DAYS-day daily history (dailyHistory) of these merchants, all when omitted. Caller's tx. Returns the rows written. */
    seedHistory(ids?: string[]): number {
      const ps = ids ? profile.many(ids) : profile.list(), at = now(), devs = devicesOf(db, ps.map(p => p.id));
      const xs = ps.flatMap(p => dailyHistory(p, devs.get(p.id) ?? [], at).map(x => [p.id, x] as [string, Prediction]));
      insertDaily(db, xs);
      return xs.length;
    },
    /** The daily run (plan "model chấm hằng ngày"), from the per-minute tick: once per run time (02:00 VN), every merchant but anh Tân (his score moves only on stage)
     * is scored as of 02:00, then a merchant whose group moved gets the recompute path (up to A → urgent call, or a ticket when it cannot call) and the
     * rule-written note (no model call per merchant). Returns null when another tick already ran it, or the kill switch is off. */
    daily(): { scored: number; moved: number } | null {
      if (!URGENCY_CONFIG.enabled) return null;
      const t = now(), at = lastRunAt(t), iso = at.toISOString();
      // one statement claims the run: of concurrent ticks (the schedule, open Hub tabs, other instances) exactly one changes the row
      if (!Number(run(db, "UPDATE meta SET v = ?1 WHERE k = 'mlRunAt' AND v < ?1", iso).changes)) return null;
      try {
        return tx(() => {
          const ps = profile.list().filter(p => p.id !== LIVE_DEMO_ID), speakers = devicesOf(db, ps.map(p => p.id));
          insertDaily(db, ps.flatMap(p => illustrativeScores(p, at, speakers.get(p.id), t.getTime()).filter(x => speakers.has(p.id) || x.model === "churn").map(x => [p.id, x] as [string, Prediction])));
          const after = new Map(profile.many(ps.map(p => p.id)).map(p => [p.id, p.urgency?.group]));
          let moved = 0;
          for (const p of ps) {
            if (!p.urgency || after.get(p.id) === p.urgency.group) continue; // same group: nothing to act on
            const ref = { cause: "rescore", rescoreId: Number(run(db, "INSERT INTO urgency_rescores(merchant_id, at, created_by) VALUES(?,?,?)", p.id, t.toISOString(), DAILY_BY).lastInsertRowid) } as const;
            const { change } = recomputeOn(p.id, p.urgency, { ref });
            if (change) { saveNote(ref, { text: urgencyChangeTemplate(change), by: "system", at: t.toISOString() }); moved++; }
          }
          return { scored: ps.length, moved };
        });
      } catch (e) { console.error("daily_scoring_failed", e); return null; } // shortcut: a failed run waits for the next 02:00 (no heavy retry every minute); add a retry if runs fail in practice
    },
    /** Recompute after an event, inside the caller's tx: write mutes, read the profile (urgency after), store the UrgencyChange on the event's row
     * (calls / handoffs / urgency_rescores .urgency_change), and when the merchant is at A call schedules.createUrgentSchedule in the same tx
     * (cannot call → a ticket). `before` is the urgency read before the event's own writes. null when the kill switch is off. */
    recompute: ((merchantId, before, e) => recomputeOn(merchantId, before, e).change) as Recompute,
    /** "Chấm lại ngay": the illustrative scorer on the profile fields → one urgency_rescores row and both predictions → recompute. 404 for an unknown merchant. */
    rescore(merchantId: string, by: string): RescoreResult & { rescoreId: number } {
      return tx(() => {
        const p = profile.get(merchantId); if (!p) throw new HttpErr(404, "not_found");
        const at = now(), predictions = illustrativeScores(p, at, devicesOf(db, [merchantId]).get(merchantId));
        const rescoreId = Number(run(db, "INSERT INTO urgency_rescores(merchant_id, at, created_by) VALUES(?,?,?)", merchantId, at.toISOString(), by).lastInsertRowid);
        run(db, `INSERT INTO predictions(merchant_id, model, p, reasons, version, scored_at, rescore_id) SELECT ?1, json_extract(value, '$.model'), json_extract(value, '$.p'), json_extract(value, '$.reasons'),
          json_extract(value, '$.version'), json_extract(value, '$.scoredAt'), ?2 FROM json_each(?3)`, merchantId, rescoreId, JSON.stringify(predictions));
        const { change, after } = recomputeOn(merchantId, p.urgency ?? null, { ref: { cause: "rescore", rescoreId } });
        return { predictions, change, urgency: after, rescoreId };
      });
    },
    saveNote,
  };
}
export type UrgencyRepo = ReturnType<typeof urgencyRepo>;
