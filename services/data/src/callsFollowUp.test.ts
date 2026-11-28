import { describe, it, expect } from "vitest";
import { CONFIG, demoNow, FOLLOW_UP_TRIGGERS } from "@mca/shared";
import { openDb } from "./db.js";
import { SPEAKER_DOWN_REASON, UNRESOLVED_REASON, type TurnInput } from "./repos/calls.js";
import { FOLLOW_UP_ACTOR } from "./repos/schedules.js";

// Review 28/11 afternoon: C1 (no second ticket when the call linked to an open one), I1 (upgrade to urgent → urgent deadline),
// I3 (no unattended reminder call for seeded merchants), I5 (a fix by the bot / FO is not the merchant's self-serve).
const MIN = 60_000;
const mk = () => {
  const clock = { t: demoNow().getTime() };
  const db = openDb(":memory:", () => new Date(clock.t));
  db.raw.exec("DELETE FROM schedules");
  return { db, clock, iso: () => new Date(clock.t).toISOString() };
};
type Db = ReturnType<typeof openDb>;
const inbound = (db: Db, id: string, merchantId: string, o: Partial<TurnInput>) => db.repos.calls.commitTurn(id, { expectedSeq: 0, merchantId, direction: "inbound", trigger: "inbound", reason: "Merchant gọi tổng đài",
  startedAt: new Date(db.now()).toISOString(), agentState: {}, lines: [{ role: "agent", text: "Dạ em chào chị" }, { role: "merchant", text: "Tôi muốn khiếu nại" }], actions: [], ended: true, patch: {}, ...o });
const ticketTurn = (to: "CS" | "CS_PAYMENT", reason: string, priority?: "urgent") => ({
  actions: [{ tool: "create_ticket", input: { to }, result: JSON.stringify({ ok: true }) }],
  patch: { writes: [{ kind: "ticket" as const, action: 0, to, reason, summary: "Merchant cần người gọi lại", ...(priority && { priority }) }] } });
const needsHuman = { issue: "complaint" as const, actionTaken: "Ghi nhận khiếu nại", selfResolved: false, needsHuman: true, summary: "Merchant cần người hỗ trợ", sentiment: "negative" as const, satisfaction1to5: 2, doNotCallRequested: false };
const handoffs = (db: Db, id: string) => db.raw.prepare("SELECT id, call_id AS callId, reason, priority, sla_due_at AS due FROM handoffs WHERE merchant_id = ? ORDER BY id").all(id).map(r => ({ ...r })) as { id: number; callId: string | null; reason: string; priority: string; due: string }[];
const notify = (db: Db, id: string, trigger: string, at: string) => Number(db.raw.prepare(`INSERT INTO touchpoints(merchant_id, at, channel, "trigger", proactive, outcome, summary, follow_up) VALUES(?,?, 'in_app', ?, 1, 'sent', 'Hướng dẫn', 1)`).run(id, at, trigger).lastInsertRowid);
const outcomeOf = (db: Db, id: number) => (db.raw.prepare("SELECT outcome FROM touchpoints WHERE id = ?").get(id) as { outcome: string }).outcome;

