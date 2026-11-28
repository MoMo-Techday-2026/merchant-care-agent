import { describe, it, expect } from "vitest";
import request from "supertest";
import { createApp } from "@mca/http";
import { CONFIG, demoNow } from "@mca/shared";
import { registerPublic } from "./routes/public.js";
import { openDb } from "./db.js";

// Flow v2 data side: A notification → "Merchant làm xong?" → Agent Insight (K8) or AI reminder call; Sale/FO close → write-back + re-score.
const H = { "x-access-code": "c" };
const MIN = 60_000;
const mk = () => {
  let clock = demoNow();
  const db = openDb(":memory:", () => clock);
  db.raw.exec("DELETE FROM schedules");
  const app = createApp({ accessCode: "c", dailyCap: 1000, perMinute: 1000, mount: "/api/v1", routes: r => registerPublic(r, db) });
  return { db, app, at: () => clock, advance: (min: number) => { clock = new Date(clock.getTime() + min * MIN); } };
};
const tp = (db: ReturnType<typeof openDb>, id: string) => db.raw.prepare("SELECT channel, \"trigger\", outcome FROM touchpoints WHERE merchant_id = ? ORDER BY id DESC LIMIT 1").get(id) as { channel: string; trigger: string; outcome: string };
const store0 = (db: ReturnType<typeof openDb>, id: string) => db.repos.profile.get(id)!.master!.stores[0]!.data;
const noSimulation = (db: ReturnType<typeof openDb>, id: string) => db.repos.audit.add({ actor: "M4B", entity: "merchant", entityId: id, action: "merchant_created", reason: "test" }); // registered merchants never get the simulated follow-through

