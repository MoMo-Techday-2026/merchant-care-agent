import { afterEach, describe, it, expect, vi } from "vitest";
import request from "supertest";
import { createApp } from "@mca/http";
import { demoNow, type NewMerchantBody } from "@mca/shared";
import { registerPublic } from "./routes/public.js";
import { openDb } from "./db.js";
import { HERO_IDS } from "../seed/heroes.js";

// D7: a merchant registered through the form is labelled, planned, touched in-app / called on the Hub tick and re-scored, with no manual step. 12:00 VN.
const START = demoNow().getTime(), DAY = 86_400_000, TICK = 121_000; // > SIM_INTERVAL_SEC (120 s)
const mk = () => {
  const clock = { t: START };
  const db = openDb(":memory:", () => new Date(clock.t));
  db.raw.exec("DELETE FROM schedules");
  return { clock, db, app: createApp({ accessCode: "c", dailyCap: 1000, perMinute: 1000, mount: "/api/v1", routes: r => registerPublic(r, db) }) };
};
const H = { "x-access-code": "c" };
const SELF: NewMerchantBody = { storeName: "Bánh Mì Cô Hoa", industry: "Ăn uống", businessType: "Hộ kinh doanh", segment: "MicroSME", ownerName: "Phạm Thị Hoa", phone: "0912345678",
  province: "TP. Hồ Chí Minh", district: "Quận 10", ward: "Phường 12", street: "Ba Tháng Hai", houseNumber: "215A", addressType: "Địa chỉ cố định", operator: "Chủ cửa hàng",
  purchaseChannel: "Tự mua in-app", registeredBy: "Tự đăng ký", serial: "MM26-NEW-0001", model: "Y6W", acceptedTerms: true };
const SALE: NewMerchantBody = { ...SELF, storeName: "Tạp Hóa Anh Tuấn", ownerName: "Đỗ Văn Tuấn", phone: "0987654321", purchaseChannel: "Qua Sale", registeredBy: "Sale đăng ký hộ", serial: undefined, model: undefined };
const touches = (db: ReturnType<typeof openDb>, id: string) =>
  db.raw.prepare("SELECT channel, \"trigger\", outcome, proactive, counts_toward_cap AS cap, summary FROM touchpoints WHERE merchant_id = ? ORDER BY id").all(id).map(r => ({ ...r }));
const ENRICH = { issue: "soundbox" as const, actionTaken: "Gửi hướng dẫn gắn loa", selfResolved: true, selfServiceOutcome: "succeeded" as const, needsHuman: false,
  summary: "Tự gắn loa theo hướng dẫn", sentiment: "positive" as const, satisfaction1to5: 5, doNotCallRequested: false };
const NO_CHARGE = { guards: { noCharge: true } }; // what the ai-service stores on every traffic call (routes.ts traffic → callService background)
/** The next outbound traffic turn claims the merchant's planned call; the agent sends the map guide; Enrich: self-fixed. */
async function plannedCall(db: ReturnType<typeof openDb>, clock: { t: number }, id: string) {
  const { schedules, calls } = db.repos;
  db.raw.exec("INSERT OR REPLACE INTO meta(k, v) VALUES('trafficDir', 'inbound')"); // the last background call was inbound: this turn calls out
  const claim = schedules.claimTraffic(false)!;
  expect(claim).toMatchObject({ merchantId: id, direction: "outbound" }); // never called + newest: first in line
  expect(calls.get(claim.callId)).toMatchObject({ trigger: "map_reminder", direction: "outbound", ended: false });
  calls.commitTurn(claim.callId, { expectedSeq: 0, merchantId: id, direction: "outbound", trigger: "map_reminder", reason: "Chưa map loa sau 2 ngày", startedAt: new Date(clock.t).toISOString(),
    agentState: NO_CHARGE, lines: [{ role: "agent", text: "Dạ em là trợ lý AI của MoMo" }, { role: "merchant", text: "Ừ em gửi hướng dẫn đi" }],
    actions: [{ tool: "send_self_service_link", input: { topic: "map" }, result: JSON.stringify({ sent: true }) }], ended: true, patch: {} });
  expect(calls.finish(claim.callId, { enrich: ENRICH, enrichFailed: false })).toMatchObject({ groupBefore: "B", groupAfter: "B" });
}
afterEach(() => { vi.unstubAllEnvs(); });

