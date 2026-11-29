import type { TimelineCase, TimelineStep, TimelineTone, TimelineView } from "@mca/shared";
import { row, rows, type Ctx } from "./ctx.js";
import { EFFECTIVE } from "./quality.js";
import { clean } from "../pii.js";

/** Tab Hành trình (Phong 29/11): gom lượt chăm sóc, cuộc gọi và ca chuyển người của một merchant thành từng lần chăm sóc.
 * Một sự cố = một khối (kể cả cuộc gọi báo sự cố và hỏi thăm sau sự cố); merchant gọi vào = một khối mỗi cuộc; lý do chủ động khác = một khối,
 * tách khối mới khi cách lần trước hơn 7 ngày. Câu trả lời thông báo gộp vào thông báo ngay trước. Không tính lượt loa phát và dữ liệu cảm xúc nạp sẵn. */
const DAY = 86_400_000, GAP = 7 * DAY, MAX_CASES = 30;
const TITLE: Record<string, string> = {
  welcome: "Chào mừng nhận loa", onboarding: "Hướng dẫn sau khi gắn loa", first_txn_check: "Kiểm tra giao dịch đầu tiên", map_reminder: "Nhắc gắn loa vào cửa hàng",
  nurturing: "Hỏi thăm định kỳ", soundbox_offline_while_selling: "Loa mất kết nối khi đang bán", battery_low: "Pin loa yếu", sim_expiring: "SIM loa sắp hết hạn",
  txn_drop: "Giao dịch giảm", anomaly: "Giao dịch bất thường", visit: "Sale/FO ghé điểm bán", verify_unlocked: "Mở khoá xác minh chủ quán",
};
const INFO = new Set(["incident", "recovery", "welcome", "nurturing"]);
const TEAM: Record<string, string> = { CS: "CS chung", CS_PAYMENT: "CS thanh toán", RISK: "nhóm Rủi ro", RETENTION: "nhóm Giữ chân", TELESALE: "CS", FO: "Sale/FO", INCIDENT_P1: "Ops trực sự cố" };
const GENERIC = new Set(["Merchant gọi tổng đài", ""]);
/** Lý do cuộc gọi dạng "câu merchant hỏi → câu AI trả lời": chỉ giữ câu hỏi. */
const ask = (reason: string) => reason.split(" → ")[0]!.trim();

function result(outcome: string | null, trigger: string, inbound: boolean): [string | null, TimelineTone] {
  switch (outcome) {
    case null: case undefined: return [null, "gray"];
    case "sent": return ["Đã gửi", INFO.has(trigger) ? "green" : "gray"];
    case "opened": return ["Merchant đã mở", "green"];
    case "self_done": return ["Merchant tự làm xong", "green"];
    case "checked_ok": return ["Đã kiểm tra, loa ổn", "green"];
    case "declined": return ["Không cần làm thêm", "green"];
    case "call_booked": return ["Hẹn AI gọi", "blue"];
    case "done_by_agent": return ["AI/FO đã làm giúp", "green"];
    case "not_done": case "not_done_no_call": return ["Chưa làm", "orange"];
    case "completed": case "resolved": return ["Đã xong", "green"];
    case "escalated": return ["Chuyển người", "blue"];
    case "no_answer": return [inbound ? "Gọi nhỡ" : "Không nghe máy", "orange"];
    case "partial": return ["Xong một phần", "orange"];
    case "in_progress": return ["Đang xử lý", "blue"];
    case "unresolved": return ["Chưa giải quyết", "orange"];
    case "visited": return ["Đã ghé", "green"];
    case "not_met": return ["Chưa gặp chủ quán", "orange"];
    case "unlocked": return ["Đã mở khoá", "gray"];
    default: return [outcome, "gray"];
  }
}

type Ev = { at: string; key: string; kind: TimelineCase["kind"]; title: string; step: TimelineStep };