describe("flow v2: A notification loop", () => {
  it("chưa làm sau thời gian chờ (cấu hình được, phút) → not_done + AI 2 xếp cuộc gọi nhắc; trước hạn không đụng", async () => {
    const { db, app, at, advance } = mk();
    const id = "M4B-000015"; // A, delivered, not mapped → map_reminder in-app
    noSimulation(db, id);
    expect(db.repos.schedules.sendInApp(id, at(), db.repos.settings.get())).toBeTruthy();
    advance(CONFIG.inAppFollowupMinutes - 1);
    expect(db.repos.schedules.followUp()).toBe(0);
    await request(app).put("/api/v1/settings").set(H).send({ rules: { ...db.repos.settings.get(), inAppFollowupMinutes: 5 }, by: "Ops", reason: "Rút thời gian chờ" }).expect(200);
    const s = (await request(app).get("/api/v1/schedules").set(H).expect(200)).body; // the Hub's poll runs the check
    expect(tp(db, id)).toMatchObject({ channel: "in_app", trigger: "map_reminder", outcome: "not_done" });
    expect(s.items[0]).toMatchObject({ merchantId: id, status: "pending", createdBy: "Lên kế hoạch chăm sóc", reason: expect.stringContaining("Gọi nhắc sau thông báo chưa làm") });
    expect(s.due).toBeGreaterThanOrEqual(0);
    expect(db.repos.schedules.followUp()).toBe(0); // checked once
  });
  it("đã làm xong (dữ liệu đổi) → self_done + Cập nhật hồ sơ ghi K8 + chấm lại; không gọi", () => {
    const { db, at, advance } = mk();
    const id = "M4B-000018"; // A, mapped, no first transaction → first_txn_check in-app
    noSimulation(db, id);
    const before = store0(db, id);
    db.repos.schedules.sendInApp(id, at(), db.repos.settings.get());
    db.raw.prepare("UPDATE merchants SET first_txn_at = ? WHERE id = ?").run(at().toISOString(), id);
    advance(CONFIG.inAppFollowupMinutes + 1);
    expect(db.repos.schedules.followUp()).toBe(1);
    expect(tp(db, id).outcome).toBe("self_done");
    const after = store0(db, id);
    expect(after.pushOpens).toBe((Number(before.pushOpens) || 0) + 1);
    expect(after.deepLinkCompleted).toBe((Number(before.deepLinkCompleted) || 0) + 1);
    expect(db.repos.audit.list("merchant", id)[0]).toMatchObject({ actor: "Cập nhật hồ sơ", kind: "insight_written", reason: expect.stringContaining("Merchant làm xong") });
    expect(db.repos.schedules.list().some(s => s.merchantId === id)).toBe(false);
  });
  it("merchant seed đi theo hướng dẫn với tỉ lệ theo nhóm (A ~70%): sửa thật trong dữ liệu rồi mới tính là xong", () => {
    const { db, at, advance } = mk();
    const ids = ["M4B-000015", "M4B-000018"], rules = db.repos.settings.get();
    db.raw.prepare("UPDATE merchants SET delivered_at = ? WHERE id = 'M4B-000015'").run(at().toISOString()); // seeded without a speaker: it arrives, not mapped yet
    for (let k = 0; k < 20; k++) for (const id of ids) { // many notifications: some follow, some not
      db.raw.prepare("INSERT INTO touchpoints(merchant_id, at, channel, \"trigger\", proactive, outcome, summary, follow_up) VALUES(?,?, 'in_app', 'map_reminder', 1, 'sent', 'x', 1)").run(id, at().toISOString());
    }
    advance(rules.inAppFollowupMinutes + 1);
    db.repos.schedules.followUp(); db.repos.schedules.followUp();
    const o = db.raw.prepare("SELECT outcome, count(*) AS n FROM touchpoints WHERE merchant_id = 'M4B-000015' AND \"trigger\" = 'map_reminder' GROUP BY outcome").all() as { outcome: string; n: number }[];
    expect(o.find(r => r.outcome === "self_done")).toBeTruthy(); // the first follow-through maps the speaker, so later checks see it done
    expect(db.repos.profile.get("M4B-000015")!.lifecycle.mappedAt).toBeTruthy();
  });
  it("merchant demo (Cà phê Trạm Sáng) cũng được kiểm 'làm xong chưa', không bị gọi nhắc (merchant seed)", () => {
    const { db, at, advance } = mk();
    db.raw.prepare("INSERT INTO touchpoints(merchant_id, at, channel, \"trigger\", proactive, outcome, follow_up) VALUES('M4B-000009', ?, 'in_app', 'sim_expiring', 1, 'sent', 1)").run(at().toISOString());
    advance(CONFIG.inAppFollowupMinutes + 1);
    db.repos.schedules.followUp();
    expect(["self_done", "not_done_no_call"]).toContain(tp(db, "M4B-000009").outcome); // QC 28/11: the video's A-group scene; a seeded merchant never gets the reminder call
  });
});

