import { describe, it, expect } from "vitest";
import request from "supertest";
import { readFileSync } from "node:fs";
import { CONFIG, demoNow, INCIDENT_TEXT_LIMIT, type NotiConfigView, type NotiLogRow, type NotiLogView } from "@mca/shared";
import { createDataApp } from "./app.js";
import { openDb } from "./db.js";
import { INCIDENT_TEMPLATES, WAVES } from "./repos/noti.js";
import { IN_APP_TEXT } from "./repos/schedules.js";

// Kênh tiếp cận › Thông báo: seeded log with taps, the merchant's tap (POST /notifications/:id/respond) and its effects, Cấu hình › Tin nhắn chăm sóc, statement budget.
const H = { "x-access-code": "x" }, MIN = 60_000, BUDGET = 50;
const mk = () => {
  const clock = { t: demoNow().getTime() };
  const db = openDb(":memory:", () => new Date(clock.t));
  const app = createDataApp({ db, accessCode: "x", internalToken: "t", dailyCap: 10_000, perMinute: 10_000 });
  const raw = db.raw as unknown as { prepare: (s: string) => Record<string, (...a: unknown[]) => unknown>; exec: (s: string) => void };
  const c = { n: 0 }, prepare = raw.prepare.bind(raw), exec = raw.exec.bind(raw);
  raw.prepare = (s: string) => { const st = prepare(s); for (const m of ["get", "all", "run"]) { const f = st[m]!.bind(st); st[m] = (...a: unknown[]) => { c.n++; return f(...a); }; } return st; };
  raw.exec = (s: string) => { c.n++; exec(s); };
  const notice = (merchantId: string, trigger: string, minAgo: number) => Number(db.raw.prepare(`INSERT INTO touchpoints(merchant_id, at, channel, "trigger", proactive, outcome, summary, follow_up)
    VALUES(?,?, 'in_app', ?, 1, 'sent', ?, 0)`).run(merchantId, new Date(clock.t - minAgo * MIN).toISOString(), trigger, IN_APP_TEXT[trigger] ?? "x").lastInsertRowid);
  const one = <T>(sql: string, ...a: (string | number)[]) => db.raw.prepare(sql).get(...a) as T;
  return { clock, db, app, c, notice, one };
};
/** The merchant's tap arrives from the MoMo app; no portal route answers a notice, so the tests call the repo the way that integration would. */
const tap = (db: ReturnType<typeof mk>["db"], id: number, choice: "yes" | "no") => db.repos.noti.respond(id, choice);

describe("Thông báo: nhật ký + thống kê từ seed", () => {
  it("vài chục thông báo nhiều loại, có lượt bấm; nút chỉ trên thông báo trong ứng dụng; số theo loại và theo ngày", async () => {
    const { app } = mk();
    const v = (await request(app).get("/api/v1/noti/log").set(H).expect(200)).body as NotiLogView;
    expect(v.items.length).toBeGreaterThan(60);
    expect(new Set(v.items.map(r => r.kind))).toEqual(new Set(["Kích hoạt", "Chăm sóc định kỳ", "Thiết bị", "Sự cố"]));
    expect(v.items.filter(r => r.channel === "soundbox").every(r => r.buttons === null)).toBe(true);
    expect(v.items.filter(r => r.channel === "in_app" && WAVES.some(w => w.trigger === r.trigger)).every(r => r.buttons && r.ask)).toBe(true);
    const tapped = v.items.filter(r => r.response);
    expect(tapped.length).toBeGreaterThan(25);
    expect(tapped.every(r => r.responseLabel === (r.response === "yes" ? r.buttons!.yes : r.buttons!.no) && r.responseAt! >= r.at)).toBe(true);
    expect(v.items.some(r => r.trigger === "noti_response")).toBe(false); // the journey lines are not notices
    const { totals, byKind, byType, byDay } = v.stats;
    expect(byDay).toHaveLength(14);
    expect(byDay.reduce((s, d) => s + Object.values(d.counts).reduce((a, b) => a + b, 0), 0)).toBe(totals.sent);
    expect(totals.tapped).toBe(totals.yes + totals.no);
    expect(totals.tapped / totals.withButtons).toBeGreaterThan(0.3);
    expect(totals.selfDone).toBeGreaterThan(0); expect(totals.agentDone).toBeGreaterThan(0); expect(totals.callBooked).toBeGreaterThan(0);
    expect(byKind.reduce((s, k) => s + k.sent, 0)).toBe(totals.sent);
    expect(byType.find(t => t.key === "nurturing")).toMatchObject({ title: "Hỏi thăm định kỳ", kind: "Chăm sóc định kỳ" });
    await request(app).get("/api/v1/noti/log?days=99").set(H).expect(400);
  });

  it("form Tạo sự cố trên Hub dùng đúng giới hạn ký tự của máy chủ (Hub chỉ import kiểu nên giữ bản sao)", () => {
    const hub = readFileSync(new URL("../../../hub/src/components/IncidentMessage.tsx", import.meta.url), "utf8"), { title, body, speaker, call } = INCIDENT_TEXT_LIMIT;
    expect(hub).toContain(`MESSAGE_LIMIT = { title: ${title}, body: ${body}, speaker: ${speaker}, call: ${call} }`);
  });
  it("mẫu sự cố đủ 5 hệ thống, vừa giới hạn của form duyệt; mỗi đợt có câu hỏi + 2 nút", () => {
    expect(INCIDENT_TEMPLATES.map(t => t.system)).toEqual(["SOUNDBOX_NOTIFY", "QR_PAYMENT", "TELCO_SIM", "APP", "FIRMWARE"]);
    for (const t of INCIDENT_TEMPLATES) { expect(t.title.length).toBeLessThanOrEqual(30); expect(t.body.length).toBeLessThanOrEqual(120); expect(t.speaker.length).toBeLessThanOrEqual(120); }
    for (const w of WAVES) { expect(w.ask.length).toBeLessThanOrEqual(120); expect(w.yes.length).toBeLessThanOrEqual(24); expect(w.no.length).toBeLessThanOrEqual(24); }
  });
});