export function timeline({ db, now }: Pick<Ctx, "db" | "now">, merchantId: string): TimelineView | null {
  const m = row<{ last4: string | null }>(db, "SELECT id_last4 AS last4 FROM merchants WHERE id = ?", merchantId);
  if (!m) return null;
  const at = now().toISOString(), say = (t: string | null) => t ? clean(t, m.last4 ?? undefined) : "";
  const touches = rows<{ at: string; channel: string; trigger: string; outcome: string | null; summary: string | null; callId: string | null; incidentId: string | null }>(db,
    `SELECT at, channel, "trigger", outcome, summary, call_id AS callId, incident_id AS incidentId FROM touchpoints
     WHERE merchant_id = ? AND "trigger" != 'sentiment_history' AND channel != 'soundbox' AND at <= ? ORDER BY at, id`, merchantId, at);
  const calls = new Map(rows<{ id: string; at: string; direction: string; trigger: string; reason: string | null; summary: string | null; outcome: string | null; human: number }>(db,
    `SELECT id, started_at AS at, direction, "trigger", reason, summary, ${EFFECTIVE("outcome")} AS outcome, coalesce(needs_human, 0) AS human FROM calls
     WHERE merchant_id = ? AND ended = 1 AND started_at <= ?`, merchantId, at).map(c => [c.id, c]));
  const handoffs = rows<{ id: number; callId: string | null; team: string; reason: string; created: string; status: string; done: string | null; result: string | null }>(db,
    `SELECT id, call_id AS callId, to_team AS team, reason, created_at AS created, status, done_at AS done, done_result AS result FROM handoffs WHERE merchant_id = ? AND created_at <= ?`, merchantId, at);
  const incidents = rows<{ id: string; title: string; createdAt: string }>(db, `SELECT i.id, i.title, i.created_at AS createdAt FROM incidents i JOIN incident_merchants im ON im.incident_id = i.id
     WHERE im.merchant_id = ? AND i.status != 'REJECTED' ORDER BY i.created_at`, merchantId);
  const incTitle = new Map(incidents.map(i => [i.id, i.title]));
  const incidentAt = (t: string) => [...incidents].reverse().find(i => i.createdAt <= t)?.id ?? incidents.at(-1)?.id ?? null;

  // one list of contacts: touchpoints (a call's record wins over its touchpoint), calls with no touchpoint, then handoffs
  type Raw = { at: string; channel: string; trigger: string; outcome: string | null; text: string; callId: string | null; incidentId: string | null; inbound: boolean };
  const raws: Raw[] = [], seenCalls = new Set<string>();
  for (const t of touches) {
    const c = t.callId ? calls.get(t.callId) : undefined;
    if (c) seenCalls.add(c.id);
    const inbound = c ? c.direction === "inbound" : t.trigger === "inbound";
    const text = c ? (!GENERIC.has(c.reason ?? "") ? ask(c.reason!) : c.summary ?? t.summary ?? "") : t.summary ?? "";
    raws.push({ at: t.at, channel: t.channel, trigger: c ? (inbound ? "inbound" : c.trigger) : t.trigger, outcome: t.outcome ?? c?.outcome ?? null, text, callId: t.callId, incidentId: t.incidentId, inbound });
  }
  for (const c of calls.values()) if (!seenCalls.has(c.id)) {
    const inbound = c.direction === "inbound";
    raws.push({ at: c.at, channel: "ai_call", trigger: inbound ? "inbound" : c.trigger, outcome: c.human ? "escalated" : c.outcome, text: !GENERIC.has(c.reason ?? "") ? ask(c.reason!) : c.summary ?? "", callId: c.id, incidentId: null, inbound });
  }
  raws.sort((a, b) => a.at.localeCompare(b.at));

  const evs: Ev[] = [], caseOfCall = new Map<string, Pick<Ev, "key" | "kind" | "title">>(), lastOf = new Map<string, { key: string; at: string }>();
  let lastNotice: Pick<Ev, "key" | "kind" | "title"> | null = null, seq = 0;
  for (const r of raws) {
    let c: Pick<Ev, "key" | "kind" | "title">;
    if (r.trigger === "noti_response" && lastNotice) c = lastNotice;
    else if (r.trigger === "incident" || r.trigger === "recovery" || r.incidentId) {
      const inc = r.incidentId ?? incidentAt(r.at);
      c = { key: `inc:${inc ?? "?"}`, kind: "incident", title: inc && incTitle.get(inc) ? `Sự cố: ${incTitle.get(inc)}` : "Sự cố hệ thống" };
    } else if (r.inbound) c = { key: `in:${r.callId ?? r.at}`, kind: "inbound", title: r.channel === "telesale" ? "Merchant gọi CS" : "Merchant gọi tổng đài AI" };
    else {
      const prev = lastOf.get(r.trigger), key = prev && Date.parse(r.at) - Date.parse(prev.at) <= GAP ? prev.key : `tr:${r.trigger}:${++seq}`;
      lastOf.set(r.trigger, { key, at: r.at });
      c = { key, kind: "proactive", title: TITLE[r.trigger] ?? "Chăm sóc khác" };
    }
    if (r.channel === "in_app" && r.trigger !== "noti_response") lastNotice = c;
    if (r.callId) caseOfCall.set(r.callId, c);
    const actor = r.trigger === "noti_response" ? "Merchant trả lời thông báo" : r.trigger === "verify_unlocked" ? "Ops mở khoá xác minh"
      : r.channel === "in_app" ? "MoMo gửi thông báo" : r.channel === "field" ? "Sale/FO ghé điểm bán"
      : r.channel === "telesale" ? (r.inbound ? "Merchant gọi CS" : "CS gọi") : r.inbound ? "Merchant gọi tổng đài AI" : "AI gọi";
    const [res, tone] = result(r.outcome, r.trigger, r.inbound);
    evs.push({ at: r.at, ...c, step: { at: r.at, actor, text: say(r.text), result: res, tone, callId: r.callId } });
  }
  for (const h of handoffs) {
    const c = (h.callId && caseOfCall.get(h.callId)) || { key: `ho:${h.id}`, kind: "handoff" as const, title: `Chuyển ${TEAM[h.team] ?? h.team}: ${say(h.reason)}` };
    const team = TEAM[h.team] ?? h.team;
    evs.push({ at: h.created, ...c, step: { at: h.created, actor: `Chuyển ${team}`, text: say(h.reason), result: h.status === "done" ? null : "Đang chờ xử lý", tone: h.status === "done" ? "gray" : "orange", callId: null } });
    if (h.status === "done" && h.done) evs.push({ at: h.done, ...c, step: { at: h.done, actor: `${team[0]!.toUpperCase()}${team.slice(1)} xử lý`, text: "",
      result: h.result === "not_done" ? "Chưa xong" : "Đã xong", tone: h.result === "not_done" ? "orange" : "green", callId: null } });
  }
  evs.sort((a, b) => a.at.localeCompare(b.at));

  const cases = new Map<string, TimelineCase>();
  for (const e of evs) {
    const c = cases.get(e.key) ?? { key: e.key, kind: e.kind, title: e.title, status: "watch" as const, from: e.at, to: e.at, steps: [] };
    c.steps.push(e.step); c.to = e.at; cases.set(e.key, c);
  }
  for (const c of cases.values()) { const t = c.steps.at(-1)!.tone; c.status = t === "green" ? "done" : t === "orange" ? "open" : "watch"; }
  return { cases: [...cases.values()].sort((a, b) => b.to.localeCompare(a.to)).slice(0, MAX_CASES) };
}