describe("flow v2: Sale/FO close → write-back", () => {
  it("FO đóng ca 'Đã xử lý tại quán' → K1 Cần FO + K5 +1 + touchpoint field + Cập nhật hồ sơ; thiếu kết quả → 400", async () => {
    const { db, app } = mk();
    const id = "M4B-000003", before = store0(db, id);
    const h = db.repos.handoffs.add({ merchantId: id, to: "FO", reason: "Loa offline, reset từ xa không được", summary: "s" });
    await request(app).post(`/api/v1/handoffs/${h.id}/take`).set(H).send({ by: "BÙI MINH KHANG" }).expect(200);
    await request(app).post(`/api/v1/handoffs/${h.id}/done`).set(H).send({ by: "BÙI MINH KHANG", note: "Thay adapter, loa online" }).expect(400);
    await request(app).post(`/api/v1/handoffs/${h.id}/done`).set(H).send({ by: "BÙI MINH KHANG", note: "Thay adapter, loa online", result: "nope" }).expect(400);
    const done = (await request(app).post(`/api/v1/handoffs/${h.id}/done`).set(H).send({ by: "BÙI MINH KHANG", note: "Thay adapter, loa online", result: "fixed_on_site" }).expect(200)).body;
    expect(done).toMatchObject({ doneResult: "fixed_on_site", doneNote: "Thay adapter, loa online" });
    const after = store0(db, id);
    expect(after.ticketResult).toBe("Cần FO");
    expect(after.foGuideVisits).toBe((Number(before.foGuideVisits) || 0) + 1);
    expect(tp(db, id)).toMatchObject({ channel: "field", trigger: "handoff", outcome: "fixed_on_site" });
    expect(db.repos.profile.get(id)!.selfServe.foVisits180).toBeGreaterThan(0);
    const audit = db.repos.audit.list("merchant", id);
    expect(audit.some(a => a.actor === "Cập nhật hồ sơ" && a.kind === "insight_written" && a.reason.includes("Đã xử lý tại quán"))).toBe(true);
  });
  it("Telesale 'Merchant tự làm khi được hướng dẫn' → K1 Theo hướng dẫn, không cộng FO; 'Chưa xong' không đổi K1", async () => {
    const { db, app } = mk();
    const close = async (id: string, result: string) => {
      const h = db.repos.handoffs.add({ merchantId: id, to: "TELESALE", reason: "Nâng cấp hộ kinh doanh", summary: "s" });
      await request(app).post(`/api/v1/handoffs/${h.id}/take`).set(H).send({ by: "LÂM GIA HÂN" }).expect(200);
      await request(app).post(`/api/v1/handoffs/${h.id}/done`).set(H).send({ by: "LÂM GIA HÂN", note: "Đã gọi hướng dẫn", result }).expect(200);
    };
    const fo = store0(db, "M4B-000002").foGuideVisits;
    await close("M4B-000002", "merchant_guided");
    expect(store0(db, "M4B-000002")).toMatchObject({ ticketResult: "Theo hướng dẫn", foGuideVisits: fo });
    expect(tp(db, "M4B-000002")).toMatchObject({ channel: "telesale", outcome: "merchant_guided" });
    const k1 = store0(db, "M4B-000005").ticketResult;
    await close("M4B-000005", "not_done");
    expect(store0(db, "M4B-000005").ticketResult).toBe(k1);
  });
});