describe("Merchant bấm nút trên thông báo", () => {
  it("Có trên «Loa mất kết nối» → hệ thống khởi động lại loa, dòng hành trình, hồ sơ ghi nhận mở thông báo; bấm lại 409", async () => {
    const { db, app, notice, one } = mk(), mid = "M-000015"; // its speaker is offline in the seed
    expect(db.repos.profile.get(mid)!.device.soundboxOnline).toBe(false);
    const opens = Number(db.repos.profile.get(mid)!.master!.stores[0]!.data.pushOpens) || 0;
    const id = notice(mid, "soundbox_offline_while_selling", 30);
    const r: NotiLogRow = tap(db, id, "yes");
    expect(r).toMatchObject({ id, response: "yes", responseLabel: "Khởi động lại giúp tôi", outcome: "done_by_agent", buttons: { yes: "Khởi động lại giúp tôi", no: "Để sau" } });
    expect(db.repos.profile.get(mid)!.device.soundboxOnline).toBe(true);
    expect(db.repos.audit.list("merchant", mid).map(a => a.kind)).toEqual(expect.arrayContaining(["device_reset", "insight_written"]));
    expect(Number(db.repos.profile.get(mid)!.master!.stores[0]!.data.pushOpens)).toBe(opens + 1);
    const journey = (await request(app).get(`/api/v1/merchants/${mid}`).set(H).expect(200)).body.touchpoints as { trigger: string; summary: string; outcome: string }[];
    expect(journey[0]).toMatchObject({ trigger: "noti_response", outcome: "done_by_agent", summary: "Merchant bấm «Khởi động lại giúp tôi» trên thông báo «Loa mất kết nối»: hệ thống đã khởi động lại loa từ xa, loa có mạng lại" });
    expect((await request(app).get("/api/v1/merchants").set(H)).body.items.find((m: { id: string }) => m.id === mid).aiNote).toMatchObject({ agent: "Cập nhật hồ sơ" });
    expect(() => tap(db, id, "no")).toThrow("already_answered"); // one answer per notice
    expect(one<{ n: number }>("SELECT count(*) AS n FROM touchpoints WHERE merchant_id = ? AND \"trigger\" = 'noti_response'", mid).n).toBe(1);
  });

  it("Có trên đợt cần hướng dẫn → hẹn cuộc gọi AI (lịch chờ, có mục đích); Không → ghi nhận; không có đường portal nào trả lời thay merchant", async () => {
    const { db, app, notice, one } = mk();
    db.raw.exec("DELETE FROM schedules");
    const a = notice("M-000008", "map_reminder", 20), b = notice("M-000009", "first_txn_check", 20);
    await request(app).post(`/api/v1/notifications/${a}/respond`).set(H).send({ choice: "yes" }).expect(404); // portal access code ≠ the merchant
    expect(one<{ response: string | null }>("SELECT response FROM touchpoints WHERE id = ?", a).response).toBeNull();
    expect(tap(db, a, "yes")).toMatchObject({ outcome: "call_booked", responseLabel: "Gọi hướng dẫn tôi" });
    const s = db.repos.schedules.list();
    expect(s).toMatchObject([{ merchantId: "M-000008", status: "pending", createdBy: "Merchant (qua thông báo)", reason: "Merchant bấm «Gọi hướng dẫn tôi» trên thông báo «Nhắc gắn loa»" }]);
    expect(JSON.parse(one<{ purpose: string }>("SELECT purpose FROM schedules").purpose)).toMatchObject({ source: "reminder", trigger: "map_reminder" });
    expect(tap(db, b, "no")).toMatchObject({ outcome: "declined", response: "no", responseLabel: "Tôi tự làm" });
    expect(db.repos.schedules.list()).toHaveLength(1);
    expect(() => tap(db, 999_999, "yes")).toThrow("not_found");
    const speaker = one<{ id: number }>("SELECT id FROM touchpoints WHERE channel = 'soundbox' LIMIT 1").id;
    expect(() => tap(db, speaker, "yes")).toThrow("not_found"); // a speaker notice has no buttons
  });

  it("thông báo gửi sau seed: merchant mẫu tự bấm (cố định theo mã), merchant hero và merchant đăng ký form thì không; không bao giờ tự hẹn cuộc gọi", async () => {
    const { db, app, notice, one, clock } = mk();
    clock.t += 30 * MIN; // sent after the seed
    const ids = Array.from({ length: 12 }, () => notice("M-000026", "nurturing", 10)), hero = Array.from({ length: 6 }, () => notice("M-H00002", "nurturing", 10));
    const calls = Array.from({ length: 6 }, () => notice("M-000014", "txn_drop", 10)), fresh = notice("M-000026", "nurturing", 1);
    db.raw.exec("DELETE FROM schedules");
    await request(app).get("/api/v1/noti/log").set(H).expect(200);
    const resp = (id: number) => one<{ response: string | null }>("SELECT response FROM touchpoints WHERE id = ?", id).response;
    expect(ids.filter(id => resp(id)).length).toBeGreaterThan(2);
    expect(ids.some(id => !resp(id))).toBe(true);
    expect(hero.every(id => !resp(id))).toBe(true);
    expect(resp(fresh)).toBeNull(); // a tap comes a few minutes after the send
    expect(calls.every(id => resp(id) !== "yes")).toBe(true);
    expect(db.repos.schedules.list()).toHaveLength(0);
    const again = ids.map(resp);
    await request(app).get("/api/v1/noti/log").set(H).expect(200);
    expect(ids.map(resp)).toEqual(again); // deterministic, once
  });
});

