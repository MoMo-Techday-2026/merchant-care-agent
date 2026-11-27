import { randomUUID } from "node:crypto";
import { inCallWindow, outboundExclusion, proactiveCalls30d, type RuleConfig, type ScheduleRow } from "@mca/shared";
import { HttpErr, row, rows, run, type Ctx } from "./ctx.js";
import type { CallsRepo } from "./calls.js";
import type { ProfileRepo } from "./profile.js";

const COLS = `s.id, s.merchant_id AS merchantId, m.store_name AS storeName, s.due_at AS dueAt, s.reason, s.status, s.note, s.call_id AS callId,
  s.created_by AS createdBy, s.created_at AS createdAt, s.updated_at AS updatedAt FROM schedules s JOIN merchants m ON m.id = s.merchant_id`;
const STALE_MS = 5 * 60_000; // API function hard limit; the runner's own deadline is shorter
const EXCLUSION_LABEL = { suspected_fraud: "Nghi gian lận", do_not_call: "Không gọi", holdout: "Nhóm đối chứng (holdout)" };
export const SCHEDULED_TRIGGER = "scheduled";
export const DEFAULT_SCHEDULE_REASON = "Ops hẹn gọi";

/** FR-20/US-09: Ops-scheduled outbound calls. The ai-service claims one due row per tick and runs it as a simulated call. */
export function schedulesRepo({ db, now, tx }: Ctx, profile: ProfileRepo, calls: CallsRepo, cfg: () => RuleConfig) {
  const get = (id: number) => row<ScheduleRow>(db, `SELECT ${COLS} WHERE s.id = ?`, id);
  const set = (id: number, status: ScheduleRow["status"], note: string | null, callId?: string) =>
    run(db, "UPDATE schedules SET status = ?, note = ?, call_id = coalesce(?, call_id), updated_at = ? WHERE id = ?", status, note, callId ?? null, now().toISOString(), id);
  const dueRows = () => rows<{ id: number; merchantId: string; reason: string }>(db,
    "SELECT id, merchant_id AS merchantId, reason FROM schedules WHERE status = 'pending' AND due_at <= ? ORDER BY due_at, id", now().toISOString());
  const failRun = (id: number, callId: string | null, note: string) => {
    set(id, "failed", note);
    if (callId) calls.closeIncomplete(callId, note);
  };
  function recoverExpired() {
    const before = new Date(now().getTime() - STALE_MS).toISOString();
    tx(() => {
      const stale = rows<{ id: number; callId: string | null; finishedAt: string | null }>(db,
        `SELECT s.id, s.call_id AS callId, c.finished_at AS finishedAt FROM schedules s LEFT JOIN calls c ON c.id = s.call_id
         WHERE s.status = 'running' AND s.updated_at <= ?`, before);
      for (const s of stale) {
        if (s.finishedAt) set(s.id, "done", null);
        else failRun(s.id, s.callId, "Quá thời gian chạy");
      }
    });
  }

  return {
    list: (): ScheduleRow[] => rows(db, `SELECT ${COLS} ORDER BY s.due_at DESC, s.id DESC LIMIT 200`),
    recoverExpired,
    /** Pending rows the next tick could run (0 outside the call window, so the Hub doesn't poll the ai-service for nothing). */
    dueCount: () => inCallWindow(now(), cfg()) ? dueRows().length : 0,
    /** All ids must exist (404 lists the missing ones). Duplicates collapse. */
    create(merchantIds: string[], dueAt: string, reason: string, by: string): ScheduleRow[] {
      return tx(() => {
        const ids = [...new Set(merchantIds)], missing = ids.filter(id => !row(db, "SELECT 1 FROM merchants WHERE id = ?", id));
        if (missing.length) throw Object.assign(new HttpErr(404, "not_found"), { missing });
        const at = now().toISOString();
        return ids.map(id => get(Number(run(db, "INSERT INTO schedules(merchant_id, due_at, reason, created_by, created_at, updated_at) VALUES(?,?,?,?,?,?)",
          id, dueAt, reason, by, at, at).lastInsertRowid))!);
      });
    },
    cancel(id: number, by: string): ScheduleRow {
      return tx(() => {
        const s = get(id); if (!s) throw new HttpErr(404, "not_found");
        if (s.status !== "pending") throw new HttpErr(409, "not_pending");
        set(id, "cancelled", `Huỷ bởi ${by}`);
        return get(id)!;
      });
    },
    /** Reserve the call and claim the schedule in one SQLite transaction. */
    claim(): { id: number; callId: string; merchantId: string } | null {
      return tx(() => {
        const at = now(), rules = cfg();
        recoverExpired();
        if (!inCallWindow(at, rules)) return null; // stays pending until the window opens
        for (const s of dueRows()) {
          const m = profile.get(s.merchantId)!; // FK cascade: the merchant exists
          const exclusion = outboundExclusion(m);
          const skip = exclusion ? EXCLUSION_LABEL[exclusion]
            : proactiveCalls30d(m, at) >= rules.maxProactiveCalls30d ? `Đã đủ ${rules.maxProactiveCalls30d} cuộc gọi chủ động trong 30 ngày` : null;
          if (skip) { set(s.id, "skipped", skip); continue; }
          // merchant busy on another live call: leave pending, retry next tick
          if (row(db, "SELECT 1 FROM calls WHERE merchant_id = ? AND ended = 0 AND started_at >= ?", m.id, new Date(at.getTime() - rules.maxCallMinutes * 60_000).toISOString())) continue;
          const callId = randomUUID();
          calls.insertOutbound(callId, m, SCHEDULED_TRIGGER, s.reason, true);
          set(s.id, "running", null, callId);
          return { id: s.id, callId, merchantId: m.id };
        }
        return null;
      });
    },
    result(id: number, callId: string, status: "done" | "failed", note: string | null): ScheduleRow | undefined {
      return tx(() => {
        const s = get(id);
        if (!s || s.callId !== callId) return undefined;
        if (s.status !== "running") return s; // expired or already finalized
        if (status === "failed") failRun(id, callId, note ?? "Cuộc gọi mô phỏng lỗi");
        else set(id, status, null);
        return get(id);
      });
    },
  };
}
export type SchedulesRepo = ReturnType<typeof schedulesRepo>;