describe("Tiến 29/11: CS đóng 'Chưa xong' → tự mở ca Sale/FO", () => {
  const openFo = (db: ReturnType<typeof openDb>, id: string) => db.raw.prepare("SELECT id, reason, summary, dossier FROM handoffs WHERE merchant_id = ? AND to_team = 'FO' AND status != 'done'").all(id) as { id: number; reason: string; summary: string; dossier: string }[];
  const close = async (app: ReturnType<typeof mk>["app"], h: { id: number }, result: string, note = "Gọi 2 lần, chị chưa làm được trên app") => {
    await request(app).post(`/api/v1/handoffs/${h.id}/take`).set(H).send({ by: "LÂM GIA HÂN" }).expect(200);
    return (await request(app).post(`/api/v1/handoffs/${h.id}/done`).set(H).send({ by: "LÂM GIA HÂN", note, result }).expect(200)).body as { forwardedToFo?: string };
  };
  const free = (db: ReturnType<typeof openDb>) => (db.raw.prepare("SELECT id FROM merchants m WHERE NOT EXISTS (SELECT 1 FROM handoffs h WHERE h.merchant_id = m.id AND h.status != 'done') ORDER BY id LIMIT 3").all() as { id: string }[]).map(r => r.id);
  const dossier = { issue: "Cần nâng cấp tài khoản hộ kinh doanh", tried: ["AI gọi hướng dẫn"], whyFailed: "Chị không thao tác được", nextStep: "CS gọi lại", contact: "Gọi sau 14h" };
  it("Chưa xong → đúng 1 ca FO kèm hồ sơ cũ + 'CS đã gọi lại', lý do = ghi chú, bước tiếp đến quán; audit Lên kế hoạch chăm sóc; ca CS thứ 2 không mở trùng", async () => {
    const { db, app } = mk();
    const [id] = free(db);
    expect((await close(app, db.repos.handoffs.add({ merchantId: id!, to: "TELESALE", reason: "Nâng cấp hộ kinh doanh", summary: "s", dossier }), "not_done")).forwardedToFo).toBe("created");
    const [fo] = openFo(db, id!);
    expect(fo).toMatchObject({ reason: "Nâng cấp hộ kinh doanh", summary: "s | CS đã gọi lại: Gọi 2 lần, chị chưa làm được trên app" });
    expect(JSON.parse(fo!.dossier)).toMatchObject({ issue: dossier.issue, tried: ["AI gọi hướng dẫn", "CS đã gọi lại: Gọi 2 lần, chị chưa làm được trên app"], whyFailed: "Gọi 2 lần, chị chưa làm được trên app", nextStep: "Đến quán hỗ trợ trực tiếp", contact: "Gọi sau 14h" });
    expect(db.raw.prepare("SELECT actor, action, after FROM audit WHERE entity = 'handoff' AND entity_id = ?").get(String(fo!.id))).toEqual({ actor: "Lên kế hoạch chăm sóc", action: "ticket_created", after: "FO" });
    expect((await close(app, db.repos.handoffs.add({ merchantId: id!, to: "TELESALE", reason: "Đổi tài khoản nhận tiền", summary: "s2" }), "not_done")).forwardedToFo).toBe("already_open"); // the Hub says "Đã có ca Sale/FO đang xử lý"
    expect(openFo(db, id!)).toHaveLength(1);
  });
  it("Đã xong (mọi kết quả khác) → không mở ca FO; ca FO / CS khác đóng Chưa xong → không mở", async () => {
    const { db, app } = mk();
    const [a, b] = free(db);
    for (const result of ["merchant_guided", "done_for_merchant"]) expect(await close(app, db.repos.handoffs.add({ merchantId: a!, to: "TELESALE", reason: `r ${result}`, summary: "s" }), result)).not.toHaveProperty("forwardedToFo");
    expect(openFo(db, a!)).toHaveLength(0);
    const cs = db.repos.handoffs.add({ merchantId: b!, to: "CS", reason: "Khiếu nại", summary: "s" });
    await request(app).post(`/api/v1/handoffs/${cs.id}/take`).set(H).send({ by: "OPS_TEAM" }).expect(200);
    await request(app).post(`/api/v1/handoffs/${cs.id}/done`).set(H).send({ by: "OPS_TEAM", note: "Chưa liên lạc được", result: "not_done" }).expect(200);
    expect(openFo(db, b!)).toHaveLength(0);
  });
});

describe("review I4: chỉ Sale/Telesale và FO đóng ca mới ghi ngược", () => {
  it("Risk/CS đóng 'Làm thay' → chỉ lưu kết quả, không đổi K1, không chấm lại; FO 'Chưa xong' → không tính lượt FO (K5/C1/C2)", async () => {
    const { db, app } = mk();
    const close = async (id: string, to: "RISK" | "CS" | "FO", result: string) => {
      const h = db.repos.handoffs.add({ merchantId: id, to, reason: "Kiểm tra", summary: "s" });
      const by = to === "FO" ? "BÙI MINH KHANG" : "ĐINH QUỐC BẢO"; // FO queue: Sale/FO; Risk/CS: Ops team
      await request(app).post(`/api/v1/handoffs/${h.id}/take`).set(H).send({ by }).expect(200);
      return (await request(app).post(`/api/v1/handoffs/${h.id}/done`).set(H).send({ by, note: "Đã xử lý", result }).expect(200)).body;
    };
    const insights = (id: string) => db.repos.audit.list("merchant", id).filter(a => a.kind === "insight_written").length;
    for (const to of ["RISK", "CS"] as const) {
      const id = "M4B-000015", before = store0(db, id), seg = db.repos.profile.get(id)!.segment, n = insights(id);
      expect(await close(id, to, "done_for_merchant")).toMatchObject({ doneResult: "done_for_merchant" });
      expect(store0(db, id)).toEqual(before); expect(db.repos.profile.get(id)!.segment).toEqual(seg); expect(insights(id)).toBe(n);
    }
    const id = "M4B-000003", fo = store0(db, id).foGuideVisits, visits = db.repos.profile.get(id)!.selfServe.foVisits180;
    await close(id, "FO", "not_done");
    expect(store0(db, id).foGuideVisits).toBe(fo); expect(db.repos.profile.get(id)!.selfServe.foVisits180).toBe(visits);
    expect(tp(db, id)).toMatchObject({ channel: "field", outcome: "ticket_not_done" }); // still logged in the history
  });
});

