import { describe, expect, it, vi } from "vitest";
import { demoNow, INCIDENT_RETRY, NO_ANSWER_TO_CS, planTouch, RING_MS } from "@mca/shared";
import { openDb } from "../db.js";

// An open incident holds the care route until it closes: a merchant on its call list is "notified" only by an answered call,
// a declined / missed / silent incident call is planned again by Điều phối (≤ INCIDENT_RETRY.maxCalls), a Hub call stays on the incident.
const P1_HN = "INC-2026-1125-04", TAN = "M-H00005", MIN = 60_000; // seed: P1 waiting for approval; anh Tân joins every scope, first on the call list
const mk = () => {
  const clock = { t: demoNow().getTime() };
  const db = openDb(":memory:", () => new Date(clock.t));
  const approve = () => db.repos.incidents.approve(P1_HN, { action: "approve", expectedVersion: db.repos.incidents.get(P1_HN)!.version, by: "PIC B" });
  const plan = (id: string) => db.raw.prepare(`SELECT id, status, reason, due_at AS dueAt, created_by AS by, call_id AS callId FROM schedules
    WHERE merchant_id = ? AND json_extract(purpose, '$.trigger') = 'incident' AND json_extract(purpose, '$.incidentId') = ? ORDER BY id`).all(id, P1_HN).map(r => ({ ...r })) as
    { id: number; status: string; reason: string; dueAt: string; by: string; callId: string | null }[];
  const touch = (id: string) => planTouch(db.repos.profile.get(id)!, new Date(clock.t), db.repos.settings.get());
  const at = (ms: number) => new Date(clock.t + ms).toISOString();
  /** The simulated incident call ends: `answered` = the merchant said something (an answered call), else picked up with no word. */
  const end = (callId: string, merchantId: string, answered: boolean) => {
    db.repos.calls.commitTurn(callId, { expectedSeq: 0, merchantId, direction: "outbound", trigger: "scheduled", reason: "Gọi báo sự cố", startedAt: new Date(clock.t).toISOString(), agentState: {},
      lines: [{ role: "agent", text: "Dạ em là Mai, trợ lý tổng đài tự động của MoMo" }, ...(answered ? [{ role: "merchant" as const, text: "Dạ chị nghe rồi" }] : [])], actions: [], ended: true, patch: {} });
    db.repos.calls.finish(callId, { enrich: { issue: "none", actionTaken: "", selfResolved: false, needsHuman: false, summary: "Báo sự cố", sentiment: "neutral", satisfaction1to5: null, doNotCallRequested: false }, enrichFailed: false });
  };
  return { db, clock, approve, plan, touch, at, end };
};

