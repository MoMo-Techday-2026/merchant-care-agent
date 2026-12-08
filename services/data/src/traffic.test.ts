import { afterEach, describe, it, expect, vi } from "vitest";
import request from "supertest";
import { createApp } from "@mca/http";
import { demoNow, planTouch } from "@mca/shared";
import { registerPublic } from "./routes/public.js";
import { openDb } from "./db.js";
import { HERO_IDS } from "../seed/heroes.js";

// Live board (GET /calls/active) + background traffic claim. 12:00 VN: inside the call window.
const START = demoNow().getTime();
const mk = () => {
  const clock = { t: START };
  const db = openDb(":memory:", () => new Date(clock.t));
  db.raw.exec("DELETE FROM schedules");
  return { clock, db, app: createApp({ accessCode: "c", dailyCap: 1000, perMinute: 1000, mount: "/api/v1", routes: r => registerPublic(r, db) }) };
};
const H = { "x-access-code": "c" };
const heroIds = HERO_IDS; // heroes + SIM-story + threshold-story merchants
afterEach(() => { vi.unstubAllEnvs(); });

describe("live board", () => {
  it("/calls/active: cần mã; chỉ cuộc gọi đang mở trong giới hạn thời gian; state theo lượt mới nhất", async () => {
    const { clock, db, app } = mk(), { calls, profile } = db.repos;
    await request(app).get("/api/v1/calls/active").expect(401);
    const live = async () => (await request(app).get("/api/v1/calls/active").set(H).expect(200)).body.items;
    expect(await live()).toEqual([]);
    const id = crypto.randomUUID(), done = crypto.randomUUID(), stale = crypto.randomUUID();
    clock.t = START - 6 * 60_000; db.tx(() => calls.insertInbound(stale, profile.get("M-000004")!)); // older than maxCallMinutes (5): an abandoned tab
    clock.t = START; db.tx(() => { calls.insertInbound(id, profile.get("M-000002")!); calls.insertInbound(done, profile.get("M-000003")!); });
    calls.closeIncomplete(done, "Đã kết thúc");
    expect(await live()).toEqual([{ id, merchantId: "M-000002", storeName: expect.any(String), group: expect.stringMatching(/^[ABC]$/), direction: "inbound", trigger: "inbound",
      reason: "Merchant gọi tổng đài", startedAt: new Date(START).toISOString(), turns: 0, lastLine: null, state: "processing" }]);
    calls.commitTurn(id, { expectedSeq: 0, merchantId: "M-000002", direction: "inbound", trigger: "inbound", reason: "Merchant gọi tổng đài", startedAt: new Date(START).toISOString(),
      agentState: {}, lines: [{ role: "merchant", text: "alo" }, { role: "agent", text: "a".repeat(10) }, { role: "agent", text: "b".repeat(10) }], actions: [], ended: false, patch: {} });
    expect(await live()).toMatchObject([{ turns: 1, lastLine: { role: "agent", text: "b".repeat(10) }, state: "agent" }]);
    clock.t += 800 + 20 * 70 - 1; expect((await live())[0].state).toBe("agent"); // both agent lines of the turn are read out
    clock.t += 1; expect((await live())[0].state).toBe("merchant");
    clock.t += 3000; expect((await live())[0].state).toBe("processing");
    clock.t = START + 5 * 60_000 + 1; expect(await live()).toEqual([]); // past the call limit: no longer live
  });
});

describe("listen: closed = không còn gì để chờ", () => {
  it("đóng dở (hạn giờ / lỗi / hết hạn mức) → closed; kết thúc thường đang chờ Enrich → chưa, quá 1 phút → closed; bỏ dở quá giới hạn → closed", async () => {
    const { clock, db, app } = mk(), { calls, profile } = db.repos;
    const view = async (id: string) => (await request(app).get(`/api/v1/calls/${id}`).set(H).expect(200)).body;
    const [cut, ended, open] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    db.tx(() => { for (const id of [cut, ended, open]) calls.insertInbound(id, profile.get(id === cut ? "M-000002" : id === ended ? "M-000003" : "M-000004")!); });
    expect(await view(open)).toMatchObject({ ended: false, closed: false });
    calls.closeIncomplete(cut, "Quá thời gian chạy");
    expect(await view(cut)).toMatchObject({ ended: true, closed: true });
    expect((await view(cut)).finished).toBeUndefined();
    calls.commitTurn(ended, { expectedSeq: 0, merchantId: "M-000003", direction: "inbound", trigger: "inbound", reason: "r", startedAt: new Date(START).toISOString(),
      agentState: {}, lines: [{ role: "agent", text: "Dạ em chào chị" }], actions: [], ended: true, patch: {} });
    expect(await view(ended)).toMatchObject({ ended: true, closed: false }); // Enrich is on its way
    clock.t += 59_999; expect(await view(ended)).toMatchObject({ closed: false });
    clock.t += 1;
    expect(await view(ended)).toMatchObject({ closed: true });
    expect(await view(open)).toMatchObject({ ended: false, closed: false });
    clock.t = START + 5 * 60_000 + 1;
    expect(await view(open)).toMatchObject({ ended: false, closed: true }); // abandoned: past maxCallMinutes
  });
});

