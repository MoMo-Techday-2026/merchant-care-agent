import { describe, it, expect, vi } from "vitest";
import request from "supertest";
import { createApp } from "@mca/http";
import { demoNow } from "@mca/shared";
import { registerPublic } from "./routes/public.js";
import { openDb } from "./db.js";

const NOW = demoNow(); // 12:00 VN: inside the call window
const mk = (now = () => NOW) => { const db = openDb(":memory:", now); return { db, app: createApp({ accessCode: "c", dailyCap: 1000, perMinute: 1000, mount: "/api/v1", routes: r => registerPublic(r, db) }) }; };
const H = { "x-access-code": "c" };
const by = "Lan Ops";
const clearSeeded = (db: ReturnType<typeof openDb>) => db.raw.exec("DELETE FROM schedules");

describe("schedules (FR-20/US-09)", () => {
  it("seed: 2 quá hạn + 2 tương lai; due = 2", async () => {
    const { app } = mk();
    const b = (await request(app).get("/api/v1/schedules").set(H).expect(200)).body;
    expect(b.items.filter((s: { status: string }) => s.status !== "done")).toHaveLength(4); expect(b.due).toBe(2); // + the AI calls merchants booked from a notice (seed/noti.ts), already done
  });
  it("tạo đơn lẻ / hàng loạt (trùng gộp), validate, 404 kèm missing, huỷ", async () => {
    const { app, db } = mk(); clearSeeded(db);
    const one = (await request(app).post("/api/v1/schedules").set(H).send({ merchantIds: ["M-000002"], by }).expect(200)).body.items;
    expect(one).toMatchObject([{ merchantId: "M-000002", status: "pending", reason: "Ops hẹn gọi", dueAt: NOW.toISOString(), storeName: expect.any(String) }]);
    const dueAt = new Date(NOW.getTime() + 3600_000).toISOString();
    const bulk = (await request(app).post("/api/v1/schedules").set(H).send({ merchantIds: ["M-000003", "M-000004", "M-000003"], dueAt, reason: "Nhắc gia hạn SIM", by }).expect(200)).body.items;
    expect(bulk.map((s: { merchantId: string }) => s.merchantId)).toEqual(["M-000003", "M-000004"]);
    await request(app).post("/api/v1/schedules").set(H).send({ merchantIds: [], by }).expect(400);
    await request(app).post("/api/v1/schedules").set(H).send({ merchantIds: Array.from({ length: 21 }, (_, i) => `M-${String(i + 1).padStart(6, "0")}`), by }).expect(400); // bulk max 20
    await request(app).post("/api/v1/schedules").set(H).send({ merchantIds: ["M-000002"], reason: "x", by }).expect(400);
    await request(app).post("/api/v1/schedules").set(H).send({ merchantIds: ["M-000002"], dueAt: "mai", by }).expect(400);
    expect((await request(app).post("/api/v1/schedules").set(H).send({ merchantIds: ["M-000002", "M-NOPE"], by }).expect(404)).body).toEqual({ error: "not_found", missing: ["M-NOPE"], message: "Không tìm thấy merchant: M-NOPE" });
    await request(app).post("/api/v1/schedules").expect(401);
    expect((await request(app).post(`/api/v1/schedules/${bulk[0].id}/cancel`).set(H).send({ by }).expect(200)).body.status).toBe("cancelled");
    expect((await request(app).post(`/api/v1/schedules/${bulk[0].id}/cancel`).set(H).send({ by }).expect(409)).body).toEqual({ error: "not_pending" });
    expect((await request(app).post("/api/v1/schedules/999/cancel").set(H).send({ by }).expect(404)).body).toEqual({ error: "not_found" });
    expect((await request(app).get("/api/v1/schedules").set(H)).body.due).toBe(1);
  });
  it("claim nguyên tử: lần 2 không lấy lại lịch đó; tạo call outbound 'scheduled' giữ trần", () => {
    const { db } = mk(); clearSeeded(db);
    const { schedules, calls, profile } = db.repos;
    schedules.create(["M-000002"], NOW.toISOString(), "Hỏi thăm", by);
    const before = profile.get("M-000002")!.proactiveCalls30d;
    const c = schedules.claim()!;
    expect(c.merchantId).toBe("M-000002");
    expect(schedules.claim()).toBeNull();
    expect(calls.get(c.callId)).toMatchObject({ direction: "outbound", trigger: "scheduled", reason: "Hỏi thăm", seq: 0, ended: false });
    expect(profile.get("M-000002")!.proactiveCalls30d).toBe(before! + 1);
    expect(schedules.list()[0]).toMatchObject({ status: "running", callId: c.callId });
    expect(schedules.result(c.id, c.callId, "done", null)).toMatchObject({ status: "done" });
    expect(schedules.result(c.id, c.callId, "failed", "x")).toMatchObject({ status: "done" }); // only a running row changes
  });
  it("guardrail: DNC → skipped 'Không gọi'; đủ trần 30 ngày → skipped; merchant đang gọi → giữ pending", () => {
    const { db } = mk(); clearSeeded(db);
    const { schedules, merchants, calls, profile } = db.repos;
    merchants.setDnc("M-000002", true, "merchant yêu cầu", by);
    const [dnc] = schedules.create(["M-000002"], NOW.toISOString(), "a b c", by);
    const capped = "M-000004";
    for (let i = 0; i < 2; i++) db.tx(() => calls.insertOutbound(crypto.randomUUID(), profile.get(capped)!, "nurturing", "r", true));
    db.raw.exec("UPDATE calls SET ended = 1 WHERE merchant_id = 'M-000004'");
    const [cap] = schedules.create([capped], NOW.toISOString(), "a b c", by);
    db.tx(() => calls.insertOutbound(crypto.randomUUID(), profile.get("M-000007")!, "nurturing", "r", false)); // open call on M-000007 (B)
    const [busy] = schedules.create(["M-000007"], NOW.toISOString(), "a b c", by);
    expect(schedules.claim()).toBeNull();
    const byId = new Map(schedules.list().map(s => [s.id, s]));
    expect(byId.get(dnc!.id)).toMatchObject({ status: "skipped", note: "Không gọi" });
    expect(byId.get(cap!.id)).toMatchObject({ status: "skipped", note: expect.stringContaining("30 ngày") });
    expect(byId.get(busy!.id)).toMatchObject({ status: "pending" });
  });
  it("Tiến 29/11: lịch gọi cho merchant nhóm C → không gọi AI, bỏ qua kèm lý do và tạo một việc CS (Telesale); nhóm B vẫn được gọi", () => {
    const { db } = mk(); clearSeeded(db);
    const { schedules, profile, handoffs } = db.repos;
    expect([profile.get("M-000006")!.segment!.group, profile.get("M-000007")!.segment!.group]).toEqual(["C", "B"]);
    const calls = () => db.raw.prepare("SELECT count(*) AS n FROM calls WHERE merchant_id = 'M-000006'").get(), before = calls(); // seeded history
    const [c, b] = schedules.create(["M-000006", "M-000007"], NOW.toISOString(), "Ops hẹn gọi", by);
    expect(schedules.claim()).toMatchObject({ id: b!.id, merchantId: "M-000007" }); // B: the AI call starts
    expect(schedules.list().find(s => s.id === c!.id)).toMatchObject({ status: "skipped", note: "Nhóm C: đã chuyển CS gọi thay cuộc gọi AI", callId: null });
    const cs = handoffs.forMerchant("M-000006").filter(h => h.to === "TELESALE" && h.doneAt === null);
    expect(cs).toMatchObject([{ reason: "Nhóm C: CS gọi hỗ trợ trực tiếp", summary: expect.stringContaining("AI không gọi chủ động") }]);
    schedules.create(["M-000006"], NOW.toISOString(), "Ops hẹn gọi lần 2", by); schedules.claim();
    expect(handoffs.forMerchant("M-000006").filter(h => h.to === "TELESALE" && h.doneAt === null)).toHaveLength(1); // one open task per merchant
    expect(calls()).toEqual(before); // no AI call was started for the C merchant
  });
  it("runner hết hạn mức (hold): lịch chạy được giữ pending kèm lý do; có lại hạn mức thì bỏ lý do cũ", () => {
    const { db } = mk(); clearSeeded(db);
    const { schedules } = db.repos;
    schedules.create(["M-000002", "M-000007"], NOW.toISOString(), "Hỏi thăm", by);
    expect(schedules.claim("Hết hạn mức gọi tự động hôm nay")).toBeNull();
    expect(schedules.list().map(s => [s.status, s.note, s.callId])).toEqual([["pending", "Hết hạn mức gọi tự động hôm nay", null], ["pending", "Hết hạn mức gọi tự động hôm nay", null]]);
    expect(schedules.claim()).not.toBeNull();
    expect(schedules.list().map(s => s.note)).toEqual([null, null]);
  });
  it("ngoài 08–21 giờ VN: giữ pending, due = 0", async () => {
    const late = new Date(NOW.getTime() + 10 * 3600_000); // 22:00 VN
    const { db, app } = mk(() => late);
    expect(db.repos.schedules.claim()).toBeNull();
    expect(db.repos.schedules.list().filter(s => s.status === "pending")).toHaveLength(4);
    expect((await request(app).get("/api/v1/schedules").set(H)).body).toMatchObject({ due: 0, callWindowOff: false });
    vi.stubEnv("CALL_WINDOW", "off"); // demo switch: judges can run schedules at any hour
    try {
      expect((await request(app).get("/api/v1/schedules").set(H)).body).toMatchObject({ due: 2, callWindowOff: true });
      expect(db.repos.schedules.claim()).not.toBeNull();
    } finally { vi.unstubAllEnvs(); }
  });
  it("bỏ qua merchant đang bị đánh dấu nghi gian lận", () => {
    const { db } = mk(); clearSeeded(db);
    const id = "M-000002", { schedules } = db.repos;
    db.raw.prepare("INSERT INTO merchant_flags(merchant_id, flag, set_at) VALUES (?, 'suspected_fraud', ?)").run(id, NOW.toISOString());
    schedules.create([id], NOW.toISOString(), "Hỏi thăm", by);
    expect(schedules.claim()).toBeNull();
    expect(schedules.list()[0]).toMatchObject({ status: "skipped", note: "Nghi gian lận", callId: null });
  });
  it("đóng lịch cuối và cuộc gọi treo khi Hub đọc lịch", async () => {
    let now = NOW;
    const { db, app } = mk(() => now); clearSeeded(db);
    const { schedules, calls } = db.repos;
    schedules.create(["M-000002"], now.toISOString(), "Hỏi thăm", by);
    const c = schedules.claim()!;
    now = new Date(NOW.getTime() + 11 * 60_000);
    const response = await request(app).get("/api/v1/schedules").set(H).expect(200);
    expect(response.body).toMatchObject({ due: 0, items: [{ id: c.id, status: "failed" }] });
    expect(calls.get(c.callId)).toMatchObject({ ended: true });
  });
  it("kết quả cuộc gọi trước Reset không cập nhật lịch mới trùng ID", () => {
    const { db } = mk();
    const { schedules } = db.repos;
    const old = schedules.claim()!;
    db.reset();
    const current = schedules.claim()!;
    expect(current.id).toBe(old.id);
    expect(current.callId).not.toBe(old.callId);
    expect(schedules.result(old.id, old.callId, "failed", "Lượt cũ")).toBeUndefined();
    expect(schedules.list().find(s => s.id === current.id)).toMatchObject({ callId: current.callId, status: "running" });
  });
});

describe("review 29/11: bộ đếm lịch đến hạn theo khung giờ của mục đích, giống bước nhận lịch", () => {
  it("17:30: lịch hỏi thăm không được đếm (cũng không được nhận); lịch Ops và lịch sự cố vẫn đếm", () => {
    vi.stubEnv("CALL_WINDOW", "");
    try {
      const at = new Date("2026-11-27T10:30:00Z"), { db } = mk(() => at); clearSeeded(db); // 17:30 VN
      const s = db.repos.schedules, due = "2026-11-27T10:00:00Z";
      s.create(["M-H00001"], due, "Hỏi thăm", "system", { source: "plan", trigger: "nurturing", reason: "Hỏi thăm" });
      expect(s.dueCount()).toBe(0);
      expect(s.claim()).toBeNull();
      s.create(["M-H00002"], due, "Gọi lại", by);
      s.create(["M-H00003"], due, "Sự cố", "system", { source: "plan", trigger: "incident", reason: "Sự cố" });
      expect(s.dueCount()).toBe(2);
    } finally { vi.unstubAllEnvs(); }
  });
});
