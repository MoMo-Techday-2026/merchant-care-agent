import { describe, it, expect } from "vitest";
import request from "supertest";
import { createApp } from "@mca/http";
import { CONFIG } from "@mca/shared";
import { registerPublic } from "./public.js";
import { openDb } from "../db.js";

const mk = () => { const db = openDb(":memory:"); return { db, app: createApp({ accessCode: "c", dailyCap: 1000, perMinute: 1000, mount: "/api/v1", routes: r => registerPublic(r, db) }) }; };
const H = { "x-access-code": "c" };
const who = { by: "Lan CS" };

describe("portal", () => {
  it("list: 32 item có nhóm + touch + stats; review=1 chỉ còn needsReview; ?group & ?q", async () => {
    const { app } = mk();
    const all = (await request(app).get("/api/v1/merchants").set(H).expect(200)).body;
    expect(all.items).toHaveLength(32); expect(typeof all.serverNow).toBe("string");
    expect(all.items[0]).toMatchObject({ id: "M-H00001", group: "B", stage: "ACTIVE", touch: { trigger: "soundbox_offline_while_selling", channel: "ai_call" }, careOverride: null, stats: { txn7d: expect.any(Number) } });
    const rv = (await request(app).get("/api/v1/merchants?review=1").set(H)).body.items;
    expect(rv.length).toBeGreaterThan(0); expect(rv.every((x: { confidence: number; needsReview: boolean }) => x.needsReview && x.confidence < 0.7)).toBe(true);
    expect((await request(app).get("/api/v1/merchants?group=A").set(H)).body.items.every((x: { group: string }) => x.group === "A")).toBe(true);
    expect((await request(app).get("/api/v1/merchants?q=tạp hóa minh").set(H)).body.items.map((x: { id: string }) => x.id)).toEqual(["M-H00002"]);
    await request(app).get("/api/v1/merchants?group=Z").set(H).expect(400);
  });
  it("lookup: theo id, SĐT hoặc 3 số cuối; ≤5; q lạ → rỗng", async () => {
    const { app } = mk();
    expect((await request(app).get("/api/v1/merchants/lookup?q=M-H00001").set(H).expect(200)).body.items).toEqual([{ id: "M-H00001", storeName: "Cơm Tấm Cô Ba", phoneMasked: "09xx xxx 801" }]);
    expect((await request(app).get("/api/v1/merchants/lookup?q=802").set(H)).body.items.map((x: { id: string }) => x.id)).toContain("M-H00002");
    expect((await request(app).get("/api/v1/merchants/lookup?q=zzz").set(H)).body.items).toEqual([]);
  });
  it("get = Merchant360; 404 với id lạ (kể cả tên prototype)", async () => {
    const { app } = mk();
    const d = (await request(app).get("/api/v1/merchants/M-H00001").set(H).expect(200)).body;
    expect(d).toMatchObject({ merchant: { id: "M-H00001", idLast4: "1037" }, row: { id: "M-H00001" }, segment: { group: "B" }, decision: { touch: { trigger: "soundbox_offline_while_selling" } }, audit: [] });
    expect(d.devices[0]).toMatchObject({ online: false, model: "MD711" }); expect(d.txnDaily.length).toBeGreaterThan(10); expect(d.touchpoints[0]).toMatchObject({ channel: "ai_call" });
    await request(app).get("/api/v1/merchants/constructor").set(H).expect(404, { error: "not_found" });
  });
  it("FR-04: sửa nhóm cần lý do + by; lưu override + audit; rời hàng chờ; null bỏ override", async () => {
    const { app } = mk();
    await request(app).patch("/api/v1/merchants/M-H00001/group").set(H).send({ group: "C", by: "Lan" }).expect(400);
    await request(app).patch("/api/v1/merchants/M-H00001/group").set(H).send({ group: "C", reason: "Chị Ba nhờ cháu làm hộ" }).expect(400);
    const d = (await request(app).patch("/api/v1/merchants/M-H00001/group").set(H).send({ group: "C", reason: "Chị Ba nhờ cháu làm hộ", ...who }).expect(200)).body;
    expect(d.merchant.segment).toMatchObject({ group: "C", confidence: 1 }); expect(d.merchant.groupOverride.reason).toBe("Chị Ba nhờ cháu làm hộ"); expect(d.row).toMatchObject({ careOverride: "C", overridden: true });
    expect(d.audit[0]).toMatchObject({ kind: "group_override", before: "B", after: "C", reason: "Chị Ba nhờ cháu làm hộ", actor: "Lan CS" });
    const rv = (await request(app).get("/api/v1/merchants?review=1").set(H)).body.items;
    expect(rv.some((x: { id: string }) => x.id === "M-H00001")).toBe(false);
    const cleared = (await request(app).patch("/api/v1/merchants/M-H00001/group").set(H).send({ group: null, reason: "Hoàn tác", ...who })).body;
    expect(cleared.merchant.groupOverride).toBeUndefined(); expect(cleared.merchant.segment.group).toBe("B");
    await request(app).patch("/api/v1/merchants/nope/group").set(H).send({ group: "C", reason: "không có", ...who }).expect(404);
  });
  it("FR-19: gỡ / khôi phục kèm lý do; /dnc liệt kê cả đã gỡ; planTouch đổi theo", async () => {
    const { app, db } = mk();
    const id = "M-000012"; // Lộc's seed DNC merchant
    const off = (await request(app).patch(`/api/v1/merchants/${id}/dnc`).set(H).send({ doNotCall: false, reason: "Merchant gọi lại xin nhận tin", ...who }).expect(200)).body;
    expect(off.merchant.flags.doNotCall).toBe(false); expect(off.decision.skipped).not.toBe("do_not_call");
    const list = (await request(app).get("/api/v1/dnc").set(H)).body.items;
    expect(list.find((x: { id: string }) => x.id === id)).toMatchObject({ doNotCall: false, reason: "Merchant gọi lại xin nhận tin" });
    expect(db.repos.audit.list("merchant", id)).toHaveLength(1);
    await request(app).patch(`/api/v1/merchants/${id}/dnc`).set(H).send({ doNotCall: true, reason: "x", ...who }).expect(400); // reason < 3 chars
  });
  it("FR-19: PATCH không đổi trạng thái → không ghi audit", async () => {
    const { app, db } = mk();
    await request(app).patch("/api/v1/merchants/M-000012/dnc").set(H).send({ doNotCall: true, reason: "Lại yêu cầu", ...who }).expect(200);
    expect(db.repos.audit.list("merchant", "M-000012")).toHaveLength(0);
  });
  it("US-08: hàng chờ list + nhận ca (409 lần 2) + done (409 not_taken)", async () => {
    const { app, db } = mk();
    const h = db.repos.handoffs.add({ merchantId: "M-H00002", callId: undefined, to: "CS_PAYMENT", reason: "Số tiền vượt ngưỡng", summary: "Chị hỏi khoản 6 triệu" });
    const open = (await request(app).get("/api/v1/handoffs").set(H)).body.items;
    expect(open.find((x: { id: number }) => x.id === h.id)).toMatchObject({ group: "A", team: "CS thanh toán", overdue: false, doneAt: null });
    await request(app).post(`/api/v1/handoffs/${h.id}/done`).set(H).send({ ...who, note: "chưa nhận mà" }).expect(409, { error: "not_taken" });
    await request(app).post(`/api/v1/handoffs/${h.id}/take`).set(H).send(who).expect(200);
    await request(app).post(`/api/v1/handoffs/${h.id}/take`).set(H).send({ by: "Minh" }).expect(409, { error: "already_taken" });
    expect((await request(app).get("/api/v1/handoffs?status=open").set(H)).body.items.some((x: { id: number }) => x.id === h.id)).toBe(false);
    await request(app).post(`/api/v1/handoffs/${h.id}/done`).set(H).send({ by: who.by }).expect(400);
    expect((await request(app).post(`/api/v1/handoffs/${h.id}/done`).set(H).send({ ...who, note: "Đã gọi lại chị" }).expect(200)).body).toMatchObject({ takenBy: "Lan CS", doneAt: expect.any(String) });
    expect((await request(app).get("/api/v1/handoffs?status=all").set(H)).body.items.find((x: { id: number }) => x.id === h.id)).toMatchObject({ storeName: "Tạp Hóa Minh Anh" });
    await request(app).post("/api/v1/handoffs/9999/done").set(H).send({ ...who, note: "không có" }).expect(404);
    await request(app).get("/api/v1/handoffs?team=NOPE").set(H).expect(400);
  });
  it("seed: 4 ca Lộc, ca quá SLA tự leo thang khi đọc (GET /handoffs) đúng một lần", async () => {
    const { app } = mk();
    const get = async () => (await request(app).get("/api/v1/handoffs?team=RISK").set(H)).body.items;
    const [risk] = await get(); expect(risk).toMatchObject({ to: "RISK", overdue: true, merchantId: "M-000003" });
    expect(risk.notifications.at(-1)).toMatchObject({ recipients: ["Risk", "Trưởng nhóm Risk"], message: `${risk.id} quá SLA chưa nhận; tự leo thang.` });
    expect((await get())[0].notifications.length).toBe(risk.notifications.length);
    expect((await request(app).get("/api/v1/handoffs").set(H)).body.items).toHaveLength(4);
  });
  it("calls: danh sách theo merchant (mới nhất trước, limit) + chi tiết cuộc gọi seed", async () => {
    const { app } = mk();
    const l = (await request(app).get("/api/v1/calls?merchantId=M-000003&limit=2").set(H).expect(200)).body.items;
    expect(l).toHaveLength(2); expect(l[0].startedAt >= l[1].startedAt).toBe(true); expect(l[0]).toMatchObject({ merchantId: "M-000003", source: "seed", ended: true });
    expect((await request(app).get("/api/v1/calls?limit=3").set(H)).body.items).toHaveLength(3);
    const v = (await request(app).get(`/api/v1/calls/${l[0].id}`).set(H).expect(200)).body;
    expect(v).toMatchObject({ merchantId: "M-000003", ended: true }); expect(v.transcript.length).toBeGreaterThan(0); expect(v.transcript[0].role).toMatch(/agent|merchant/);
    await request(app).get("/api/v1/calls?limit=0").set(H).expect(400);
  });
  it("settings: GET mặc định R39; PUT cần lý do + hợp lệ, ghi audit; sai miền → 400", async () => {
    const { app, db } = mk();
    expect((await request(app).get("/api/v1/settings").set(H).expect(200)).body).toMatchObject({ rules: { amountHandoffThreshold: 1_000_000, maxProactiveCalls30d: 2 }, updatedBy: "seed" });
    const put = (b: object) => request(app).put("/api/v1/settings").set(H).send(b);
    await put({ rules: { ...CONFIG, maxProactiveCalls30d: 3 }, reason: "Thử 3 cuộc/30 ngày" }).expect(400); // no `by`
    await put({ rules: { ...CONFIG, maxProactiveCalls30d: 9 }, reason: "Quá giới hạn", ...who }).expect(400);
    await put({ rules: { ...CONFIG, callWindow: { startHour: 22, endHour: 8 } }, reason: "Sai giờ", ...who }).expect(400);
    const ok = (await put({ rules: { ...CONFIG, maxProactiveCalls30d: 3 }, reason: "Thử 3 cuộc/30 ngày", ...who }).expect(200)).body;
    expect(ok).toMatchObject({ rules: { maxProactiveCalls30d: 3 }, updatedBy: "Lan CS" });
    expect(db.repos.audit.list("settings")[0]).toMatchObject({ actor: "Lan CS", kind: "settings_update", reason: "Thử 3 cuộc/30 ngày" });
    expect((await request(app).get("/api/v1/settings").set(H)).body.rules.maxProactiveCalls30d).toBe(3);
  });
  it("users: 5 người dùng demo", async () => {
    const { app } = mk();
    const u = (await request(app).get("/api/v1/users").set(H).expect(200)).body.items;
    expect(u).toHaveLength(5); expect(u[0]).toMatchObject({ id: "U-1", role: "OPS_TEAM", active: true });
  });
  it("sự cố (legacy broadcast-all, T7 thay): mở cho mọi merchant → touch incident; đóng → lastIncidentClosedAt", async () => {
    const { app, db } = mk();
    expect((await request(app).post("/api/v1/incident").set(H).send({ title: "Chậm thông báo", approvedMessage: "Dạ MoMo xin báo…", etaText: "14:00" }).expect(200)).body.affected).toBe(32);
    expect((await request(app).get("/api/v1/merchants/M-H00002").set(H)).body).toMatchObject({ decision: { touch: { trigger: "incident" } }, row: { flags: ["INCIDENT_AFFECTED"] }, incidents: [{ title: "Chậm thông báo", status: "NOTIFYING" }] });
    expect((await request(app).delete("/api/v1/incident").set(H).expect(200)).body.closed).toBe(32);
    expect(db.repos.profile.get("M-H00002")!.lastIncidentClosedAt).toBeDefined();
  });
  it("reset seed lại", async () => {
    const { app, db } = mk();
    db.repos.merchants.setDnc("M-H00001", true, "thử reset", "ops");
    await request(app).post("/api/v1/reset").set(H).expect(200, { merchants: 32 });
    expect(db.repos.profile.get("M-H00001")!.flags.doNotCall).toBe(false);
  });
  it("portal route cần x-access-code", async () => {
    const { app } = mk();
    await request(app).get("/api/v1/dnc").expect(401);
    await request(app).post("/api/v1/reset").expect(401);
    await request(app).get("/api/v1/settings").expect(401);
  });
  it("views/dashboard + incidents list; lookup q quá dài → 400", async () => {
    const { app } = mk();
    const v = (await request(app).get("/api/v1/views/dashboard").set(H).expect(200)).body;
    expect(v.groups.A + v.groups.B + v.groups.C).toBe(32); expect(v.illustrative.churnCaredVsHoldout).toBeDefined();
    const inc = (await request(app).get("/api/v1/incidents").set(H).expect(200)).body;
    expect(inc.items.length).toBe(5); expect(typeof inc.serverNow).toBe("string");
    await request(app).get(`/api/v1/merchants/lookup?q=${"x".repeat(41)}`).set(H).expect(400);
  });
});