describe("flow v2: seeded work queues", () => {
  it("Telesale + Sale/FO có ca mở và đã xong, kèm hồ sơ; không có hero / persona demo; ca khẩn lên đầu", async () => {
    const { db, app } = mk();
    const all = (team: string) => request(app).get(`/api/v1/handoffs?status=all&team=${team}`).set(H).then(r => r.body.items as import("@mca/shared").HandoffRow[]);
    for (const team of ["TELESALE", "FO"]) {
      const items = await all(team);
      expect(items.filter(h => !h.doneAt).length).toBeGreaterThanOrEqual(3);
      expect(items.filter(h => h.doneAt).length).toBeGreaterThanOrEqual(2);
      expect(new Set(items.map(h => h.merchantId)).size).toBe(items.length);
      for (const h of items) {
        expect(h.dossier).toMatchObject({ merchantId: h.merchantId, storeName: h.storeName, issue: expect.any(String), whyFailed: expect.any(String), nextStep: expect.any(String) });
        expect(h.dossier!.tried.length).toBeGreaterThan(0);
        if (h.doneAt) expect(h.doneResult).toBeTruthy();
      }
    }
    const { HERO_IDS } = await import("../seed/heroes.js");
    const seeded = db.raw.prepare("SELECT merchant_id AS id FROM handoffs WHERE dossier IS NOT NULL").all() as { id: string }[];
    expect(seeded.some(r => HERO_IDS.has(r.id) || /^M-00000[1-6]$/.test(r.id))).toBe(false);
    const open = (await request(app).get("/api/v1/handoffs").set(H)).body.items as import("@mca/shared").HandoffRow[];
    expect(open.slice(0, 2).every(h => h.priority === "urgent")).toBe(true);
    expect(JSON.stringify(open)).not.toMatch(/demo|mô phỏng|giả lập/i);
  });
});