describe("Cấu hình › Tin nhắn chăm sóc", () => {
  it("tắt một đợt → không gửi; đổi nội dung → gửi đúng chữ mới; thời gian chờ riêng của đợt; đợt lạ hoặc đợt sự cố → 400", async () => {
    const { db, app, clock } = mk();
    const cfg0 = (await request(app).get("/api/v1/noti/config").set(H).expect(200)).body as NotiConfigView;
    expect(cfg0.waves.map(w => w.trigger)).not.toContain("incident");
    expect(cfg0.waves.find(w => w.trigger === "map_reminder")).toMatchObject({ enabled: true, followUp: true, waitMinutes: null, text: IN_APP_TEXT.map_reminder, yes: "Gọi hướng dẫn tôi" });
    expect(cfg0.defaultWaitMinutes).toBe(CONFIG.inAppFollowupMinutes);
    expect(cfg0.incidents).toHaveLength(5);
    const wave = (trigger: string, over: object) => ({ ...cfg0.waves.find(w => w.trigger === trigger)!, ...over });
    const put = (waves: object[]) => request(app).put("/api/v1/noti/config").set(H).send({ waves: waves.map(({ trigger, enabled, waitMinutes, text, ask, yes, no }: any) => ({ trigger, enabled, waitMinutes, text, ask, yes, no })), reason: "Điều chỉnh đợt", by: "ADMIN" });
    const id = "M4B-000015"; // A, delivered, not mapped → map_reminder in-app
    db.raw.prepare("UPDATE merchants SET delivered_at = purchased_at WHERE id = ?").run(id); // the seed no longer marks a merchant without a speaker as delivered (no speaker → the no-speaker text wins)
    db.repos.audit.add({ actor: "M4B", entity: "merchant", entityId: id, action: "merchant_created", reason: "test" }); // no simulated follow-through
    await put([wave("map_reminder", { enabled: false })]).expect(200);
    expect(db.repos.schedules.sendInApp(id, new Date(clock.t), db.repos.settings.get())).toBeNull();
    const body = (await put([wave("map_reminder", { enabled: true, text: "Gắn loa vào cửa hàng chỉ mất 2 phút", waitMinutes: 30 })]).expect(200)).body as NotiConfigView;
    expect(body.waves.find(w => w.trigger === "map_reminder")).toMatchObject({ enabled: true, waitMinutes: 30, text: "Gắn loa vào cửa hàng chỉ mất 2 phút" });
    expect(body).toMatchObject({ updatedBy: "ADMIN" });
    expect(db.repos.schedules.sendInApp(id, new Date(clock.t), db.repos.settings.get())).toBe("Gắn loa vào cửa hàng chỉ mất 2 phút");
    clock.t += 29 * MIN; expect(db.repos.schedules.followUp()).toBe(0);
    clock.t += 2 * MIN; expect(db.repos.schedules.followUp()).toBe(1); // 30 minutes, not the global 24 h
    expect(db.repos.audit.list("settings").filter(a => a.entityId === "noti")).toHaveLength(2);
    await put([{ ...wave("nurturing", {}), trigger: "incident" }]).expect(400);
    await put([{ ...wave("nurturing", {}), trigger: "abc" }]).expect(400);
    await put([wave("nurturing", { yes: "x" })]).expect(400);
    await put([wave("nurturing", { text: "x".repeat(121) })]).expect(400);
    await put([wave("map_reminder", { waitMinutes: 0 })]).expect(400);
    await put([wave("map_reminder", { waitMinutes: 10_081 })]).expect(400);
    await put([wave("nurturing", {}), wave("nurturing", {})]).expect(400); // one entry per wave
    await request(app).put("/api/v1/noti/config").set(H).send({ waves: [wave("nurturing", {})].map(({ trigger, enabled, waitMinutes, text, ask, yes, no }) => ({ trigger, enabled, waitMinutes, text, ask, yes, no })), by: "OPS_TEAM", reason: "Thử quyền" }).expect(403); // Ops only views
    await request(app).put("/api/v1/noti/config").set(H).send({ waves: [wave("nurturing", {})].map(({ trigger, enabled, waitMinutes, text, ask, yes, no }) => ({ trigger, enabled, waitMinutes, text, ask, yes, no })), by: "ADMIN" }).expect(400); // reason required
    expect(db.repos.audit.list("settings").filter(a => a.entityId === "noti")).toMatchObject([{ actor: "ADMIN", reason: "Điều chỉnh đợt" }, { actor: "ADMIN" }]);
  });
});

