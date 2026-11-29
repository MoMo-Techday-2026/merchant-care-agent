import { describe, it, expect } from "vitest";
import request from "supertest";
import { createDataApp } from "./app.js";
import { openDb } from "./db.js";

const NOW = new Date("2026-11-27T05:00:00Z");
const mk = () => { const db = openDb(":memory:", () => NOW); return { db, app: createDataApp({ db, accessCode: "x", internalToken: "t" }) }; };
const I = { "x-internal-token": "t" };
const turnBody = { expectedSeq: 0, merchantId: "M-H00001", direction: "inbound", trigger: "inbound", reason: "r", startedAt: NOW.toISOString(), agentState: {}, lines: [{ role: "merchant", text: "đừng gọi nữa" }], actions: [], ended: true, patch: { doNotCall: { reason: "khách bận" } } };
const enrich = { issue: "none", actionTaken: "", selfResolved: false, needsHuman: true, summary: "Chị xin gặp người", sentiment: "neutral", satisfaction1to5: null, doNotCallRequested: false };

describe("internal API", () => {
  it("internal cần token", async () => { await request(mk().app).get("/internal/v1/agent-context/M-H00001").expect(401); });
  it("/internal không qua access code public", async () => { await request(mk().app).get("/api/v1/merchants").set(I).expect(401); });
  it("agent-context: profile + plan + rules; id lạ → 404", async () => {
    const { app } = mk();
    const b = (await request(app).get("/internal/v1/agent-context/M-H00001?direction=outbound").set(I).expect(200)).body;
    expect(b.profile.id).toBe("M-H00001"); expect(b.profile.transactions.length).toBeLessThanOrEqual(50); expect(b.profile.segment.group).toBe("B"); expect(b.plan.channel).toBe("ai_call"); expect(b.rules.amountHandoffThreshold).toBe(1_000_000);
    await request(app).get("/internal/v1/agent-context/constructor").set(I).expect(404);
  });
  it("turn commit: seq + DNC audit trong 1 tx; seq cũ → 409", async () => {
    const { app } = mk();
    expect((await request(app).put("/internal/v1/calls/c1/turn").set(I).send(turnBody).expect(200)).body.seq).toBe(1);
    await request(app).put("/internal/v1/calls/c1/turn").set(I).send(turnBody).expect(409);
    const dnc = (await request(app).get("/api/v1/dnc").set("x-access-code", "x")).body.items.find((x: { id: string }) => x.id === "M-H00001");
    expect(dnc).toMatchObject({ doNotCall: true, reason: "Cuộc gọi AI: khách bận" });
  });
  it("seq lệch (chưa ended) → 409 stale_seq; body sai → 400", async () => {
    const { app } = mk();
    await request(app).put("/internal/v1/calls/c1/turn").set(I).send({ ...turnBody, ended: false, expectedSeq: 3 }).expect(409, { error: "stale_seq" });
    await request(app).put("/internal/v1/calls/c1/turn").set(I).send({ nope: 1 }).expect(400);
  });
  it("F6 writes: zod chặn write sai; gia hạn SIM cho merchant không có SIM → 409, cả lượt không ghi", async () => {
    const { app, db } = mk();
    const body = (writes: unknown[], merchantId = "M-H00001") => ({ ...turnBody, merchantId, ended: false, patch: { writes } });
    await request(app).put("/internal/v1/calls/c1/turn").set(I).send(body([{ kind: "sim_renewal", action: 0, months: 0, price: 50000 }])).expect(400);
    await request(app).put("/internal/v1/calls/c1/turn").set(I).send(body([{ kind: "ticket", action: 0, to: "X", reason: "abc", summary: "s" }])).expect(400);
    await request(app).put("/internal/v1/calls/c2/turn").set(I).send(body([{ kind: "sim_renewal", action: 0, months: 12, price: 50000 }], "M-H00002")).expect(409, { error: "no_sim" }); // hero 2: Wi-Fi only
    expect(db.repos.calls.get("c2")).toBeUndefined();
  });
  it("F6 fix: hạn SIM tính trong tx từ giá trị đang lưu (2 cuộc gọi → cộng 2 lần); gia hạn lần 2 trong cùng cuộc gọi → 409; ticket trùng đang mở → liên kết", async () => {
    const { app, db } = mk();
    const renew = { tool: "renew_sim", input: { months: 12, consentConfirmed: true }, result: JSON.stringify({ renewed: true, months: 12 }) };
    const ticket = { tool: "create_ticket", input: {}, result: JSON.stringify({ created: true, team: "TELESALE" }) };
    const send = (callId: string, seq: number, actions: object[], writes: object[]) => request(app).put(`/internal/v1/calls/${callId}/turn`).set(I)
      .send({ ...turnBody, expectedSeq: seq, ended: false, lines: [], actions, patch: { writes } });
    const exp = () => db.repos.profile.get("M-H00001")!.device.simExpiresAt!;
    const start = exp(), plus = (iso: string, m: number) => { const d = new Date(iso); d.setUTCMonth(d.getUTCMonth() + m); return d.toISOString(); };
    const w = { kind: "sim_renewal", action: 0, months: 12, price: 50000 }, t = { kind: "ticket", action: 1, to: "TELESALE", reason: "Nâng cấp hộ kinh doanh", summary: "s" };
    const end = (id: string, open = 0) => db.raw.prepare("UPDATE calls SET ended = ? WHERE id = ?").run(open ? 0 : 1, id); // QC R-04: one live call per merchant
    await send("a", 0, [renew, ticket], [w, t]).expect(200); end("a");
    await send("b", 0, [renew, ticket], [w, t]).expect(200); end("b");
    expect(exp()).toBe(plus(plus(start, 12), 12));
    const res = (id: string) => db.repos.calls.get(id)!.actions.map(a => JSON.parse(a.result as string));
    expect(res("a")[0]).toMatchObject({ renewed: true, expiresAt: plus(start, 12) });
    const tickets = db.repos.handoffs.forMerchant("M-H00001").filter(h => h.reason === "Nâng cấp hộ kinh doanh");
    expect(tickets).toHaveLength(1);
    expect(res("b")[1]).toEqual({ created: true, team: "TELESALE", ticketId: tickets[0]!.id, existing: true });
    expect(tickets[0]!.summary).toBe("s | Cuộc gọi 12:00 27/11: s"); // the linked call's details are kept
    db.repos.handoffs.take(tickets[0]!.id, "lan"); // taken still links and appends
    await send("c", 0, [ticket], [{ ...t, action: 0, summary: "Hồ sơ: CCCD chủ hộ" }]).expect(200); end("c");
    expect(db.repos.handoffs.get(tickets[0]!.id)!.summary).toBe("s | Cuộc gọi 12:00 27/11: s | Cuộc gọi 12:00 27/11: Hồ sơ: CCCD chủ hộ");
    expect(db.repos.handoffs.forMerchant("M-H00001").filter(h => h.reason === "Nâng cấp hộ kinh doanh")).toHaveLength(1);
    end("a", 1); // back on call a
    await send("a", 1, [renew], [w]).expect(409, { error: "already_renewed" });
    expect(exp()).toBe(plus(plus(start, 12), 12));
  });
  it("DNC đã bật sẵn (race) → không audit lần 2", async () => {
    const { app, db } = mk();
    db.raw.exec(`INSERT INTO merchant_flags(merchant_id, flag, set_at) VALUES('M-H00001', 'do_not_call', '${NOW.toISOString()}')`); // set by Ops between the agent's read and its commit
    await request(app).put("/internal/v1/calls/c1/turn").set(I).send(turnBody).expect(200);
    expect(db.repos.audit.list("merchant", "M-H00001")).toHaveLength(0);
  });
  it("GET /internal/calls/:id: dòng + action + agentState của ai-service; call lạ → 404", async () => {
    const { app } = mk();
    await request(app).put("/internal/v1/calls/c9/turn").set(I).send({ ...turnBody, patch: {}, agentState: { k: 1 }, actions: [{ tool: "verify_caller", input: { last4: "1037" }, result: { ok: true } }] }).expect(200);
    expect((await request(app).get("/internal/v1/calls/c9").set(I).expect(200)).body).toMatchObject({ merchantId: "M-H00001", seq: 1, ended: true, agentState: { k: 1 }, transcript: [{ role: "merchant" }], actions: [{ tool: "verify_caller", result: { ok: true } }] });
    await request(app).get("/internal/v1/calls/nope").set(I).expect(404);
  });
  it("finish idempotent: handoff đúng 1 dòng", async () => {
    const { app, db } = mk();
    await request(app).put("/internal/v1/calls/c1/turn").set(I).send({ ...turnBody, merchantId: "M-H00002", patch: {} }).expect(200);
    const f = { enrich, enrichFailed: false, handoff: { to: "CS", reason: "xin gặp người" } };
    const a = (await request(app).post("/internal/v1/calls/c1/finish").set(I).send(f).expect(200)).body;
    const b = (await request(app).post("/internal/v1/calls/c1/finish").set(I).send(f).expect(200)).body;
    expect(b).toEqual(a);
    expect(db.repos.handoffs.list(false).filter(h => h.callId === "c1")).toHaveLength(1);
    await request(app).post("/internal/v1/calls/nope/finish").set(I).send(f).expect(404);
  });
  it("finish: các trường chấm điểm §13 của Enrich (A6) tới được write-back", async () => {
    const { app, db } = mk();
    await request(app).put("/internal/v1/calls/c2/turn").set(I).send({ ...turnBody, merchantId: "M4B-000004", patch: {} }).expect(200);
    const scoring = { listener: "family", stepsDone: 3, stepsTotal: 4, helpPhrase: "cannot", issueDescription: "vague" };
    await request(app).post("/internal/v1/calls/c2/finish").set(I).send({ enrich: { ...enrich, issue: "soundbox", ...scoring }, enrichFailed: false }).expect(200);
    expect(db.repos.profile.get("M4B-000004")!.master!.stores[0]!.data).toMatchObject({ callReceiver: "Người nhà", stepsCompleted: "3 / 4", helpPhrase: "Không biết làm, để con làm", issueDescription: "Mô tả chung: “nó dở”" });
    await request(app).post("/internal/v1/calls/c2/finish").set(I).send({ enrich: { ...enrich, stepsDone: -1 }, enrichFailed: false }).expect(400);
  });
  it("voice guideline v2 §9: câu trả lời tín hiệu đã hỏi tới master_data (nhãn chấm lại), đổi giọng lưu trong quality của cuộc gọi", async () => {
    const { app, db } = mk();
    await request(app).put("/internal/v1/calls/c3/turn").set(I).send({ ...turnBody, merchantId: "M4B-000004", patch: {} }).expect(200);
    const before = db.repos.profile.get("M4B-000004")!;
    const quality = { outcome: "resolved", handling: 4, communication: 4, rating: 4, sentimentStart: "neutral", topic: "check_in", insight: "Chủ quán nhờ người nhà thao tác.",
      voiceShift: { from: "B nghiêng C", to: "làm thay", reason: "Merchant nói không biết làm" } };
    const answers = { mapping: "fo", operator: "family", simRenewal: "helped", moneySelf: ["withdraw"], hkdLink: "helped" };
    await request(app).post("/internal/v1/calls/c3/finish").set(I).send({ enrich: { ...enrich, needsHuman: false, answers, quality }, enrichFailed: false }).expect(200);
    const after = db.repos.profile.get("M4B-000004")!;
    expect(after.master!.stores[0]!.data).toMatchObject({ mappedBy: "FO map hộ", operator: "Người nhà", simRenewal: "Được gia hạn hộ", businessLink: "Được làm hộ" });
    expect(after.segment!.M).toBeLessThan(before.segment!.M);
    expect(JSON.parse((db.raw.prepare("SELECT quality FROM calls WHERE id = 'c3'").get() as { quality: string }).quality).voiceShift).toEqual(quality.voiceShift);
    await request(app).post("/internal/v1/calls/c3/finish").set(I).send({ enrich: { ...enrich, answers: { mapping: "robot" } }, enrichFailed: false }).expect(400);
  });
  it("ticket TELESALE nâng cấp hộ kinh doanh: SLA 7 ngày (hứa 3–7 ngày); TELESALE khác vẫn 4 giờ", async () => {
    const { app, db } = mk();
    const ticket = (action: number, reason: string) => ({ kind: "ticket", action, to: "TELESALE", reason, summary: "Chị nhờ làm hồ sơ" });
    await request(app).put("/internal/v1/calls/c3/turn").set(I).send({ ...turnBody, merchantId: "M-H00002", ended: false,
      actions: [{ tool: "create_ticket", input: {}, result: "{}" }, { tool: "create_ticket", input: {}, result: "{}" }],
      patch: { writes: [ticket(0, "Nâng cấp hộ kinh doanh"), ticket(1, "Yêu cầu khác")] } }).expect(200);
    const due = Object.fromEntries(db.repos.handoffs.list(false, "TELESALE").filter(h => h.callId === "c3").map(h => [h.reason, h.slaDueAt]));
    expect(due).toEqual({ "Nâng cấp hộ kinh doanh": new Date(NOW.getTime() + 7 * 86_400_000).toISOString(), "Yêu cầu khác": new Date(NOW.getTime() + 4 * 3_600_000).toISOString() });
  });
  it("flow contract: POST /handoffs urgent + dossier → SLA rút ngắn, lên đầu hàng đợi; ticket trong lượt gọi mang dossier; body sai → 400", async () => {
    const { app } = mk();
    const dossier = { issue: "Merchant báo mất 2.000.000đ sau khi quét QR lạ", tried: ["Xác minh giao dịch", "Hướng dẫn khoá ví"], whyFailed: "Cần Risk tra soát", nextStep: "Gọi lại trong 15 phút, tra soát giao dịch" };
    const normal = (await request(app).post("/internal/v1/handoffs").set(I).send({ merchantId: "M-H00002", to: "RISK", reason: "Hỏi thủ tục", summary: "s" }).expect(201)).body;
    const urgent = (await request(app).post("/internal/v1/handoffs").set(I).send({ merchantId: "M-H00001", to: "CS", reason: "Mất tiền", summary: "s", priority: "urgent", dossier }).expect(201)).body;
    expect(urgent).toMatchObject({ priority: "urgent", dossier: { ...dossier, merchantId: "M-H00001", label: "B", callId: null } });
    expect(urgent.dossier.storeName).toBeTruthy();
    expect(new Date(urgent.slaDueAt).getTime() - NOW.getTime()).toBe(15 * 60000); // CS is 120 min; urgent caps it
    expect(normal).toMatchObject({ priority: "normal", dossier: null });
    const q = (await request(app).get("/api/v1/handoffs").set("x-access-code", "x")).body.items as { id: number }[];
    expect(q[0]!.id).toBe(urgent.id);
    await request(app).post("/internal/v1/handoffs").set(I).send({ merchantId: "M-H00001", to: "CS", reason: "Mất tiền", summary: "s", dossier: { ...dossier, tried: "x" } }).expect(400);
    await request(app).post("/internal/v1/handoffs").set(I).send({ merchantId: "M-NOPE", to: "CS", reason: "abc", summary: "s" }).expect(404);
    await request(app).post("/internal/v1/handoffs").set(I).send({ merchantId: "M-H00001", callId: "nope", to: "CS", reason: "abc", summary: "s" }).expect(400);
    const turn = { ...turnBody, ended: false, actions: [{ tool: "create_ticket", input: {}, result: {} }], patch: { writes: [{ kind: "ticket", action: 0, to: "FO", reason: "Loa hỏng phần cứng", summary: "s", dossier }] } };
    await request(app).put("/internal/v1/calls/c9/turn").set(I).send(turn).expect(200);
    const fo = (await request(app).get("/api/v1/handoffs?team=FO").set("x-access-code", "x")).body.items[0];
    expect(fo).toMatchObject({ priority: "normal", dossier: { issue: dossier.issue, callId: "c9" } });
  });
});
