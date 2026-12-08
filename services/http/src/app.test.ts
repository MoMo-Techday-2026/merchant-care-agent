import { describe, it, expect } from "vitest";
import request from "supertest";
import { createApp, openAccess } from "./app.js";

const mk = (o = {}) => createApp({ accessCode: "demo123", dailyCap: 3, perMinute: 2, mount: "/api", llm: /^\/merchant-sim$/, internal: r => r.get("/x", (_q, s) => s.json({ ok: true })), internalToken: "t", routes: r => { r.post("/ping", (_q, s) => s.json({ ok: true })); r.post("/tts", (_q, s) => s.json({ ok: true })); r.post("/merchant-sim", (_q, s) => s.json({ ok: true })); r.get("/merchants", (_q, s) => s.json({ ok: true })); }, ...o });

describe("app", () => {
  it("health không cần mã", async () => { await request(mk()).get("/healthz").expect(200); });
  it("thiếu mã → 401", async () => { await request(mk()).post("/api/ping").expect(401); });
  it("OPEN_ACCESS: preview và production của Vercel; không mã vẫn qua, vẫn tính rate limit; phiên điện thoại vẫn kiểm", async () => {
    expect([openAccess({ OPEN_ACCESS: "1", VERCEL_ENV: "preview" }), openAccess({ OPEN_ACCESS: "1", VERCEL_ENV: "production" }), openAccess({ OPEN_ACCESS: "1" }), openAccess({ VERCEL_ENV: "preview" })])
      .toEqual([true, true, false, false]);
    const app = mk({ open: true });
    await request(app).post("/api/ping").expect(200); await request(app).get("/api/merchants").set("x-access-code", "sai").expect(200);
    await request(app).post("/api/ping").expect(200); await request(app).post("/api/ping").expect(429);
    await request(app).get("/api/merchants").set("x-phone-session", "tok").expect(401); // no phone configured: a phone request is not let in as the Hub
  });
  it("đúng mã → 200", async () => { await request(mk()).post("/api/ping").set("x-access-code", "demo123").expect(200, { ok: true }); });
  it("vượt rate limit/phút → 429", async () => {
    const app = mk();
    await request(app).post("/api/ping").set("x-access-code", "demo123").expect(200);
    await request(app).post("/api/ping").set("x-access-code", "demo123").expect(200);
    await request(app).post("/api/ping").set("x-access-code", "demo123").expect(429);
  });
  it("/tts không tiêu per-minute", async () => {
    const app = mk({ perMinute: 1 });
    for (let i = 0; i < 4; i++) await request(app).post("/api/tts").set("x-access-code", "demo123").expect(200);
    await request(app).post("/api/ping").set("x-access-code", "demo123").expect(200);
  });
  it("daily cap chỉ tính route LLM; /tts và route portal không tính", async () => {
    const app = mk({ dailyCap: 1, perMinute: 100 });
    for (let i = 0; i < 3; i++) await request(app).post("/api/tts").set("x-access-code", "demo123").expect(200);
    for (let i = 0; i < 3; i++) await request(app).post("/api/ping").set("x-access-code", "demo123").expect(200);
    await request(app).post("/api/merchant-sim").set("x-access-code", "demo123").expect(200);
    await request(app).post("/api/merchant-sim").set("x-access-code", "demo123").expect(429, { error: "daily_cap" });
  });
  it("API tốn tiền (kể cả /tts) có giới hạn riêng theo IP; IP khác không bị ảnh hưởng; route thường không tính", async () => {
    const app = mk({ perMinute: 100, costly: /^\/(tts|merchant-sim)$/, costPerMinute: 3 });
    for (let i = 0; i < 3; i++) await request(app).post("/api/tts").set("x-access-code", "demo123").set("x-forwarded-for", "1.1.1.1").expect(200);
    await request(app).post("/api/tts").set("x-access-code", "demo123").set("x-forwarded-for", "1.1.1.1").expect(429, { error: "rate_limit" });
    await request(app).post("/api/merchant-sim").set("x-access-code", "demo123").set("x-forwarded-for", "1.1.1.1").expect(429);
    await request(app).post("/api/tts").set("x-access-code", "demo123").set("x-forwarded-for", "2.2.2.2").expect(200);
    for (let i = 0; i < 5; i++) await request(app).post("/api/ping").set("x-access-code", "demo123").set("x-forwarded-for", "1.1.1.1").expect(200);
  });
  it("không lộ X-Powered-By; có header bảo mật cơ bản", async () => {
    const r = await request(mk()).get("/healthz").expect(200);
    expect(r.headers["x-powered-by"]).toBeUndefined();
    expect(r.headers).toMatchObject({ "x-content-type-options": "nosniff", "x-frame-options": "DENY", "referrer-policy": "no-referrer" });
    expect((await request(mk()).post("/api/ping")).headers["x-powered-by"]).toBeUndefined();
  });
  it("GET không tính per-minute nhưng vẫn cần mã (guard phủ route mới)", async () => {
    const app = mk({ perMinute: 1 });
    for (let i = 0; i < 4; i++) await request(app).get("/api/merchants").set("x-access-code", "demo123").expect(200);
    await request(app).get("/api/merchants").expect(401);
  });
  it("/internal/v1: chỉ x-internal-token, không access code, không per-minute", async () => {
    const app = mk({ perMinute: 1 });
    await request(app).get("/internal/v1/x").expect(401, { error: "internal_token" });
    await request(app).get("/internal/v1/x").set("x-access-code", "demo123").expect(401);
    for (let i = 0; i < 3; i++) await request(app).get("/internal/v1/x").set("x-internal-token", "t").expect(200);
  });
  it("biến thể đường dẫn (/ cuối, hoa/thường) không lách daily cap và không rơi vào route khác", async () => {
    const app = mk({ dailyCap: 1, perMinute: 100 });
    await request(app).post("/api/merchant-sim").set("x-access-code", "demo123").expect(200);
    for (const p of ["/api/merchant-sim/", "/api/Merchant-Sim"]) await request(app).post(p).set("x-access-code", "demo123").expect(404);
    await request(app).get("/api/Merchants").set("x-access-code", "demo123").expect(404);
  });
});
