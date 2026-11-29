import { judgeAgreement, type CallJudge, type CallReview, type CareChannel, type CareChannelRow, type CareItem, type CareMode, type CarePassiveGroup, type CarePassiveItem, type CarePassiveOutcome, type CareReason, type CareStatus, type CareView, type CareMerchant, type CareListPage, type CareListSort, type Stage, normalizeVi } from "@mca/shared";
import { clean, phoneQuery } from "../pii.js";
import { rows, type Ctx } from "./ctx.js";
import type { MerchantsRepo } from "./merchants.js";
import { EFFECTIVE } from "./quality.js";

/** Trang Thống kê (Phong 29/11): chăm sóc của nhóm merchant onboard trong khoảng ngày lọc, tính đến hiện tại (bộ lọc chọn merchant, không chọn ngày hoạt động).
 * Chủ động = MoMo liên hệ trước: mọi trigger trừ `inbound` (lượt báo sự cố lưu proactive = 0 nên không dùng cột proactive). Bị động = `inbound`.
 * Kết quả thông báo đọc từ chính dòng thông báo (`noti_response` chỉ là dòng hành trình, bỏ qua). Cuộc gọi AI đọc từ bảng calls (lượt có call_id bỏ qua để không đếm hai lần). */
const REASON: Record<string, CareReason> = {
  incident: "incident", recovery: "incident", // recovery = hỏi thăm sau sự cố
  soundbox_offline_while_selling: "device", battery_low: "device", sim_expiring: "device",
  txn_drop: "txn", anomaly: "txn",
  welcome: "onboarding", onboarding: "onboarding", first_txn_check: "onboarding", map_reminder: "onboarding", first_txn_followup: "onboarding",
  // win_back (giữ chân merchant đã ngừng dùng loa) takes the periodic slot (planTouch: same cadence, in place of nurturing); txn = the transaction-anomaly detector
  nurturing: "nurturing", win_back: "nurturing",
};
/** Bị động: chủ đề cuộc gọi (AI chấm) → nhóm cùng cách gọi với tầng chủ động. Cuộc gọi chưa chấm = other. */
const PASSIVE_GROUP: Record<string, CarePassiveGroup> = {
  speaker_offline: "device", sim_renewal: "device",
  payment_missing: "money", transaction_check: "money", txn_drop: "money",
  incident: "incident", business_account: "account",
  complaint: "complaint", fraud: "complaint", stop_calls: "complaint",
  feature_question: "question", check_in: "question",
};
const PASSIVE_GROUPS: readonly CarePassiveGroup[] = ["device", "money", "incident", "account", "complaint", "question", "other"];
const RECENT = 20;
export const CARE_REASONS: readonly CareReason[] = ["incident", "device", "txn", "onboarding", "nurturing", "other"];
const MODES: readonly CareMode[] = ["all", "active", "passive"];
/** Không phải lượt MoMo liên hệ: dữ liệu nạp sẵn, mở khoá xác minh; `noti_response` = dòng hành trình khi merchant bấm nút (kết quả đã ghi vào chính thông báo);
 * `handoff` = CS/FO đóng ca (ca tính ở thẻ kênh CS, Sale/FO); `self_service_link` = link AI gửi trong cuộc gọi (cuộc gọi đã tính). */
const INTERNAL = new Set(["sentiment_history", "verify_unlocked", "noti_response", "handoff", "self_service_link"]);
const NOT_REACHED = new Set<string | null>([null, "no_answer", "not_met"]);
/** Thông báo mang tính thông tin: merchant mở (loa phát) là xong; chưa mở vẫn còn chờ, như thẻ kênh Thông báo và noticeOutcome. */
const INFO = new Set(["incident", "welcome", "nurturing", "recovery"]);
/** Còn chờ kết quả: chưa mở, mới mở, đã hẹn AI gọi, làm dở, chưa làm, chưa liên lạc được. */
const OPEN = new Set<string | null>([null, "sent", "opened", "call_booked", "partial", "no_answer", "not_met", "not_done", "not_done_cs", "not_done_no_call"]);
const isOpen = (trigger: string, outcome: string | null) => INFO.has(trigger) ? NOT_REACHED.has(outcome) || outcome === "sent" : OPEN.has(outcome);
/** Thông báo xong: merchant tự làm, hệ thống kiểm tra thấy ổn, merchant báo không cần làm thêm, AI/FO đã làm giúp. */
const NOTICE_DONE = new Set<string | null>(["self_done", "checked_ok", "declined", "done_by_agent"]);
const HOUR = 3_600_000;