describe("calls: tickets linked across calls", () => {
  it("C1: second call links to the open ticket, Enrich needsHuman → no 'AI chưa xử lý' ticket on top", () => {
    const { db } = mk(), m = "M4B-000003", before = handoffs(db, m).length;
    inbound(db, "c1", m, ticketTurn("CS", "Khiếu nại dịch vụ"));
    db.repos.calls.finish("c1", { enrich: needsHuman, enrichFailed: false });
    inbound(db, "c2", m, ticketTurn("CS", "Khiếu nại dịch vụ")); // same team + reason: links to c1's open ticket, no row with call c2
    db.repos.calls.finish("c2", { enrich: needsHuman, enrichFailed: false });
    const hs = handoffs(db, m).slice(before);
    expect(hs).toMatchObject([{ callId: "c1", reason: "Khiếu nại dịch vụ" }]);
    expect(hs.some(h => h.reason === UNRESOLVED_REASON)).toBe(false);
    expect(db.repos.calls.get("c2")!.actions[0]!.result).toContain('"ticketId"');
  });
  it("I1: an open normal ticket upgraded to urgent by a later call gets the urgent deadline", () => {
    const { db, clock } = mk(), m = "M4B-000003", rules = db.repos.settings.get();
    inbound(db, "c1", m, ticketTurn("CS_PAYMENT", "Tiền chưa về ví"));
    const [first] = handoffs(db, m).filter(h => h.callId === "c1");
    clock.t += MIN;
    inbound(db, "c2", m, ticketTurn("CS_PAYMENT", "Tiền chưa về ví", "urgent"));
    const urgentDue = new Date(clock.t + rules.urgentSlaMinutes * MIN).toISOString();
    expect(first!.due > urgentDue).toBe(true); // the team SLA is longer than the urgent one
    expect(handoffs(db, m).find(h => h.id === first!.id)).toMatchObject({ priority: "urgent", due: urgentDue });
    clock.t += MIN; // a later normal link keeps the urgent deadline
    inbound(db, "c3", m, ticketTurn("CS_PAYMENT", "Tiền chưa về ví"));
    expect(handoffs(db, m).find(h => h.id === first!.id)).toMatchObject({ priority: "urgent", due: urgentDue });
  });
});

describe("calls left open without a ticket (owner 29/11)", () => {
  const base = { actionTaken: "", selfResolved: false, needsHuman: false, summary: "Merchant báo loa không kêu, 50 nghìn chưa về", sentiment: "negative" as const, satisfaction1to5: 2, doNotCallRequested: false };
  const teams = (db: Db, m: string, callId: string) => db.raw.prepare("SELECT to_team AS team, reason, dossier FROM handoffs WHERE merchant_id = ? AND call_id = ? ORDER BY id").all(m, callId)
    .map(r => ({ team: r.team, reason: r.reason, dossier: JSON.parse(String(r.dossier)) })) as { team: string; reason: string; dossier: { issue: string; nextStep: string; whyFailed: string } }[];
  it("Tạp Hóa Minh Anh: loa không kêu chưa sửa được + tiền chưa về, chưa có ticket → Sale/FO kèm hồ sơ và CS thanh toán", () => {
    const { db } = mk(), m = "M-H00002";
    inbound(db, "c1", m, {});
    const f = db.repos.calls.finish("c1", { enrich: { ...base, issue: "payment_status", deviceConfirmation: "not_working" }, enrichFailed: false })!;
    expect(f).toBeDefined();
    const hs = teams(db, m, "c1");
    expect(hs.map(h => [h.team, h.reason])).toEqual([["CS_PAYMENT", UNRESOLVED_REASON], ["FO", SPEAKER_DOWN_REASON]]);
    expect(hs[1]!.dossier).toMatchObject({ issue: `${SPEAKER_DOWN_REASON}: ${base.summary}`, nextStep: "Ghé quán kiểm tra và xử lý tại chỗ", whyFailed: "AI chưa khắc phục được loa qua điện thoại" });
    expect(hs[0]!.dossier.whyFailed).toBe("Câu hỏi về tiền chưa được giải quyết xong trong cuộc gọi");
    expect((db.raw.prepare("SELECT outcome FROM touchpoints WHERE call_id = 'c1'").get() as { outcome: string }).outcome).toBe("escalated");
  });
  it("không nghe âm thanh thử → Sale/FO; KHÔNG có bậc Telesale; vấn đề loa cần người → một ticket Sale/FO, không trùng", () => {
    const { db } = mk(), m = "M4B-000018";
    inbound(db, "c1", m, {});
    db.repos.calls.finish("c1", { enrich: { ...base, issue: "soundbox", deviceConfirmation: "test_sound_not_heard" }, enrichFailed: false });
    expect(teams(db, m, "c1").map(h => h.team)).toEqual(["FO"]);
    inbound(db, "c2", m, {});
    db.repos.calls.finish("c2", { enrich: { ...base, issue: "soundbox", needsHuman: true, deviceConfirmation: "not_working" }, enrichFailed: false });
    expect(teams(db, m, "c2").map(h => [h.team, h.reason])).toEqual([["FO", UNRESOLVED_REASON]]);
    expect(db.raw.prepare("SELECT count(*) AS n FROM handoffs WHERE merchant_id = ? AND to_team = 'TELESALE'").get(m)).toEqual({ n: 0 });
  });
  it("không mở ticket khi: bot đã sửa xong, tiền đã rõ, cuộc gọi đã có ticket, hay cuộc gọi nền mô phỏng", () => {
    const { db } = mk(), m = "M4B-000018";
    inbound(db, "c1", m, {});
    db.repos.calls.finish("c1", { enrich: { ...base, issue: "soundbox", selfResolved: true, deviceConfirmation: "test_sound_heard" }, enrichFailed: false });
    inbound(db, "c2", m, {});
    db.repos.calls.finish("c2", { enrich: { ...base, issue: "payment_status", selfResolved: true }, enrichFailed: false });
    inbound(db, "c3", m, ticketTurn("CS_PAYMENT", "Tiền chưa về ví"));
    db.repos.calls.finish("c3", { enrich: { ...base, issue: "payment_status", deviceConfirmation: "not_working" }, enrichFailed: false });
    inbound(db, "c4", m, { agentState: { guards: { noCharge: true } } });
    db.repos.calls.finish("c4", { enrich: { ...base, issue: "payment_status", deviceConfirmation: "not_working" }, enrichFailed: false });
    expect([teams(db, m, "c1"), teams(db, m, "c2"), teams(db, m, "c3").map(h => h.reason), teams(db, m, "c4")]).toEqual([[], [], ["Tiền chưa về ví"], []]);
  });
});

