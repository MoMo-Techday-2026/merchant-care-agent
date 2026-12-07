import { z } from "zod";
import { agentInputOf, calibrate, checkThresholdRationale, cutPct, fmtThreshold, thresholdRationale, thresholdSignature, vnDay,
  type LabelSource, type ReviewLabelInput, type ThresholdAgentInput, type ThresholdProposalView, type ThresholdView } from "@mca/shared";
import { HttpErr, row, rows, run, type Ctx } from "./ctx.js";
import type { AuditRepo } from "./audit.js";
import type { ProfileRepo } from "./profile.js";
import type { SettingsRepo } from "./settings.js";
import { queuedOf, type MerchantsRepo } from "./merchants.js";

/** The seeded history is illustrative and counts here on purpose: every view of it carries the "minh họa" badge (`illustrative`). */
const SOURCES: readonly LabelSource[] = ["ops", "seed"];
const STALE_MS = 2 * 60_000; // the agent call times out at 90 s
/** Agent rationales per VN day. Every counted pick in the deciding band makes a new proposal; past this the template alone is used, so the shared automation lane (scheduled care calls) is never drained. */
export const THRESHOLD_AGENT_DAILY = 10;
const DAY = 86_400_000;
/** What the agent answered; validated again here whatever the AI service checked. */
const Answer = z.object({ status: z.literal("done"), value: z.number(), rationale: z.string().max(600) });
type Raw = { id: number; status: ThresholdProposalView["status"]; from_value: number; to_value: number; signature: string; stats: string; rationale: string; rationale_by: ThresholdProposalView["rationaleBy"];
  agent_status: ThresholdProposalView["agentStatus"]; created_at: string; decided_at: string | null; decided_by: string | null; note: string | null; reverted_at: string | null; reverted_by: string | null };
const COLS = "id, status, from_value, to_value, signature, stats, rationale, rationale_by, agent_status, created_at, decided_at, decided_by, note, reverted_at, reverted_by";
const viewOf = (r: Raw): ThresholdProposalView => {
  const s = JSON.parse(r.stats) as ThresholdAgentInput & { seeded?: boolean };
  return { id: r.id, status: r.status, from: r.from_value, to: r.to_value, direction: s.direction, deciding: s.deciding, rationale: r.rationale, rationaleBy: r.rationale_by, agentStatus: r.agent_status,
    illustrative: !!s.seeded, createdAt: r.created_at, decidedAt: r.decided_at, decidedBy: r.decided_by, note: r.note, revertedAt: r.reverted_at, revertedBy: r.reverted_by };
};
const arrow = (from: number, to: number) => `${fmtThreshold(from)} → ${fmtThreshold(to)}`;