describe(`Thông báo: số câu lệnh DB (< ${BUDGET} mỗi request)`, () => {
  it("đọc nhật ký (kèm 20 lượt bấm tự sinh), đọc/lưu cấu hình, merchant bấm nút", async () => {
    const { app, c, notice, clock, db } = mk(), seen: Record<string, number> = {};
    clock.t += 30 * MIN; // sent after the seed: the first read simulates the taps
    for (let k = 0; k < 60; k++) notice(["M-000026", "M-000016", "M-000028", "M-000015"][k % 4]!, ["nurturing", "soundbox_offline_while_selling", "sim_expiring", "recovery"][k % 4]!, 10);
    const measure = async (name: string, f: () => Promise<unknown>) => { c.n = 0; await f(); seen[name] = c.n; };
    await measure("GET /noti/log (taps)", () => request(app).get("/api/v1/noti/log").set(H).expect(200));
    await measure("GET /noti/log", () => request(app).get("/api/v1/noti/log").set(H).expect(200));
    const cfg = (await request(app).get("/api/v1/noti/config").set(H)).body as NotiConfigView;
    await measure("GET /noti/config", () => request(app).get("/api/v1/noti/config").set(H).expect(200));
    await measure("PUT /noti/config", () => request(app).put("/api/v1/noti/config").set(H).send({ waves: cfg.waves.map(({ trigger, enabled, waitMinutes, text, ask, yes, no }) => ({ trigger, enabled, waitMinutes, text, ask, yes, no })), reason: "Lưu", by: "ADMIN" }).expect(200));
    const id = notice("M-000015", "nurturing", 5); clock.t += 1;
    await measure("merchant tap (app)", async () => db.repos.noti.respond(id, "yes"));
    console.log(JSON.stringify(seen));
    for (const [k, n] of Object.entries(seen)) expect(n, k).toBeLessThan(BUDGET);
  });
});
