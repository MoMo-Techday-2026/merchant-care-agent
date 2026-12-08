import { describe, expect, it } from "vitest";
import request from "supertest";
import { demoNow, isNoAnswerTicket, LIVE_DEMO_ID as TAN, scoreUrgency, URGENCY_CONFIG, urgencyFloor, type CallPurpose, type EnrichResult, type NewMerchantBody, type ToolAction, type UrgencyChange } from "@mca/shared";
import { createDataApp } from "./app.js";
import { openDb, type Db } from "./db.js";
import { asOf, batteryAt, illustrativeScores, lastRunAt, urgencyHistoryOf } from "./repos/urgency.js";

// Urgency through the data layer: anh Tân C 19 → "Chấm lại ngay" A 70 → urgent call fixes the speaker B 35 → inbound money ticket A 87 → CS closes B 35.
// The seed's anh Tân is calm (steady sales): the urgent-path tests cut his last 7 days to one sale on 2 days (`fell`), so the illustrative churn reads 0,85.
const START = demoNow().getTime(), MIN = 60_000, DAY = 1440 * MIN;
function mk(fell = true) {
  const clock = { t: START }, db = openDb(":memory:", () => new Date(clock.t));
  if (fell) {
    db.raw.prepare("DELETE FROM transactions WHERE merchant_id = ? AND at > ?").run(TAN, new Date(START - 7 * DAY).toISOString());
    for (const d of [1, 4]) db.raw.prepare("INSERT INTO transactions(merchant_id, at, amount, status) VALUES(?, ?, 100000, 'success')").run(TAN, new Date(START - d * DAY - 120 * MIN).toISOString());
  }
  return { clock, db };
}
const enrich = (o: Partial<EnrichResult>): EnrichResult => ({ issue: "none", actionTaken: "", selfResolved: false, needsHuman: false, summary: "Tóm tắt", sentiment: "neutral", satisfaction1to5: null, doNotCallRequested: false, ...o });
/** One call on anh Tân through the repos: an outbound one is planned first (as a schedule claim does); `reached` = the merchant said something. */
/** `mid`: another merchant; an outbound call a schedule claim already started is not planned again. */
function call(db: Db, id: string, o: { mid?: string; direction?: "outbound" | "inbound"; purpose?: CallPurpose; actions?: ToolAction[]; reached?: boolean; reset?: boolean; e: EnrichResult }) {
  const direction = o.direction ?? "outbound", { calls, profile } = db.repos, mid = o.mid ?? TAN;
  if (direction === "outbound" && !calls.get(id)) db.tx(() => calls.insertOutbound(id, profile.get(mid)!, "scheduled", "Gọi khẩn", false, o.purpose ?? null));
  calls.commitTurn(id, { expectedSeq: 0, merchantId: mid, direction, trigger: direction === "inbound" ? "inbound" : "scheduled", reason: "r", startedAt: db.now().toISOString(), agentState: {},
    lines: [{ role: "agent", text: "Dạ em chào anh" }, ...(o.reached === false ? [] : [{ role: "merchant" as const, text: "Alo" }])], actions: o.actions ?? [], ended: true, patch: o.reset ? { deviceReset: true } : {} });
  return calls.finish(id, { enrich: o.e, enrichFailed: false })!;
}
/** Plan "Bảo đảm đúng kỳ vọng": after withdrawing R, S = max(Sàn, the score of the merchant without R) on the profile after the event, new capability label included.
 * Sàn only while a withdrawn signal, unmuted, reaches B on its own. */
function invariant(c: UrgencyChange, label: "A" | "B" | "C") {
  expect(c.withdrawn.every(code => !c.parts.some(x => x.code === code && x.r > 0))).toBe(true);
  const unmute = (x: UrgencyChange["parts"][number]) => ({ code: x.code, p: x.p, muted: false, text: x.text });
  const floor = c.parts.some(x => x.m === 0 && scoreUrgency([unmute(x)], label).score >= URGENCY_CONFIG.thresholds.B) ? urgencyFloor() : 0;
  expect(c.after.score).toBeCloseTo(Math.max(floor, scoreUrgency(c.parts.filter(x => x.m === 1).map(unmute), label).score), 9);
}
const URGENT_M1: CallPurpose = { source: "ops", trigger: "txn_drop", reason: "Giao dịch 7 ngày giảm", urgent: { code: "M1", score: 69.75 } };
const RESET: ToolAction[] = [{ tool: "remote_reset_device", input: {}, result: JSON.stringify({ ok: true }) }, { tool: "play_test_sound", input: {}, result: JSON.stringify({ delivered: true }) }];

