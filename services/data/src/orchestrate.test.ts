import { describe, it, expect, vi } from "vitest";
import request from "supertest";
import { createApp } from "@mca/http";
import { demoNow, type NewMerchantBody } from "@mca/shared";
import { registerPublic, type Orchestrate } from "./routes/public.js";
import { openDb } from "./db.js";

// Flow v2: registration → AI 1 engine label → AI 2 orchestrator note → action by group → Agent Insight. The create never waits for or fails on the agent.
const H = { "x-access-code": "c" };
const SELF: NewMerchantBody = { storeName: "Bánh Mì Cô Hoa", industry: "Ăn uống", businessType: "Hộ kinh doanh", ownerName: "Phạm Thị Hoa", phone: "0912345678",
  province: "TP. Hồ Chí Minh", district: "Quận 10", ward: "Phường 12", street: "Ba Tháng Hai", houseNumber: "215A", addressType: "Địa chỉ cố định", operator: "Chủ cửa hàng",
  purchaseChannel: "Tự mua in-app", serial: "MM26-NEW-0001", model: "Y6W", acceptedTerms: true };
const SALE: NewMerchantBody = { ...SELF, storeName: "Tạp Hóa Anh Tuấn", ownerName: "Đỗ Văn Tuấn", phone: "0987654321", purchaseChannel: "Qua Sale", serial: undefined, model: undefined };
const mk = (orchestrate?: Orchestrate) => {
  const db = openDb(":memory:", demoNow);
  db.raw.exec("DELETE FROM schedules; DELETE FROM handoffs");
  return { db, app: createApp({ accessCode: "c", dailyCap: 1000, perMinute: 1000, mount: "/api/v1", routes: r => registerPublic(r, db, undefined, orchestrate) }) };
};
const touches = (db: ReturnType<typeof openDb>, id: string) => db.raw.prepare("SELECT channel, \"trigger\" FROM touchpoints WHERE merchant_id = ? ORDER BY id").all(id).map(r => ({ ...r }));
const settle = async (app: ReturnType<typeof mk>["app"], id: string) => {
  for (let i = 0; i < 50; i++) {
    const row = (await request(app).get("/api/v1/merchants").set(H)).body.items.find((r: { id: string }) => r.id === id);
    if (row.orchestration?.status !== "pending") return row;
    await new Promise(r => setTimeout(r, 10));
  }
  throw new Error("still pending");
};

