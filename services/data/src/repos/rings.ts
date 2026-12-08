import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { isLiveDemo, LIVE_DEMO_ID, RING_MS, type CallScenario, type PhoneState } from "@mca/shared";
import { HttpErr, row, rows, run, type Ctx } from "./ctx.js";
import { retryIncidentCalls } from "./incidents.js";
import type { CallsRepo } from "./calls.js";
import type { HandoffsRepo } from "./handoffs.js";
import type { ProfileRepo } from "./profile.js";

export const MISSED = "Không nghe máy", DECLINED = "Chủ quán từ chối cuộc gọi";
const IN = "IN (SELECT value FROM json_each(?))";
export const SESSION_MS = 12 * 3_600_000, MAX_FAILS = 5, LOCK_MS = 5 * 60_000;
const sha = (s: string) => createHash("sha256").update(s).digest();
export type Unlock = { token: string } | { error: "phone_passcode"; left: number } | { error: "phone_locked_out"; until: string };

/** The live phone (/phone): an outbound call to the liveDemo merchant rings a real phone instead of running the simulated merchant.
 * The call row exists from the first ring (so the merchant is busy and the Hub can follow it); answering starts the call's time limit. */
export function ringsRepo({ db, now, tx }: Ctx, calls: CallsRepo, profile: ProfileRepo, handoffs: Pick<HandoffsRepo, "noAnswer">) {
  /** Ringing → `status` for these calls (only those still ringing: an answer that won the race keeps its call), then close their call and schedule with `note`. */
  function close(ids: string[], status: "missed" | "declined", note: string) {
    const j = JSON.stringify(ids), at = now().toISOString();
    const closed = rows<{ id: string }>(db, `UPDATE ring_invites SET status = ? WHERE status = 'ringing' AND id ${IN} RETURNING id`, status, j).map(r => r.id);
    if (!closed.length) return 0;
    calls.closeIncomplete(closed, note);
    run(db, `UPDATE schedules SET status = 'failed', note = ?, updated_at = ? WHERE status = 'running' AND call_id ${IN}`, note, at, JSON.stringify(closed));
    retryIncidentCalls(db, now(), closed); // an incident the merchant has not heard yet is called again (Điều phối, rule path)
    handoffs.noAnswer(closed); // NO_ANSWER_TO_CS unanswered calls in a row → one CS ticket
    return closed.length;
  }
  /** Rings past RING_MS become "Không nghe máy". Called by every read of the phone and by the schedule claim: one read when nothing expired. */
  function expire() {
    const at = now().toISOString();
    const due = rows<{ id: string }>(db, "SELECT id FROM ring_invites WHERE status = 'ringing' AND expires_at <= ?", at).map(r => r.id);
    return due.length ? tx(() => close(due, "missed", MISSED)) : 0;
  }
  const ringing = (merchantId: string) => row<{ callId: string; reason: string; expiresAt: string }>(db,
    `SELECT r.id AS callId, c.reason, r.expires_at AS expiresAt FROM ring_invites r JOIN calls c ON c.id = r.id
     WHERE r.merchant_id = ? AND r.status = 'ringing' ORDER BY r.created_at DESC LIMIT 1`, merchantId);
  /** Caller holds the tx and has created the outbound call row. */
  function invite(callId: string, merchantId: string) {
    const at = now();
    run(db, "INSERT INTO ring_invites(id, merchant_id, status, created_at, expires_at) VALUES(?, ?, 'ringing', ?, ?)", callId, merchantId, at.toISOString(), new Date(at.getTime() + RING_MS).toISOString());
  }
  return {
    expire, invite,
    /** The phone's passcode screen. `code`: MERCHANT_VIEW_CODE (6 digits). Right → a new session that replaces every earlier one (one phone at a time).
     * Wrong → counted per IP in the DB (several instances); the MAX_FAILS-th wrong try in a row locks that IP for LOCK_MS. Never throws inside the tx, so a wrong try is kept. */
    unlock(passcode: string, code: string, ip: string): Unlock {
      return tx((): Unlock => {
        const at = now(), iso = at.toISOString();
        const t = row<{ fails: number; lockedUntil: string | null }>(db, "SELECT fails, locked_until AS lockedUntil FROM phone_unlock_tries WHERE ip = ?", ip);
        if (t?.lockedUntil && t.lockedUntil > iso) return { error: "phone_locked_out", until: t.lockedUntil };
        if (!timingSafeEqual(sha(passcode), sha(code))) { // equal-length digests: the compare takes the same time whatever was typed
          const fails = (t?.lockedUntil ? 0 : t?.fails ?? 0) + 1, locked = fails >= MAX_FAILS ? new Date(at.getTime() + LOCK_MS).toISOString() : null;
          run(db, "INSERT OR REPLACE INTO phone_unlock_tries(ip, fails, locked_until, updated_at) VALUES(?, ?, ?, ?)", ip, locked ? 0 : fails, locked, iso);
          return locked ? { error: "phone_locked_out", until: locked } : { error: "phone_passcode", left: MAX_FAILS - fails };
        }
        run(db, "DELETE FROM phone_unlock_tries WHERE ip = ?", ip);
        run(db, "DELETE FROM phone_sessions WHERE created_at < ?", new Date(at.getTime() - SESSION_MS).toISOString());
        const token = randomBytes(32).toString("base64url");
        run(db, "INSERT INTO phone_sessions(token_hash, created_at) VALUES(?, ?)", sha(token).toString("hex"), iso);
        return { token };
      });
    },
    /** ok: the newest session, younger than SESSION_MS. replaced: a newer unlock (another device) took over. expired: unknown or too old. */
    session(token: string): "ok" | "replaced" | "expired" {
      const h = sha(token).toString("hex");
      const newest = row<{ mine: number; createdAt: string; known: number }>(db,
        "SELECT token_hash = ? AS mine, created_at AS createdAt, (SELECT count(*) FROM phone_sessions WHERE token_hash = ?) AS known FROM phone_sessions ORDER BY rowid DESC LIMIT 1", h, h);
      if (!newest?.known) return "expired";
      if (!newest.mine) return "replaced";
      return Date.parse(newest.createdAt) > now().getTime() - SESSION_MS ? "ok" : "expired";
    },
    state(merchantId = LIVE_DEMO_ID): PhoneState {
      expire();
      const notices = rows<{ id: number; at: string; text: string | null }>(db,
        "SELECT id, at, summary AS text FROM touchpoints WHERE merchant_id = ? AND channel = 'in_app' ORDER BY id DESC LIMIT 5", merchantId);
      return { now: now().toISOString(), ring: ringing(merchantId) ?? null, notices: notices.map(n => ({ ...n, text: n.text ?? "" })) };
    },
    /** "MoMo gọi ra" from the Hub to the liveDemo merchant: the call the rules pick (or the Ops reason), ringing on the phone. */
    ringOutbound(merchantId: string, scenario?: CallScenario): { callId: string } {
      if (!isLiveDemo(merchantId)) throw new HttpErr(400, "bad_request");
      expire();
      return tx(() => {
        if (ringing(merchantId)) throw new HttpErr(409, "merchant_busy", "Điện thoại của chủ quán đang đổ chuông");
        const callId = randomUUID();
        calls.startOutbound(callId, merchantId, scenario); // busy, DNC and the rules as for any "MoMo gọi ra"
        invite(callId, merchantId);
        return { callId };
      });
    },
    /** The phone answers: the call's 5-minute limit starts now; a schedule that rang it is done (the call happened). 409 once it stopped ringing. */
    answer(callId: string, merchantId = LIVE_DEMO_ID): { callId: string } {
      expire();
      return tx(() => {
        const at = now().toISOString();
        if (!rows(db, "UPDATE ring_invites SET status = 'answered', answered_at = ? WHERE id = ? AND merchant_id = ? AND status = 'ringing' RETURNING id", at, callId, merchantId).length)
          throw new HttpErr(409, "ring_over", "Cuộc gọi đã kết thúc");
        run(db, "UPDATE calls SET started_at = ? WHERE id = ?", at, callId);
        run(db, "UPDATE schedules SET status = 'done', note = NULL, updated_at = ? WHERE call_id = ? AND status = 'running'", at, callId);
        return { callId };
      });
    },
    decline(callId: string, merchantId = LIVE_DEMO_ID) {
      if (!row(db, "SELECT 1 FROM ring_invites WHERE id = ? AND merchant_id = ?", callId, merchantId)) throw new HttpErr(404, "not_found");
      if (!tx(() => close([callId], "declined", DECLINED))) throw new HttpErr(409, "ring_over", "Cuộc gọi đã kết thúc");
      return { callId };
    },
    /** The merchant calls MoMo from the phone: the inbound row exists before the first turn, so its voice requests are scoped to an open call of this merchant. */
    dial(merchantId = LIVE_DEMO_ID): { callId: string } {
      expire();
      return tx(() => {
        if (ringing(merchantId)) throw new HttpErr(409, "merchant_busy", "Điện thoại đang có cuộc gọi đến");
        const m = profile.get(merchantId); if (!m) throw new HttpErr(404, "not_found");
        const callId = randomUUID();
        calls.busyCheck(merchantId, callId);
        calls.insertInbound(callId, m);
        return { callId };
      });
    },
  };
}
export type RingsRepo = ReturnType<typeof ringsRepo>;