describe("D7 new-merchant autopilot", () => {
  it("tự đăng ký + mua in-app: nhãn tạm B+ → tin chào mừng in-app trên tick (một lần) → sau 3 ngày nhắc gắn loa in-app (một lần)", async () => {
    vi.stubEnv("SIM_TRAFFIC", "on");
    const { clock, db, app } = mk(), { schedules } = db.repos;
    const { id } = (await request(app).post("/api/v1/merchants").set(H).send(SELF).expect(201)).body;
    expect(id).toMatch(/^M4B-[0-9A-F]{10}$/);
    const d = (await request(app).get(`/api/v1/merchants/${id}`).set(H).expect(200)).body;
    expect(d.row).toMatchObject({ group: "B", band: "B+", provisional: true, needsReview: true, salutation: "chị Hoa", phoneMasked: "09xx xxx 678", industry: "FNB", province: "TP.HCM" });
    expect(d.merchant.master).toMatchObject({ source: "Đăng ký từ form", profile: { registeredBy: "Tự đăng ký", walletId: `••••${id.slice(-4)}`, phone: "09xx xxx 678" }, stores: [{ code: `CH-${id.slice(4)}`, data: { serial: "MM26-NEW-0001", address: "215A Ba Tháng Hai, Phường 12, Quận 10, TP. Hồ Chí Minh" } }] });
    expect(d.devices).toMatchObject([{ id: `DEV-${id}`, connection: "WIFI", online: true, batteryPct: 100 }]);
    expect(d.decision.touch).toMatchObject({ trigger: "welcome", channel: "in_app" });
    expect(d.audit[0]).toMatchObject({ kind: "merchant_created", actor: "M4B", after: SELF.storeName, reason: "Đăng ký từ form" });

    expect(schedules.claimTraffic(true)).toBeNull(); // the Hub tick with no LLM budget still sends in-app
    expect(touches(db, id)).toEqual([{ channel: "in_app", trigger: "welcome", outcome: "sent", proactive: 1, cap: 0, summary: "Chào mừng anh/chị dùng loa MoMo: hướng dẫn gắn loa vào cửa hàng" }]);
    clock.t += TICK; schedules.claimTraffic(true);
    expect(touches(db, id)).toHaveLength(1);

    clock.t = START + 3 * DAY;
    expect((await request(app).get(`/api/v1/merchants/${id}`).set(H)).body.decision.touch).toMatchObject({ trigger: "map_reminder", channel: "in_app" }); // B+ → in-app first (D6)
    schedules.claimTraffic(true); clock.t += TICK; schedules.claimTraffic(true);
    expect(touches(db, id).map(t => t.trigger)).toEqual(["welcome", "map_reminder"]);
    expect((await request(app).get("/api/v1/merchants").set(H)).body.items.find((r: { id: string }) => r.id === id).lastTouchAt).toBe(new Date(START + 3 * DAY).toISOString());
  });

  it("tự đăng ký chưa có loa: tin in-app chào mừng + hướng dẫn đặt loa, không nói gắn loa", async () => {
    vi.stubEnv("SIM_TRAFFIC", "on");
    const { db, app } = mk(), { schedules } = db.repos;
    const { id } = (await request(app).post("/api/v1/merchants").set(H).send({ ...SELF, serial: undefined, model: undefined }).expect(201)).body;
    expect((await request(app).get(`/api/v1/merchants/${id}`).set(H)).body.decision.touch).toMatchObject({ trigger: "welcome", reason: "Mới đăng ký, chưa có loa", channel: "in_app" });
    schedules.claimTraffic(true);
    expect(touches(db, id)).toMatchObject([{ trigger: "welcome", summary: "Chào mừng anh/chị đến với MoMo: hướng dẫn đặt loa báo tiền cho cửa hàng" }]);
  });

  it("Sale đăng ký hộ: B tạm → sau 3 ngày gọi AI nhắc gắn loa; tick gọi ra nhận merchant mới trước; Enrich tự xử lý → chấm lại B+ trên Hub", async () => {
    vi.stubEnv("SIM_TRAFFIC", "on");
    const { clock, db, app } = mk(), { schedules, calls } = db.repos;
    const { id } = (await request(app).post("/api/v1/merchants").set(H).send({ ...SALE, by: "Sale Minh" }).expect(201)).body;
    const d0 = (await request(app).get(`/api/v1/merchants/${id}`).set(H)).body;
    expect(d0.row).toMatchObject({ group: "B", band: null, provisional: true, salutation: "anh Tuấn" });
    expect(d0.devices).toEqual([]);
    expect(d0.row.stage).toBe("REGISTERED"); // no speaker yet: never "Đã đặt loa"
    expect(d0.audit[0]).toMatchObject({ kind: "merchant_created", actor: "Sale Minh" });
    expect(d0.segment).toMatchObject({ coverage: 3.5 }); expect(d0.segment.score).toBeCloseTo(-0.23, 2); // P4 −0.5 (w 1.5), P6 −0.5 (w 2)

    clock.t = START + 3 * DAY;
    expect((await request(app).get(`/api/v1/merchants/${id}`).set(H)).body.decision.touch).toMatchObject({ trigger: "map_reminder", reason: "Chưa có loa sau 2 ngày đăng ký", channel: "ai_call" });
    await plannedCall(db, clock, id);

    const d1 = (await request(app).get(`/api/v1/merchants/${id}`).set(H)).body;
    expect(d1.merchant.master.stores[0].data.ticketResult).toBe("Tự xử lý");
    expect(d1.segment).toMatchObject({ group: "B", band: "B+", provisional: true, coverage: 7.5 }); // + K1 (w 4); A needs two strong layer-1–2 signals; W12 4 < 6
    expect(d1.segment.score).toBeCloseTo(0.54, 2);
    expect(touches(db, id).at(-1)).toMatchObject({ channel: "ai_call", trigger: "map_reminder", outcome: "completed" });
    expect((await request(app).get("/api/v1/merchants").set(H)).body.items.find((r: { id: string }) => r.id === id)).toMatchObject({ band: "B+", group: "B" });
  });

  it("tự đăng ký nhưng người nhà dùng, mua qua đại lý: B → cuộc gọi kế hoạch (cuộc gọi nền, noCharge) vẫn chấm lại; cuộc gọi đến ngẫu nhiên thì không", async () => {
    vi.stubEnv("SIM_TRAFFIC", "on");
    const { clock, db, app } = mk(), { calls, profile } = db.repos;
    const { id } = (await request(app).post("/api/v1/merchants").set(H).send({ ...SELF, phone: "0911222333", purchaseChannel: "Đại lý", operator: "Người nhà" }).expect(201)).body;
    const before = profile.get(id)!.segment!;
    expect(before).toMatchObject({ group: "B", provisional: true }); expect(before.band).toBeUndefined();
    clock.t = START + 3 * DAY;
    await plannedCall(db, clock, id);
    const after = profile.get(id)!;
    expect(after.master!.stores[0]!.data.ticketResult).toBe("Tự xử lý");
    expect(after.segment!.coverage).toBe(before.coverage! + 4); expect(after.segment!.score!).toBeGreaterThan(before.score!);
    expect(after.callLog.at(-1)!.background).toBeUndefined(); // a planned touch counts as a contact (K4/C3)

    clock.t += 10 * 60_000; // random inbound traffic: logged, never measured
    calls.commitTurn("rnd", { expectedSeq: 0, merchantId: id, direction: "inbound", trigger: "inbound", reason: "Merchant gọi tổng đài", startedAt: new Date(clock.t).toISOString(), agentState: NO_CHARGE,
      lines: [{ role: "merchant", text: "loa lại không kêu" }], actions: [{ tool: "schedule_fo", input: {}, result: JSON.stringify({ scheduled: true }) }], ended: true, patch: {} });
    calls.finish("rnd", { enrich: { ...ENRICH, selfResolved: false, selfServiceOutcome: "failed" }, enrichFailed: false });
    const last = profile.get(id)!;
    expect(last.master).toEqual(after.master); expect(last.callLog.at(-1)).toMatchObject({ id: "rnd", background: true });
    expect((await request(app).get("/api/v1/merchants").set(H)).body.items.find((r: { id: string }) => r.id === id).score).toBeCloseTo(after.segment!.score!, 6);
  });

  it("zod: thiếu đồng ý điều khoản / SĐT sai → 400 kèm lỗi từng trường; trùng SĐT → 409; merchant demo vẫn nhận tin in-app", async () => {
    vi.stubEnv("SIM_TRAFFIC", "on");
    const { clock, db, app } = mk();
    const post = (b: object) => request(app).post("/api/v1/merchants").set(H).send(b);
    const { acceptedTerms: _, ...noTerms } = SELF;
    expect((await post(noTerms).expect(400)).body).toMatchObject({ error: "bad_request", fields: { acceptedTerms: expect.any(String) } });
    expect((await post({ ...SELF, phone: "123" }).expect(400)).body.fields.phone).toBe("Số điện thoại gồm 10 chữ số, bắt đầu bằng 0");
    expect((await post({ ...SELF, model: undefined }).expect(400)).body.fields.serial).toBeDefined(); // serial and model together
    await post({ ...SELF, industry: "Khác" }).expect(400);
    // feedback 29/11: province and district come from the standard list, never free text
    expect((await post({ ...SELF, province: "TP HCM" }).expect(400)).body.fields).toEqual({ province: "Vui lòng chọn tỉnh / thành" });
    expect((await post({ ...SELF, district: "Q.7" }).expect(400)).body.fields).toEqual({ district: "Vui lòng chọn quận / huyện trong danh sách" });
    expect((await post({ ...SELF, province: "Hà Nội", district: "Quận 7" }).expect(400)).body.fields.district).toBeDefined();
    await request(app).post("/api/v1/merchants").send(SELF).expect(401);
    const { id } = (await post(SELF).expect(201)).body;
    expect((await post({ ...SELF, storeName: "Bánh Mì Cô Hoa 2" }).expect(409)).body).toEqual({ error: "exists", id });
    expect((await post({ ...SELF, phone: "0900000801" }).expect(409)).body).toEqual({ error: "exists", id: "M-H00001" }); // seeded phones count too

    const heroTouches = () => db.raw.prepare(`SELECT count(*) AS n FROM touchpoints WHERE channel = 'in_app' AND merchant_id IN (${[...HERO_IDS].map(() => "?").join(",")})`).get(...HERO_IDS) as { n: number };
    const before = heroTouches().n;
    for (let k = 0; k < 40; k++) { clock.t += TICK + k * 3 * 3600_000; db.repos.schedules.claimTraffic(true); }
    expect(heroTouches().n).toBeGreaterThan(before); // QC 28/11: demo merchants get their in-app guidance (Cà phê Trạm Sáng, video 2:40); only background calls skip them
  });
});
