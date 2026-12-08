import { describe, it, expect, vi } from "vitest";
import request from "supertest";
import { createApp } from "@mca/http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { demoNow, LIVE_DEMO_ID } from "@mca/shared";
import { registerPublic } from "./routes/public.js";
import { openDb } from "./db.js";

const NOW = demoNow(); // 12:00 VN: inside the call window
const mk = (now = () => NOW) => { const db = openDb(":memory:", now); return { db, app: createApp({ accessCode: "c", dailyCap: 1000, perMinute: 1000, mount: "/api/v1", routes: r => registerPublic(r, db) }) }; };
const H = { "x-access-code": "c" };
const by = "Lan Ops";
const clearSeeded = (db: ReturnType<typeof openDb>) => db.raw.exec("DELETE FROM schedules");

describe("schedules", () => {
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
  it("lịch gọi Ops cho merchant nhóm C → AI gọi như nhóm B; không tạo việc CS thay cuộc gọi", () => {
    const { db } = mk(); clearSeeded(db);
    const { schedules, profile, handoffs } = db.repos;
    expect([profile.get("M-000006")!.segment!.group, profile.get("M-000007")!.segment!.group]).toEqual(["C", "B"]);
    const tickets = () => handoffs.forMerchant("M-000006").length, before = tickets(); // seeded history
    const [c, b] = schedules.create(["M-000006", "M-000007"], NOW.toISOString(), "Ops hẹn gọi", by);
    expect(schedules.claim()).toMatchObject({ id: c!.id, merchantId: "M-000006" }); // C: the AI call starts
    expect(schedules.claim()).toMatchObject({ id: b!.id, merchantId: "M-000007" });
    expect(schedules.list().filter(s => s.id === c!.id || s.id === b!.id).map(s => [s.status, s.note])).toEqual([["running", null], ["running", null]]);
    expect(tickets()).toBe(before);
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
    vi.stubEnv("CALL_WINDOW", "off"); // window off: schedules may run at any hour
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

describe("bộ đếm lịch đến hạn theo khung giờ của mục đích, giống bước nhận lịch", () => {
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

describe("lịch gọi báo sự cố từ kế hoạch đã duyệt (claim)", () => {
  const msg = { approvedMessage: "MoMo đang xử lý", soundboxText: "Loa có thể báo chậm", inapp: { title: "Sự cố", body: "MoMo đang xử lý" } };
  const open = (db: ReturnType<typeof openDb>, merchantIds: string[]) => {
    const inc = db.repos.incidents.create({ title: "Gián đoạn thanh toán QR", description: "", severity: "P1", system: "QR_PAYMENT", scope: { merchantIds }, by: "Ops A", ...msg }, `k-${merchantIds.join()}`);
    return db.repos.incidents.approve(inc.id, { action: "approve", expectedVersion: 1, by: "PIC B", calls: false });
  };
  const purpose = (incidentId: string) => ({ source: "plan" as const, trigger: "incident" as const, reason: "Gọi báo sự cố", incidentId });
  it("chạy cả khi merchant đã đủ 2 cuộc gọi chủ động trong 30 ngày, không giữ suất trần, trả purpose cho runner", () => {
    const { db } = mk(); clearSeeded(db);
    const { schedules, calls, profile } = db.repos, capped = "M-000004";
    for (let i = 0; i < 2; i++) db.tx(() => calls.insertOutbound(crypto.randomUUID(), profile.get(capped)!, "nurturing", "r", true));
    db.raw.exec("UPDATE calls SET ended = 1 WHERE merchant_id = 'M-000004'");
    const inc = open(db, [capped]), before = profile.get(capped)!.proactiveCalls30d;
    expect(before).toBeGreaterThanOrEqual(2);
    schedules.create([capped], NOW.toISOString(), "Gọi báo sự cố", "Lên kế hoạch chăm sóc", purpose(inc.id));
    const c = schedules.claim()!;
    expect(c).toMatchObject({ merchantId: capped, purpose: purpose(inc.id) });
    expect(profile.get(capped)!.proactiveCalls30d).toBe(before); // no cap slot held
    expect(db.raw.prepare("SELECT outbound_slot AS s FROM calls WHERE id = ?").get(c.callId)).toEqual({ s: 0 });
  });
  it("bị bỏ khi sự cố đã xử lý xong (hoặc lịch thuộc sự cố khác): Callbot cần sự cố đang mở để nói nội dung đã duyệt", () => {
    const { db } = mk(); clearSeeded(db);
    const { schedules, incidents } = db.repos;
    const inc = open(db, ["M-000007"]);
    incidents.status(inc.id, "RESOLVED", inc.version, "PIC B");
    const [s] = schedules.create(["M-000007"], NOW.toISOString(), "Gọi báo sự cố", "Lên kế hoạch chăm sóc", purpose(inc.id));
    expect(schedules.claim()).toBeNull();
    expect(schedules.list().find(x => x.id === s!.id)).toMatchObject({ status: "skipped", note: "Sự cố đã xử lý xong", callId: null });
    const other = open(db, ["M-000006"]);
    const [t] = schedules.create(["M-000006"], NOW.toISOString(), "Gọi báo sự cố", "Lên kế hoạch chăm sóc", purpose("INC-khac"));
    expect(schedules.claim()).toBeNull();
    expect(schedules.list().find(x => x.id === t!.id)).toMatchObject({ status: "skipped", note: "Sự cố đã xử lý xong" });
    expect(other.status).toBe("NOTIFYING");
  });
  it("merchant thuộc thêm một sự cố MỚI hơn: lịch gọi của sự cố cũ vẫn chạy khi sự cố cũ còn đang báo (không ghi nhầm 'đã xử lý xong')", () => {
    const { db } = mk(); clearSeeded(db);
    const { schedules, incidents } = db.repos;
    const first = open(db, ["M-000007"]);
    const later = incidents.create({ title: "Loa chậm báo tiền", description: "", severity: "P2", system: "SOUNDBOX_NOTIFY", scope: { merchantIds: ["M-000007"] }, by: "Ops A", ...msg }, "k-newer");
    db.raw.prepare("UPDATE incidents SET created_at = ? WHERE id = ?").run(new Date(NOW.getTime() + 60_000).toISOString(), later.id); // created after the first
    incidents.approve(later.id, { action: "approve", expectedVersion: 1, by: "PIC B", calls: false });
    expect(db.repos.profile.get("M-000007")!.openIncident!.id).toBe(later.id);
    expect(incidents.get(first.id)!.status).toBe("NOTIFYING");
    const [s] = schedules.create(["M-000007"], NOW.toISOString(), "Gọi báo sự cố", "Lên kế hoạch chăm sóc", purpose(first.id));
    expect(schedules.claim()).toMatchObject({ id: s!.id, purpose: { incidentId: first.id } });
  });
  it("lịch Ops cho merchant của sự cố chưa được báo không thành cuộc gọi sự cố; lưu lượng nền không gọi báo sự cố mà gửi thông báo trong ứng dụng", () => {
    const { db } = mk(); clearSeeded(db);
    const { schedules, calls, incidents } = db.repos;
    const fleet = (db.raw.prepare("SELECT id FROM merchants ORDER BY id").all() as { id: string }[]).map(r => r.id);
    const inc = open(db, fleet); // whole fleet: in-app goes 5 per tick, so the traffic reaches merchants not yet told
    db.raw.prepare("DELETE FROM touchpoints WHERE incident_id = ?").run(inc.id); // as if approved before the channel plan: nobody told yet
    schedules.create(["M-000007"], NOW.toISOString(), "Ops hẹn gọi", by);
    const c = schedules.claim()!;
    expect(calls.get(c.callId)!.purpose).toMatchObject({ source: "ops" });
    expect(calls.get(c.callId)!.purpose?.trigger).not.toBe("incident");
    db.raw.exec("UPDATE calls SET ended = 1");
    vi.stubEnv("SIM_TRAFFIC", "on");
    try {
      for (let i = 0; i < 6; i++) { const t = schedules.claimTraffic(false); if (t) db.raw.exec("UPDATE calls SET ended = 1"); db.raw.exec("DELETE FROM meta WHERE k IN ('trafficAt', 'trafficCall')"); }
    } finally { vi.unstubAllEnvs(); }
    const made = db.raw.prepare("SELECT \"trigger\" AS t FROM calls WHERE started_at >= ?").all(NOW.toISOString()) as { t: string }[];
    expect(made.length).toBeGreaterThan(1); // the Ops call + background calls really ran
    expect(made.filter(r => r.t === "incident")).toEqual([]);
    expect(incidents.get(inc.id)!.progress.inappSent).toBeGreaterThan(5); // B and C merchants get the notice in-app instead of a background incident call
  });
});

describe("trần cuộc gọi mô phỏng cùng lúc (SCHEDULE_MAX_ACTIVE, mặc định 3): Hub không lag", () => {
  const SIM = ["M-000002", "M-000003", "M-000004", "M-000007"];
  const setup = (db: ReturnType<typeof openDb>) => { clearSeeded(db); db.raw.exec("UPDATE calls SET ended = 1"); return db.repos.schedules.create(SIM, NOW.toISOString(), "Hỏi thăm", by); };
  it("đủ 3 cuộc mô phỏng → lịch thứ 4 giữ pending, không ghi chú; một cuộc kết thúc → lịch đó được nhận, đúng thứ tự", () => {
    const { db } = mk(), rows = setup(db), { schedules } = db.repos;
    const got = [schedules.claim()!, schedules.claim()!, schedules.claim()!];
    expect(got.map(c => c.id)).toEqual(rows.slice(0, 3).map(r => r.id));
    expect(schedules.claim()).toBeNull();
    expect(schedules.list().find(s => s.id === rows[3]!.id)).toMatchObject({ status: "pending", note: null, callId: null });
    db.raw.prepare("UPDATE calls SET ended = 1 WHERE id = ?").run(got[0]!.callId);
    expect(schedules.claim()).toMatchObject({ id: rows[3]!.id });
  });
  it("đủ trần: lịch của anh Tân (điện thoại thật) vẫn đổ chuông và không chiếm chỗ của cuộc mô phỏng", () => {
    const { db } = mk(), rows = setup(db), { schedules } = db.repos;
    const got = [schedules.claim()!, schedules.claim()!, schedules.claim()!];
    const [tan] = schedules.create([LIVE_DEMO_ID], NOW.toISOString(), "Ops hẹn gọi", by);
    expect(schedules.claim()).toMatchObject({ id: tan!.id, merchantId: LIVE_DEMO_ID, ring: true });
    db.raw.prepare("UPDATE calls SET ended = 1 WHERE id = ?").run(got[0]!.callId);
    expect(schedules.claim()).toMatchObject({ id: rows[3]!.id }); // 2 simulated + anh Tân open: one slot is free
  });
  it("lưu lượng nền không bắt đầu khi đã đủ 3 cuộc mô phỏng", () => {
    const { db } = mk(); setup(db);
    const { schedules } = db.repos;
    vi.stubEnv("SIM_TRAFFIC", "on"); vi.stubEnv("SIM_MAX_ACTIVE", "10");
    try {
      for (let i = 0; i < 3; i++) schedules.claim();
      expect(schedules.trafficDue()).toBe(false);
      db.raw.exec("UPDATE calls SET ended = 1");
      expect(schedules.trafficDue()).toBe(true);
    } finally { vi.unstubAllEnvs(); }
  });
  it("hai instance chung DB cùng nhận khi còn 1 chỗ → chỉ một lượt thắng", () => {
    const path = join(mkdtempSync(join(tmpdir(), "mca-cap-")), "d.db"), a = openDb(path, () => NOW);
    setup(a); a.repos.schedules.claim(); a.repos.schedules.claim(); // 2 open = cap − 1
    const b = openDb(path, () => NOW);
    try { expect([a.repos.schedules.claim(), b.repos.schedules.claim()].filter(Boolean)).toHaveLength(1); }
    finally { a.close(); b.close(); }
  });
});
