import type { DatabaseSync } from "node:sqlite";
import { CARE_LABEL, confidenceText, labelText, routeFor, TELESALE_C_REASON, telesaleSummary, type OrchestrationRoute, type OrchestrationView, type RuleConfig } from "@mca/shared";
import { row, rows, run, type Ctx } from "./ctx.js";
import type { AuditRepo } from "./audit.js";
import type { HandoffsRepo } from "./handoffs.js";
import type { ProfileRepo } from "./profile.js";
import type { SchedulesRepo } from "./schedules.js";

/** What the orchestrator agent answered (or why it did not). */
export type AgentAnswer = { status: "done"; note: string } | { status: "fallback"; reason: "cap" | "error" };
const ACTOR = "Lên kế hoạch chăm sóc";
const FALLBACK_NOTE = { cap: "Hôm nay đã dùng hết lượt AI, chưa có ghi chú lên kế hoạch chăm sóc. Hành động đã chạy theo nhóm.", error: "Lên kế hoạch chăm sóc chưa phản hồi. Hành động đã chạy theo nhóm." };
const HEADLINE: Record<OrchestrationRoute, string> = { notify: "Đã gửi thông báo hướng dẫn", call: "AI gọi hướng dẫn · đã xếp lịch", telesale: "Đã chuyển CS gọi hỗ trợ" };
const STALE_MS = 2 * 60_000; // the agent call times out at 90 s
export const CALL_REASON = "Gọi hướng dẫn merchant mới";

type Raw = { status: OrchestrationView["status"]; headline: string | null; note: string | null; steps: string; created_at: string; finished_at: string | null };
const view = (r: Raw): OrchestrationView => ({ status: r.status, headline: r.headline, note: r.note, steps: JSON.parse(r.steps), createdAt: r.created_at, finishedAt: r.finished_at });
export function orchestrationOf(db: DatabaseSync, merchantId: string): OrchestrationView | null {
  const r = row<Raw>(db, "SELECT status, headline, note, steps, created_at, finished_at FROM orchestrations WHERE merchant_id = ?", merchantId);
  return r ? view(r) : null;
}
export const orchestrationsOf = (db: DatabaseSync, ids: string[]): Map<string, OrchestrationView> =>
  new Map(rows<Raw & { mid: string }>(db, "SELECT merchant_id AS mid, status, headline, note, steps, created_at, finished_at FROM orchestrations WHERE merchant_id IN (SELECT value FROM json_each(?))", JSON.stringify(ids)).map(r => [r.mid, view(r)]));

