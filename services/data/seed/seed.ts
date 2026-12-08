import { readFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { CONFIG, confidenceText, labelText, noticeFirst, scoreAbc, slaFor, type Dossier, type Group, type MasterData, type MasterValues, type MerchantProfile, type RuleConfig, type SegmentResult } from "@mca/shared";
import { HEROES, SIM_STORY } from "./heroes.js";
import { ARCHETYPE_OF, m4b30, masterFor, type M4bRow } from "./archetype.js";
import { SEED_TICKETS } from "./tickets.js";
import { seedNoti } from "./noti.js";
import { SEED_QUALITY } from "./quality.js";
import { seedCallHistoryExtra } from "./callHistoryExtra.js";
import { seedJudge } from "./judge.js";
import { calibrationRows } from "./calibration.js";
import { seedReviewLabels } from "./reviewLabels.js";

/** Seed timestamps are minutes from the seed anchor (loc29.json's ANCHOR 2026-11-25 14:30 +07); `seed()` re-bases them on `now`. */
export interface Off { offsetMin: number }
export interface SeedCall { id: string; direction: "outbound" | "inbound"; trigger: string; reason: string; startedAt: Off; durationSec: number; summary: string;
  sentiment: "positive" | "neutral" | "negative" | null; satisfaction: number | null; needsHuman: boolean; lines: { role: "agent" | "merchant"; text: string; sec: number }[] }
export interface SeedHandoff { callId?: string; to: "CS" | "CS_PAYMENT" | "RETENTION" | "RISK" | "TELESALE" | "FO" | "INCIDENT_P1"; reason: string; summary: string; createdAt: Off; slaDueAt: Off; escalateTo: string;
  status: "open" | "taken" | "done"; takenAt?: Off; takenBy?: string; escalatedAt?: Off; doneAt?: Off; notifications: { at: Off; recipients: string[]; message: string }[] }
export interface SeedMerchant {
  id: string; storeName: string; ownerName: string; salutation: string; phone: string; phoneMasked: string; idLast4: string; industry: string; province: string; district: string; address: string;
  birthYear?: number; purchaseChannel: "in_app" | "sale" | "marketplace"; appOpenDays30: number; ownerUserId?: string; hubGroup?: Group;
  lifecycle: { purchasedAt: Off; deliveredAt?: Off; mappedAt?: Off; firstTxnAt?: Off; churnedAt?: Off };
  flags: { flag: string; reason?: string }[];
  override?: { grp: Group; reason: string; by: string; at: Off };
  careEvents: { at: Off; kind: "self_success" | "guidance_failed" | "fo_visit"; note?: string }[];
  devices: { id: string; serial: string; model: string; connection: "SIM" | "WIFI"; online: boolean; offlineSince?: Off; batteryPct?: number; simProvider?: string; simExpiresAt?: Off; firmware: string; lastHeartbeatAt: Off }[];
  ledger: { offsetMin: number; count: number; amount: number }[];
  receipts?: { at: Off; amount: number }[];
  touchpoints: { at: Off; channel: "ai_call" | "in_app" | "soundbox" | "telesale" | "field"; trigger: string; proactive: boolean; outcome?: string; sentiment?: "positive" | "neutral" | "negative" | null; summary?: string; callId?: string; incidentId?: string }[];
  calls: SeedCall[]; handoffs: SeedHandoff[]; master?: MasterData;
  /** Inserted after every merchant's touchpoints (seed/noti.ts picks its sample taps by touchpoint id). */
  lateTouchpoints?: SeedMerchant["touchpoints"];
  /** Hand-set newest daily scores (the live-phone hero); its daily history is written by urgency.seedHistory (repos/urgency.ts dailyHistory). */
  predictions?: { model: "churn" | "battery"; p: number; reasons: string[] }[];
}
export interface SeedIncident { id: string; title: string; description: string; severity: "P1" | "P2" | "P3" | "P4"; system: string;
  status: "PENDING_APPROVAL" | "NOTIFYING" | "MITIGATED" | "RESOLVED" | "FOLLOWING_UP" | "CLOSED" | "REJECTED"; scope: object; etaText: string; approvedMessage: string; soundboxText: string; inappTitle: string; inappBody: string;
  createdBy: string; createdAt: Off; startedAt?: Off; mitigatedAt?: Off; resolvedAt?: Off; closedAt?: Off; merchantIds: string[]; timeline: { at: Off; label: string; by?: string }[] }
export interface SeedUser { id: string; name: string; email: string; role: "OPS_TEAM" | "TELESALE" | "FIELD_SALE" | "ADMIN"; team?: string; region?: string; active: boolean }
export interface SeedData { users: SeedUser[]; incidents: SeedIncident[]; merchants: SeedMerchant[] }

export const loc29 = (): SeedData => JSON.parse(readFileSync(new URL("./loc29.json", import.meta.url), "utf8"));

/** Hero stories the archetype must tell (H1/H2 need none: their archetypes already match). */
export const HERO_PATCH: Readonly<Record<string, MasterValues>> = { "M-H00003": { simRenewal: "Được gia hạn hộ", ticketResult: "Cần FO" } };
const day = (n: number): Off => ({ offsetMin: -n * 1440 });
const INDUSTRY: Record<string, string> = { "Ăn uống": "FNB", "Tạp hóa": "GROCERY", "Bán lẻ": "RETAIL", "Nhà thuốc": "RETAIL" };
/** A v13 row as a seed merchant (deterministic): the operational tables get only what its master data implies. */
function fromM4b({ id, source, master }: M4bRow, i: number): SeedMerchant {
  const s0 = master.stores[0].data, str = (v: unknown) => (typeof v === "string" ? v : ""), owner = str(master.profile.ownerName), phone = str(master.profile.phone);
  const active = typeof s0.activeDays28 === "number" ? s0.activeDays28 : 0, devs = master.stores.filter(s => s.data.serial);
  return { id, storeName: str(s0.storeName), ownerName: owner, salutation: `${owner.includes(" Thị ") ? "chị" : "anh"} ${owner.split(" ").at(-1)}`, phone, phoneMasked: `09xx xxx ${phone.slice(-3)}`,
    idLast4: String(3001 + i), industry: INDUSTRY[str(s0.industry)] ?? "SERVICE", province: s0.province === "TP. Hồ Chí Minh" ? "TP.HCM" : str(s0.province), district: str(s0.district), address: str(s0.address),
    purchaseChannel: s0.purchaseChannel === "Tự mua in-app" ? "in_app" : "sale", // shortcut: "Chưa mua loa" seeds as sale; the master keeps the real value
    appOpenDays30: Math.min(30, active),
    // new, unmapped: the new-merchant flow; a speaker serial on the form means the speaker came with the sign-up (as merchants.create). No speaker → never delivered.
    lifecycle: source === "Đăng ký từ form" ? { purchasedAt: day(1), ...(devs.length && { deliveredAt: day(1) }) }
      : { purchasedAt: day(120), ...(devs.length && { deliveredAt: day(119), mappedAt: day(118) }), ...(master.stores.some(s => typeof s.data.firstTransactionHours === "number") && { firstTxnAt: day(118) }) },
    touchpoints: source === "Đăng ký từ form" ? NEW_WELCOME(devs.length > 0) : [],
    devices: devs.map(({ code, data: d }) => {
      const sim = d.simId !== undefined, online = d.connectivity !== "Mất kết nối"; // simRenewal also reads "Không dùng SIM" on Wi-Fi speakers
      return { id: `DEV-${code}`, serial: str(d.serial), model: str(d.model), connection: sim ? "SIM" : "WIFI", online, ...(!online && { offlineSince: day(1) }), batteryPct: 80,
        ...(sim && { simProvider: "Viettel", simExpiresAt: day(-(SIM_STORY[id] ?? 60)) }), firmware: "v2.6.1", lastHeartbeatAt: day(online ? 0 : 1) };
    }),
    ledger: Array.from({ length: Math.min(28, active) }, (_, k) => ({ offsetMin: -k * 1440, count: 5, amount: 5 * RECEIPT })),
    flags: master.profile.doNotContact === "Có" ? [{ flag: "do_not_call" }] : [], careEvents: [], calls: [], handoffs: [], master };
}

/** Master data shown next to Merchant 360 says what the device rows say (connection), and the catalogued "not collected" fields say so instead of reading blank. */
function settle(m: SeedMerchant): SeedMerchant {
  const md = m.master!;
  md.profile.gender ??= "Không thu thập";
  for (const { data } of md.stores) {
    const dev = m.devices.find(d => d.serial === data.serial);
    if (dev) data.connectivity = dev.online ? "Đang kết nối" : "Mất kết nối";
    data.battery ??= "Không thu thập";
  }
  return m;
}

// What the orchestrator wrote when these merchants were onboarded (orchestrations.finish), for the "Điều phối merchant mới" tab: the two form sign-ups (yesterday, notify)
// and two of the loc29.json new shops at speaker delivery (call; their welcome notice and guidance call are already in their history).
const WELCOME_TEXT = "Chào mừng anh/chị dùng loa MoMo: hướng dẫn gắn loa vào cửa hàng", SOUNDBOX_WELCOME = "Loa đọc lời chào và nhắc mở app MoMo để làm theo hướng dẫn";
const NEW_WELCOME = (speaker: boolean): SeedMerchant["touchpoints"] => [{ at: day(1), channel: "in_app", trigger: "welcome", proactive: true, outcome: "sent", summary: WELCOME_TEXT },
  ...(speaker ? [{ at: day(1), channel: "soundbox" as const, trigger: "welcome", proactive: true, outcome: "sent", summary: SOUNDBOX_WELCOME }] : [])];
const SEED_ORCHESTRATIONS: [id: string, atMin: number, note: string][] = [
  ["M4B-88590026EB", -1440, "Cần hướng dẫn, nghiêng tự làm được, độ tin cậy thấp: chị tự đăng ký và tự mua loa trong app, chưa có lịch sử dùng loa. Lượt đầu gửi thông báo hướng dẫn gắn loa qua app và loa; chưa làm xong thì AI gọi hướng dẫn sau 2 ngày."],
  ["M4B-AF9D005450", -1440, "Cần hướng dẫn, nghiêng tự làm được vì chị tự đăng ký, tự mua loa trong app nhưng hồ sơ còn ít dữ liệu nên độ tin cậy thấp. Thông báo hướng dẫn gắn loa đã gửi, sau 2 ngày chưa gắn xong thì AI gọi hướng dẫn."],
  ["M-000001", -5760, "Cần hướng dẫn: chị tự thao tác tiền tốt nhưng từng gọi lại cùng lỗi và cần FO hướng dẫn, loa mua qua Sale. Lượt đầu AI gọi hướng dẫn gắn loa từng bước, chưa xong thì chuyển Sale/FO kèm hồ sơ."],
  ["M-000008", -2880, "Cần hướng dẫn vì anh tự rút tiền, tạo QR được nhưng Sale đăng ký hộ và đã cần FO hướng dẫn. Lượt đầu gửi tin chào mừng trong app và AI gọi hướng dẫn map loa."],
];

const TABLES = ["urgency_mutes", "predictions", "urgency_rescores", "review_labels", "review_samples", "orchestrations", "schedules", "handoff_notifications", "handoffs", "touchpoints", "care_events", "call_actions", "call_lines", "calls", "incident_events", "incident_merchants", "incidents",
  "group_overrides", "merchant_flags", "devices", "transactions", "merchants", "users"];
/** Children first (owner_user_id has no CASCADE). Settings and their audit rows survive. Caller wraps this in a tx. */
export function clearAll(db: DatabaseSync): void {
  db.exec(`${TABLES.map(t => `DELETE FROM ${t};`).join("\n")}\nDELETE FROM audit WHERE entity != 'settings';`); // one script: one round trip on a remote DB
}

type Param = string | number | null;
// Well under SQLite's 32766 bound-parameter cap, and keeps each remote request a few hundred KB.
const MAX_PARAMS = 20_000;
/** One multi-row INSERT per chunk instead of one per row (a remote DB pays one round trip per statement). Returns each row's rowid, in order. */
function insertMany(db: DatabaseSync, head: string, tuple: string, rows: Param[][]): number[] {
  const per = Math.max(1, Math.floor(MAX_PARAMS / Math.max(1, rows[0]?.length ?? 1))), ids: number[] = [];
  for (let i = 0; i < rows.length; i += per) {
    const chunk = rows.slice(i, i + per), last = Number(db.prepare(`${head} VALUES ${chunk.map(() => tuple).join(",")}`).run(...chunk.flat()).lastInsertRowid);
    chunk.forEach((_, k) => ids.push(last - chunk.length + 1 + k)); // one statement's rowids are consecutive
  }
  return ids;
}

const SEED_SCHEDULES: [string, number, string][] = [
  ["M-H00002", -15, "Hỏi thăm trải nghiệm loa và ví sau 3 tháng"], ["M-000001", -5, "Ops hẹn gọi lại theo yêu cầu của Sale"],
  ["M-000004", 180, "Nhắc gia hạn SIM loa"], ["M-000006", 1440, "Hỏi thăm khách hàng giá trị cao"]];
const RECEIPT = 35_000, HOUR = 3600_000;
/** An unfinished sample ticket's deadline is at least this long after the reset (reset 08:00 → nothing past SLA before 12:00, so a 10:00 recording is not full of "Quá SLA"). */
export const SEED_SLA_HOLD_MIN = 240;
/** Caller wraps in a tx. Inserts users → merchants (heroes + the 29 of loc29.json + the 30 v13 rows + 3 threshold-story rows) → children, offsets re-based on `now`.
 * `only`: just these merchants and their own rows (a hero added after the DB was seeded); users, incidents, tickets, schedules, notices and the extra call history stay as they are.
 * `openIncidents` false: no incident running yet: each incident still open (not CLOSED / REJECTED) is seeded as a fresh draft waiting for approval, without its notices; the closed ones stay as history. */
export function seed(db: DatabaseSync, now: Date, cfg: RuleConfig = CONFIG, only?: ReadonlySet<string>, openIncidents = true): number {
  const data = loc29(), skipped = new Set(openIncidents ? [] : data.incidents.filter(i => i.status !== "CLOSED" && i.status !== "REJECTED").map(i => i.id)), merchants = [...[...HEROES, ...data.merchants].map(m => ({ ...m, master: m.master ?? masterFor(ARCHETYPE_OF[m.id], { ...m, serial: m.devices[0]?.serial, model: m.devices[0]?.model,
    connection: m.devices[0]?.connection, doNotCall: m.flags.some(f => f.flag === "do_not_call") }, HERO_PATCH[m.id]) })), ...[...m4b30(), ...calibrationRows()].map(fromM4b)].filter(m => !only || only.has(m.id));
  const iso = (t: Off) => new Date(now.getTime() + t.offsetMin * 60000).toISOString(), opt = (t?: Off) => (t ? iso(t) : null);
  const held = (due: string, done: boolean) => (done ? due : new Date(Math.max(Date.parse(due), now.getTime() + SEED_SLA_HOLD_MIN * 60000)).toISOString());
  // Each insert queues its rows; they are flushed at the end in declaration order (parents before children, same per-table order → same rowids as one INSERT per row).
  type Queued = { head: string; tuple: string; rows: Param[][]; ids?: number[] };
  const queue: Queued[] = [];
  const run = (sql: string) => {
    const v = sql.lastIndexOf("VALUES"), q: Queued = { head: sql.slice(0, v).trimEnd(), tuple: sql.slice(v + 6).trim(), rows: [] }; queue.push(q);
    return Object.assign((...a: Param[]) => q.rows.push(a) - 1, { q }); // returns the row's index in its queue
  };
  const insUser = run("INSERT INTO users(id, name, email, role, team, region, active) VALUES(?,?,?,?,?,?,?)");
  const insM = run(`INSERT INTO merchants(id, store_name, owner_name, salutation, phone, phone_masked, id_last4, industry, province, district, address, owner_birth_year, purchase_channel,
    app_open_days30, purchased_at, delivered_at, mapped_at, first_txn_at, churned_at, owner_user_id, created_at, master_data) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const insFlag = run("INSERT OR IGNORE INTO merchant_flags(merchant_id, flag, set_at, reason) VALUES(?,?,?,?)");
  const insOv = run('INSERT INTO group_overrides(merchant_id, grp, reason, "by", at) VALUES(?,?,?,?,?)');
  const insEv = run("INSERT INTO care_events(merchant_id, at, kind, note) VALUES(?,?,?,?)");
  const insDev = run(`INSERT INTO devices(id, merchant_id, serial, model, connection, online, offline_since, battery_pct, sim_provider, sim_expires_at, firmware, last_heartbeat_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`);
  const insTx = run("INSERT INTO transactions(merchant_id, at, amount, status) VALUES(?,?,?, 'success')");
  const insCall = run(`INSERT INTO calls(id, merchant_id, direction, "trigger", reason, started_at, ended_at, seq, ended, agent_state, issue, action_taken, self_resolved, needs_human, summary,
    sentiment, satisfaction, dnc_requested, finished_at, source, quality) VALUES(?,?,?,?,?,?,?,?,1,'{}','none','',0,?,?,?,?,0,?,'seed',?)`);
  const insLine = run("INSERT INTO call_lines(call_id, idx, role, text, at) VALUES(?,?,?,?,?)");
  const insInc = run(`INSERT INTO incidents(id, title, description, severity, system, status, scope, eta_text, approved_message, soundbox_text, inapp_title, inapp_body, created_by, created_at, updated_at,
    started_at, mitigated_at, resolved_at, closed_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const insIncM = run("INSERT INTO incident_merchants(incident_id, merchant_id) VALUES(?,?)");
  const insIncEv = run("INSERT INTO incident_events(incident_id, at, \"by\", action, to_status, reason) VALUES(?,?,?,?,?,?)");
  const insTp = run(`INSERT INTO touchpoints(merchant_id, at, channel, "trigger", proactive, counts_toward_cap, outcome, sentiment, summary, call_id, incident_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)`);
  const insH = run(`INSERT INTO handoffs(merchant_id, call_id, to_team, reason, summary, created_at, sla_due_at, escalate_to, taken_at, taken_by, escalated_at, done_at, status) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const insHn = run("INSERT INTO handoff_notifications(handoff_id, at, recipients, message) VALUES(?,?,?,?)");

  const userIds = new Set(data.users.map(u => u.id));
  if (!only) for (const u of data.users) insUser(u.id, u.name, u.email, u.role, u.team ?? null, u.region ?? null, u.active ? 1 : 0);
  for (const m of merchants.map(settle)) { // settle mutates in place: every later loop sees the settled master
    const L = m.lifecycle;
    insM(m.id, m.storeName, m.ownerName, m.salutation, m.phone, m.phoneMasked, m.idLast4, m.industry, m.province, m.district, m.address, m.birthYear ?? null, m.purchaseChannel,
      m.appOpenDays30, iso(L.purchasedAt), opt(L.deliveredAt), opt(L.mappedAt), opt(L.firstTxnAt), opt(L.churnedAt), m.ownerUserId && userIds.has(m.ownerUserId) ? m.ownerUserId : null, iso(L.purchasedAt),
      m.master ? JSON.stringify(m.master) : null);
    for (const f of m.flags) insFlag(m.id, f.flag, iso(L.purchasedAt), f.reason ?? null);
    if (m.override) insOv(m.id, m.override.grp, m.override.reason, m.override.by, iso(m.override.at));
    for (const e of m.careEvents) insEv(m.id, iso(e.at), e.kind, e.note ?? null);
    for (const d of m.devices) insDev(d.id, m.id, d.serial, d.model, d.connection, d.online ? 1 : 0, opt(d.offlineSince), d.batteryPct ?? null, d.simProvider ?? null, opt(d.simExpiresAt), d.firmware, iso(d.lastHeartbeatAt));
    for (const r of m.receipts ?? []) insTx(m.id, iso(r.at), r.amount);
    for (const day of m.ledger) { // `count` receipts of 35.000đ between 09:00 VN and 19:00 VN, squeezed before `now` for today
      const vn = new Date(now.getTime() + day.offsetMin * 60000 + 7 * HOUR), base = Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), vn.getUTCDate(), 2, 0);
      const step = Math.max(1, Math.min(600, (now.getTime() - base) / 60000)) / day.count;
      for (let k = 0; k < day.count; k++) insTx(m.id, new Date(base + Math.round(k * step * 60000)).toISOString(), RECEIPT);
    }
    for (const c of m.calls) {
      const start = iso(c.startedAt), end = new Date(new Date(start).getTime() + c.durationSec * 1000).toISOString();
      const q = SEED_QUALITY[c.id]; // call quality scores from the seed file, never the LLM
      insCall(c.id, m.id, c.direction, c.trigger, c.reason, start, end, c.lines.length, c.needsHuman ? 1 : 0, c.summary, c.sentiment, c.satisfaction, end, q ? JSON.stringify(q) : null);
      c.lines.forEach((l, i) => insLine(c.id, i, l.role, l.text, new Date(new Date(start).getTime() + l.sec * 1000).toISOString()));
    }
  }
  const ops = data.users.find(u => u.role === "OPS_TEAM")!.name; // the Hub's Ops actor (actorOf): an Admin or another Ops approves its drafts (approve() refuses the creator)
  for (const s of only ? [] : data.incidents) {
    // a skipped incident is seeded as incidents.create leaves a new one: waiting for approval, its scope resolved at read time (anh Tân joins it), no merchant attached,
    // one "created" event; created minutes before the reset, P1 newest
    const at = { offsetMin: -Number(s.severity[1]) }, i: SeedIncident = skipped.has(s.id) ? { ...s, status: "PENDING_APPROVAL", createdBy: ops, createdAt: at, startedAt: at,
      mitigatedAt: undefined, resolvedAt: undefined, closedAt: undefined, merchantIds: [], timeline: [] } : s;
    const last = i.closedAt ?? i.resolvedAt ?? i.mitigatedAt ?? i.startedAt ?? i.createdAt;
    insInc(i.id, i.title, i.description, i.severity, i.system, i.status, JSON.stringify(i.scope), i.etaText, i.approvedMessage, i.soundboxText, i.inappTitle, i.inappBody, i.createdBy, iso(i.createdAt), iso(last),
      opt(i.startedAt), opt(i.mitigatedAt), opt(i.resolvedAt), opt(i.closedAt));
    for (const id of i.merchantIds) insIncM(i.id, id);
    for (const e of i.timeline) insIncEv(i.id, iso(e.at), e.by ?? null, "status", i.status, e.label);
    if (skipped.has(i.id)) insIncEv(i.id, iso(at), ops, "created", i.status, null);
  }
  const NOT_COUNTED = ["incident", "recovery"];
  // a skipped incident's notices go with it (so do seed/noti.ts's taps on them, which it picks from these rows)
  const tp = (m: SeedMerchant, t: SeedMerchant["touchpoints"][number]) => t.incidentId && skipped.has(t.incidentId) ? undefined : insTp(m.id, iso(t.at), t.channel, t.trigger, t.proactive ? 1 : 0, t.proactive && t.channel === "ai_call" && !NOT_COUNTED.includes(t.trigger) ? 1 : 0,
    t.outcome ?? null, t.sentiment ?? null, t.summary ?? null, t.callId ?? null, t.incidentId ?? null);
  for (const m of merchants) {
    for (const t of m.touchpoints) tp(m, t);
    for (const h of m.handoffs) {
      const idx = insH(m.id, h.callId ?? null, h.to, h.reason, h.summary, iso(h.createdAt), held(iso(h.slaDueAt), h.status === "done"), h.escalateTo, opt(h.takenAt), h.takenBy ?? null, opt(h.escalatedAt), opt(h.doneAt), h.status);
      for (const n of h.notifications) insHn(idx, iso(n.at), JSON.stringify(n.recipients), n.message); // handoff row index, swapped for its rowid at flush
    }
  }
  for (const m of merchants) for (const t of m.lateTouchpoints ?? []) tp(m, t);
  const flush = () => {
    for (const q of queue) {
      if (q === insHn.q) for (const r of q.rows) r[0] = insH.q.ids![r[0] as number]!;
      if (q.rows.length) q.ids = insertMany(db, q.head, q.tuple, q.rows);
    }
  };
  if (only) { flush(); return merchants.length; }
  const insT = run(`INSERT INTO handoffs(merchant_id, to_team, reason, summary, created_at, sla_due_at, escalate_to, taken_at, taken_by, done_at, done_by, done_note, done_result, status, priority, dossier)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const names = new Map(merchants.map(m => [m.id, m.storeName]));
  for (const t of SEED_TICKETS) {
    const sla = slaFor(t.to, cfg), minutes = t.priority === "urgent" ? Math.min(sla.minutes, cfg.urgentSlaMinutes) : sla.minutes, at = (min: number) => iso({ offsetMin: -t.ago + min });
    const dossier: Dossier = { ...t.dossier, merchantId: t.merchantId, storeName: names.get(t.merchantId)!, label: t.label, callId: null };
    insT(t.merchantId, t.to, t.reason, t.summary, at(0), held(at(minutes), !!t.done), sla.escalateTo, t.taken ? at(t.taken.after) : null, t.taken?.by ?? null, t.done ? at(t.done.after) : null, t.done ? t.taken!.by : null,
      t.done?.note ?? null, t.done?.result ?? null, t.done ? "done" : t.taken ? "taken" : "open", t.priority ?? "normal", JSON.stringify(dossier));
  }
  // Two past-due schedules auto-run when the Hub first opens, two wait. Not on heroes 1/3: a run would spend their call cap / fix the device before anyone calls them.
  const insS = run("INSERT INTO schedules(merchant_id, due_at, reason, created_by, created_at, updated_at) VALUES(?,?,?, 'Ops', ?, ?)");
  for (const [id, min, reason] of SEED_SCHEDULES) insS(id, iso({ offsetMin: min }), reason, iso({ offsetMin: -60 }), iso({ offsetMin: -60 }));
  const insO = run("INSERT INTO orchestrations(merchant_id, status, route, headline, note, steps, created_at, finished_at) VALUES(?, 'done', ?,?,?,?,?,?)");
  for (const [id, min, note] of SEED_ORCHESTRATIONS) {
    const m = merchants.find(x => x.id === id)!, r = scoreAbc(m.master);
    const route = noticeFirst({ master: m.master } as MerchantProfile, { group: r.label, lean: r.lean, confidence: r.confidence } as SegmentResult, "welcome") ? "notify" : "call"; // = routeFor (none of these is DNC / holdout / C)
    const label = `${labelText({ group: r.label, lean: r.lean })} · ${confidenceText(r)}`, inApp = m.touchpoints.find(t => t.channel === "in_app" && t.trigger === "welcome")!.summary;
    const steps = [{ agent: "Khả năng tự xử lý", text: label }, { agent: "Lên kế hoạch chăm sóc", text: note }, { agent: "AI thao tác hệ thống", text: `Đã gửi thông báo trong app MoMo: “${inApp}”` },
      route === "notify" ? { agent: "AI thao tác hệ thống", text: SOUNDBOX_WELCOME }
        : { agent: "Cuộc gọi AI", text: `Đã xếp cuộc gọi hướng dẫn, gọi trong khung giờ ${cfg.callWindow.startHour}:00–${cfg.callWindow.endHour}:00; chưa xử lý được thì chuyển Sale/FO kèm hồ sơ` },
      { agent: "Cập nhật hồ sơ", text: "Đã ghi kết quả điều phối vào nhật ký hồ sơ merchant" }];
    insO(id, route, route === "notify" ? "Đã gửi thông báo hướng dẫn" : "AI gọi hướng dẫn · đã xếp lịch", note, JSON.stringify(steps), iso({ offsetMin: min }), iso({ offsetMin: min + 1 }));
  }
  run("INSERT OR IGNORE INTO settings(key, value, updated_at, updated_by) VALUES('rules', ?, ?, 'Hệ thống')")(JSON.stringify(cfg), now.toISOString());
  flush();
  seedNoti(db, now); // Kênh tiếp cận › Thông báo: 14 days of notices with taps (seed/noti.ts)
  seedCallHistoryExtra(db, now, cfg); // varied call history (calls + their tickets only, no profile input)
  seedJudge(db); // AI chấm độc lập + người chấm lại từ judge.json (không gọi LLM)
  seedReviewLabels(db, now); // illustrative Ops review history (band totals on the threshold card); creates no proposal
  return merchants.length;
}