describe("review 29/11: ticket chỉ khi cuộc gọi thật sự chưa xong (kết quả chất lượng của Enrich)", () => {
  // the Enrich shape a real "tiền về chưa" call returns (quality.test.ts): the merchant did not self-serve, the AI looked up and answered
  const paid = { issue: "payment_status" as const, actionTaken: "Tra giao dịch", selfResolved: false, selfServiceOutcome: "not_attempted" as const, needsHuman: false, summary: "Tiền đã về", sentiment: "positive" as const, satisfaction1to5: 5, doNotCallRequested: false,
    quality: { outcome: "resolved" as const, handling: 5, communication: 4, rating: 5, sentimentStart: "neutral" as const, topic: "payment_missing" as const, insight: "Chị hỏi tiền về chưa, AI tra thấy đã về" } };
  const open = (q: typeof paid.quality, o: Partial<typeof paid> = {}) => ({ ...paid, ...o, quality: { ...q, outcome: "unresolved" as const } });
  const tickets = (db: Db, m: string, callId: string) => db.raw.prepare("SELECT to_team AS team, reason FROM handoffs WHERE merchant_id = ? AND call_id = ? ORDER BY id").all(m, callId).map(r => [r.team, r.reason]);
  const reset = { actions: [{ tool: "get_device_status", input: {}, result: JSON.stringify({ ok: true, soundboxOnline: false }) }, { tool: "remote_reset_device", input: { consentConfirmed: true }, result: JSON.stringify({ ok: true, soundboxOnline: true }) }] };
  const sound = { actions: [{ tool: "play_test_sound", input: {}, result: JSON.stringify({ delivered: true, note: "Loa vừa đọc câu thử" }) }] };
  it("AI trả lời xong 'tiền về chưa' → không ticket CS thanh toán; không thấy giao dịch → có ticket", () => {
    const { db } = mk(), m = "M-H00002";
    inbound(db, "p1", m, {}); db.repos.calls.finish("p1", { enrich: paid, enrichFailed: false });
    inbound(db, "p2", m, {}); db.repos.calls.finish("p2", { enrich: open(paid.quality, { summary: "Khách chuyển 50 nghìn, AI không thấy giao dịch" }), enrichFailed: false });
    expect([tickets(db, m, "p1"), tickets(db, m, "p2")]).toEqual([[], [["CS_PAYMENT", UNRESOLVED_REASON]]]);
    expect((db.raw.prepare("SELECT outcome FROM touchpoints WHERE call_id = 'p1'").get() as { outcome: string }).outcome).toBe("completed");
  });
  it("loa không kêu: AI reset / phát âm thanh thử thành công → không ticket Sale/FO; không sửa được → có ticket", () => {
    const { db } = mk(), m = "M4B-000018";
    const loa = (o: object) => open(paid.quality, { issue: "soundbox" as never, summary: "Merchant báo loa không kêu", deviceConfirmation: "not_working", ...o } as never);
    inbound(db, "s1", m, reset); db.repos.calls.finish("s1", { enrich: loa({}), enrichFailed: false });
    inbound(db, "s2", m, sound); db.repos.calls.finish("s2", { enrich: loa({}), enrichFailed: false });
    inbound(db, "s3", m, {}); db.repos.calls.finish("s3", { enrich: loa({}), enrichFailed: false });
    inbound(db, "s4", "M4B-000016", sound); db.repos.calls.finish("s4", { enrich: loa({ deviceConfirmation: "test_sound_not_heard" }), enrichFailed: false }); // played, merchant heard nothing
    expect([tickets(db, m, "s1"), tickets(db, m, "s2"), tickets(db, m, "s3").map(t => t[0]), tickets(db, "M4B-000016", "s4").map(t => t[0])]).toEqual([[], [], ["FO"], ["FO"]]);
  });
});