describe("orchestrator on create", () => {
  it("Sale đăng ký hộ (B): agent trả ghi chú → in-app chào ngay + Cuộc gọi AI xếp lịch gọi + Cập nhật hồ sơ; bảng Merchant hiện nhãn và lượt tiếp", async () => {
    let release!: () => void;
    const orchestrate = vi.fn<Orchestrate>(() => new Promise(r => { release = () => r({ status: "done", note: "Nhóm B vì mới đăng ký qua Sale. Lượt đầu: AI gọi hướng dẫn gắn loa." }); }));
    const { db, app } = mk(orchestrate);
    const { id } = (await request(app).post("/api/v1/merchants").set(H).send(SALE).expect(201)).body;
    expect(orchestrate).toHaveBeenCalledWith(id);
    const pending = (await request(app).get("/api/v1/merchants").set(H)).body.items.find((r: { id: string }) => r.id === id);
    expect(pending).toMatchObject({ group: "B", lean: "C", orchestration: { status: "pending", steps: [] } }); // label is there before the agent answers
    release();
    const row = await settle(app, id);
    expect(row.orchestration).toMatchObject({ status: "done", headline: "AI gọi hướng dẫn · đã xếp lịch", note: "Nhóm B vì mới đăng ký qua Sale. Lượt đầu: AI gọi hướng dẫn gắn loa." });
    expect(row.orchestration.steps.map((s: { agent: string }) => s.agent)).toEqual(["Phân nhóm tự xử lý", "Lên kế hoạch chăm sóc", "AI thao tác hệ thống", "Cuộc gọi AI", "Cập nhật hồ sơ"]);
    expect(row.orchestration.steps[0].text).toBe("Nhóm B nghiêng C · Tự xử lý được nếu được hỗ trợ · độ tin cậy Thấp 57%");
    expect(touches(db, id)).toEqual([{ channel: "in_app", trigger: "welcome" }]);
    expect(db.repos.schedules.list()).toMatchObject([{ merchantId: id, reason: "Gọi hướng dẫn merchant mới", status: "pending", createdBy: "Lên kế hoạch chăm sóc" }]);
    expect(db.repos.audit.list("merchant", id)[0]).toMatchObject({ kind: "orchestrated", actor: "Lên kế hoạch chăm sóc", after: "B nghiêng C · AI gọi hướng dẫn · đã xếp lịch" });
    // a late second answer changes nothing (actions run once)
    db.repos.orchestrations.finish(id, { status: "fallback", reason: "error" });
    expect(db.repos.schedules.list()).toHaveLength(1);
    expect(db.repos.orchestrations.get(id)!.status).toBe("done");
  });

  it("tự đăng ký qua form có loa, ít dữ liệu (B nghiêng A, độ tin cậy Thấp): thông báo hướng dẫn qua app và loa, không xếp cuộc gọi", async () => {
    const { db, app } = mk(async () => ({ status: "done", note: "Nhóm B nghiêng A." }));
    const { id } = (await request(app).post("/api/v1/merchants").set(H).send(SELF).expect(201)).body;
    const row = await settle(app, id);
    expect(row).toMatchObject({ lean: "A", confidence: { level: "Thấp" }, orchestration: { status: "done", headline: "Đã gửi thông báo hướng dẫn" } });
    expect(touches(db, id)).toEqual([{ channel: "in_app", trigger: "welcome" }, { channel: "soundbox", trigger: "welcome" }]);
    expect(db.repos.schedules.list()).toEqual([]);
  });

  it("agent lỗi: vẫn tạo merchant 201, nhãn engine giữ nguyên, ghi chú dự phòng và hành động vẫn chạy", async () => {
    const { db, app } = mk(async () => { throw new Error("ai down"); });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const { id } = (await request(app).post("/api/v1/merchants").set(H).send(SALE).expect(201)).body;
    const row = await settle(app, id);
    err.mockRestore();
    expect(row).toMatchObject({ group: "B", orchestration: { status: "fallback", note: "Lên kế hoạch chăm sóc chưa phản hồi. Hành động đã chạy theo nhóm." } });
    expect(db.repos.schedules.list()).toHaveLength(1);
  });

  it("hết lượt AI trong ngày: ghi chú báo hết lượt, merchant vẫn được chăm sóc theo nhóm", async () => {
    const { app } = mk(async () => ({ status: "fallback", reason: "cap" }));
    const { id } = (await request(app).post("/api/v1/merchants").set(H).send(SALE).expect(201)).body;
    expect((await settle(app, id)).orchestration).toMatchObject({ status: "fallback", note: expect.stringContaining("đã dùng hết lượt AI") });
  });

  it("Tiến 29/11: nhóm C → việc cho CS (Telesale), không xếp cuộc gọi AI chủ động; nhóm B vẫn được xếp cuộc gọi; nhóm A nhận thông báo", () => {
    const { db } = mk(), { merchants, orchestrations, schedules, handoffs } = db.repos;
    const run = (body: NewMerchantBody, group?: "A" | "C") => {
      const { id } = merchants.create(body);
      if (group) merchants.setGroup(id, group, "Care lead chốt sau khi gặp chủ quán", "Lan Ops");
      orchestrations.start(id);
      return { id, o: orchestrations.finish(id, { status: "done", note: "Ghi chú" })! };
    };
    const c = run(SALE, "C"), b = run({ ...SALE, phone: "0987000111", storeName: "Tạp Hóa B" }), a = run({ ...SALE, phone: "0987000222", storeName: "Tạp Hóa A" }, "A");
    expect(c.o).toMatchObject({ headline: "Đã chuyển CS gọi hỗ trợ" });
    expect(c.o.steps.map(s => s.agent)).toEqual(["Phân nhóm tự xử lý", "Lên kế hoạch chăm sóc", "AI thao tác hệ thống", "Chuyển CS", "Cập nhật hồ sơ"]);
    expect(c.o.steps[3]!.text).toContain("AI không gọi chủ động");
    expect(handoffs.forMerchant(c.id)).toMatchObject([{ to: "TELESALE", reason: "Nhóm C: CS gọi hỗ trợ trực tiếp", takenAt: null, doneAt: null }]);
    expect(handoffs.list(true, "FO")).toEqual([]);
    expect(db.raw.prepare("SELECT follow_up AS f FROM touchpoints WHERE merchant_id = ? AND channel = 'in_app'").get(c.id)).toEqual({ f: 0 }); // CS follows up, not a reminder call
    expect(schedules.list().map(s => s.merchantId)).toEqual([b.id]); // only B got an AI call queued
    expect([b.o.headline, a.o.headline]).toEqual(["AI gọi hướng dẫn · đã xếp lịch", "Đã gửi thông báo hướng dẫn"]);
    expect([...handoffs.forMerchant(b.id), ...handoffs.forMerchant(a.id)]).toEqual([]);
  });

  it("review I2: nhóm B (gọi hướng dẫn) → lời chào in-app không vào vòng A, sau cuộc gọi không có 'gọi nhắc' thứ hai; tự đăng ký form (thông báo trước) vẫn được theo dõi", async () => {
    const { db, app } = mk(async () => ({ status: "done", note: "Ghi chú" }));
    const sale = (await request(app).post("/api/v1/merchants").set(H).send(SALE).expect(201)).body.id, self = (await request(app).post("/api/v1/merchants").set(H).send(SELF).expect(201)).body.id;
    await settle(app, sale); await settle(app, self);
    const followUp = (id: string) => db.raw.prepare("SELECT follow_up AS f FROM touchpoints WHERE merchant_id = ? AND channel = 'in_app'").get(id) as { f: number };
    expect(followUp(sale).f).toBe(0); expect(followUp(self).f).toBe(1);
    db.repos.schedules.followUp(new Date(demoNow().getTime() + 60 * 60_000));
    expect(db.repos.schedules.list().filter(x => x.merchantId === sale).map(x => x.reason)).toEqual(["Gọi hướng dẫn merchant mới"]);
  });
  it("review I7: instance chết giữa đăng ký (agent không bao giờ trả lời) → quá 2 phút, lượt đọc danh sách chốt dự phòng theo nhóm, không treo 'đang phân nhóm'", async () => {
    const clock = { t: demoNow().getTime() }, db = openDb(":memory:", () => new Date(clock.t));
    db.raw.exec("DELETE FROM schedules; DELETE FROM handoffs");
    const app = createApp({ accessCode: "c", dailyCap: 1000, perMinute: 1000, mount: "/api/v1", routes: r => registerPublic(r, db, undefined, () => new Promise(() => {})) });
    const { id } = (await request(app).post("/api/v1/merchants").set(H).send(SALE).expect(201)).body;
    const row = async () => (await request(app).get("/api/v1/merchants").set(H)).body.items.find((r: { id: string }) => r.id === id);
    clock.t += 60_000; expect((await row()).orchestration.status).toBe("pending");
    clock.t += 61_000; expect((await row()).orchestration).toMatchObject({ status: "fallback", note: expect.stringContaining("chưa phản hồi") });
    expect(db.repos.schedules.list().filter(x => x.merchantId === id)).toHaveLength(1); // the group action still ran, once
    db.repos.orchestrations.finish(id, { status: "done", note: "trễ" }); expect(db.repos.orchestrations.get(id)!.status).toBe("fallback"); // a late answer is ignored
  });
  it("không cấu hình agent: tạo merchant như cũ, không có ghi chú điều phối", async () => {
    const { app } = mk();
    const { id } = (await request(app).post("/api/v1/merchants").set(H).send(SALE).expect(201)).body;
    expect((await request(app).get(`/api/v1/merchants/${id}`).set(H)).body.row.orchestration).toBeNull();
  });
});