describe("điểm khẩn ở tầng dữ liệu", () => {
  it("anh Tân trong seed là quán bình thường: điểm chấm 02:00 gần nhất đúng bằng bộ chấm minh họa trên dữ liệu của anh (rời bỏ 0,22, pin 0,10), C 19; Chấm lại ngay không đổi", () => {
    const { db, clock } = mk(false), { profile, urgency } = db.repos, p = profile.get(TAN)!, seeded = urgency.predictions(TAN);
    const now = illustrativeScores(p, db.now());
    expect(seeded.map(x => [x.model, x.p, x.reasons])).toEqual(now.map(x => [x.model, x.p, x.reasons]));
    expect(seeded.map(x => x.p)).toEqual([0.22, 0.1]);
    expect([p.urgency!.display, p.urgency!.group, p.urgency!.lead]).toEqual([19, "C", "M1"]);
    // steady for about 22 hours after the reset (no sale is seeded after it)
    expect(illustrativeScores(p, new Date(START + 21 * 60 * MIN))[0]!.p).toBe(0.22);
    clock.t += MIN;
    expect(urgency.rescore(TAN, "Lan Ops").change).toMatchObject({ before: { display: 19, group: "C" }, after: { display: 19, group: "C" }, scheduleId: null });
    db.close();
  });

  it("anh Tân bình thường (C 19), cuộc gọi vào sửa xong loa rút tín hiệu rời bỏ yếu (0,22 → 17,6 < 30): không có Sàn, quán vẫn C, không lịch gọi khẩn", () => {
    const { db, clock } = mk(false);
    clock.t += MIN;
    const u = call(db, "i1", { direction: "inbound", actions: RESET, reset: true, e: enrich({ issue: "soundbox", deviceConfirmation: "test_sound_heard", sentiment: "positive" }) }).urgency!;
    expect(u).toMatchObject({ before: { display: 19, group: "C" }, after: { group: "C" }, withdrawn: ["M1"], scheduleId: null });
    expect(u.after.score).toBeLessThan(10);
    invariant(u, "C");
    db.close();
  });

  it("bộ chấm minh họa trên dữ liệu anh Tân khi giao dịch tuần này giảm: rời bỏ 0,85 và pin 0,10, mỗi điểm 3 đầu vào", () => {
    const { db } = mk(), p = db.repos.profile.get(TAN)!;
    const [churn, battery] = illustrativeScores(p, db.now());
    expect([churn!.model, churn!.p, battery!.model, battery!.p]).toEqual(["churn", 0.85, "battery", 0.1]);
    expect([churn!.reasons.length, battery!.reasons.length, churn!.version]).toEqual([3, 3, "minh họa 1.1"]);
    expect(churn!.reasons[0]).toMatch(/^Giao dịch 7 ngày: 2, /);
    // a day later (same seed) the inputs have not moved: the demo number does not depend on the hour of the reset
    expect(illustrativeScores(p, new Date(START + 24 * 60 * MIN))[0]!.p).toBe(0.85);
    const seeded = db.repos.urgency.predictions(TAN);
    expect(seeded.map(x => [x.model, x.p, x.scoredAt])).toEqual([["churn", 0.22, lastRunAt(db.now()).toISOString()], ["battery", 0.1, lastRunAt(db.now()).toISOString()]]);
    db.close();
  });

  it("kịch bản anh Tân (giao dịch tuần này giảm): C 19 → chấm lại A 70 → gọi khẩn reset loa B 35 (nhãn thành Cần làm giúp) → gọi vào báo tiền chưa về A 87 → CS Làm thay B 35", () => {
    const { db, clock } = mk(), { profile, urgency, handoffs, merchants } = db.repos;
    const p0 = profile.get(TAN)!;
    expect([p0.urgency!.display, p0.urgency!.group, p0.segment!.group]).toEqual([19, "C", "B"]);
    expect(merchants.rows().find(r => r.id === TAN)!.urgency).toEqual({ display: 19, group: "C", lead: "M1" });

    clock.t += MIN;
    const r = urgency.rescore(TAN, "Lan Ops");
    expect(r.predictions.map(x => x.p)).toEqual([0.85, 0.1]);
    expect(r.change).toMatchObject({ cause: "rescore", before: { display: 19, group: "C" }, after: { display: 70, group: "A", lead: "M1" }, withdrawn: [], note: null });
    expect(r.change!.scheduleId).toEqual(expect.any(Number)); // C → A: the urgent call
    expect(r.urgency!.score).toBeCloseTo(69.75, 9);
    const d = merchants.detail(TAN)!;
    expect([d.merchant.urgency!.display, d.predictions!.map(x => x.p)]).toEqual([70, [0.85, 0.1]]);

    clock.t += MIN; // the urgent call: AI resets the speaker, plays a test sound, anh Tân heard it
    const f1 = call(db, "u1", { purpose: URGENT_M1, actions: RESET, reset: true,
      e: enrich({ issue: "soundbox", actionTaken: "Khởi động lại loa từ xa", deviceConfirmation: "test_sound_heard", sentiment: "positive" }) });
    expect([f1.groupBefore, f1.groupAfter]).toEqual(["B", "C"]);
    expect(f1.urgency).toMatchObject({ cause: "call", before: { display: 70, group: "A" }, after: { display: 35, group: "B" }, withdrawn: ["M1"] });
    expect(f1.urgency!.parts.find(x => x.code === "M2")).toMatchObject({ k: 1.25, r: 8.75 });
    invariant(f1.urgency!, "C");
    expect(handoffs.forMerchant(TAN)).toEqual([]); // fixed in the call: no ticket
    expect(db.repos.calls.finish("u1", { enrich: enrich({}), enrichFailed: false })!.urgency).toEqual(f1.urgency); // stored: a repeat finish returns it

    clock.t += MIN; // anh Tân calls in: money not received → CS thanh toán
    const f2 = call(db, "i1", { direction: "inbound", e: enrich({ issue: "payment_status", summary: "Khách chuyển 1,5 triệu chưa thấy về" }) });
    expect(f2.urgency).toMatchObject({ before: { display: 35, group: "B" }, after: { display: 87, group: "A", lead: "S2" }, scheduleId: null }); // the money ticket is the open case
    const t = handoffs.forMerchant(TAN).find(h => h.to === "CS_PAYMENT")!;
    expect(t.urgencySignals).toEqual(["S2"]);

    clock.t += MIN;
    handoffs.take(t.id, "Lan CS");
    const h = handoffs.done(t.id, "Lan CS", "Tiền đã về", "done_for_merchant") as Exclude<ReturnType<typeof handoffs.done>, string | undefined>;
    expect(h.urgencyChange).toMatchObject({ cause: "ticket", before: { display: 87, group: "A" }, after: { display: 35, group: "B" }, withdrawn: ["S2"] });
    invariant(h.urgencyChange!, "C");
    expect(handoffs.get(t.id)!.urgencyChange).toEqual(h.urgencyChange); // list reads carry it
    db.close();
  });

  it("tiền chưa về theo đường thật: ticket tạo ở lượt cuối (luật chuyển người), điểm trước lấy từ hồ sơ lúc bắt đầu cuộc gọi: B 35 → A 87, đổi nhóm nên Điều phối giải thích", () => {
    const { db, clock } = mk(), { calls, profile, urgency, handoffs } = db.repos;
    urgency.rescore(TAN, "Lan Ops"); clock.t += MIN;
    call(db, "u1", { purpose: URGENT_M1, actions: RESET, reset: true, e: enrich({ issue: "soundbox", deviceConfirmation: "test_sound_heard", sentiment: "positive" }) });
    clock.t += MIN;
    const start = profile.get(TAN)!, handoff = { to: "CS_PAYMENT", reason: "Tiền chưa về", priority: "normal", summary: "Khách chuyển 1,5 triệu chưa thấy về" } as const;
    expect(start.urgency!.display).toBe(35);
    calls.commitTurn("i2", { expectedSeq: 0, merchantId: TAN, direction: "inbound", trigger: "inbound", reason: "r", startedAt: db.now().toISOString(), agentState: { profile: start, handoff },
      lines: [{ role: "merchant", text: "Khách chuyển tiền mà chưa thấy về em" }, { role: "agent", text: "Dạ em chuyển bộ phận thanh toán" }], actions: [], ended: true, patch: {}, handoff });
    expect(profile.get(TAN)!.urgency!.display).toBe(87); // the turn's ticket already counts before finish
    const f = calls.finish("i2", { enrich: enrich({ issue: "payment_status", summary: "Khách chuyển 1,5 triệu chưa thấy về" }), enrichFailed: false, handoff })!;
    expect(f.urgency).toMatchObject({ before: { display: 35, group: "B" }, after: { display: 87, group: "A", lead: "S2" } });
    expect(f.urgency!.before.group).not.toBe(f.urgency!.after.group); // callService's gate for Điều phối's explanation (signal urgency_changed)
    expect(handoffs.forMerchant(TAN).map(h => h.to)).toEqual(["CS_PAYMENT"]);
    db.close();
  });

  it("gọi khẩn có nghe máy mà chưa xử lý được → một ticket ngay, không gọi lại, quán vẫn ở A; cuộc gọi đã tự tạo ticket thì không tạo thêm", () => {
    const { db, clock } = mk(), { urgency, handoffs, schedules } = db.repos;
    const s = urgency.rescore(TAN, "Lan Ops").change!.scheduleId!;
    db.raw.prepare("UPDATE schedules SET status = 'done' WHERE id = ?").run(s); // rings.answer: the schedule that rang is done
    clock.t += MIN;
    const f = call(db, "a1", { purpose: URGENT_M1, e: enrich({ summary: "Anh Tân bận, hẹn gọi lại sau" }) });
    expect(f.urgency).toMatchObject({ after: { display: 70, group: "A", lead: "M1" }, scheduleId: null });
    expect(schedules.list().filter(x => x.merchantId === TAN && x.status === "pending")).toEqual([]);
    expect(handoffs.forMerchant(TAN).map(h => [h.to, h.reason, h.urgencySignals])).toEqual([["TELESALE", "Cần xử lý khẩn: Rời bỏ trong 30 ngày", ["M1"]]]);

    const { db: db2 } = mk();
    db2.repos.urgency.rescore(TAN, "Lan Ops");
    call(db2, "a2", { purpose: URGENT_M1, e: enrich({ needsHuman: true, summary: "Anh Tân muốn gặp nhân viên" }) });
    expect(db2.repos.handoffs.forMerchant(TAN)).toHaveLength(1); // the call's own ticket covers it
    db.close(); db2.close();
  });

  it("nhóm A không nghe máy → ticket Sale/FO ngay (không phải CS, không tính là ticket tiền); đóng Đã xử lý tại quán rút tín hiệu của ticket; nhóm B một cuộc không nghe thì chưa tạo gì", () => {
    const { db, clock } = mk(), { urgency, handoffs, profile } = db.repos;
    urgency.rescore(TAN, "Lan Ops");
    clock.t += MIN;
    const f = call(db, "n1", { purpose: URGENT_M1, reached: false, e: enrich({}) });
    expect(f.urgency).toMatchObject({ before: { display: 70, group: "A" }, after: { display: 70, group: "A" }, withdrawn: [] }); // the no-answer ticket is not S2
    const fo = handoffs.forMerchant(TAN).filter(h => !h.doneAt);
    expect(fo.map(h => [h.to, h.reason, h.urgencySignals])).toEqual([["FO", "Không liên lạc được sau cuộc gọi khẩn: Rời bỏ trong 30 ngày", ["M1"]]]);
    clock.t += MIN;
    call(db, "n2", { purpose: URGENT_M1, reached: false, e: enrich({}) });
    expect(handoffs.forMerchant(TAN).filter(h => !h.doneAt)).toHaveLength(1); // one open FO ticket
    handoffs.take(fo[0]!.id, "Sale Huy");
    const h = handoffs.done(fo[0]!.id, "Sale Huy", "Đã đến quán", "fixed_on_site") as Exclude<ReturnType<typeof handoffs.done>, string | undefined>;
    expect(h.urgencyChange).toMatchObject({ after: { display: 35, group: "B" }, withdrawn: ["M1"] });

    const b = "M-H00002"; // group B / C merchant: the 3-no-answer → CS rule stays
    expect(profile.get(b)!.urgency!.group).not.toBe("A");
    db.tx(() => db.repos.calls.insertOutbound("b1", profile.get(b)!, "scheduled", "Hỏi thăm", false, null));
    db.repos.calls.commitTurn("b1", { expectedSeq: 0, merchantId: b, direction: "outbound", trigger: "scheduled", reason: "r", startedAt: db.now().toISOString(), agentState: {}, lines: [{ role: "agent", text: "Alo" }], actions: [], ended: true, patch: {} });
    db.repos.calls.finish("b1", { enrich: enrich({}), enrichFailed: false });
    expect(handoffs.forMerchant(b).filter(x => x.reason.startsWith("Không liên lạc được"))).toEqual([]);
    db.close();
  });

  it("ticket tiền đóng \"Chưa xong\": không rút gì, quán giữ nhóm A", () => {
    const { db, clock } = mk(), { handoffs } = db.repos;
    const t = handoffs.add({ merchantId: TAN, to: "CS_PAYMENT", reason: "Tiền chưa về", summary: "s" });
    expect(t.urgencySignals).toEqual(["S2"]);
    clock.t += MIN; handoffs.take(t.id, "Lan CS");
    const h = handoffs.done(t.id, "Lan CS", "Chưa liên lạc được ngân hàng", "not_done") as Exclude<ReturnType<typeof handoffs.done>, string | undefined>;
    expect(h.urgencyChange).toMatchObject({ before: { group: "A" }, after: { group: "A", lead: "S2" }, withdrawn: [] });
    db.close();
  });

  it("route chấm lại: trả lời kèm 2 câu của Điều phối (hoặc câu mẫu khi không có agent); 404 merchant lạ; đóng ticket lưu lời giải thích sau khi trả lời; /urgency-note ghi một lần", async () => {
    const H = { "x-access-code": "x" }, I = { "x-internal-token": "t" };
    const withAgent = mk(), work: Promise<unknown>[] = [], asked: UrgencyChange[] = [];
    const app = request(createDataApp({ db: withAgent.db, accessCode: "x", internalToken: "t", waitUntil: p => { work.push(p); },
      urgency: async (_ref, change) => { asked.push(change); return { status: "done", note: "Anh Tân lên nhóm A vì model rời bỏ chấm 85%. Callbot gọi ngay." }; } }));
    const r = (await app.post(`/api/v1/merchants/${TAN}/rescore`).set(H).send({ by: "Lan Ops" }).expect(200)).body;
    expect(r.change).toMatchObject({ after: { display: 70, group: "A" }, note: { by: "agent", text: "Anh Tân lên nhóm A vì model rời bỏ chấm 85%. Callbot gọi ngay." } });
    expect(r).not.toHaveProperty("rescoreId");
    expect(JSON.parse((withAgent.db.raw.prepare("SELECT urgency_change AS c FROM urgency_rescores").get() as { c: string }).c).note.by).toBe("agent");
    await app.post("/api/v1/merchants/M-NOPE/rescore").set(H).send({ by: "Lan Ops" }).expect(404, { error: "not_found" });
    const t = withAgent.db.repos.handoffs.add({ merchantId: TAN, to: "CS_PAYMENT", reason: "Tiền chưa về", summary: "s" });
    withAgent.db.repos.handoffs.take(t.id, "Lan CS");
    const closed = (await app.post(`/api/v1/handoffs/${t.id}/done`).set(H).send({ by: "Lan CS", note: "Tiền đã về", result: "done_for_merchant" }).expect(200)).body;
    expect(closed.urgencyChange).toMatchObject({ cause: "ticket", note: null });
    await Promise.all(work);
    expect(withAgent.db.repos.handoffs.get(t.id)!.urgencyChange!.note).toMatchObject({ by: "agent" });
    expect(asked.map(c => c.cause)).toEqual(["rescore", "ticket"]);

    const plain = mk(), app2 = request(createDataApp({ db: plain.db, accessCode: "x", internalToken: "t" }));
    const r2 = (await app2.post(`/api/v1/merchants/${TAN}/rescore`).set(H).send({ by: "Lan Ops" }).expect(200)).body;
    expect(r2.change.note).toMatchObject({ by: "system", text: "Điểm khẩn 19 → 70 · Nhóm C → A. Tín hiệu nặng nhất còn lại: Rời bỏ trong 30 ngày." });
    plain.clock.t += MIN;
    const f = call(plain.db, "u1", { purpose: URGENT_M1, actions: RESET, reset: true, e: enrich({ issue: "soundbox", deviceConfirmation: "test_sound_heard" }) });
    expect(f.urgency!.note).toBeNull();
    await app2.post("/internal/v1/urgency-note").set(I).send({ ref: { cause: "call", callId: "u1" }, note: "Lần đầu", by: "agent" }).expect(200, { ok: true });
    await app2.post("/internal/v1/urgency-note").set(I).send({ ref: { cause: "call", callId: "u1" }, note: "Lần hai", by: "system" }).expect(200, { ok: true });
    expect((await app2.get("/api/v1/calls/u1").set(H).expect(200)).body.finished.urgency.note).toMatchObject({ text: "Lần đầu", by: "agent" });
    await app2.post("/internal/v1/urgency-note").set(I).send({ ref: { cause: "ticket", handoffId: 99999 }, note: "x", by: "system" }).expect(404);
    withAgent.db.close(); plain.db.close();
  });

  it("bất biến trên toàn bộ hồ sơ mẫu: chấm lại mọi quán, rút các tín hiệu ML và pin đang tính → điểm = max(Sàn, điểm phần còn lại)", () => {
    const { db } = mk(), { profile, urgency } = db.repos;
    let checked = 0;
    for (const p of profile.list()) {
      urgency.rescore(p.id, "batch");
      const now = profile.get(p.id)!, mutes = now.urgency!.parts.filter(x => x.r > 0 && (x.code === "M1" || x.code === "M2" || x.code === "L3")).map(x => x.code as "M1" | "M2" | "L3");
      if (!mutes.length) continue;
      const c = urgency.recompute(p.id, now.urgency!, { ref: { cause: "rescore", rescoreId: 1 }, mutes, withdrawn: mutes })!;
      expect([...c.withdrawn].sort()).toEqual([...mutes].sort());
      invariant(c, now.segment!.group);
      checked++;
    }
    expect(checked).toBeGreaterThan(60);
    db.close();
  });
});

