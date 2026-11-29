import type { DatabaseSync } from "node:sqlite";
import { slaFor, type AiNote } from "@mca/shared";
import { rows } from "./ctx.js";

const short = (s: string, n = 90) => (s.length <= n ? s : `${s.slice(0, s.lastIndexOf(" ", n - 1) > 40 ? s.lastIndexOf(" ", n - 1) : n - 1)}…`);
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const VIA: Record<string, string> = { in_app: "thông báo trong ứng dụng", soundbox: "loa", ai_call: "cuộc gọi" };
const TEAM_AGENT = (to: string) => (to === "FO" || to === "TELESALE" ? "Chuyển Sale/FO" : "Cuộc gọi AI");

export interface NoteInputs {
  touch?: { at: string; channel: string; trigger: string; outcome: string | null; summary: string | null; followUp: number } | undefined;
  action?: { at: string; kind: string; reason: string } | undefined;
  handoff?: { at: string; to: string; status: string; priority?: string } | undefined;
  schedule?: { at: string; reason: string } | undefined;
  orchestration?: { at: string; headline: string } | undefined;
  openIncident?: boolean;
}

/** What our agents last did for this merchant and how it ended, in plain words with the flow-v2 agent name (Merchant list "AI đã xử lý"). */
export function aiNoteOf(i: NoteInputs): AiNote | null {
  const c: AiNote[] = [];
  const t = i.touch;
  if (t) {
    const s = short(t.summary ?? "");
    if (t.channel === "in_app") c.push(
      t.trigger === "noti_response" ? { agent: "Cập nhật hồ sơ", text: short(t.summary ?? "Merchant trả lời thông báo", 120), at: t.at } // the merchant's tap on a notice button (repos/noti.ts)
      : t.outcome === "self_done" ? { agent: "Cập nhật hồ sơ", text: `Merchant đã làm xong từ hướng dẫn · ${s}`, at: t.at }
      : t.outcome === "not_done" ? { agent: "Lên kế hoạch chăm sóc", text: "Merchant chưa làm sau thông báo · đã chuyển cuộc gọi nhắc", at: t.at }
      : t.outcome === "not_done_cs" ? { agent: "Lên kế hoạch chăm sóc", text: "Merchant chưa làm sau thông báo · đã chuyển CS gọi hỗ trợ", at: t.at }
      : t.outcome === "not_done_no_call" ? { agent: "Lên kế hoạch chăm sóc", text: "Merchant chưa làm sau thông báo · không gọi nhắc", at: t.at }
      : t.outcome === "done_by_agent" ? { agent: "Lên kế hoạch chăm sóc", text: "Đã được AI/FO xử lý sau thông báo", at: t.at }
      : { agent: "AI thao tác hệ thống", text: t.followUp ? `Đã gửi hướng dẫn · chờ merchant làm: ${s}` : `Đã gửi thông báo trong ứng dụng: ${s}`, at: t.at });
    else if (t.channel === "soundbox") c.push({ agent: "AI thao tác hệ thống", text: `Loa đã đọc thông báo: ${s}`, at: t.at });
    else if (t.channel === "ai_call") c.push({ agent: "Cuộc gọi AI", text: t.outcome === "no_answer" ? "AI đã gọi · merchant chưa nghe máy" : `AI đã gọi: ${s || "đã trao đổi với merchant"}`, at: t.at });
    else if (t.channel === "telesale" && t.outcome === "queued") c.push({ agent: "Chuyển CS", text: s || "Đã chuyển CS gọi hỗ trợ", at: t.at }); // group C: a CS task in place of an AI call
    else if (t.channel === "field" || t.channel === "telesale") c.push({ agent: "Chuyển Sale/FO", text: `${t.channel === "field" ? "FO" : "CS"} đã đóng ca: ${s}`, at: t.at });
  }
  const a = i.action;
  if (a?.kind === "device_reset") c.push({ agent: "AI thao tác hệ thống", text: "AI đã khởi động lại loa từ xa · loa đã kết nối lại", at: a.at });
  if (a?.kind === "sim_renewed") c.push({ agent: "AI thao tác hệ thống", text: `AI đã ${lower(a.reason.split(",")[0]!)}`, at: a.at });
  if (a?.kind === "device_test_sound") c.push({ agent: "AI thao tác hệ thống", text: "AI phát âm thanh thử · loa đã nhận, đang kết nối", at: a.at });
  if (a?.kind === "device_confirmed" || a?.kind === "shop_closed") c.push({ agent: "Cuộc gọi AI", text: a.reason, at: a.at }); // reason = the ready-to-show line (qcfix-contract.md §3)
  const h = i.handoff;
  const ticket = h && { agent: TEAM_AGENT(h.to), text: `Đã giao ${slaFor(h.to as Parameters<typeof slaFor>[0]).team} kèm hồ sơ · ${h.status === "taken" ? "đang xử lý" : "chờ nhận ca"}`, at: h.at };
  if (ticket && h.priority === "urgent") return ticket; // QC D6: an unfinished urgent case is what Ops must see, whatever happened after it
  if (ticket) c.push(ticket);
  if (i.schedule) c.push({ agent: "Lên kế hoạch chăm sóc", text: `Đã xếp cuộc gọi: ${short(i.schedule.reason, 70)}`, at: i.schedule.at });
  if (i.orchestration) c.push({ agent: "Lên kế hoạch chăm sóc", text: i.orchestration.headline, at: i.orchestration.at });
  const last = c.sort((x, y) => y.at.localeCompare(x.at))[0];
  if (!last) return i.openIncident ? { agent: "Lên kế hoạch chăm sóc", text: "Sự cố đang mở · AI sẽ báo merchant ở lượt chăm sóc tới", at: "" } : null;
  // an open incident the AI already told the merchant about: say it is being handled, not only that it exists
  if (i.openIncident && t?.trigger === "incident" && last.at === t.at) return { ...last, text: `Sự cố đang mở · AI đã báo merchant qua ${VIA[t.channel] ?? "kênh chăm sóc"}, đang theo dõi` };
  return last;
}