describe("flow v2: what the AI did (Merchant list) + notifications in history", async () => {
  const { aiNoteOf } = await import("./repos/aiNote.js");
  const T = (min: number) => new Date(Date.UTC(2026, 10, 28, 3, min)).toISOString();
  it("aiNoteOf: mới nhất thắng, đúng tên agent, câu chữ dễ hiểu; sự cố đang mở mà AI đã báo → nói đang xử lý", () => {
    expect(aiNoteOf({})).toBeNull();
    expect(aiNoteOf({ action: { at: T(5), kind: "device_reset", reason: "Reset loa từ xa trong cuộc gọi" }, touch: { at: T(1), channel: "ai_call", trigger: "soundbox_offline_while_selling", outcome: "completed", summary: "Chị đã nghe lại báo tiền", followUp: 0 } }))
      .toEqual({ agent: "AI thao tác hệ thống", text: "AI đã khởi động lại loa từ xa · loa đã kết nối lại", at: T(5) });
    expect(aiNoteOf({ action: { at: T(5), kind: "sim_renewed", reason: "Gia hạn SIM 12 tháng, 50.000đ trừ ví MoMo" } })!.text).toBe("AI đã gia hạn SIM 12 tháng");
    expect(aiNoteOf({ touch: { at: T(1), channel: "in_app", trigger: "map_reminder", outcome: "sent", summary: "Nhắc gắn loa vào cửa hàng", followUp: 1 } }))
      .toMatchObject({ agent: "AI thao tác hệ thống", text: "Đã gửi hướng dẫn · chờ merchant làm: Nhắc gắn loa vào cửa hàng" });
    expect(aiNoteOf({ touch: { at: T(1), channel: "in_app", trigger: "map_reminder", outcome: "self_done", summary: "x", followUp: 1 } })!.agent).toBe("Cập nhật hồ sơ");
    expect(aiNoteOf({ touch: { at: T(1), channel: "in_app", trigger: "map_reminder", outcome: "not_done", summary: "x", followUp: 1 }, schedule: { at: T(1), reason: "Gọi nhắc" } })!.agent).toBe("Lên kế hoạch chăm sóc");
    expect(aiNoteOf({ handoff: { at: T(9), to: "FO", status: "taken" }, touch: { at: T(2), channel: "ai_call", trigger: "x", outcome: "escalated", summary: "s", followUp: 0 } }))
      .toEqual({ agent: "Chuyển Sale/FO", text: "Đã giao FO khu vực kèm hồ sơ · đang xử lý", at: T(9) });
    expect(aiNoteOf({ openIncident: true, touch: { at: T(3), channel: "in_app", trigger: "incident", outcome: "sent", summary: "s", followUp: 0 } })!.text).toBe("Sự cố đang mở · AI đã báo merchant qua thông báo trong ứng dụng, đang theo dõi");
    expect(aiNoteOf({ openIncident: true })!.text).toMatch(/^Sự cố đang mở/);
    expect(aiNoteOf({ touch: { at: T(1), channel: "in_app", trigger: "map_reminder", outcome: "done_by_agent", summary: "x", followUp: 1 } })).toEqual({ agent: "Lên kế hoạch chăm sóc", text: "Đã được AI/FO xử lý sau thông báo", at: T(1) });
    expect(aiNoteOf({ touch: { at: T(1), channel: "in_app", trigger: "map_reminder", outcome: "not_done_no_call", summary: "x", followUp: 1 } })!.text).toBe("Merchant chưa làm sau thông báo · không gọi nhắc");
  });
  it("Merchant list có aiNote cho dòng có việc AI; /notifications liệt kê in-app + loa với kết quả", async () => {
    const { db, app, at } = mk();
    db.repos.schedules.sendInApp("M4B-000015", at(), db.repos.settings.get());
    const rows = (await request(app).get("/api/v1/merchants").set(H)).body.items as import("@mca/shared").MerchantRow[];
    expect(rows.find(r => r.id === "M4B-000015")!.aiNote).toMatchObject({ agent: "AI thao tác hệ thống", text: expect.stringContaining("chờ merchant làm") });
    expect(rows.find(r => r.id === "M4B-000003")!.aiNote).toMatchObject({ agent: "Chuyển Sale/FO", text: expect.stringContaining("FO khu vực") }); // seeded open FO ticket
    expect(rows.filter(r => r.aiNote).length).toBeGreaterThan(rows.length / 2);
    const n = (await request(app).get("/api/v1/notifications?limit=500").set(H).expect(400), (await request(app).get("/api/v1/notifications").set(H).expect(200)).body.items) as import("@mca/shared").NotificationView[];
    expect(n[0]).toMatchObject({ merchantId: "M4B-000015", channel: "in_app", outcome: "sent", storeName: expect.any(String) });
    expect(n.every(x => x.channel === "in_app" || x.channel === "soundbox")).toBe(true);
  });
});