describe("sự cố còn mở: ưu tiên tới khi khắc phục", () => {
  it("anh Tân từ chối → vẫn chưa được báo, Điều phối hẹn gọi lại sau 2 phút; không nghe máy → lần 3; tối đa 3 cuộc", () => {
    const { db, clock, approve, plan, touch, at } = mk();
    try {
      approve();
      expect(db.repos.profile.get(TAN)!.openIncident).toMatchObject({ id: P1_HN }); // the in-app notice went out, but he is on the call list
      expect(db.repos.profile.get(TAN)!.openIncident?.notified).toBeUndefined();
      expect(touch(TAN).touch?.trigger).toBe("incident");
      clock.t += 6_000;
      const first = db.repos.schedules.claim(undefined, TAN)!;
      expect(first).toMatchObject({ merchantId: TAN, ring: true });
      db.repos.rings.decline(first.callId);
      expect(db.repos.profile.get(TAN)!.openIncident?.notified).toBeUndefined();
      expect(touch(TAN).touch?.trigger).toBe("incident"); // never "Hỏi thăm định kỳ" while the incident is open and untold
      expect(plan(TAN).map(s => s.status)).toEqual(["failed", "pending"]);
      expect(plan(TAN)[1]).toMatchObject({ by: "Lên kế hoạch chăm sóc", dueAt: at(INCIDENT_RETRY.liveDemoAfterMin * MIN) });
      expect(plan(TAN)[1]!.reason).toMatch(/^Gọi lại báo sự cố \(lần 2\): /);

      clock.t += INCIDENT_RETRY.liveDemoAfterMin * MIN + 1_000;
      const second = db.repos.schedules.claim(undefined, TAN)!;
      expect(second).toMatchObject({ merchantId: TAN, ring: true });
      clock.t += RING_MS + 1_000;
      db.repos.rings.expire(); // "Không nghe máy"
      expect(plan(TAN).map(s => s.status)).toEqual(["failed", "failed", "pending"]);
      expect(plan(TAN)[2]!.reason).toMatch(/^Gọi lại báo sự cố \(lần 3\): /);

      clock.t += INCIDENT_RETRY.liveDemoAfterMin * MIN + 1_000;
      db.repos.rings.decline(db.repos.schedules.claim(undefined, TAN)!.callId);
      expect(plan(TAN).map(s => s.status)).toEqual(["failed", "failed", "failed"]); // the third call was the last one
      expect(touch(TAN).touch?.trigger).toBe("incident");
      // never reached after NO_ANSWER_TO_CS calls: Điều phối hands the merchant to CS, once, naming the incident
      const cs = db.repos.handoffs.forMerchant(TAN).filter(h => h.to === "CS" && !h.doneAt);
      expect(cs).toHaveLength(1);
      expect(cs[0]!.reason).toMatch(new RegExp(`^Không liên lạc được sau ${NO_ANSWER_TO_CS} cuộc gọi báo sự cố: `));
    } finally { db.close(); }
  });

  it("quán khác: bắt máy không nói gì → gọi lại sau 30 phút; nghe máy → đã báo, không gọi lại, không chăm sóc gì khác; gọi từ Hub vẫn là cuộc gọi sự cố", () => {
    const { db, clock, approve, plan, touch, at, end } = mk();
    try {
      approve();
      const x = (db.raw.prepare("SELECT merchant_id AS m FROM schedules WHERE json_extract(purpose, '$.incidentId') = ? AND merchant_id != ? ORDER BY id LIMIT 1").get(P1_HN, TAN) as { m: string }).m;
      const first = db.repos.schedules.claim(undefined, x)!;
      expect(first).toMatchObject({ merchantId: x, purpose: { trigger: "incident", incidentId: P1_HN } });
      end(first.callId, x, false);
      expect(plan(x).at(-1)).toMatchObject({ status: "pending", dueAt: at(INCIDENT_RETRY.afterMin * MIN) });
      expect(touch(x).touch?.trigger).toBe("incident");

      clock.t += INCIDENT_RETRY.afterMin * MIN + 1_000;
      const second = db.repos.schedules.claim(undefined, x)!;
      expect(second.merchantId).toBe(x);
      end(second.callId, x, true);
      expect(db.repos.profile.get(x)!.openIncident).toMatchObject({ id: P1_HN, notified: true });
      expect(plan(x).filter(s => s.status === "pending")).toEqual([]); // answered: no retry
      expect(touch(x)).toEqual({ touch: null, skipped: "incident_notified" }); // nothing else (no check-in) until the incident is resolved
      clock.t += 40 * 86_400_000;
      expect(touch(x)).toEqual({ touch: null, skipped: "incident_notified" }); // even once a check-in would be due
      // a Hub call while it is still open: the incident again (the Callbot gives an update), never a routine check-in
      expect(db.repos.calls.startOutbound("hub-call", x)).toMatchObject({ trigger: "incident", purpose: { source: "manual", trigger: "incident", incidentId: P1_HN } });
      end("hub-call", x, true);
      // an Ops "Hẹn gọi" while it is still open: an incident update too, never a routine check-in
      db.repos.schedules.create([x], new Date(clock.t).toISOString(), "Ops hẹn gọi", "Ops A");
      const ops = db.repos.schedules.claim(undefined, x)!;
      expect(ops.purpose).toMatchObject({ source: "ops", trigger: "incident", incidentId: P1_HN });
    } finally { db.close(); }
  });

  it("sự cố đã khắc phục → không gọi lại; đủ 24 giờ sau thì hỏi lại sau sự cố", () => {
    const { db, clock, approve, plan, touch } = mk();
    try {
      approve();
      clock.t += 6_000;
      const ring = db.repos.schedules.claim(undefined, TAN)!;
      db.repos.incidents.status(P1_HN, "RESOLVED", db.repos.incidents.get(P1_HN)!.version, "PIC B");
      db.repos.rings.decline(ring.callId);
      expect(plan(TAN).map(s => s.status)).toEqual(["failed"]);
      expect(db.repos.profile.get(TAN)!.openIncident).toBeUndefined();
      clock.t += 25 * 3_600_000;
      expect(touch(TAN).touch?.trigger).toBe("recovery");
    } finally { db.close(); }
  });

  it("khắc phục khi lịch gọi lại còn chờ → lịch bị hủy; sự cố mới vẫn xếp gọi anh Tân", () => {
    const { db, clock, approve, plan } = mk();
    try {
      approve();
      clock.t += 6_000;
      db.repos.rings.decline(db.repos.schedules.claim(undefined, TAN)!.callId);
      expect(plan(TAN).map(s => s.status)).toEqual(["failed", "pending"]);
      db.repos.incidents.status(P1_HN, "RESOLVED", db.repos.incidents.get(P1_HN)!.version, "PIC B");
      expect(plan(TAN).map(s => s.status)).toEqual(["failed", "cancelled"]);
      clock.t += 30_000; // a judge creates the next incident before the old retry would have been due
      const other = (db.raw.prepare("SELECT id FROM merchants WHERE id != ? ORDER BY id LIMIT 1").get(TAN) as { id: string }).id;
      const b = db.repos.incidents.create({ title: "Sự cố B", description: "d", severity: "P2", system: "QR_PAYMENT", scope: { merchantIds: [other] }, approvedMessage: "m",
        soundboxText: "s", inapp: { title: "t", body: "b" }, by: "Judge" } as never, "k-b");
      db.repos.incidents.approve(b.id, { action: "approve", expectedVersion: b.version, by: "PIC B" });
      expect(db.raw.prepare(`SELECT status FROM schedules WHERE merchant_id = ? AND json_extract(purpose, '$.incidentId') = ?`).all(TAN, b.id).map(r => (r as { status: string }).status)).toEqual(["pending"]);
    } finally { db.close(); }
  });

  it("đang trong cuộc gọi → phone không thấy lịch tới hạn (không giành khóa ghi mỗi giây)", () => {
    const { db, clock, approve } = mk();
    try {
      approve();
      clock.t += 6_000;
      expect(db.repos.schedules.hasDue(TAN)).toBe(true);
      const { callId } = db.repos.rings.dial(); // anh Tân on his own call
      db.repos.calls.commitTurn(callId, { expectedSeq: 0, merchantId: TAN, direction: "inbound", trigger: "inbound", reason: "r", startedAt: new Date(clock.t).toISOString(), agentState: {},
        lines: [{ role: "merchant", text: "alo" }], actions: [], ended: false, patch: {} } as never);
      expect(db.repos.schedules.hasDue(TAN)).toBe(false);
    } finally { db.close(); }
  });

  it("sự cố khắc phục trước cuộc gọi thứ 3 → không chuyển CS", () => {
    const { db, clock, approve } = mk();
    try {
      approve();
      clock.t += 6_000;
      db.repos.rings.decline(db.repos.schedules.claim(undefined, TAN)!.callId);
      clock.t += INCIDENT_RETRY.liveDemoAfterMin * MIN + 1_000;
      db.repos.rings.decline(db.repos.schedules.claim(undefined, TAN)!.callId);
      clock.t += INCIDENT_RETRY.liveDemoAfterMin * MIN + 1_000;
      const third = db.repos.schedules.claim(undefined, TAN)!;
      db.repos.incidents.status(P1_HN, "RESOLVED", db.repos.incidents.get(P1_HN)!.version, "PIC B");
      db.repos.rings.decline(third.callId);
      expect(db.repos.handoffs.forMerchant(TAN).filter(h => h.to === "CS" && !h.doneAt)).toEqual([]);
    } finally { db.close(); }
  });

  it("khắc phục → Điều phối gọi báo đã khắc phục cho quán đã nghe máy (anh Tân sau 5 giây); Hub gọi lúc này là hỏi lại sau sự cố; xong thì về chăm sóc thường", () => {
    const { db, clock, approve, touch, end } = mk();
    try {
      approve();
      clock.t += 6_000;
      const tan = db.repos.schedules.claim(undefined, TAN)!;
      db.repos.rings.answer(tan.callId); end(tan.callId, TAN, true);
      const [h, q] = db.raw.prepare(`SELECT DISTINCT merchant_id AS m FROM schedules WHERE merchant_id != ? AND status = 'pending' AND json_extract(purpose, '$.incidentId') = ? ORDER BY id LIMIT 2`)
        .all(TAN, P1_HN).map(r => (r as { m: string }).m) as [string, string];
      const heard = db.repos.schedules.claim(undefined, h)!; end(heard.callId, h, true);
      const silent = db.repos.schedules.claim(undefined, q)!; end(silent.callId, q, false); // picked up, no word: never told
      const resolvedAt = clock.t;
      db.repos.incidents.status(P1_HN, "RESOLVED", db.repos.incidents.get(P1_HN)!.version, "PIC B");
      const rec = db.raw.prepare(`SELECT merchant_id AS m, due_at AS dueAt, reason, created_by AS by FROM schedules
        WHERE json_extract(purpose, '$.trigger') = 'recovery' AND json_extract(purpose, '$.incidentId') = ? ORDER BY id`).all(P1_HN).map(r => ({ ...r })) as { m: string; dueAt: string; reason: string; by: string }[];
      expect(rec.map(r => r.m).sort()).toEqual([TAN, heard.merchantId].sort()); // only the merchants an answered call reached
      expect(rec.find(r => r.m === TAN)).toMatchObject({ dueAt: new Date(resolvedAt + 5_000).toISOString(), reason: "Báo sự cố đã khắc phục", by: "Lên kế hoạch chăm sóc" });
      expect(rec.find(r => r.m === heard.merchantId)!.dueAt).toBe(new Date(resolvedAt).toISOString());
      // right after the fix, a Hub call to a merchant never reached is the post-incident check-in, not a routine one
      expect(touch(silent.merchantId).touch?.trigger).toBe("recovery");
      expect(db.repos.calls.startOutbound("hub-rec", silent.merchantId)).toMatchObject({ trigger: "recovery" });
      // anh Tân's "fixed" call rings, he answers: the recovery window ends, then normal care resumes
      clock.t += 6_000;
      const fixed = db.repos.schedules.claim(undefined, TAN)!;
      expect(fixed).toMatchObject({ ring: true, purpose: { trigger: "recovery", incidentId: P1_HN } });
      db.repos.rings.answer(fixed.callId); end(fixed.callId, TAN, true);
      expect(db.repos.profile.get(TAN)!.lastRecoveryAt).toBeDefined();
      expect(touch(TAN).touch?.trigger).not.toBe("recovery");
      clock.t += 61 * 86_400_000; // past the recovery pause and any check-in cadence
      vi.stubEnv("CALL_WINDOW", "off"); // the shop's own busy hours aside: the route itself
      try { expect(touch(TAN).touch?.trigger).toBe("nurturing"); } finally { vi.unstubAllEnvs(); }
    } finally { db.close(); }
  });

  it("đang chờ gọi lại mà merchant đã nghe (vd Hub gọi) → lịch gọi lại bỏ qua, không gọi lặp", () => {
    const { db, clock, approve, plan, end } = mk();
    try {
      approve();
      clock.t += 6_000;
      db.repos.rings.decline(db.repos.schedules.claim(undefined, TAN)!.callId);
      const { callId } = db.repos.rings.ringOutbound(TAN); // the Hub's "Gọi điện" while the retry waits
      db.repos.rings.answer(callId);
      end(callId, TAN, true);
      expect(db.repos.profile.get(TAN)!.openIncident?.notified).toBe(true);
      clock.t += INCIDENT_RETRY.liveDemoAfterMin * MIN + 1_000;
      expect(db.repos.schedules.claim(undefined, TAN)).toBeNull();
      expect(plan(TAN).map(s => s.status)).toEqual(["failed", "skipped"]);
    } finally { db.close(); }
  });
});