const IN = "IN (SELECT value FROM json_each(?))";
/** The newest row per merchant; `cols` starts with "<merchant column> AS mid". */
const lastPer = (cols: string, from: string, order: string) => `SELECT * FROM (SELECT row_number() OVER (PARTITION BY ${cols.split(" AS mid")[0]} ORDER BY ${order}) AS rn, ${cols} FROM ${from}) WHERE rn = 1`;
/** The inputs per merchant, set-based (5 queries for any number of ids): newest touchpoint, agent action, unfinished ticket, AI-queued call, orchestration. */
export function aiNotesFor(db: DatabaseSync, ids: string[], openIncident: (id: string) => boolean): Map<string, AiNote | null> {
  const j = JSON.stringify(ids);
  const pick = <T>(sql: string, ...a: string[]) => new Map(rows<T & { mid: string; rn?: number }>(db, sql, j, ...a).map(({ mid, rn: _, ...r }) => [mid, r as T]));
  const touch = pick<NonNullable<NoteInputs["touch"]>>(lastPer(`merchant_id AS mid, at, channel, "trigger", outcome, summary, follow_up AS followUp`, `touchpoints WHERE merchant_id ${IN} AND "trigger" NOT IN ('sentiment_history', 'verify_unlocked')`, "at DESC, id DESC"));
  const action = pick<NonNullable<NoteInputs["action"]>>(lastPer("entity_id AS mid, at, action AS kind, reason", `audit WHERE entity = 'merchant' AND entity_id ${IN} AND action IN ('device_reset','sim_renewed','device_test_sound','device_confirmed','shop_closed')`, "id DESC"));
  const handoff = pick<NonNullable<NoteInputs["handoff"]>>(lastPer(`merchant_id AS mid, created_at AS at, to_team AS "to", status, priority`, `handoffs WHERE merchant_id ${IN} AND status != 'done'`, "priority = 'urgent' DESC, id DESC"));
  const schedule = pick<NonNullable<NoteInputs["schedule"]>>(lastPer("merchant_id AS mid, created_at AS at, reason", `schedules WHERE merchant_id ${IN} AND status = 'pending' AND created_by IN ('Lên kế hoạch chăm sóc','AI 2 · Điều phối','Agent điều phối')`, "id DESC"));
  const orchestration = pick<NonNullable<NoteInputs["orchestration"]>>(`SELECT merchant_id AS mid, finished_at AS at, headline FROM orchestrations WHERE merchant_id ${IN} AND finished_at IS NOT NULL AND headline IS NOT NULL`);
  return new Map(ids.map(id => [id, aiNoteOf({ touch: touch.get(id), action: action.get(id), handoff: handoff.get(id), schedule: schedule.get(id), orchestration: orchestration.get(id), openIncident: openIncident(id) })]));
}
