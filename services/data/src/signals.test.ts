import { afterEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { demoNow, JOURNEY_SIGNALS, AGENT_SIGNALS, type Signal } from "@mca/shared";
import { createDataApp } from "./app.js";
import { openDb } from "./db.js";
import { dispatchSignal, SIGNAL_COUNTS } from "./signals.js";

afterEach(() => { vi.unstubAllEnvs(); });

describe("cổng tín hiệu của dịch vụ dữ liệu (dispatchSignal)", () => {
  it("đường luật chạy đúng mã luật có sẵn và không bao giờ gọi AI: 0 lần gọi cho cả 12 tín hiệu hành trình", () => {
    const ai = vi.fn(() => "agent");
    for (const type of JOURNEY_SIGNALS) expect(dispatchSignal({ type, merchantId: "M-000002" }, { rule: () => "rule", agent: ai }), type).toBe("rule");
    expect(ai).not.toHaveBeenCalled();
  });
  it("đường agent chuyển tiếp tới AI, không chạy mã luật; thiếu bộ xử lý của đúng đường thì báo lỗi", () => {
    const rule = vi.fn(() => "rule"), ai = vi.fn(() => "agent");
    const signals: Signal[] = [{ type: "merchant_registered", merchantId: "M-1" }, { type: "incident_created", incidentId: "INC-1" },
      { type: "call_regrouped", callId: "c", regroup: {} as never }, { type: "threshold_proposal", input: {} as never },
      { type: "urgency_changed", ref: { cause: "rescore", rescoreId: 1 }, change: {} as never }];
    expect(signals.map(s => s.type)).toEqual([...AGENT_SIGNALS]);
    for (const s of signals) expect(dispatchSignal(s, { rule, agent: ai })).toBe("agent");
    expect([rule.mock.calls.length, ai.mock.calls.length]).toEqual([0, 5]);
    expect(() => dispatchSignal({ type: "sim_expiring", merchantId: "M-1" }, { agent: ai })).toThrow("no_rule_handler:sim_expiring");
    expect(() => dispatchSignal({ type: "merchant_registered", merchantId: "M-1" }, { rule })).toThrow("no_agent_handler:merchant_registered");
  });
  it("các điểm vào thật (nhịp Hub, lưu lượng nền, lịch Ops, duyệt sự cố) đi qua cổng trên đường luật và không gọi AI lần nào", async () => {
    vi.stubEnv("SIM_TRAFFIC", "on");
    let t = demoNow().getTime();
    const db = openDb(":memory:", () => new Date(t));
    const orchestrate = vi.fn(async () => ({ status: "fallback" as const, reason: "error" as const })), agent = vi.fn(async () => ({ status: "fallback" }));
    const app = request(createDataApp({ db, accessCode: "x", internalToken: "t", orchestrate, threshold: { trigger: true, agent } }));
    const H = { "x-access-code": "x" }, I = { "x-internal-token": "t" }, before = { ...SIGNAL_COUNTS };
    for (let i = 0; i < 4; i++) {
      await app.post("/internal/v1/traffic/claim").set(I).send({ hold: false }).expect(200);
      db.raw.exec("UPDATE calls SET ended = 1"); db.raw.exec("DELETE FROM meta WHERE k IN ('trafficAt', 'trafficCall')"); t += 3 * 60_000;
    }
    await app.post("/api/v1/schedules").set(H).send({ merchantIds: ["M-000007"], by: "Lan Ops" }).expect(200);
    await app.post("/internal/v1/schedules/claim").set(I).send({}).expect(200);
    await app.get("/api/v1/schedules").set(H).expect(200);
    const inc = db.repos.incidents.get("INC-2026-1125-04")!;
    await app.post(`/api/v1/incidents/${inc.id}/approve`).set(H).send({ action: "approve", expectedVersion: inc.version, by: "PIC B" }).expect(200);
    expect(SIGNAL_COUNTS.rule - before.rule).toBeGreaterThan(5);
    // the other entry points, one by one: the portal's "MoMo gọi ra", the follow-up check of a guidance notice, the merchant's "Gọi cho tôi"
    let c = SIGNAL_COUNTS.rule;
    expect((await app.post("/internal/v1/calls/manual-1/start").set(I).send({ merchantId: "M-000004" }).expect(200)).body).toMatchObject({ direction: "outbound" });
    expect(SIGNAL_COUNTS.rule - c).toBe(1);
    c = SIGNAL_COUNTS.rule; // "Gọi trực tiếp" with a care reason picked (sim_expiring / checkin): the same gateway
    await app.post("/internal/v1/calls/manual-2/start").set(I).send({ merchantId: "M-000008", scenario: "checkin" }).expect(200);
    expect(SIGNAL_COUNTS.rule - c).toBe(1);
    c = SIGNAL_COUNTS.rule;
    db.raw.prepare(`INSERT INTO touchpoints(merchant_id, at, channel, "trigger", proactive, counts_toward_cap, outcome, summary, follow_up) VALUES('M-000002', ?, 'in_app', 'sim_expiring', 1, 0, 'sent', 'Nhắc gia hạn', 1)`)
      .run(new Date(t - 2 * 86_400_000).toISOString());
    await app.get("/api/v1/schedules").set(H).expect(200);
    expect(SIGNAL_COUNTS.rule - c).toBeGreaterThanOrEqual(1);
    c = SIGNAL_COUNTS.rule;
    const notice = Number(db.raw.prepare(`INSERT INTO touchpoints(merchant_id, at, channel, "trigger", proactive, counts_toward_cap, outcome, summary) VALUES('M-000003', ?, 'in_app', 'txn_drop', 1, 0, 'sent', 'Hỏi thăm')`)
      .run(new Date(t).toISOString()).lastInsertRowid);
    expect(db.repos.noti.respond(notice, "yes")).toMatchObject({ outcome: "call_booked" });
    expect(SIGNAL_COUNTS.rule - c).toBe(1);
    expect(SIGNAL_COUNTS.agent - before.agent).toBe(0);
    expect([orchestrate.mock.calls.length, agent.mock.calls.length]).toEqual([0, 0]); // the rule path never wakes the AI service
    // the agent path: a registration is forwarded once
    await app.post("/api/v1/merchants").set(H).send({ storeName: "Quán Chè Bà Tư", industry: "Ăn uống", businessType: "Hộ kinh doanh", ownerName: "Lê Thị Tư", phone: "0977000111", province: "Hà Nội",
      district: "Quận Đống Đa", ward: "", street: "", houseNumber: "", addressType: "Địa chỉ cố định", operator: "Chủ cửa hàng", purchaseChannel: "Qua Sale", acceptedTerms: true }).expect(201);
    await vi.waitFor(() => expect(orchestrate).toHaveBeenCalledTimes(1));
    expect(SIGNAL_COUNTS.agent - before.agent).toBe(1);
    db.close();
  });
});