/** Flow v2: AI 1 (engine label) → AI 2 (agent note) → Agent Action / Agent Voice (A, B) or a CS task (C) → Agent Insight (Sale/FO only via an escalation). The route always comes from the engine, never from the model. */
export function orchestrationsRepo({ db, now, tx }: Ctx, profile: ProfileRepo, schedules: SchedulesRepo, audit: AuditRepo, cfg: () => RuleConfig, handoffs: HandoffsRepo) {
  return {
    get: (merchantId: string) => orchestrationOf(db, merchantId),
    /** A pending run older than STALE_MS lost its instance (or its agent) mid-registration: finish it as a fallback so the engine label + group actions apply instead of "đang phân nhóm" forever. A late agent answer is then ignored. */
    expireStale(): void {
      const before = new Date(now().getTime() - STALE_MS).toISOString();
      for (const r of rows<{ id: string }>(db, "SELECT merchant_id AS id FROM orchestrations WHERE status = 'pending' AND created_at < ?", before)) this.finish(r.id, { status: "fallback", reason: "error" });
    },
    start: (merchantId: string) => { run(db, "INSERT OR IGNORE INTO orchestrations(merchant_id, status, created_at) VALUES(?, 'pending', ?)", merchantId, now().toISOString()); },
    /** Runs the route's actions once (only from pending), then records the result. Idempotent: a late second answer is ignored. */
    finish(merchantId: string, a: AgentAnswer): OrchestrationView | null {
      return tx(() => {
        if (orchestrationOf(db, merchantId)?.status !== "pending") return orchestrationOf(db, merchantId);
        const at = now(), rules = cfg(), p = profile.get(merchantId)!, seg = p.segment!, route = routeFor(p, seg);
        const label = `${labelText(seg)} · ${CARE_LABEL[seg.group]} · ${confidenceText(seg)}`;
        const note = a.status === "done" ? a.note : FALLBACK_NOTE[a.reason];
        const steps = [{ agent: "Phân nhóm tự xử lý", text: `Nhóm ${label}` }, { agent: "Lên kế hoạch chăm sóc", text: note }];
        const inApp = schedules.sendInApp(merchantId, at, rules, p);
        // the call / CS routes follow up by calling: their welcome is not an A-loop guidance notification (no "gọi nhắc" after the guidance call)
        if (inApp && route !== "notify") run(db, "UPDATE touchpoints SET follow_up = 0 WHERE merchant_id = ? AND at = ? AND channel = 'in_app' AND follow_up = 1", merchantId, at.toISOString());
        if (inApp) steps.push({ agent: "AI thao tác hệ thống", text: `Đã gửi thông báo trong app MoMo: “${inApp}”` });
        if (route === "notify" && p.lifecycle.deliveredAt) {
          run(db, `INSERT INTO touchpoints(merchant_id, at, channel, "trigger", proactive, counts_toward_cap, outcome, summary) VALUES(?,?, 'soundbox', 'welcome', 1, 0, 'sent', ?)`,
            merchantId, at.toISOString(), "Loa đọc lời chào và nhắc mở app MoMo để làm theo hướng dẫn");
          steps.push({ agent: "AI thao tác hệ thống", text: "Loa đọc lời chào và nhắc mở app MoMo để làm theo hướng dẫn" });
        }
        if (route === "call") {
          schedules.create([merchantId], at.toISOString(), CALL_REASON, ACTOR, { source: "plan", trigger: "welcome", reason: CALL_REASON });
          steps.push({ agent: "Cuộc gọi AI", text: `Đã xếp cuộc gọi hướng dẫn, gọi trong khung giờ ${rules.callWindow.startHour}:00–${rules.callWindow.endHour}:00; chưa xử lý được thì chuyển Sale/FO kèm hồ sơ` });
        }
        if (route === "telesale") { // Tiến 29/11: group C is never called proactively by the AI; CS calls instead
          const t = handoffs.addOnce({ merchantId, to: "TELESALE", reason: TELESALE_C_REASON, summary: telesaleSummary("Merchant mới đăng ký") }).ticket;
          audit.add({ actor: ACTOR, entity: "handoff", entityId: String(t.id), action: "ticket_created", after: "TELESALE", reason: TELESALE_C_REASON });
          steps.push({ agent: "Chuyển CS", text: "Đã chuyển CS gọi hỗ trợ trực tiếp (merchant nhóm C, AI không gọi chủ động); CS chưa xử lý được thì chuyển Sale/FO kèm hồ sơ" });
        }
        audit.add({ actor: ACTOR, entity: "merchant", entityId: merchantId, action: "orchestrated", after: `${labelText(seg)} · ${HEADLINE[route]}`, reason: note.slice(0, 300) });
        steps.push({ agent: "Cập nhật hồ sơ", text: "Đã ghi kết quả điều phối vào nhật ký hồ sơ merchant" });
        run(db, "UPDATE orchestrations SET status = ?, route = ?, headline = ?, note = ?, steps = ?, finished_at = ? WHERE merchant_id = ?",
          a.status, route, HEADLINE[route], note, JSON.stringify(steps), at.toISOString(), merchantId);
        return orchestrationOf(db, merchantId);
      });
    },
  };
}
export type OrchestrationsRepo = ReturnType<typeof orchestrationsRepo>;
