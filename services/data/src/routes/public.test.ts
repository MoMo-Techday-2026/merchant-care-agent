import { describe, it, expect } from "vitest";
import request from "supertest";
import { createApp } from "@mca/http";
import { CONFIG, demoNow } from "@mca/shared";
import { registerPublic } from "./public.js";
import { openDb } from "../db.js";
import { SEED_SLA_HOLD_MIN } from "../../seed/seed.js";

const NOW = demoNow(); // 12:00 VN: M-H00001's planned call stays inside the call window whatever the wall clock
const mk = (adminCode?: string) => { const db = openDb(":memory:", () => NOW); return { db, app: createApp({ accessCode: "c", dailyCap: 1000, perMinute: 1000, mount: "/api/v1", routes: r => registerPublic(r, db, adminCode) }) }; };
const H = { "x-access-code": "c" };
const who = { by: "Lan CS" };

describe("portal", () => {
  it("list: 66 item có nhóm + touch + stats; review=1 chỉ còn needsReview; ?group & ?q", async () => {
    const { app } = mk();
    const all = (await request(app).get("/api/v1/merchants").set(H).expect(200)).body;
    expect(all.items).toHaveLength(67); expect(typeof all.serverNow).toBe("string");
    expect(all.items[0]).toMatchObject({ id: "M-H00001", group: "B", stage: "ACTIVE", touch: { trigger: "soundbox_offline_while_selling", channel: "ai_call" }, careOverride: null, stats: { txn7d: expect.any(Number) } });
    const rv = (await request(app).get("/api/v1/merchants?review=1").set(H)).body.items;
    expect(rv.length).toBeGreaterThan(0); expect(rv.every((x: { confidence: { level: string; pct: number }; needsReview: boolean; reviewAudit?: true }) => x.needsReview && (x.reviewAudit || x.confidence.level === "Thấp" || x.confidence.pct < 70))).toBe(true);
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
    expect(d).toMatchObject({ merchant: { id: "M-H00001", phone: "09xx xxx 801" }, row: { id: "M-H00001" }, segment: { group: "B" }, decision: { touch: { trigger: "soundbox_offline_while_selling" } }, audit: [] });
    expect(d.merchant).not.toHaveProperty("idLast4"); // PII: verify_caller's secret stays on the internal route
    expect(d.devices[0]).toMatchObject({ online: false, model: "MD711" }); expect(d.txnDaily.length).toBeGreaterThan(10); expect(d.touchpoints[0]).toMatchObject({ channel: "ai_call" });
    await request(app).get("/api/v1/merchants/constructor").set(H).expect(404, { error: "not_found" });
  });
  it("Kế hoạch tiếp theo: openTeams = team đang giữ ticket chưa xong + hạn gần nhất, sớm nhất trước; ticket xong thì thôi", async () => {
    const { app, db } = mk(), row = async (id: string) => (await request(app).get(`/api/v1/merchants/${id}`).set(H).expect(200)).body.row;
    const fo = db.repos.handoffs.list(false, "FO").find(h => h.merchantId === "M4B-000003" && !h.doneAt)!;
    expect((await row("M4B-000003")).openTeams).toEqual([{ team: "Sale / FO", dueAt: fo.slaDueAt }]);
    const pay = db.repos.handoffs.add({ merchantId: "M4B-000003", to: "CS_PAYMENT", reason: "Tiền chưa về", summary: "s" });
    expect((await row("M4B-000003")).openTeams).toEqual([{ team: "CS thanh toán", dueAt: pay.slaDueAt }, { team: "Sale / FO", dueAt: fo.slaDueAt }]);
    expect((await row("M-H00001")).openTeams).toEqual([]);
    const list = (await request(app).get("/api/v1/merchants?q=M4B-000003").set(H)).body.items;
    expect(list[0]).toMatchObject({ openHandoffs: 2, openTeams: [{ team: "CS thanh toán" }, { team: "Sale / FO" }] });
  });
  it("sửa nhóm cần lý do + by; lưu override + audit; rời hàng chờ; null bỏ override", async () => {
    const { app } = mk();
    await request(app).patch("/api/v1/merchants/M-H00001/group").set(H).send({ group: "C", by: "Lan" }).expect(400);
    await request(app).patch("/api/v1/merchants/M-H00001/group").set(H).send({ group: "C", reason: "Chị Ba nhờ cháu làm hộ" }).expect(400);
    const d = (await request(app).patch("/api/v1/merchants/M-H00001/group").set(H).send({ group: "C", reason: "Chị Ba nhờ cháu làm hộ", ...who }).expect(200)).body;
    expect(d.merchant.segment).toMatchObject({ group: "C", confidence: { level: "Cao", pct: 100 } }); expect(d.merchant.groupOverride.reason).toBe("Chị Ba nhờ cháu làm hộ"); expect(d.row).toMatchObject({ careOverride: "C", overridden: true });
    expect(d.audit[0]).toMatchObject({ kind: "group_override", before: "B", after: "C", reason: "Chị Ba nhờ cháu làm hộ", actor: "Lan CS" });
    const rv = (await request(app).get("/api/v1/merchants?review=1").set(H)).body.items;
    expect(rv.some((x: { id: string }) => x.id === "M-H00001")).toBe(false);
    const cleared = (await request(app).patch("/api/v1/merchants/M-H00001/group").set(H).send({ group: null, reason: "Hoàn tác", ...who })).body;
    expect(cleared.merchant.groupOverride).toBeUndefined(); expect(cleared.merchant.segment.group).toBe("B");
    await request(app).patch("/api/v1/merchants/nope/group").set(H).send({ group: "C", reason: "không có", ...who }).expect(404);
  });
  it("không gọi: gỡ / khôi phục kèm lý do; /dnc liệt kê cả đã gỡ; planTouch đổi theo", async () => {
    const { app, db } = mk();
    const id = "M-000012"; // the base seed's DNC merchant
    const off = (await request(app).patch(`/api/v1/merchants/${id}/dnc`).set(H).send({ doNotCall: false, reason: "Merchant gọi lại xin nhận tin", ...who }).expect(200)).body;
    expect(off.merchant.flags.doNotCall).toBe(false); expect(off.decision.skipped).not.toBe("do_not_call");
    const list = (await request(app).get("/api/v1/dnc").set(H)).body.items;
    expect(list.find((x: { id: string }) => x.id === id)).toMatchObject({ doNotCall: false, reason: "Merchant gọi lại xin nhận tin" });
    expect(db.repos.audit.list("merchant", id)).toHaveLength(1);
    await request(app).patch(`/api/v1/merchants/${id}/dnc`).set(H).send({ doNotCall: true, reason: "x", ...who }).expect(400); // reason < 3 chars
  });
  it("không gọi: PATCH không đổi trạng thái → không ghi audit", async () => {
    const { app, db } = mk();
    await request(app).patch("/api/v1/merchants/M-000012/dnc").set(H).send({ doNotCall: true, reason: "Lại yêu cầu", ...who }).expect(200);
    expect(db.repos.audit.list("merchant", "M-000012")).toHaveLength(0);
  });
  it("Admin nhận và đóng được ca của mọi hàng chờ (CS, Sale/FO, Ops)", async () => {
    const { app, db } = mk(), admin = { by: "VŨ THANH HÀ" };
    for (const to of ["TELESALE", "FO", "CS_PAYMENT"] as const) {
      const h = db.repos.handoffs.add({ merchantId: "M-H00002", callId: undefined, to, reason: "Gọi không xử lý được", summary: "Cần người làm" });
      await request(app).post(`/api/v1/handoffs/${h.id}/take`).set(H).send(admin).expect(200);
      await request(app).post(`/api/v1/handoffs/${h.id}/done`).set(H).send({ ...admin, note: "Đã xử lý xong cho quán", result: "done_for_merchant" }).expect(200);
    }
  });
  it("hàng chờ list + nhận ca (409 lần 2) + done (409 not_taken)", async () => {
    const { app, db } = mk();
    const h = db.repos.handoffs.add({ merchantId: "M-H00002", callId: undefined, to: "CS_PAYMENT", reason: "Số tiền vượt ngưỡng", summary: "Chị hỏi khoản 6 triệu" });
    const open = (await request(app).get("/api/v1/handoffs").set(H)).body.items;
    expect(open.find((x: { id: number }) => x.id === h.id)).toMatchObject({ group: "A", team: "CS thanh toán", overdue: false, doneAt: null });
    const ops = { by: "ĐINH QUỐC BẢO" }; // CS_PAYMENT sits in Ops team's queue
    await request(app).post(`/api/v1/handoffs/${h.id}/done`).set(H).send({ ...ops, note: "chưa nhận mà", result: "merchant_guided" }).expect(409, { error: "not_taken" });
    await request(app).post(`/api/v1/handoffs/${h.id}/take`).set(H).send({ by: "LÂM GIA HÂN" }).expect(403); // Telesale only views this queue
    await request(app).post(`/api/v1/handoffs/${h.id}/take`).set(H).send(ops).expect(200);
    await request(app).post(`/api/v1/handoffs/${h.id}/take`).set(H).send({ by: "TRẦN BẢO VY" }).expect(409, { error: "already_taken" });
    expect((await request(app).get("/api/v1/handoffs?status=open").set(H)).body.items.some((x: { id: number }) => x.id === h.id)).toBe(false);
    await request(app).post(`/api/v1/handoffs/${h.id}/done`).set(H).send({ by: ops.by }).expect(400);
    await request(app).post(`/api/v1/handoffs/${h.id}/done`).set(H).send({ by: "TRẦN BẢO VY", note: "Tôi đóng thay", result: "merchant_guided" }).expect(403); // not the claimer
    expect((await request(app).post(`/api/v1/handoffs/${h.id}/done`).set(H).send({ ...ops, note: "Đã gọi lại chị", result: "merchant_guided" }).expect(200)).body).toMatchObject({ takenBy: "ĐINH QUỐC BẢO", doneAt: expect.any(String) });
    expect((await request(app).get("/api/v1/handoffs?status=all").set(H)).body.items.find((x: { id: number }) => x.id === h.id)).toMatchObject({ storeName: "Tạp Hóa Minh Anh" });
    await request(app).post("/api/v1/handoffs/9999/done").set(H).send({ ...who, note: "không có", result: "not_done" }).expect(404);
    await request(app).get("/api/v1/handoffs?team=NOPE").set(H).expect(400);
  });
  it("seed: 4 ca mẫu + hàng đợi công việc, ca quá SLA tự leo thang khi đọc (GET /handoffs) đúng một lần", async () => {
    let t = NOW.getTime();
    const db = openDb(":memory:", () => new Date(t)), app = createApp({ accessCode: "c", dailyCap: 1000, perMinute: 1000, mount: "/api/v1", routes: r => registerPublic(r, db) });
    const get = async () => (await request(app).get("/api/v1/handoffs?team=RISK").set(H)).body.items;
    expect((await get()).find((h: { merchantId: string }) => h.merchantId === "M-000003")).toMatchObject({ overdue: false }); // right after a reset: held (seed.ts SEED_SLA_HOLD_MIN)
    t += (SEED_SLA_HOLD_MIN + 1) * 60_000;
    const risk = (await get()).find((h: { merchantId: string }) => h.merchantId === "M-000003"); expect(risk).toMatchObject({ to: "RISK", overdue: true, priority: "normal" });
    expect(risk.notifications.at(-1)).toMatchObject({ recipients: ["Rủi ro", "Trưởng nhóm Rủi ro"], message: "Quá SLA chưa có người nhận, đã tự báo:" });
    expect((await get()).find((h: { id: number }) => h.id === risk.id).notifications.length).toBe(risk.notifications.length);
    expect((await request(app).get("/api/v1/handoffs").set(H)).body.items).toHaveLength(10); // 4 from loc29.json + 6 open seed tickets (seed/tickets.ts)
  });
  it("calls: danh sách theo merchant (mới nhất trước, limit) + chi tiết cuộc gọi seed", async () => {
    const { app } = mk();
    const l = (await request(app).get("/api/v1/calls?merchantId=M-000003&limit=2").set(H).expect(200)).body.items;
    expect(l).toHaveLength(2); expect(l[0].startedAt >= l[1].startedAt).toBe(true); expect(l[0]).toMatchObject({ merchantId: "M-000003", source: "seed", ended: true });
    expect((await request(app).get("/api/v1/calls?limit=3").set(H)).body.items).toHaveLength(3);
    const v = (await request(app).get(`/api/v1/calls/${l[0].id}`).set(H).expect(200)).body;
    expect(v).toMatchObject({ merchantId: "M-000003", ended: true }); expect(v.transcript.length).toBeGreaterThan(0); expect(v.transcript[0].role).toMatch(/agent|merchant/);
    await request(app).get("/api/v1/calls?limit=0").set(H).expect(400);
    // Lịch sử cuộc gọi ở Hub lọc theo ngày trên danh sách này: lấy được hơn 100 cuộc, tối đa 500
    expect((await request(app).get("/api/v1/calls?limit=500").set(H).expect(200)).body.items.length).toBeGreaterThan(100);
    await request(app).get("/api/v1/calls?limit=501").set(H).expect(400);
  });
  it("calls: mới nhất lên đầu ở nhật ký, Merchant 360 và bảng đang diễn ra; cùng giờ bắt đầu thì theo mã", async () => {
    const { app, db } = mk();
    const at = (min: number) => new Date(NOW.getTime() + min * 60_000).toISOString();
    const ins = db.raw.prepare(`INSERT INTO calls(id, merchant_id, direction, "trigger", started_at, ended) VALUES(?, 'M-000003', 'inbound', 'inbound', ?, ?)`);
    ins.run("z-old", at(-60 * 24 * 60), 1); ins.run("b-tie", at(-2), 0); ins.run("c-new", at(-1), 0); ins.run("a-tie", at(-2), 0); // inserted out of order
    type C = { id: string; startedAt: string };
    const newestFirst = (xs: C[]) => xs.every((c, i) => i === 0 || xs[i - 1]!.startedAt > c.startedAt || (xs[i - 1]!.startedAt === c.startedAt && xs[i - 1]!.id < c.id));
    const get = async (p: string) => (await request(app).get(`/api/v1${p}`).set(H).expect(200)).body;
    const mine = (await get("/calls?merchantId=M-000003")).items as C[], m360 = (await get("/merchants/M-000003")).calls as C[];
    for (const xs of [mine, m360, (await get("/calls?limit=100")).items as C[], (await get("/calls/active")).items as C[]]) expect(newestFirst(xs), xs.map(c => c.id).join(",")).toBe(true);
    expect(mine.map(c => c.id).slice(0, 3)).toEqual(["c-new", "a-tie", "b-tie"]); expect(mine.at(-1)!.id).toBe("z-old"); expect(m360.map(c => c.id)).toEqual(mine.map(c => c.id));
    expect((await get("/calls/active")).items.map((c: C) => c.id).filter((id: string) => id.endsWith("-tie") || id === "c-new")).toEqual(["c-new", "a-tie", "b-tie"]);
  });
  it("calls/:id: mỗi câu thoại có giờ nói (ISO), tăng dần trong cuộc gọi; cuộc gọi trực tiếp lấy giờ ghi lượt; ai-service đọc lời thoại không kèm giờ", async () => {
    const { app, db } = mk();
    const get = async (p: string) => (await request(app).get(`/api/v1${p}`).set(H).expect(200)).body;
    for (const { id } of (await get("/calls?limit=100")).items as { id: string }[]) {
      const v = (await get(`/calls/${id}`)) as { startedAt: string; transcript: { at?: string }[] };
      const at = v.transcript.map(l => l.at);
      expect(at.every(a => typeof a === "string" && !Number.isNaN(Date.parse(a))), id).toBe(true);
      expect(at.every((a, i) => i === 0 || a! > at[i - 1]!), id).toBe(true); // seeded lines: a few seconds apart
      if (at.length) expect(at[0]! >= v.startedAt, id).toBe(true);
    }
    db.repos.calls.commitTurn("live-1", { expectedSeq: 0, merchantId: "M-000002", direction: "inbound", trigger: "inbound", reason: "Merchant gọi tổng đài", startedAt: NOW.toISOString(), agentState: {},
      lines: [{ role: "merchant", text: "alo em" }, { role: "agent", text: "Dạ em nghe" }], actions: [], ended: false, patch: {} });
    expect((await get("/calls/live-1")).transcript).toEqual([{ role: "merchant", text: "alo em", at: NOW.toISOString() }, { role: "agent", text: "Dạ em nghe", at: NOW.toISOString() }]);
    db.raw.prepare("UPDATE call_lines SET at = NULL WHERE call_id = 'live-1' AND idx = 1").run();
    expect((await get("/calls/live-1")).transcript[1]).toEqual({ role: "agent", text: "Dạ em nghe" }); // no stored time: no time shown
    expect(db.repos.calls.get("live-1")!.transcript).toEqual([{ role: "merchant", text: "alo em" }, { role: "agent", text: "Dạ em nghe" }]);
  });
  it("settings: GET mặc định; PUT chỉ Admin (403 trước mọi lỗi khác), cần lý do + hợp lệ, ghi audit; sai miền → 400", async () => {
    const { app, db } = mk(), admin = { by: "VŨ THANH HÀ" };
    expect((await request(app).get("/api/v1/settings").set(H).expect(200)).body).toMatchObject({ rules: { amountHandoffThreshold: 1_000_000, maxProactiveCalls30d: 2, auditRatePct: 5 }, updatedBy: "Hệ thống" });
    const put = (b: object) => request(app).put("/api/v1/settings").set(H).send(b);
    await put({ rules: { ...CONFIG, maxProactiveCalls30d: 3 }, reason: "Thử 3 cuộc/30 ngày" }).expect(403); // no `by`
    for (const by of ["Lan CS", "OPS_TEAM", "ĐINH QUỐC BẢO", "TELESALE", "Người lạ"]) await put({ rules: { ...CONFIG, maxProactiveCalls30d: 1 }, reason: "Thử 1 cuộc/30 ngày", by })
      .expect(403, { error: "forbidden", message: "Chỉ Admin được đổi cấu hình chung." });
    await put({ rules: { ...CONFIG, maxProactiveCalls30d: 3 }, reason: "Quá giới hạn", ...admin }).expect(400);
    await put({ rules: { ...CONFIG, callWindow: { startHour: 22, endHour: 8 } }, reason: "Sai giờ", ...admin }).expect(400);
    await put({ rules: { ...CONFIG, auditRatePct: 21 }, reason: "Kiểm quá nhiều", ...admin }).expect(400);
    const ok = (await put({ rules: { ...CONFIG, maxProactiveCalls30d: 1 }, reason: "Thử 1 cuộc/30 ngày", ...admin }).expect(200)).body;
    expect(ok).toMatchObject({ rules: { maxProactiveCalls30d: 1 }, updatedBy: "VŨ THANH HÀ" });
    expect(db.repos.audit.list("settings")[0]).toMatchObject({ actor: "VŨ THANH HÀ", kind: "settings_update", reason: "Thử 1 cuộc/30 ngày" });
    // a form opened on an older version cannot write back over a newer save (e.g. an approved threshold)
    await put({ rules: { ...CONFIG, maxProactiveCalls30d: 2 }, reason: "Tab cũ", by: "ADMIN", expectedUpdatedAt: "2020-01-01T00:00:00.000Z" })
      .expect(409, { error: "stale_settings", message: "Cấu hình vừa được đổi ở nơi khác. Tải lại trang rồi sửa lại." });
    await put({ rules: { ...CONFIG, maxProactiveCalls30d: 1 }, reason: "Tab mới", by: "ADMIN", expectedUpdatedAt: ok.updatedAt }).expect(200);
    expect((await request(app).get("/api/v1/settings").set(H)).body.rules.maxProactiveCalls30d).toBe(1);
  });
  it("users: 5 người dùng mẫu", async () => {
    const { app } = mk();
    const u = (await request(app).get("/api/v1/users").set(H).expect(200)).body.items;
    expect(u).toHaveLength(5); expect(u[0]).toMatchObject({ id: "U-1", role: "OPS_TEAM", active: true });
  });
  it("reset seed lại khi có đúng x-admin-code", async () => {
    const { app, db } = mk("admin-1");
    db.repos.merchants.setDnc("M-H00001", true, "thử reset", "ops");
    await request(app).post("/api/v1/reset").set(H).expect(403, { error: "admin_code" });
    await request(app).post("/api/v1/reset").set({ ...H, "x-admin-code": "admin-2" }).expect(403, { error: "admin_code" });
    expect(db.repos.profile.get("M-H00001")!.flags.doNotCall).toBe(true);
    await request(app).post("/api/v1/reset").set({ ...H, "x-admin-code": "admin-1" }).expect(200, { merchants: 67 });
    expect(db.repos.profile.get("M-H00001")!.flags.doNotCall).toBe(false);
  });
  it("ADMIN_CODE không đặt → Reset tắt", async () => {
    const { app } = mk();
    await request(app).post("/api/v1/reset").set({ ...H, "x-admin-code": "" }).expect(403, { error: "reset_disabled" });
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
    expect(v.groups.A + v.groups.B + v.groups.C).toBe(67); expect(v).not.toHaveProperty("illustrative"); expect(v.resolution).toHaveLength(4);
    const inc = (await request(app).get("/api/v1/incidents").set(H).expect(200)).body;
    expect(inc.items.length).toBe(5); expect(typeof inc.serverNow).toBe("string");
    await request(app).get(`/api/v1/merchants/lookup?q=${"x".repeat(41)}`).set(H).expect(400);
  });
  it("master-data: catalog 12 nhóm / 79 trường (bộ trường mới + ML prediction); list 66 dòng, phân trang, zod; mask; nhiều cửa hàng", async () => {
    const { app } = mk();
    const cat = (await request(app).get("/api/v1/master-data/catalog").set(H).expect(200)).body;
    expect(cat.groups).toHaveLength(12); expect(cat.fields).toHaveLength(79); expect(cat.fields[0].key).toBe("mid"); expect(cat.groups[0].name).toBe("ML prediction");
    const first = (await request(app).get("/api/v1/master-data").set(H).expect(200)).body;
    expect(first).toMatchObject({ total: 67, page: 1, size: 20 }); expect(first.items).toHaveLength(20);
    expect((await request(app).get("/api/v1/master-data?page=4&size=20").set(H)).body.items).toHaveLength(7);
    await request(app).get("/api/v1/master-data?size=51").set(H).expect(400);
    await request(app).get("/api/v1/master-data?group=Z").set(H).expect(400);
    expect((await request(app).get("/api/v1/master-data?q=bun bo an nhien").set(H)).body.items.map((x: { id: string }) => x.id)).toContain("M4B-000004");
    const form = (await request(app).get("/api/v1/master-data?source=Đăng ký từ form").set(H)).body;
    expect(form.total).toBe(2); expect(form.items.every((x: { source: string }) => x.source === "Đăng ký từ form")).toBe(true);
    const all = (await request(app).get("/api/v1/master-data?size=50").set(H)).body;
    const txt = JSON.stringify(all); expect(txt).not.toMatch(/0900\d{6}/); expect(txt).not.toContain("WALLET-");
    const multi = (await request(app).get("/api/v1/master-data?q=M4B-000024").set(H)).body.items[0];
    expect(multi.stores).toHaveLength(3); expect(multi.values.storeCode).toContain(" · "); expect(multi.values.mid).toBe("M4B-000024");
    expect(txt).toContain("Chưa có dữ liệu");
  });
  it("master-data nhóm 12: điểm mới nhất trong bảng predictions theo %, cửa hàng có loa mới có điểm pin, merchant chưa được chấm hiện —; không ghi vào master_data", async () => {
    const { app, db } = mk(), NONE = "Chưa có dữ liệu";
    const newest = (id: string) => Object.fromEntries(db.repos.urgency.predictions(id).map(x => [x.model, `${Math.round(x.p * 100)}%`]));
    const rowOf = async (id: string) => (await request(app).get(`/api/v1/master-data?q=${id}`).set(H).expect(200)).body.items.find((x: { id: string }) => x.id === id);
    // list: every row of a page carries its merchant's newest churn; a single-store merchant with a speaker its newest battery
    const items = (await request(app).get("/api/v1/master-data?size=50").set(H).expect(200)).body.items as { id: string; values: Record<string, string>; stores: { values: Record<string, string> }[] }[];
    for (const r of items) expect(r.values.churnPrediction, r.id).toBe(newest(r.id).churn);
    const one = items.find(r => r.stores.length === 1 && r.values.serial !== NONE)!;
    expect(one.values.batteryIssuePrediction).toBe(newest(one.id).battery); expect(one.values.batteryIssuePrediction).toMatch(/^\d+%$/);
    const noSpeaker = (await rowOf("M4B-000015")).stores[0].values; // a store with no speaker yet: battery stays empty
    expect([noSpeaker.serial, noSpeaker.batteryIssuePrediction]).toEqual([NONE, NONE]);
    // single merchant (Xem hồ sơ): the newest row wins, not the highest
    const at = (min: number) => new Date(NOW.getTime() + min * 60_000).toISOString(), ins = db.raw.prepare("INSERT INTO predictions(merchant_id, model, p, reasons, version, scored_at) VALUES(?, ?, ?, '[]', 'minh họa 1.0', ?)");
    ins.run(one.id, "churn", 0.91, at(-1)); ins.run(one.id, "churn", 0.42, at(0)); ins.run(one.id, "battery", 0.07, at(0));
    const r = await rowOf(one.id);
    expect([r.values.churnPrediction, r.values.batteryIssuePrediction, r.stores[0].values.churnPrediction, r.stores[0].values.batteryIssuePrediction]).toEqual(["42%", "7%", "42%", "7%"]);
    // none yet: registered after the last daily run
    const reg = { storeName: "Bánh Mì Cô Hoa", industry: "Ăn uống", businessType: "Hộ kinh doanh", ownerName: "Phạm Thị Hoa", phone: "0912345678", province: "TP. Hồ Chí Minh", district: "Quận 10",
      ward: "Phường 12", street: "Ba Tháng Hai", houseNumber: "215A", addressType: "Địa chỉ cố định", operator: "Chủ cửa hàng", purchaseChannel: "Tự mua in-app", serial: "MM26-NEW-0001", model: "Y6W", acceptedTerms: true };
    const id = (await request(app).post("/api/v1/merchants").set(H).send(reg).expect(201)).body.id as string, fresh = await rowOf(id);
    expect([fresh.values.serial, fresh.values.churnPrediction, fresh.values.batteryIssuePrediction]).toEqual(["MM26-NEW-0001", "—", "—"]);
    expect(db.raw.prepare("SELECT count(*) AS n FROM merchants WHERE master_data LIKE '%Prediction%'").get()).toEqual({ n: 0 });
  });
  it("master-data: doNotContact theo cờ do_not_call đang sống, không theo master_data", async () => {
    const { app, db } = mk(), dnc = async (id: string) => (await request(app).get(`/api/v1/master-data?q=${id}`).set(H)).body.items[0].values.doNotContact;
    const stored = (id: string) => (JSON.parse((db.raw.prepare("SELECT master_data FROM merchants WHERE id = ?").get(id) as { master_data: string }).master_data)).profile.doNotContact;
    expect([stored("M-H00001"), stored("M-000012")]).toEqual(["Không", "Có"]);
    db.repos.merchants.setDnc("M-H00001", true, "khách xin ngừng gọi", "ops"); db.repos.merchants.setDnc("M-000012", false, "khách cho gọi lại", "ops");
    expect([await dnc("M-H00001"), await dnc("M-000012")]).toEqual(["Có", "Không"]);
    expect([stored("M-H00001"), stored("M-000012")]).toEqual(["Không", "Có"]); // master_data untouched: the live flag wins
  });
});