describe("A loop: who gets a reminder, who gets the credit", () => {
  const wait = (db: Db, clock: { t: number }) => { clock.t += (db.repos.settings.get().inAppFollowupMinutes + 1) * MIN; };
  it("I3: a seeded merchant that did not act → not_done_no_call, no reminder call; a registered one still gets it", () => {
    const { db, clock, iso } = mk(), seeded = "M4B-000018", registered = "M4B-000015";
    expect(FOLLOW_UP_TRIGGERS).toContain("first_txn_check");
    db.raw.prepare("UPDATE merchants SET first_txn_at = NULL WHERE id IN (?, ?)").run(seeded, registered); // first_txn_check stays open: no simulated fix exists for it
    db.repos.audit.add({ actor: "M4B", entity: "merchant", entityId: registered, action: "merchant_created", reason: "test" });
    const a = notify(db, seeded, "first_txn_check", iso()), b = notify(db, registered, "first_txn_check", iso());
    wait(db, clock);
    expect(db.repos.schedules.followUp()).toBe(2);
    expect([outcomeOf(db, a), outcomeOf(db, b)]).toEqual(["not_done_no_call", "not_done"]);
    expect(db.repos.schedules.list().filter(s => s.createdBy === FOLLOW_UP_ACTOR).map(s => s.merchantId)).toEqual([registered]);
  });
  it("I5: the bot reset the speaker after the notification → done_by_agent, no K8, master untouched; the merchant's own fix still counts", () => {
    const { db, clock, iso } = mk(), m = "M4B-000016";
    db.repos.audit.add({ actor: "M4B", entity: "merchant", entityId: m, action: "merchant_created", reason: "test" }); // no simulated follow-through
    db.raw.prepare("UPDATE devices SET online = 0, offline_since = ? WHERE merchant_id = ?").run(iso(), m);
    const master = JSON.stringify(db.repos.profile.get(m)!.master), t = notify(db, m, "soundbox_offline_while_selling", iso());
    clock.t += MIN;
    inbound(db, "c1", m, { patch: { deviceReset: true } });
    wait(db, clock);
    expect(db.repos.schedules.followUp()).toBe(1);
    expect(outcomeOf(db, t)).toBe("done_by_agent");
    expect(JSON.stringify(db.repos.profile.get(m)!.master)).toBe(master);
    expect(db.repos.audit.list("merchant", m).some(r => r.kind === "insight_written")).toBe(false);
    // the merchant plugs it back in themselves (no agent action after the notification): credited as before
    db.raw.prepare("UPDATE devices SET online = 0, offline_since = ? WHERE merchant_id = ?").run(iso(), m);
    const t2 = notify(db, m, "soundbox_offline_while_selling", iso());
    db.raw.prepare("UPDATE devices SET online = 1, offline_since = NULL WHERE merchant_id = ?").run(m);
    wait(db, clock);
    expect(db.repos.schedules.followUp()).toBe(1);
    expect(outcomeOf(db, t2)).toBe("self_done");
    expect(db.repos.audit.list("merchant", m)[0]).toMatchObject({ kind: "insight_written" });
    expect(CONFIG.inAppFollowupMinutes).toBeGreaterThan(0);
  });
});