describe("flow v2: unresolved call → task with dossier (gap item 3)", () => {
  const I = { "x-internal-token": "t" };
  const mkI = async () => { const { createDataApp } = await import("./app.js"); const db = openDb(":memory:", demoNow); return { db, app: createDataApp({ db, accessCode: "c", internalToken: "t" }) }; };
  const turn = (over: object) => ({ expectedSeq: 0, merchantId: "M4B-000003", direction: "inbound", trigger: "inbound", reason: "Merchant gọi đến", startedAt: demoNow().toISOString(), agentState: {},
    lines: [{ role: "merchant", text: "Loa nhà chị không kêu nữa" }], actions: [{ tool: "get_device_status", input: {}, result: "{}" }], ended: true, patch: {}, ...over });
  const enrich = { issue: "soundbox", actionTaken: "Hướng dẫn rút nguồn cắm lại", selfResolved: false, needsHuman: true, summary: "Loa mất kết nối, chị không tự xử lý được", sentiment: "neutral", satisfaction1to5: null, doNotCallRequested: false };
  const tickets = (db: ReturnType<typeof openDb>, callId: string) => db.raw.prepare("SELECT to_team AS team, reason, dossier FROM handoffs WHERE call_id = ?").all(callId) as { team: string; reason: string; dossier: string | null }[];
  it("needsHuman, không chuyển, không ticket → 1 ca FO kèm hồ sơ; finish lần 2 không tạo thêm", async () => {
    const { db, app } = await mkI();
    await request(app).put("/internal/v1/calls/u1/turn").set(I).send(turn({})).expect(200);
    await request(app).post("/internal/v1/calls/u1/finish").set(I).send({ enrich, enrichFailed: false }).expect(200);
    await request(app).post("/internal/v1/calls/u1/finish").set(I).send({ enrich, enrichFailed: false }).expect(200);
    const t = tickets(db, "u1");
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ team: "FO", reason: "AI chưa xử lý được qua điện thoại" });
    expect(JSON.parse(t[0]!.dossier!)).toMatchObject({ issue: enrich.summary, tried: ["Hướng dẫn rút nguồn cắm lại", "Kiểm tra trạng thái loa"], callId: "u1", merchantId: "M4B-000003" });
    expect(db.raw.prepare("SELECT outcome FROM touchpoints WHERE call_id = 'u1'").get()).toMatchObject({ outcome: "escalated" });
  });
  it("(a) đã chuyển người (handoff trong lượt) hoặc (b) đã có ticket write → không tạo thêm; priority + dossier được lưu", async () => {
    const { db, app } = await mkI();
    const dossier = { issue: "Mất 2 triệu", tried: ["Xác minh"], whyFailed: "Cần Risk", nextStep: "Tra soát" };
    await request(app).put("/internal/v1/calls/a1/turn").set(I).send(turn({ handoff: { to: "RISK", reason: "Mất tiền", summary: "s", priority: "urgent", dossier } })).expect(200);
    await request(app).post("/internal/v1/calls/a1/finish").set(I).send({ enrich, enrichFailed: false }).expect(200);
    expect(tickets(db, "a1").map(t => t.team)).toEqual(["RISK"]);
    expect(db.repos.handoffs.list(true).find(h => h.callId === "a1")).toMatchObject({ priority: "urgent", dossier: { issue: "Mất 2 triệu", callId: "a1" } });
    await request(app).put("/internal/v1/calls/b1/turn").set(I).send(turn({ actions: [{ tool: "schedule_fo", input: {}, result: "{}" }], patch: { writes: [{ kind: "ticket", action: 0, to: "FO", reason: "Loa hỏng nguồn", summary: "s", dossier }] } })).expect(200);
    await request(app).post("/internal/v1/calls/b1/finish").set(I).send({ enrich, enrichFailed: false }).expect(200);
    expect(tickets(db, "b1").map(t => t.reason)).toEqual(["Loa hỏng nguồn"]);
  });
  it("không cần người, hoặc Enrich lỗi → không tạo ca", async () => {
    const { db, app } = await mkI();
    await request(app).put("/internal/v1/calls/n1/turn").set(I).send(turn({})).expect(200);
    await request(app).post("/internal/v1/calls/n1/finish").set(I).send({ enrich: { ...enrich, needsHuman: false }, enrichFailed: false }).expect(200);
    await request(app).put("/internal/v1/calls/n2/turn").set(I).send(turn({ merchantId: "M4B-000012" })).expect(200);
    await request(app).post("/internal/v1/calls/n2/finish").set(I).send({ enrich, enrichFailed: true }).expect(200);
    expect([...tickets(db, "n1"), ...tickets(db, "n2")]).toHaveLength(0);
  });
});