type Ev = { mid: string; at: string; channel: string; trigger: string; outcome: string | null; inc: string | null };
type CallRow = { id: string; mid: string; at: string; trigger: string; topic: string | null; summary: string | null; last4: string | null; scored: number; outcome: string | null; rating: number | null; sentiment: string | null; judge: string | null; review: string | null; touch: string | null; inc: string | null };
type Ticket = { mid: string; callId: string | null; linked: string | null; team: string; status: string; result: string | null; created: string; due: string; done: string | null; trigger: string | null };
const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };
const round1 = (n: number | null) => n === null ? null : Math.round(10 * n) / 10;
const modeOf = (trigger: string | null): Exclude<CareMode, "all"> => trigger === "inbound" ? "passive" : "active";

type Range = { from?: string; to?: string };
type Lists = Record<CareStatus, CareMerchant[]>;

/** `from`/`to`: ngày onboard theo giờ Việt Nam (YYYY-MM-DD), bỏ trống = không giới hạn. 5 statements ngoài merchants.rows(). */
export function careView(ctx: Pick<Ctx, "db" | "now">, merchants: MerchantsRepo, range: Range = {}): CareView {
  return careCore(ctx, merchants, range, false).view!;
}

export interface CareListQuery extends Range {
  status: CareStatus; q?: string; stage?: Stage; reason?: CareReason; team?: string; calledIn?: boolean; sort?: CareListSort; page?: number; size?: number;
}
const count = <K extends string>(xs: K[]) => { const o: Partial<Record<K, number>> = {}; for (const x of xs) o[x] = (o[x] ?? 0) + 1; return o; };
/** Danh sách của một ô ở chỉ số chính: lọc, sắp xếp và phân trang ở server. `size = Infinity` lấy hết (xuất CSV). */
export function careList(ctx: Pick<Ctx, "db" | "now">, merchants: MerchantsRepo, f: CareListQuery): CareListPage {
  const base = careCore(ctx, merchants, f, true).lists[f.status];
  const facets: CareListPage["facets"] = { stages: count(base.map(m => m.stage)), reasons: count(base.flatMap(m => m.openReasons)),
    teams: count(base.flatMap(m => m.teams)) as Record<string, number>, calledIn: base.filter(m => m.calledIn).length };
  const q = f.q?.trim().toLowerCase(), qn = q ? normalizeVi(q) : "";
  // phone: last digits match only the digits still shown at the end of the masked number ("09xx xxx 678" → 678); a full number matches the real phone, as on the Merchant list
  const qd = q && /^[\d\s.+()-]+$/.test(q) ? q.replace(/\D/g, "") : "", byPhone = q ? phoneQuery(q) : undefined;
  const phones = byPhone && new Map(rows<{ id: string; phone: string }>(ctx.db, "SELECT id, phone FROM merchants WHERE id IN (SELECT value FROM json_each(?))", JSON.stringify(base.map(m => m.id))).map(r => [r.id, r.phone]));
  const shown = (masked: string) => /(\d+)\D*$/.exec(masked)?.[1] ?? "";
  const hit = base.filter(m => (!q || m.id.toLowerCase().includes(q) || normalizeVi(m.storeName).includes(qn) || (!!qd && shown(m.phoneMasked).endsWith(qd)) || !!(phones?.get(m.id) && byPhone!(phones.get(m.id)!)))
    && (!f.stage || m.stage === f.stage) && (!f.reason || m.openReasons.includes(f.reason)) && (!f.team || m.teams.includes(f.team)) && (!f.calledIn || m.calledIn));
  // chưa liên hệ: theo ngày onboard; các ô khác: theo lượt liên hệ gần nhất. "recent" = mới nhất trước.
  const key = (m: CareMerchant) => (f.status === "notContacted" ? m.onboardedAt : m.lastAt) ?? "";
  const sort = f.sort ?? "recent";
  hit.sort((a, b) => sort === "name" ? a.storeName.localeCompare(b.storeName, "vi") || a.id.localeCompare(b.id)
    : (sort === "recent" ? key(b).localeCompare(key(a)) : key(a).localeCompare(key(b))) || a.id.localeCompare(b.id));
  const size = f.size ?? 50, pages = Math.max(1, Math.ceil(hit.length / size)), page = Number.isFinite(size) ? Math.min(Math.max(1, f.page ?? 1), pages) : 1;
  const items = Number.isFinite(size) ? hit.slice((page - 1) * size, page * size) : hit;
  return { status: f.status, total: hit.length, page, size: Number.isFinite(size) ? size : hit.length, items, facets };
}