describe("không liên lạc được → CS", () => {
  /** Two plain merchants: no open incident, no ticket, no flag. */
  const plain = (db: ReturnType<typeof mk>["db"]) => (db.raw.prepare(`SELECT id FROM merchants WHERE id LIKE 'M-0%' AND id NOT IN (SELECT merchant_id FROM handoffs)
    AND id NOT IN (SELECT merchant_id FROM incident_merchants) AND id NOT IN (SELECT merchant_id FROM merchant_flags) ORDER BY id LIMIT 2`).all() as { id: string }[]).map(r => r.id);
  it("3 cuộc gọi chăm sóc liền không ai nghe → 1 ticket CS; cuộc thứ 4 không tạo trùng; có cuộc nghe máy thì không chuyển", () => {
    const { db, clock, end } = mk();
    try {
      const [a, b] = plain(db) as [string, string];
      const cs = (m: string) => db.repos.handoffs.forMerchant(m).filter(h => h.to === "CS" && !h.doneAt);
      const call = (m: string, answered: boolean, n: number) => { clock.t += 60_000; const id = `c-${m}-${n}`; db.repos.calls.startOutbound(id, m); end(id, m, answered); };
      for (let n = 1; n <= NO_ANSWER_TO_CS; n++) { expect(cs(a)).toEqual([]); call(a, false, n); }
      expect(cs(a)).toHaveLength(1);
      expect(cs(a)[0]!.reason).toMatch(new RegExp(`^Không liên lạc được sau ${NO_ANSWER_TO_CS} cuộc gọi chăm sóc \\(`));
      call(a, false, 4);
      expect(cs(a)).toHaveLength(1); // still open: no duplicate
      call(b, false, 1); call(b, false, 2); call(b, true, 3);
      expect(cs(b)).toEqual([]);
      call(b, false, 4);
      expect(cs(b)).toEqual([]); // an answered call in the last three resets the count
    } finally { db.close(); }
  });

  it("ticket CS đã xong → anh Tân tự gọi rồi cúp máy không nói gì: không mở ticket CS thứ hai", () => {
    const { db, clock } = mk();
    try {
      const cs = () => db.repos.handoffs.forMerchant(TAN).filter(h => h.to === "CS");
      for (let i = 0; i < NO_ANSWER_TO_CS; i++) { db.repos.rings.decline(db.repos.rings.ringOutbound(TAN).callId); clock.t += 60_000; }
      expect(cs()).toHaveLength(1);
      db.repos.handoffs.take(cs()[0]!.id, "cs"); db.repos.handoffs.done(cs()[0]!.id, "cs", "đã gọi");
      const { callId } = db.repos.rings.dial();
      db.repos.calls.commitTurn(callId, { expectedSeq: 0, merchantId: TAN, direction: "inbound", trigger: "inbound", reason: "r", startedAt: new Date(clock.t).toISOString(), agentState: {},
        lines: [{ role: "agent", text: "Dạ em nghe" }], actions: [], ended: true, patch: {} } as never);
      db.repos.calls.finish(callId, { enrich: { issue: "none", actionTaken: "", selfResolved: false, needsHuman: false, summary: "x", sentiment: "neutral", satisfaction1to5: null, doNotCallRequested: false }, enrichFailed: false } as never);
      expect(cs()).toHaveLength(1);
    } finally { db.close(); }
  });
});