/** Review-threshold proposals: created in the background after a counted Ops label, decided by an Admin through the settings write path (audited), reversible. */
export function thresholdsRepo({ db, now, tx }: Ctx, d: { profile: ProfileRepo; settings: SettingsRepo; audit: AuditRepo; merchants: MerchantsRepo }) {
  const labels = (): ReviewLabelInput[] => rows<Omit<ReviewLabelInput, "explicit"> & { explicit: number }>(db, `SELECT merchant_id AS merchantId, at, ai_group AS aiGroup, ai_pct AS aiPct, ops_group AS opsGroup,
    explicit, queue, source, model_version AS modelVersion FROM review_labels WHERE at >= ?`, new Date(now().getTime() - 90 * DAY).toISOString()).map(l => ({ ...l, explicit: !!l.explicit }));
  const get = (id: number) => row<Raw>(db, `SELECT ${COLS} FROM threshold_proposals WHERE id = ?`, id);
  const supersedePending = (note: string) => { run(db, "UPDATE threshold_proposals SET status = 'superseded', note = ?, decided_at = ? WHERE status = 'pending'", note, now().toISOString()); };
  const pendingOr409 = (id: number) => {
    const p = get(id);
    if (!p) throw new HttpErr(404, "not_found");
    if (p.status !== "pending") throw new HttpErr(409, "not_pending", "Đề xuất này đã được xử lý.");
    return p;
  };

  function view(): ThresholdView {
    const s = d.settings.view(), at = now(), c = s.rules, sample = d.merchants.sampleOf(vnDay(at.getTime()));
    const calibration = calibrate(labels(), c.lowConfidence, at, { sources: SOURCES });
    const list = rows<Raw>(db, `SELECT ${COLS} FROM threshold_proposals WHERE status != 'superseded' ORDER BY id DESC LIMIT 11`);
    const raw = list.find(r => r.status === "pending");
    // an agent that never answered (frozen instance, crash) leaves the template in place after STALE_MS; written only then
    if (raw?.agent_status === "pending" && raw.created_at < new Date(at.getTime() - STALE_MS).toISOString()) {
      run(db, "UPDATE threshold_proposals SET agent_status = 'fallback' WHERE id = ? AND agent_status = 'pending'", raw.id); raw.agent_status = "fallback";
    }
    const pending = raw ? viewOf(raw) : null;
    let impact: ThresholdView["impact"] = null;
    if (pending) {
      const ps = d.profile.list(), queued = (cut: number) => ps.filter(p => queuedOf(p, cut, sample.has(p.id))).length;
      const nowN = queued(cutPct(c.lowConfidence)), after = queued(cutPct(pending.to));
      impact = { now: nowN, after, moved: Math.abs(nowN - after), changePct: pending.deciding.n ? Math.round(100 * (1 - pending.deciding.kept / pending.deciding.n)) : null };
    }
    const history = list.filter(r => r.status !== "pending").slice(0, 10).map(viewOf);
    const lastApproved = history.find(h => h.status === "approved");
    return { current: c.lowConfidence, updatedAt: s.updatedAt, calibration, illustrative: calibration.seeded > 0, pending, impact, history,
      revertableId: lastApproved && cutPct(lastApproved.to) === cutPct(c.lowConfidence) ? lastApproved.id : null, audit: { ratePct: c.auditRatePct, today: sample.size } };
  }

  return {
    labels, view, supersedePending,
    /** After a counted label: re-run the calibration; a new recommendation (or new deciding numbers) becomes the one pending proposal with the template rationale. Same numbers as the pending or
     * the last rejected proposal → nothing (a rejection holds until the numbers change). `lowConfidence` is the value the label was decided under. Returns what the agent should explain;
     * `ask` false once THRESHOLD_AGENT_DAILY proposals were made today (the row is stored with the template only). */
    afterLabel(lowConfidence: number): { id: number; input: ThresholdAgentInput; ask: boolean } | null {
      const cal = calibrate(labels(), lowConfidence, now(), { sources: SOURCES }), input = agentInputOf(cal); // outside the tx: the write lock is held for 3–4 statements only
      return tx(() => {
        // the last live proposal and today's count in one statement (the PATCH path is close to the 50-statement budget)
        const r = row<{ id: number | null; status: string; signature: string; today: number }>(db, `SELECT l.id, l.status, l.signature, (SELECT count(*) FROM threshold_proposals WHERE created_at >= ?) AS today
          FROM (SELECT 1) LEFT JOIN (SELECT id, status, signature FROM threshold_proposals WHERE status != 'superseded' ORDER BY id DESC LIMIT 1) l ON 1`, new Date(`${vnDay(now().getTime())}T00:00:00+07:00`).toISOString())!;
        const last = r.id === null ? undefined : r, pending = last?.status === "pending", ask = r.today < THRESHOLD_AGENT_DAILY;
        if (!input) { if (pending) supersedePending("Số liệu mới không còn ủng hộ đề xuất"); return null; }
        const sig = thresholdSignature(input);
        if ((pending || last?.status === "rejected") && last!.signature === sig) return null;
        if (pending) supersedePending("Có số liệu mới");
        const ins = run(db, `INSERT INTO threshold_proposals(status, from_value, to_value, signature, stats, rationale, rationale_by, agent_status, created_at) VALUES('pending',?,?,?,?,?, 'template', ?, ?)`,
          input.current, input.proposed, sig, JSON.stringify({ ...input, seeded: cal.seeded > 0 }), thresholdRationale(input), ask ? "pending" : "fallback", now().toISOString());
        return { id: Number(ins.lastInsertRowid), input, ask };
      });
    },
    /** The agent's rationale replaces the template only if it explains exactly this proposal (same value, the checker passes) and the proposal is still pending; anything else keeps the template.
     * One guarded UPDATE: a late or repeated answer changes nothing. */
    finishAgent(id: number, input: ThresholdAgentInput, answer: unknown): void {
      const a = Answer.safeParse(answer), text = a.success ? a.data.rationale.normalize("NFC").trim() : "";
      if (a.success && Number.isFinite(a.data.value) && cutPct(a.data.value) === cutPct(input.proposed) && checkThresholdRationale(text, input) === null)
        // decided (or superseded) before the agent answered: the text the Admin saw stays, the row stops waiting
        run(db, `UPDATE threshold_proposals SET rationale = CASE WHEN status = 'pending' THEN ? ELSE rationale END, rationale_by = CASE WHEN status = 'pending' THEN 'agent' ELSE rationale_by END,
          agent_status = CASE WHEN status = 'pending' THEN 'done' ELSE 'fallback' END WHERE id = ? AND agent_status = 'pending'`, text, id);
      else run(db, "UPDATE threshold_proposals SET agent_status = 'fallback' WHERE id = ? AND agent_status = 'pending'", id);
    },
    /** Admin: writes lowConfidence through the settings path (audit settings_update naming the proposal). 409 when decided, or when the threshold changed since the proposal was made. */
    approve(id: number, by: string): ThresholdView {
      tx(() => {
        const p = pendingOr409(id), rules = d.settings.get();
        if (cutPct(rules.lowConfidence) !== cutPct(p.from_value)) throw new HttpErr(409, "stale_threshold", "Ngưỡng đã thay đổi sau khi đề xuất được tạo.");
        d.settings.put({ ...rules, lowConfidence: p.to_value }, by, `Duyệt đề xuất hiệu chỉnh ngưỡng #${id}: ${arrow(p.from_value, p.to_value)}`);
        run(db, "UPDATE threshold_proposals SET status = 'approved', decided_at = ?, decided_by = ? WHERE id = ?", now().toISOString(), by, id);
      });
      return view();
    },
    reject(id: number, by: string, note: string): ThresholdView {
      tx(() => {
        const p = pendingOr409(id);
        run(db, "UPDATE threshold_proposals SET status = 'rejected', note = ?, decided_at = ?, decided_by = ? WHERE id = ?", note, now().toISOString(), by, id);
        d.audit.add({ actor: by, entity: "settings", entityId: "rules", action: "threshold_rejected", before: arrow(p.from_value, p.to_value), reason: note });
      });
      return view();
    },
    /** Hoàn tác: only the latest approved proposal, only while the threshold is still the value it set. Restores the previous value through the settings path; a pending proposal made under the
     * undone value is superseded. */
    revert(id: number, by: string): ThresholdView {
      tx(() => {
        const p = get(id); if (!p) throw new HttpErr(404, "not_found");
        const latest = row<{ id: number }>(db, "SELECT id FROM threshold_proposals WHERE status = 'approved' ORDER BY decided_at DESC, id DESC LIMIT 1"), rules = d.settings.get();
        if (latest?.id !== id || cutPct(rules.lowConfidence) !== cutPct(p.to_value))
          throw new HttpErr(409, "not_revertable", "Chỉ hoàn tác được đề xuất đã duyệt gần nhất khi ngưỡng chưa bị đổi.");
        d.settings.put({ ...rules, lowConfidence: p.from_value }, by, `Hoàn tác đề xuất #${id}: ${arrow(p.to_value, p.from_value)}`);
        run(db, "UPDATE threshold_proposals SET status = 'reverted', reverted_at = ?, reverted_by = ? WHERE id = ?", now().toISOString(), by, id);
        supersedePending("Ngưỡng vừa được hoàn tác");
      });
      return view();
    },
  };
}
export type ThresholdsRepo = ReturnType<typeof thresholdsRepo>;