function careCore({ db, now }: Pick<Ctx, "db" | "now">, merchants: MerchantsRepo, range: Range, listsOnly: boolean): { lists: Lists; view?: CareView } {
  const at = now(), iso = at.toISOString();
  const lo = range.from ? Date.parse(`${range.from}T00:00:00+07:00`) : -Infinity, hi = range.to ? Date.parse(`${range.to}T23:59:59.999+07:00`) : Infinity;
  const inRange = (d?: string | null) => (!range.from && !range.to) || (!!d && Date.parse(d) >= lo && Date.parse(d) <= hi);
  const picked = merchants.rows().filter(m => inRange(m.onboardedAt));
  const cohort = picked.filter(m => !m.flags.includes("HOLDOUT")), ids = JSON.stringify(cohort.map(m => m.id)), IN = "IN (SELECT value FROM json_each(?))";

  const touches = rows<Ev & { callId: string | null; response: string | null }>(db, `SELECT merchant_id AS mid, at, channel, "trigger", outcome, incident_id AS inc, call_id AS callId, response FROM touchpoints
    WHERE merchant_id ${IN} AND at <= ? ORDER BY at, id`, ids, iso);
  // a reminder / Ops call is stored as "scheduled": its care step is in purpose (callService: purpose.trigger ?? trigger). The call's touchpoint (finish) holds its outcome and the
  // incident id checked against incident_merchants. Rating: a person's review, else the independent judge, else Enrich's own score (the system grading itself comes last).
  const calls = rows<CallRow>(db, `SELECT c.id, c.merchant_id AS mid, c.started_at AS at, coalesce(json_extract(c.purpose, '$.trigger'), c."trigger") AS "trigger", json_extract(c.quality, '$.topic') AS topic, c.summary,
      (SELECT m.id_last4 FROM merchants m WHERE m.id = c.merchant_id) AS last4, c.quality IS NOT NULL AS scored, ${EFFECTIVE("outcome")} AS outcome,
      coalesce(json_extract(c.review, '$.rating'), json_extract(c.judge, '$.overall'), json_extract(c.quality, '$.rating')) AS rating, c.sentiment, c.judge, c.review,
      t.outcome AS touch, t.incident_id AS inc
    FROM calls c LEFT JOIN touchpoints t ON t.id = (SELECT max(id) FROM touchpoints WHERE call_id = c.id)
    WHERE c.merchant_id ${IN} AND c.ended = 1 AND c.started_at <= ?`, ids, iso);
  const tickets = rows<Ticket>(db, `SELECT h.merchant_id AS mid, h.call_id AS callId, h.linked_call_id AS linked, h.to_team AS team, h.status, h.done_result AS result, h.created_at AS created, h.sla_due_at AS due,
      h.done_at AS done, coalesce(json_extract(c.purpose, '$.trigger'), c."trigger") AS "trigger" FROM handoffs h LEFT JOIN calls c ON c.id = h.call_id WHERE h.merchant_id ${IN} AND h.created_at <= ? ORDER BY h.id`, ids, iso);
  // a ticket belongs to the call that filed it and to the repeat call merged into it (addOrLink → linked_call_id); several tickets on one call: the newest (highest id) wins
  const ticketOf = new Map<string, Ticket>();
  for (const t of tickets) for (const callId of [t.callId, t.linked]) if (callId) ticketOf.set(callId, t);
  // handed to a person = the call left a ticket, or finish() wrote it as escalated (not Enrich's needs_human opinion)
  const forwarded = (c: CallRow) => c.touch === "escalated" || ticketOf.has(c.id);

  // one ordered list of contacts: notices and visits from touchpoints, AI calls from calls
  const evs: Ev[] = [];
  for (const t of touches) {
    // loa đọc không nằm trong giải pháp (Phong 29/11): lượt loa phát không tính là liên hệ
    if (INTERNAL.has(t.trigger) || t.callId || t.channel === "soundbox") continue;
    // the notice row carries its own result (the tap and the follow-up check write it there); a button that only opens a screen keeps "sent" until the check: the tap = opened
    evs.push({ mid: t.mid, at: t.at, channel: t.channel, trigger: t.trigger, outcome: t.outcome === "sent" && t.response ? "opened" : t.outcome, inc: t.inc });
  }
  const missed = (c: CallRow) => !c.scored && NOT_REACHED.has(c.touch) && c.touch !== null;
  for (const c of calls) evs.push({ mid: c.mid, at: c.at, channel: "ai_call", trigger: c.trigger, inc: c.inc,
    outcome: missed(c) ? "no_answer" : forwarded(c) ? "escalated" : c.outcome === "resolved" ? "completed" : "partial" });
  evs.sort((a, b) => a.at.localeCompare(b.at));

  // incidents (2 statements). A contact about an incident with no incident id (a follow-up, an old call without touchpoint): give it the merchant's latest incident started before it.
  const incidents = rows<{ id: string; title: string; severity: string; status: string; createdAt: string }>(db,
    "SELECT id, title, severity, status, created_at AS createdAt FROM incidents WHERE status != 'REJECTED' ORDER BY created_at DESC, id");
  const affected = rows<{ iid: string; mid: string }>(db, `SELECT incident_id AS iid, merchant_id AS mid FROM incident_merchants WHERE merchant_id ${IN}`, ids);
  const incAt = new Map(incidents.map(i => [i.id, i.createdAt])), incOf = new Map<string, string[]>();
  for (const a of affected) if (incAt.has(a.iid)) incOf.set(a.mid, [...incOf.get(a.mid) ?? [], a.iid]);
  for (const e of evs) if (REASON[e.trigger] === "incident" && !e.inc) {
    const mine = (incOf.get(e.mid) ?? []).sort((a, b) => incAt.get(b)!.localeCompare(incAt.get(a)!));
    e.inc = mine.find(i => incAt.get(i)! <= e.at) ?? mine[0] ?? null;
  }

  // per merchant: first proactive contact that reached them, first time they contacted MoMo, and every care case (one per incident, one per other trigger): the latest contact decides open/closed
  type Case = { reason: CareReason; open: boolean; by: string };
  const st = new Map(cohort.map(m => [m.id, { firstActive: null as string | null, lastActive: null as string | null, firstPassive: null as string | null, cases: new Map<string, Case>() }]));
  for (const e of evs) {
    const s = st.get(e.mid); if (!s) continue;
    if (e.trigger === "inbound") { s.firstPassive ??= e.at; continue; }
    const reason = REASON[e.trigger] ?? "other", reached = !NOT_REACHED.has(e.outcome), key = reason === "incident" ? `inc:${e.inc ?? ""}` : `tr:${e.trigger}`;
    if (reached) { s.firstActive ??= e.at; s.lastActive = e.at; }
    if (reached || s.cases.has(key)) s.cases.set(key, { reason, open: isOpen(e.trigger, e.outcome), by: e.channel });
  }

  const waiting = new Map<string, Set<string>>();
  for (const t of tickets) if (t.status !== "done") waiting.set(t.mid, (waiting.get(t.mid) ?? new Set()).add(t.team));
  const status = { done: 0, inProgress: 0, waitingHuman: 0, notContacted: 0 };
  const lists: Lists = { done: [], inProgress: [], waitingHuman: [], notContacted: [] };
  for (const m of cohort) {
    const s = st.get(m.id)!, open = [...s.cases.values()].filter(c => c.open);
    const k: CareStatus = !s.firstActive ? "notContacted" : waiting.has(m.id) ? "waitingHuman" : open.length ? "inProgress" : "done";
    status[k]++;
    lists[k].push({ id: m.id, storeName: m.storeName, phoneMasked: m.phoneMasked, province: m.province, stage: m.stage, onboardedAt: m.onboardedAt ?? null, calledIn: !!s.firstPassive, lastAt: s.lastActive,
      openReasons: [...new Set(open.map(c => c.reason))], teams: [...waiting.get(m.id) ?? []] });
  }
  if (listsOnly) return { lists };
  const BY: Record<string, keyof CareItem["doneBy"]> = { in_app: "notice", ai_call: "ai_call", field: "field" };
  const reasons = CARE_REASONS.map(reason => {
    let n = 0, done = 0;
    const items = new Map<string, CareItem>(), item = (key: string) => {
      let it = items.get(key);
      if (!it) items.set(key, it = { key, trigger: key.startsWith("tr:") ? key.slice(3) : null, merchants: 0, done: 0, doneBy: { notice: 0, ai_call: 0, field: 0 }, incident: null });
      return it;
    };
    // every incident that touched the cohort is listed, newest first, even before anyone was contacted (e.g. still waiting for approval)
    if (reason === "incident") for (const i of incidents) {
      const aff = affected.filter(a => a.iid === i.id).length;
      if (aff) item(`inc:${i.id}`).incident = { id: i.id, title: i.title, severity: i.severity, status: i.status, createdAt: i.createdAt, affected: aff };
    }
    for (const s of st.values()) {
      const mine = [...s.cases].filter(([, c]) => c.reason === reason); if (!mine.length) continue;
      n++; if (mine.every(([, c]) => !c.open)) done++;
      for (const [key, c] of mine) { const it = item(key); it.merchants++; if (!c.open) { it.done++; const b = BY[c.by]; if (b) it.doneBy[b]++; } }
    }
    const list = [...items.values()];
    return { reason, merchants: n, done, items: reason === "incident" ? list : list.sort((a, b) => b.merchants - a.merchants) };
  }).filter(r => r.merchants > 0 || r.items.length > 0);
  let passive = 0, before = 0;
  for (const s of st.values()) if (s.firstPassive) { passive++; if (!s.firstActive || s.firstPassive < s.firstActive) before++; }
  // bị động: one case per merchant and call topic, the latest call decides; a call handed to a person is done once that person closes the ticket
  const store = new Map(cohort.map(m => [m.id, m.storeName]));
  const outcomeOf = (c: CallRow): CarePassiveOutcome => {
    if (missed(c)) return "missed";
    if (forwarded(c)) { const t = ticketOf.get(c.id); return t?.status === "done" && t.result !== "not_done" ? "human" : "waiting"; }
    return c.outcome === "resolved" ? "ai" : "open";
  };
  const inbound = calls.filter(c => c.trigger === "inbound").sort((a, b) => a.at.localeCompare(b.at));
  const groups = PASSIVE_GROUPS.map(group => {
    const mine = inbound.filter(c => (PASSIVE_GROUP[c.topic ?? ""] ?? "other") === group), byTopic = new Map<string, CallRow[]>();
    for (const c of mine) byTopic.set(c.topic ?? "other", [...byTopic.get(c.topic ?? "other") ?? [], c]);
    const latest = (cs: CallRow[]) => new Map(cs.map(c => [c.mid, outcomeOf(c)])); // ascending order: the last call per merchant wins
    const isDone = (o: CarePassiveOutcome) => o === "ai" || o === "human";
    const items: CarePassiveItem[] = [...byTopic].map(([topic, cs]) => {
      const last = latest(cs), split: Record<CarePassiveOutcome, number> = { ai: 0, human: 0, waiting: 0, open: 0, missed: 0 };
      for (const o of last.values()) split[o]++;
      return { topic, merchants: last.size, done: split.ai + split.human, calls: cs.length, split,
        recent: cs.slice(-RECENT).reverse().map(c => ({ callId: c.id, merchantId: c.mid, storeName: store.get(c.mid) ?? c.mid, at: c.at, outcome: outcomeOf(c), summary: clean(c.summary ?? "", c.last4 ?? undefined) })) };
    }).sort((a, b) => b.merchants - a.merchants);
    const all = latest(mine);
    return { group, merchants: all.size, done: [...all.values()].filter(isDone).length, calls: mine.length, items };
  }).filter(g => g.calls > 0);

  const channels = {} as Record<CareMode, CareChannelRow[]>;
  for (const mode of MODES) {
    const want = (trigger: string | null) => mode === "all" || modeOf(trigger) === mode;
    const notices = evs.filter(e => e.channel === "in_app" && want(e.trigger));
    const cs = calls.filter(c => want(c.trigger)), scored = cs.filter(c => c.scored), ratings = scored.map(c => c.rating).filter((r): r is number => r !== null);
    const desk = (channel: CareChannel, isTeam: (team: string) => boolean): CareChannelRow => {
      const ts = tickets.filter(t => isTeam(t.team) && want(t.trigger)), closed = ts.filter(t => t.status === "done"), done = closed.filter(t => t.result !== "not_done").length;
      return { channel, handled: ts.length, reached: null, resolved: done, forwarded: null, split: { done, forwarded: 0, open: ts.length - done, missed: 0 }, closed: closed.length,
        onTime: closed.filter(t => t.done && Date.parse(t.done) <= Date.parse(t.due)).length,
        medianHours: round1(median(closed.filter(t => t.done).map(t => (Date.parse(t.done!) - Date.parse(t.created)) / HOUR))) };
    };
    // notice: resolved and call_booked are both reached and never overlap; AI call: a call handed to a person counts as forwarded even if the AI also marked it resolved
    const nReached = notices.filter(e => !NOT_REACHED.has(e.outcome) && e.outcome !== "sent").length;
    const nDone = notices.filter(e => NOTICE_DONE.has(e.outcome) || (INFO.has(e.trigger) && e.outcome === "opened")).length;
    const nFwd = notices.filter(e => e.outcome === "call_booked").length;
    const answered = cs.filter(c => !missed(c)), aFwd = answered.filter(forwarded).length, aDone = answered.filter(c => !forwarded(c) && c.outcome === "resolved").length;
    channels[mode] = [
      { channel: "notice", handled: notices.length, reached: nReached, resolved: nDone, forwarded: nFwd,
        split: { done: nDone, forwarded: nFwd, open: nReached - nDone - nFwd, missed: notices.length - nReached }, selfDone: notices.filter(e => e.outcome === "self_done").length },
      { channel: "ai_call", handled: cs.length, reached: answered.length, resolved: aDone, forwarded: aFwd,
        split: { done: aDone, forwarded: aFwd, open: answered.length - aDone - aFwd, missed: cs.length - answered.length },
        rating: round1(ratings.length ? ratings.reduce((a, b) => a + b, 0) / ratings.length : null),
        positive: scored.filter(c => c.sentiment === "positive").length, scored: scored.length,
        agreement: judgeAgreement(cs.filter(c => c.judge && c.review).map(c => ({ judge: JSON.parse(c.judge!) as CallJudge, review: JSON.parse(c.review!) as CallReview }))) },
      desk("telesale", team => team !== "FO"), // CS và nhóm chuyên môn: Telesale, CS chung, CS thanh toán, Rủi ro, Giữ chân, Ops trực sự cố
      desk("field", team => team === "FO"),
    ];
  }

  return { lists, view: { from: range.from ?? null, to: range.to ?? null, asOf: iso, merchants: cohort.length, holdout: picked.length - cohort.length,
    proactive: cohort.length - status.notContacted, status,
    active: { merchants: cohort.length - status.notContacted, reasons },
    passive: { merchants: passive, beforeProactive: before, afterProactive: passive - before,
      calls: inbound.length, groups },
    channels } };
}