// Fix round 2 (review 08/12): stale urgent rows, urgent call only on the move up to A, data rules withdrawn on a handled close, no churn without sales, no-answer wording, incidents.
const urgentRows = (db: Db, mid: string) => db.raw.prepare("SELECT status, note FROM schedules WHERE merchant_id = ? AND urgent_code IS NOT NULL ORDER BY id").all(mid).map(r => ({ ...r }));
type Closed = Exclude<ReturnType<Db["repos"]["handoffs"]["done"]>, string | undefined>;
const OPS: CallPurpose = { source: "ops", trigger: "nurturing", reason: "Ops gọi lại" };
const INC = { approvedMessage: "MoMo đang xử lý", soundboxText: "Loa có thể báo chậm", inapp: { title: "Sự cố", body: "MoMo đang xử lý" } };
const FIXED = { actions: RESET, reset: true, e: enrich({ issue: "soundbox", deviceConfirmation: "test_sound_heard", sentiment: "positive" }) } as const;

describe("điểm khẩn: sửa sau review 08/12", () => {
  it("chấm lại lần nữa trong lúc anh Tân đang nghe cuộc gọi khẩn, cuộc gọi sửa xong (B 35) → không đổ chuông lần hai", () => {
    const { db, clock } = mk(), { urgency, schedules, rings } = db.repos;
    urgency.rescore(TAN, "Lan Ops");
    const c = schedules.claim(undefined, TAN)!;
    expect(c).toMatchObject({ merchantId: TAN, ring: true });
    rings.answer(c.callId); // the first row is done
    clock.t += MIN;
    urgency.rescore(TAN, "Lan Ops"); // pressed again during the call
    clock.t += MIN;
    expect(call(db, c.callId, FIXED).urgency!.after).toMatchObject({ display: 35, group: "B" });
    clock.t += MIN;
    expect(schedules.claim(undefined, TAN)).toBeNull();
    expect(urgentRows(db, TAN).filter(r => r.status === "pending")).toEqual([]);
    db.close();
  });

  it("lịch khẩn đang chờ, anh Tân gọi vào và được sửa xong → lịch bị bỏ qua \"Quán đã hết khẩn\", không đổ chuông", () => {
    const { db, clock } = mk(), { urgency, schedules } = db.repos;
    urgency.rescore(TAN, "Lan Ops");
    clock.t += MIN;
    expect(call(db, "i1", { direction: "inbound", ...FIXED }).urgency!.after.group).toBe("B");
    expect(schedules.claim(undefined, TAN)).toBeNull();
    expect(urgentRows(db, TAN)).toEqual([{ status: "skipped", note: "Quán đã hết khẩn" }]);
    db.close();
  });

  it("chỉ lên A mới tạo lịch gọi khẩn: quán đã ở A gọi vào → không thêm lịch; ticket tiền đóng \"Chưa xong\" (A → A) → không đổ chuông", () => {
    const { db, clock } = mk(), { handoffs, profile } = db.repos, a = "M-H00001";
    expect(profile.get(a)!.urgency!.group).toBe("A");
    expect(call(db, "h1", { mid: a, direction: "inbound", e: enrich({ summary: "Hỏi giờ mở cửa" }) }).urgency).toMatchObject({ before: { group: "A" }, after: { group: "A" }, scheduleId: null });
    expect(urgentRows(db, a)).toEqual([]);
    const t = handoffs.add({ merchantId: TAN, to: "CS_PAYMENT", reason: "Tiền chưa về", summary: "s" });
    clock.t += MIN; handoffs.take(t.id, "Lan CS");
    const h = handoffs.done(t.id, "Lan CS", "Chưa liên lạc được ngân hàng", "not_done") as Closed;
    expect(h.urgencyChange).toMatchObject({ before: { group: "A" }, after: { group: "A" }, scheduleId: null });
    expect(urgentRows(db, TAN)).toEqual([]);
    db.close();
  });

  it("ticket đóng \"Đã xử lý tại quán\" rút luật có dữ liệu: SIM 5 ngày được gia hạn (L2), loa online lại (L1); điểm giảm, không thêm lịch hay ticket", () => {
    const { db, clock } = mk(), { handoffs, profile } = db.repos;
    for (const [mid, code] of [["M-H00003", "L2"], ["M-H00001", "L1"]] as const) {
      const before = profile.get(mid)!.urgency!;
      expect(before.parts.some(x => x.code === code)).toBe(true);
      const t = handoffs.add({ merchantId: mid, to: "FO", reason: "Cần xử lý khẩn", summary: "s", signals: [code] }), n = handoffs.forMerchant(mid).length;
      clock.t += MIN; handoffs.take(t.id, "Sale Huy");
      const c = (handoffs.done(t.id, "Sale Huy", "Đã xử lý", "fixed_on_site") as Closed).urgencyChange!;
      expect(c.withdrawn).toContain(code);
      expect(c.parts.some(x => x.code === code)).toBe(false);
      expect(c.after.score).toBeLessThan(before.score);
      expect([c.scheduleId, handoffs.forMerchant(mid).length, urgentRows(db, mid)]).toEqual([null, n, []]);
    }
    expect(profile.get("M-H00003")!.device.simExpiresInDays).toBeGreaterThan(300);
    expect(profile.get("M-H00001")!.device.soundboxOnline).toBe(true);
    db.close();
  });

  it("quán vừa đăng ký hôm nay (chưa bán) chấm lại → không có tín hiệu rời bỏ", () => {
    const { db } = mk();
    const body: NewMerchantBody = { storeName: "Bánh Mì Cô Hoa", industry: "Ăn uống", businessType: "Hộ kinh doanh", ownerName: "Phạm Thị Hoa", phone: "0912345678", province: "TP. Hồ Chí Minh",
      district: "Quận 10", ward: "Phường 12", street: "Ba Tháng Hai", houseNumber: "215A", addressType: "Địa chỉ cố định", operator: "Chủ cửa hàng", purchaseChannel: "Tự mua in-app",
      serial: "MM26-NEW-0001", model: "Y6W", acceptedTerms: true };
    const { id } = db.repos.merchants.create(body), r = db.repos.urgency.rescore(id, "Lan Ops");
    expect(r.predictions.find(x => x.model === "churn")!.p).toBeGreaterThan(0);
    expect(r.urgency!.lead).not.toBe("M1");
    expect(r.urgency!.parts.some(x => x.code === "M1")).toBe(false);
    db.close();
  });

  it("quán ở A không nghe một cuộc gọi thường (không phải gọi khẩn) → ticket FO lý do trung tính, vẫn là ticket không nghe máy", () => {
    const { db, clock } = mk(), { urgency, handoffs } = db.repos;
    urgency.rescore(TAN, "Lan Ops");
    clock.t += MIN;
    call(db, "o1", { purpose: OPS, reached: false, e: enrich({}) });
    const fo = handoffs.forMerchant(TAN).filter(h => h.to === "FO");
    expect(fo.map(h => [h.reason, h.dossier?.tried])).toEqual([["Không liên lạc được, quán đang ở mức khẩn A: Rời bỏ trong 30 ngày", ["AI gọi, quán không nghe máy"]]]);
    expect(isNoAnswerTicket(fo[0]!)).toBe(true); // never counted as S2
    db.close();
  });

  it("đang có sự cố mở: một cuộc gọi lại của Ops không nghe máy → không tạo ticket FO (luồng sự cố giữ nguyên)", () => {
    const { db } = mk(), { incidents, handoffs } = db.repos;
    const inc = incidents.create({ title: "Gián đoạn thanh toán QR", description: "", severity: "P2", system: "QR_PAYMENT", scope: { merchantIds: ["M-H00002", TAN] }, by: "Ops A", ...INC }, "k3");
    incidents.approve(inc.id, { action: "approve", expectedVersion: 1, by: "PIC B", calls: false });
    call(db, "o1", { mid: "M-H00002", purpose: OPS, reached: false, e: enrich({}) });
    expect(handoffs.forMerchant("M-H00002")).toEqual([]);
    call(db, "f1", { mid: "M-000001", purpose: { source: "reminder", trigger: "sim_expiring", reason: "Nhắc gia hạn SIM" }, reached: false, e: enrich({}) }); // seeded open incident
    expect(handoffs.forMerchant("M-000001").some(h => h.to === "FO")).toBe(false);
    db.close();
  });

  it("anh Tân có lịch khẩn đang chờ khi sự cố được duyệt → vẫn được lên lịch gọi báo sự cố, và cuộc reo đầu tiên là cuộc báo sự cố", () => {
    const { db, clock } = mk(), { incidents, schedules, urgency } = db.repos;
    urgency.rescore(TAN, "Lan Ops"); // A 70 → urgent churn row, due now
    const inc = incidents.create({ title: "Gián đoạn thanh toán QR", description: "", severity: "P2", system: "QR_PAYMENT", scope: { merchantIds: [TAN, "M-000007"] }, by: "Ops A", ...INC }, "k6");
    incidents.approve(inc.id, { action: "approve", expectedVersion: 1, by: "PIC B" });
    clock.t += 5_000;
    expect(schedules.claim(undefined, TAN)).toMatchObject({ merchantId: TAN, ring: true, purpose: { trigger: "incident" } });
    expect(urgentRows(db, TAN)).toEqual([{ status: "skipped", note: "Đang có sự cố mở" }]);
    db.close();
  });

  it("mức khẩn 30 ngày: sự cố theo giờ tạo/khắc phục, ticket tiền theo giờ tạo/đóng; không có điểm dự đoán thì chỉ còn luật", () => {
    const { db } = mk(), p = db.repos.profile.get(TAN)!, v = db.repos.merchants.detail(TAN)!, run0 = lastRunAt(db.now()).getTime(), DAY = 86_400_000, iso = (d: number) => new Date(run0 - d * DAY + MIN).toISOString();
    const ticket = { ...v.handoffs[0], to: "CS_PAYMENT", reason: "Tiền chưa về", createdAt: iso(6), doneAt: iso(3), doneResult: "done_for_merchant" } as (typeof v.handoffs)[number];
    const incident = { id: "INC-X", title: "Lỗi báo tiền", approvedMessage: "", etaText: "", status: "RESOLVED", createdAt: iso(12), resolvedAt: iso(10) } as (typeof v.incidents)[number];
    const h = urgencyHistoryOf(db.raw, p, [], [ticket], [incident], v.txnDaily, v.devices, db.now())!.filter(x => x.kind === "day");
    const byAgo = (d: number) => h.find(x => x.at === new Date(run0 - d * DAY).toISOString())!.display;
    expect([13, 11, 10, 9, 6, 5, 3, 2].map(byAgo)).toEqual([0, 100, 100, 40, 0, 85, 85, 0]); // S1 100 while open (resolved a minute after the 10-days-ago point), then S3 40 the day after; S2 85 while the ticket was open
    expect(h.every(x => x.kind === "day")).toBe(true);
    db.close();
  });

  it("mức khẩn 30 ngày theo ngày: loa offline, SIM và làm quen tính tại từng ngày; tại bây giờ đúng hồ sơ, điểm cuối = điểm hiện tại", () => {
    const { db } = mk(), now = db.now().getTime(), DAY = 86_400_000, { profile, merchants } = db.repos;
    for (const p of profile.list()) { // the as-of view at now is the profile itself → the scorer gives the live score
      const v = merchants.detail(p.id)!, then = asOf(p, v.devices, now, now);
      expect([then.device, then.lifecycle]).toEqual([p.device, p.lifecycle]);
      expect(v.urgencyHistory!.at(-1)).toMatchObject({ kind: "now", display: p.urgency!.display, group: p.urgency!.group });
      if (p.id === TAN) expect(v.urgencyHistory!.every(x => x.group === "C")).toBe(true);
    }
    const days = (id: string) => merchants.detail(id)!.urgencyHistory!.filter(x => x.kind === "day").map(x => ({ t: Date.parse(x.at), g: x.group }));
    const off = Date.parse(merchants.detail("M-H00001")!.devices[0]!.offlineSince!); // offline 2 days, still selling: L1 only from the day after it went offline
    expect(days("M-H00001").every(x => x.g === (x.t >= off + DAY ? "A" : "C"))).toBe(true);
    const sim = Date.parse(profile.get("M4B-000010")!.device.simExpiresAt!); // L2 only once the SIM is ≤ 7 days from expiry
    expect(days("M4B-000010").every(x => x.g === (Math.floor((sim - x.t) / DAY) <= 7 ? "A" : "C"))).toBe(true);
    const lc = profile.get("M-000009")!.lifecycle, at = (iso: string, d: number) => Date.parse(iso) + d * DAY; // L5 until mapped, nothing, then L6 from 3 days after
    expect(days("M-000009").map(x => x.g)).toEqual(days("M-000009").map(({ t }) =>
      t < at(lc.mappedAt!, 0) ? (t >= at(lc.purchasedAt, 2) ? "B" : "C") : t >= at(lc.mappedAt!, 3) ? "B" : "C"));
    db.close();
  });

  it("pin minh họa: cố định theo thiết bị, kết thúc ở mức pin hôm nay; pin cao dao động nhẹ, pin thấp tụt dần mấy ngày cuối; loa offline giữ số đo cuối", () => {
    const now = START, DAY = 86_400_000, series = (d: Parameters<typeof batteryAt>[0]) => Array.from({ length: 30 }, (_, k) => batteryAt(d, now - k * DAY, now)!);
    const ok = series({ id: "DEV-A", online: true, offlineSince: null, batteryPct: 80 });
    expect(ok[0]).toBe(80);
    expect(ok.every(x => x > 50 && Math.abs(x - 80) <= 4) && new Set(ok).size > 1).toBe(true);
    expect(series({ id: "DEV-A", online: true, offlineSince: null, batteryPct: 80 })).toEqual(ok);
    const silent = now - 2.5 * DAY, low = series({ id: "DEV-B", online: false, offlineSince: new Date(silent).toISOString(), batteryPct: 12 });
    expect(low.slice(0, 4)).toEqual([12, 12, 12, 12]); // offline 2,5 days: its last reading (and the same on the day before it went silent)
    expect(low[4]! > 12 && low.slice(4, 12).every((x, i, a) => !i || x >= a[i - 1]! - 4) && low.slice(12).every(x => x >= 71)).toBe(true); // ran down over 3–7 days from 75–94 %
    expect(batteryAt({ id: "DEV-C", online: true, offlineSince: null, batteryPct: null }, now - DAY, now)).toBeNull();
  });
});
