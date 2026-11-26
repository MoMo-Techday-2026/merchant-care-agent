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
    expect(dnc).toMatchObject({ doNotCall: true, reason: "Agent: khách bận" });
  });
  it("seq lệch (chưa ended) → 409 stale_seq; body sai → 400", async () => {
    const { app } = mk();
    await request(app).put("/internal/v1/calls/c1/turn").set(I).send({ ...turnBody, ended: false, expectedSeq: 3 }).expect(409, { error: "stale_seq" });
    await request(app).put("/internal/v1/calls/c1/turn").set(I).send({ nope: 1 }).expect(400);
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
});