describe("traffic claim", () => {
  it("SIM_TRAFFIC=off → không tạo gì; traffic=false trong /schedules", async () => {
    vi.stubEnv("SIM_TRAFFIC", "off");
    const { db, app } = mk();
    expect((await request(app).get("/api/v1/schedules").set(H).expect(200)).body.traffic).toBe(false);
    expect(db.repos.schedules.claimTraffic(false)).toBeNull();
    expect(db.repos.calls.active()).toEqual([]);
  });
  it("mặc định: 1 cuộc mở là đủ; cách nhau SIM_INTERVAL_SEC; xen kẽ gọi đến / gọi ra; ra theo kế hoạch + rào chắn", async () => {
    vi.stubEnv("SIM_TRAFFIC", "on");
    const { clock, db, app } = mk(), { schedules, calls, profile } = db.repos;
    expect((await request(app).get("/api/v1/schedules").set(H)).body.traffic).toBe(true);
    const first = schedules.claimTraffic(false)!;
    expect(first).toMatchObject({ direction: "inbound", callId: expect.any(String) });
    expect(heroIds.has(first.merchantId)).toBe(false);
    expect(calls.active()).toMatchObject([{ id: first.callId, direction: "inbound", turns: 0 }]);
    expect(schedules.trafficDue()).toBe(false); // SIM_MAX_ACTIVE=1
    expect(schedules.claimTraffic(false)).toBeNull();
    calls.closeIncomplete(first.callId, "Đã kết thúc");
    expect(schedules.trafficDue()).toBe(false); // < 120 s since the last start
    clock.t += 120_000;
    const second = schedules.claimTraffic(false)!;
    expect(second.direction).toBe("outbound");
    const plan = planTouch(profile.get(second.merchantId)!, new Date(clock.t), db.repos.settings.get()).touch;
    expect(calls.get(second.callId)).toMatchObject({ direction: "outbound", trigger: plan?.trigger, reason: plan?.reason, ended: false });
    expect(heroIds.has(second.merchantId)).toBe(false);
  });
  it("ít gọi gần đây nhất trước, không bao giờ hero, không trùng merchant đang gọi; hết người → null", () => {
    vi.stubEnv("SIM_TRAFFIC", "on"); vi.stubEnv("SIM_MAX_ACTIVE", "100"); vi.stubEnv("SCHEDULE_MAX_ACTIVE", "100"); vi.stubEnv("SIM_INTERVAL_SEC", "0");
    const { db } = mk(), picked: string[] = [];
    for (let claim; (claim = db.repos.schedules.claimTraffic(false));) picked.push(claim.merchantId);
    expect(picked.length).toBe(56); // 66 seeded − 4 heroes − 3 SIM-story − 3 threshold-story merchants, each once
    expect(new Set(picked).size).toBe(56);
    expect(picked.some(id => heroIds.has(id))).toBe(false);
  });
  it("SIM_INTERVAL_SEC tính từ lúc cuộc gọi nền trước kết thúc", () => {
    vi.stubEnv("SIM_TRAFFIC", "on");
    const { clock, db } = mk(), { schedules, calls } = db.repos;
    const first = schedules.claimTraffic(false)!;
    clock.t += 100_000; calls.closeIncomplete(first.callId, "Đã kết thúc"); // a 100 s call
    clock.t += 119_000; expect(schedules.trafficDue()).toBe(false);
    clock.t += 1_000; expect(schedules.trafficDue()).toBe(true);
  });
  it("gọi ra bỏ qua merchant DNC / holdout / nghi gian lận (rào chắn chung)", () => {
    vi.stubEnv("SIM_TRAFFIC", "on"); vi.stubEnv("SIM_MAX_ACTIVE", "100"); vi.stubEnv("SIM_INTERVAL_SEC", "0");
    const plain = mk().db.repos.schedules;
    plain.claimTraffic(false);
    const target = plain.claimTraffic(false)!; // the merchant outbound traffic would call first
    expect(target.direction).toBe("outbound");
    for (const flag of ["do_not_call", "holdout", "suspected_fraud"]) {
      const { db } = mk(), outbound: string[] = [];
      db.raw.prepare("INSERT INTO merchant_flags(merchant_id, flag, set_at, reason) VALUES(?,?,?,?)").run(target.merchantId, flag, new Date(START).toISOString(), "test");
      for (let c; (c = db.repos.schedules.claimTraffic(false));) if (c.direction === "outbound") outbound.push(c.merchantId);
      expect(outbound.length, flag).toBeGreaterThan(0);
      expect(outbound, flag).not.toContain(target.merchantId);
    }
  });
  it("SIM_MAX_ACTIVE tính cả cuộc gọi trực tiếp; hold (hết hạn mức) chỉ dời đồng hồ, không tạo cuộc gọi", () => {
    vi.stubEnv("SIM_TRAFFIC", "on");
    const { clock, db } = mk(), { schedules, calls, profile } = db.repos;
    const judge = crypto.randomUUID();
    db.tx(() => calls.insertOutbound(judge, profile.get("M-H00001")!, "soundbox_offline_while_selling", "r", true)); // a user's live call
    expect(schedules.claimTraffic(false)).toBeNull();
    calls.closeIncomplete(judge, "Đã kết thúc");
    expect(schedules.claimTraffic(true)).toBeNull();
    expect(calls.active()).toEqual([]);
    expect(schedules.trafficDue()).toBe(false);
    clock.t += 120_000;
    expect(schedules.claimTraffic(false)).not.toBeNull();
  });
});
