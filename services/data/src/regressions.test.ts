import { describe, it, expect, vi } from "vitest";
import request from "supertest";
import { createDataApp } from "./app.js";
import { openDb } from "./db.js";
import { planTouch } from "@mca/shared";

const NOW = new Date("2026-11-27T05:00:00Z");
const mk = (now = () => NOW) => { const db = openDb(":memory:", now); return { db, app: createDataApp({ db, accessCode: "x", internalToken: "t" }) }; };
const I = { "x-internal-token": "t" }, P = { "x-access-code": "x" };
const enrich = { issue: "soundbox", actionTaken: "", selfResolved: false, needsHuman: false, summary: "Chị nói loa vẫn kêu", sentiment: "neutral", satisfaction1to5: null, doNotCallRequested: false };
const turn = (merchantId: string, direction = "inbound") => ({ expectedSeq: 0, merchantId, direction, trigger: "inbound", reason: "r", startedAt: NOW.toISOString(), agentState: {},
  lines: [{ role: "merchant", text: "loa vẫn kêu mà em" }], actions: [], ended: true, patch: {} });
/** One inbound call with one merchant line, then finish with `more` merged into the Enrich. */
async function inbound(app: Parameters<typeof request>[0], id: string, merchantId: string, more: object) {
  await request(app).put(`/internal/v1/calls/${id}/turn`).set(I).send(turn(merchantId)).expect(200);
  return (await request(app).post(`/internal/v1/calls/${id}/finish`).set(I).send({ enrich: { ...enrich, ...more }, enrichFailed: false }).expect(200)).body;
}
const row = async (app: Parameters<typeof request>[0], id: string) => (await request(app).get(`/api/v1/merchants/${id}`).set(P).expect(200)).body;

describe("device confirmation + test sound + shop closed", () => {
  it("test sound: SIM valid → played, speaker online, system-evidence confirmation + audit; SIM expired → not delivered, nothing written; unknown → 404", async () => {
    const { app } = mk();
    expect((await request(app).post("/internal/v1/devices/M4B-000003/test-sound").set(I).send({}).expect(200)).body).toEqual({ delivered: true, reason: "played" });
    const d = await row(app, "M4B-000003");
    expect(d.devices[0].online).toBe(true);
    expect(d.row.deviceConfirmation).toEqual({ value: "test_sound_heard", at: NOW.toISOString(), source: "Đã xác nhận bằng âm thanh thử 12:00 27/11", mismatch: false });
    expect(d.audit.find((a: { kind: string }) => a.kind === "device_test_sound")).toMatchObject({ before: "Mất kết nối", after: "Đã kết nối" });
    expect((await request(app).post("/internal/v1/devices/M4B-000014/test-sound").set(I).send({}).expect(200)).body).toEqual({ delivered: false, reason: "sim_expired" });
    const s = await row(app, "M4B-000014");
    expect(s.devices[0].online).toBe(false); expect(s.row.deviceConfirmation).toBeNull();
    await request(app).post("/internal/v1/devices/NOPE/test-sound").set(I).send({}).expect(404);
  });
  it("merchant-only 'still works' on an offline speaker → mismatch badge; telemetry online clears it; 'heard' with no test sound = merchant's word", async () => {
    const { app, db } = mk();
    const f = await inbound(app, "c1", "M4B-000028", { deviceConfirmation: "still_works" });
    expect(f.enrich.deviceConfirmation).toBe("still_works");
    expect((await row(app, "M4B-000028")).row.deviceConfirmation).toMatchObject({ value: "still_works", source: "Merchant xác nhận 27/11: loa vẫn báo tiền", mismatch: true });
    db.raw.exec("UPDATE devices SET online = 1, offline_since = NULL WHERE merchant_id = 'M4B-000028'");
    expect((await row(app, "M4B-000028")).row.deviceConfirmation.mismatch).toBe(false);
    await inbound(app, "c2", "M4B-000003", { deviceConfirmation: "test_sound_heard" });
    expect((await row(app, "M4B-000003")).row.deviceConfirmation).toMatchObject({ value: "still_works", mismatch: true });
  });
  it("test sound played during the call: Enrich 'heard' keeps the system evidence", async () => {
    const { app } = mk();
    await request(app).put("/internal/v1/calls/c1/turn").set(I).send({ ...turn("M4B-000003"), ended: false }).expect(200);
    await request(app).post("/internal/v1/devices/M4B-000003/test-sound").set(I).send({}).expect(200);
    await request(app).put("/internal/v1/calls/c1/turn").set(I).send({ ...turn("M4B-000003"), expectedSeq: 1 }).expect(200);
    await request(app).post("/internal/v1/calls/c1/finish").set(I).send({ enrich: { ...enrich, deviceConfirmation: "test_sound_heard" }, enrichFailed: false }).expect(200);
    expect((await row(app, "M4B-000003")).row.deviceConfirmation).toMatchObject({ value: "test_sound_heard", source: "Đã xác nhận bằng âm thanh thử 12:00 27/11" });
  });
  it("shop closed: reason + reopen date stored; unknown date → 7 days; bad date never fails the finish", async () => {
    const { app } = mk();
    await inbound(app, "c1", "M-000020", { shopClosed: { reason: "Về quê ăn cưới", until: "2026-12-05" } });
    expect((await row(app, "M-000020")).row.shopClosed).toEqual({ reason: "Về quê ăn cưới", until: "2026-12-04T17:00:00.000Z" });
    await inbound(app, "c2", "M-000021", { shopClosed: { reason: "Sửa quán", until: "mai mốt" } });
    expect((await row(app, "M-000021")).row.shopClosed).toEqual({ reason: "Sửa quán", until: "2026-12-04T05:00:00.000Z" });
  });
});

describe("remote reset + SIM renewal", () => {
  it("reset does not bring back a speaker whose SIM expired (no audit); renewal reconnects it in the same commit, result says ~1 minute", async () => {
    const { app, db } = mk();
    const body = (seq: number, patch: object, actions: object[] = []) => ({ ...turn("M4B-000014"), expectedSeq: seq, ended: false, lines: [], actions, patch });
    await request(app).put("/internal/v1/calls/c1/turn").set(I).send(body(0, { deviceReset: true })).expect(200);
    expect(db.repos.profile.get("M4B-000014")!.device.soundboxOnline).toBe(false);
    expect(db.raw.prepare("SELECT count(*) AS n FROM audit WHERE entity_id = 'M4B-000014' AND action = 'device_reset'").get()).toEqual({ n: 0 });
    const renew = { tool: "renew_sim", input: { months: 12, consentConfirmed: true }, result: JSON.stringify({ renewed: true, months: 12 }) };
    await request(app).put("/internal/v1/calls/c1/turn").set(I).send(body(1, { writes: [{ kind: "sim_renewal", action: 0, months: 12, price: 50000 }] }, [renew])).expect(200);
    expect(db.repos.profile.get("M4B-000014")!.device).toMatchObject({ soundboxOnline: true, offlineSinceDays: 0 });
    expect(JSON.parse(db.repos.calls.get("c1")!.actions[0]!.result as string)).toMatchObject({ renewed: true, reconnectMinutes: 1 });
    await request(app).put("/internal/v1/calls/c2/turn").set(I).send({ ...body(0, { deviceReset: true }), merchantId: "M4B-000003" }).expect(200); // SIM valid: reset works as before
    expect(db.repos.profile.get("M4B-000003")!.device.soundboxOnline).toBe(true);
  });
  it("Dữ liệu merchant: trạng thái kết nối theo thiết bị thật, khớp Merchant 360 sau khi bot gia hạn SIM / khởi động lại loa", async () => {
    const { app } = mk();
    const conn = async (id: string) => (await request(app).get("/api/v1/master-data").query({ q: id, page: 1, size: 5 }).set(P).expect(200)).body.items.find((r: { id: string }) => r.id === id).values.connectivity;
    expect(await conn("M4B-000014")).toBe("Mất kết nối");
    const renew = { tool: "renew_sim", input: { months: 12, consentConfirmed: true }, result: JSON.stringify({ renewed: true, months: 12 }) };
    await request(app).put("/internal/v1/calls/c1/turn").set(I).send({ ...turn("M4B-000014"), ended: false, lines: [], actions: [renew], patch: { writes: [{ kind: "sim_renewal", action: 0, months: 12, price: 50000 }] } }).expect(200);
    expect((await row(app, "M4B-000014")).devices[0].online).toBe(true);
    expect(await conn("M4B-000014")).toBe("Đang kết nối");
    await request(app).put("/internal/v1/calls/c2/turn").set(I).send({ ...turn("M4B-000003"), ended: false, lines: [], actions: [], patch: { deviceReset: true } }).expect(200);
    expect(await conn("M4B-000003")).toBe("Đang kết nối");
  });
});

describe("mismatch → technical ticket", () => {
  it("still offline 3 days after a merchant-only claim → one FO ticket with dossier (no duplicate); back online → none", async () => {
    let t = NOW.getTime();
    const { app, db } = mk(() => new Date(t));
    await inbound(app, "c1", "M4B-000028", { deviceConfirmation: "still_works" });
    await inbound(app, "c2", "M4B-000003", { deviceConfirmation: "still_works" });
    db.raw.exec("UPDATE devices SET online = 1, offline_since = NULL WHERE merchant_id = 'M4B-000003'");
    const tech = () => (db.raw.prepare("SELECT merchant_id AS m, to_team AS team, dossier FROM handoffs WHERE reason = 'Lệch dữ liệu loa – cần kiểm tra kỹ thuật'").all() as { m: string; team: string; dossier: string }[]);
    t += 2.9 * 86_400_000; await request(app).get("/api/v1/schedules").set(P).expect(200);
    expect(tech()).toEqual([]);
    t += 0.2 * 86_400_000; await request(app).get("/api/v1/schedules").set(P).expect(200); await request(app).get("/api/v1/schedules").set(P).expect(200);
    expect(tech().map(h => [h.m, h.team])).toEqual([["M4B-000028", "FO"]]);
    expect(JSON.parse(tech()[0]!.dossier)).toMatchObject({ issue: expect.stringMatching(/^Merchant xác nhận 27\/11: loa vẫn báo tiền, nhưng loa vẫn mất kết nối/), nextStep: expect.any(String) });
  });
});

describe("call purpose + manual calls", () => {
  it("manual call on a merchant in an open incident (plan = in-app) → incident call with purpose; plain manual → uncounted check-in", async () => {
    const { app, db } = mk();
    db.raw.exec("DELETE FROM touchpoints WHERE merchant_id = 'M-000002' AND incident_id IS NOT NULL"); // not yet told about its seed incident
    const inc = (await request(app).post("/internal/v1/calls/c1/start").set(I).send({ merchantId: "M-000002" }).expect(200)).body;
    expect(inc).toMatchObject({ trigger: "incident", reason: expect.stringMatching(/^Sự cố đang mở: /), purpose: { source: "manual", trigger: "incident", incidentId: "INC-2026-1125-01" } });
    const chk = (await request(app).post("/internal/v1/calls/c2/start").set(I).send({ merchantId: "M-H00002" }).expect(200)).body;
    expect(chk).toMatchObject({ trigger: "nurturing", purpose: { source: "manual", trigger: "nurturing", reason: "Hỏi thăm định kỳ" } });
    expect((await request(app).get("/internal/v1/calls/c2").set(I).expect(200)).body.purpose).toEqual(chk.purpose);
  });
  it("a manual check-in is not counted toward the 30-day cap at finish", async () => {
    const { app, db } = mk(), before = db.repos.profile.get("M-H00002")!.proactiveCalls30d;
    await request(app).post("/internal/v1/calls/c1/start").set(I).send({ merchantId: "M-H00002" }).expect(200);
    await request(app).put("/internal/v1/calls/c1/turn").set(I).send({ ...turn("M-H00002", "outbound"), trigger: "nurturing" }).expect(200);
    await request(app).post("/internal/v1/calls/c1/finish").set(I).send({ enrich: { ...enrich, issue: "none" }, enrichFailed: false }).expect(200);
    expect(db.raw.prepare("SELECT proactive, counts_toward_cap AS cap FROM touchpoints WHERE call_id = 'c1'").get()).toEqual({ proactive: 1, cap: 0 });
    expect(db.repos.profile.get("M-H00002")!.proactiveCalls30d).toBe(before);
  });
});

describe("ticket linking", () => {
  const ask = { to: "CS", reason: "Merchant xin gặp người", summary: "Chị muốn gặp nhân viên" };
  it("a repeat 'xin gặp người' joins the open ticket; the call's Enrich summary replaces only its own segment", async () => {
    const { app, db } = mk();
    for (const id of ["c1", "c2"]) {
      await request(app).put(`/internal/v1/calls/${id}/turn`).set(I).send({ ...turn("M-000028"), handoff: ask }).expect(200);
      await request(app).post(`/internal/v1/calls/${id}/finish`).set(I).send({ enrich: { ...enrich, issue: "complaint", summary: `Enrich ${id}` }, enrichFailed: false, handoff: ask }).expect(200);
    }
    const open = db.repos.handoffs.forMerchant("M-000028").filter(h => h.reason === ask.reason && !h.doneAt);
    expect(open).toHaveLength(1);
    expect(open[0]!.summary).toBe("Enrich c1 | Cuộc gọi 12:00 27/11: Enrich c2");
  });
  it("stored summaries/dossiers: model markup cut, CCCD digit runs masked, 'Agent' → business names", () => {
    const { db } = mk();
    const t = db.repos.handoffs.add({ merchantId: "M-H00002", to: "CS", reason: "Không xác thực được",
      summary: 'Agent Voice reset từ xa, chưa đọc được thông tin giao dịch.</summary> <parameter name="tried">["Xác thực bằng 4 số cuối CCCD lần 1: 1111, không thành công"',
      dossier: { issue: "agent đang xác thực CCCD 4 số cuối 2222", tried: ["Xác thực CCCD lần 2: 3333"], whyFailed: "Sai 3 lần", nextStep: "Gọi lại, khoản 200.000đ" } });
    expect(t.summary).toBe("Cuộc gọi AI reset từ xa, chưa đọc được thông tin giao dịch.");
    expect(t.dossier).toMatchObject({ issue: "AI đang xác thực CCCD 4 số cuối ••••", tried: ["Xác thực CCCD lần 2: ••••"], nextStep: "Gọi lại, khoản 200.000đ" });
  });
});

describe("after the incident notice, normal care resumes", () => {
  it("seed-incident merchants already notified get their SIM guide while the incident is still open; that incident is never raised again", () => {
    let t = NOW.getTime();
    const { db } = mk(() => new Date(t)), { profile, settings, schedules, calls } = db.repos;
    const m4 = profile.get("M-000004")!; // B, in seed INC-2026-1125-03, SIM 3 days
    expect(m4.openIncident).toMatchObject({ id: "INC-2026-1125-03", notified: true });
    expect(planTouch(m4, NOW, settings.get()).touch).toMatchObject({ trigger: "sim_expiring", channel: "ai_call" });
    db.raw.exec("UPDATE devices SET sim_expires_at = '2026-11-30T05:00:00.000Z' WHERE merchant_id = 'M-000002'"); // A, in seed INC-2026-1125-01
    vi.stubEnv("SIM_TRAFFIC", "on");
    try { for (let i = 0; i < 20; i++) { schedules.claimTraffic(true); t += 3 * 60_000; } } finally { vi.unstubAllEnvs(); }
    expect(profile.get("M-000002")!.openIncident).toMatchObject({ id: "INC-2026-1125-01", notified: true });
    expect(db.raw.prepare("SELECT \"trigger\", summary FROM touchpoints WHERE merchant_id = 'M-000002' AND channel = 'in_app' AND at > ?").all(NOW.toISOString()))
      .toEqual([{ trigger: "sim_expiring", summary: "Mạng của loa sắp hết hạn: gia hạn trong app" }]);
    expect(calls.startOutbound("c1", "M-000002")).toMatchObject({ trigger: "nurturing", purpose: { source: "manual", trigger: "nurturing" } }); // a manual call no longer repeats the incident
  });
});

describe("incident in-app notice", () => {
  it("each incident's in-app notice reaches every merchant in scope once, at approval, with the PIC-approved text, counted, without restarting the cadence", () => {
    let t = NOW.getTime();
    const { db } = mk(() => new Date(t)), { incidents, schedules } = db.repos;
    const ids = ["M-000002", "M-000012", "M-000005"];
    const inc = incidents.create({ title: "Chậm báo số dư diện rộng", description: "", severity: "P2", system: "SOUNDBOX_NOTIFY", scope: { merchantIds: ids }, etaText: "",
      approvedMessage: "MoMo đang xử lý chậm báo số dư", soundboxText: "Loa có thể báo chậm", inapp: { title: "Báo số dư chậm", body: "Tiền vẫn về ví an toàn" }, by: "Ops A" }, "k1");
    incidents.approve(inc.id, { action: "approve", expectedVersion: 1, by: "PIC B" });
    vi.stubEnv("SIM_TRAFFIC", "on"); // in-app touches go out on the traffic tick
    try { for (let i = 0; i < 20; i++) { schedules.claimTraffic(true); t += 3 * 60_000; } } finally { vi.unstubAllEnvs(); }
    const got = db.raw.prepare("SELECT merchant_id AS m, summary, proactive FROM touchpoints WHERE incident_id = ? AND channel = 'in_app' ORDER BY merchant_id").all(inc.id);
    expect(got).toEqual([...ids, "M-H00005"].sort().map(m => ({ m, summary: "Báo số dư chậm: Tiền vẫn về ví an toàn", proactive: 0 }))); // + the live phone's merchant
    expect(incidents.get(inc.id)!.progress.inappSent).toBe(4);
    expect(planTouch(db.repos.profile.get("M-000002")!, new Date(t), db.repos.settings.get())).toEqual({ touch: null, skipped: "incident_notified" }); // never twice for one incident
  });
});

describe("portal API", () => {
  it("search by full phone (any spacing, +84) and without accents; results stay masked", async () => {
    const { app } = mk();
    for (const q of ["0900000801", "0900 000 801", "+84 900 000 801"]) {
      const items = (await request(app).get("/api/v1/merchants").query({ q }).set(P).expect(200)).body.items;
      expect(items.map((r: { id: string }) => r.id)).toEqual(["M-H00001"]);
      expect(JSON.stringify(items)).not.toContain("0900000801");
    }
    expect((await request(app).get("/api/v1/merchants/lookup").query({ q: "0900 000 801" }).set(P).expect(200)).body.items.map((r: { id: string }) => r.id)).toEqual(["M-H00001"]);
    expect((await request(app).get("/api/v1/master-data").query({ q: "0900000801" }).set(P).expect(200)).body.items.map((r: { id: string }) => r.id)).toEqual(["M-H00001"]);
    expect((await request(app).get("/api/v1/merchants").query({ q: "com tam co ba" }).set(P).expect(200)).body.items.map((r: { id: string }) => r.id)).toEqual(["M-H00001"]);
  });
  it("override / DNC without a reason → 400 in Vietnamese; 'Gọi ngay' on DNC → explicit refusal (a timed batch still queues and skips)", async () => {
    const { app } = mk(), by = "ĐINH QUỐC BẢO";
    const msg = { error: "bad_request", message: "Lý do cần từ 3 đến 300 ký tự", fields: { reason: "Lý do cần từ 3 đến 300 ký tự" } };
    await request(app).patch("/api/v1/merchants/M-000009/group").set(P).send({ group: "A", reason: "ab", by }).expect(400, msg);
    await request(app).patch("/api/v1/merchants/M-000009/dnc").set(P).send({ doNotCall: true, by }).expect(400, msg);
    await request(app).post("/api/v1/schedules").set(P).send({ merchantIds: ["M-000012"], by }).expect(409, { error: "do_not_call", message: "Merchant đang trong danh sách không gọi, không thể gọi", ids: ["M-000012"] });
    await request(app).post("/api/v1/schedules").set(P).send({ merchantIds: ["M-000012"], dueAt: NOW.toISOString(), by }).expect(200);
  });
  it("a claimed ticket past its SLA is overdue; an Admin may close someone else's claimed ticket", async () => {
    let t = NOW.getTime();
    const { app, db } = mk(() => new Date(t));
    const h = db.repos.handoffs.add({ merchantId: "M-000020", to: "TELESALE", reason: "Kiểm tra", summary: "s" });
    await request(app).post(`/api/v1/handoffs/${h.id}/take`).set(P).send({ by: "LÂM GIA HÂN" }).expect(200);
    t += 300 * 60_000;
    expect(db.repos.handoffs.get(h.id)!.overdue).toBe(true);
    await request(app).post(`/api/v1/handoffs/${h.id}/done`).set(P).send({ by: "VŨ THANH HÀ", note: "Admin đóng", result: "not_done" }).expect(200);
  });
});

describe("'AI đã xử lý'", () => {
  it("M-000027's open urgent ticket shows like any handoff; a merchant confirmation shows as its line", async () => {
    let t = NOW.getTime();
    const { app } = mk(() => new Date(t));
    expect((await row(app, "M-000027")).row.aiNote).toMatchObject({ agent: "Cuộc gọi AI", text: expect.stringMatching(/^Đã giao CS.* kèm hồ sơ · (chờ nhận ca|đang xử lý)$/) });
    await request(app).put("/internal/v1/calls/c1/turn").set(I).send(turn("M4B-000028")).expect(200);
    t += 60_000; // Enrich lands after the call started
    await request(app).post("/internal/v1/calls/c1/finish").set(I).send({ enrich: { ...enrich, deviceConfirmation: "still_works" }, enrichFailed: false }).expect(200);
    expect((await row(app, "M4B-000028")).row.aiNote).toMatchObject({ agent: "Cuộc gọi AI", text: "Merchant xác nhận 27/11: loa vẫn báo tiền" });
  });
});

describe("incident approval + registration CCCD", () => {
  it("approving with an empty speaker or in-app text → 400 in Vietnamese", async () => {
    const { app } = mk();
    const body = { title: "Chậm báo số dư diện rộng", description: "", severity: "P2", system: "SOUNDBOX_NOTIFY", scope: { merchantIds: ["M-000020"] }, etaText: "",
      approvedMessage: "MoMo đang xử lý", soundboxText: "", inapp: { title: "Báo số dư chậm", body: "" }, by: "Ops A" };
    const inc = (await request(app).post("/api/v1/incidents").set(P).set("Idempotency-Key", "k1").send(body).expect(200)).body;
    await request(app).post(`/api/v1/incidents/${inc.id}/approve`).set(P).send({ action: "approve", expectedVersion: 1, by: "PIC B" })
      .expect(400, { error: "missing_message", message: "Cần đủ nội dung loa đọc, tiêu đề và nội dung thông báo trong ứng dụng trước khi duyệt" });
    await request(app).post(`/api/v1/incidents/${inc.id}/approve`).set(P).send({ action: "approve", expectedVersion: 1, by: "PIC B",
      message: { approvedMessage: "MoMo đang xử lý", soundboxText: "Loa có thể báo chậm", inapp: { title: "Báo số dư chậm", body: "Tiền vẫn về ví" } } }).expect(200);
  });
  it("registration takes the CCCD last 4 from the form (validated, used by verify_caller, never returned)", async () => {
    const { app, db } = mk();
    const form = { storeName: "Tiệm Bánh Mì Hoa Mai", industry: "Ăn uống", businessType: "Hộ kinh doanh", ownerName: "Nguyễn Thị Mai", phone: "0911222333",
      province: "TP. Hồ Chí Minh", district: "Quận 1", ward: "Bến Nghé", street: "Lê Lợi", houseNumber: "12", addressType: "Địa chỉ cố định", operator: "Chủ cửa hàng",
      purchaseChannel: "Tự mua in-app", acceptedTerms: true };
    expect((await request(app).post("/api/v1/merchants").set(P).send({ ...form, cccdLast4: "12a4" }).expect(400)).body.fields).toEqual({ cccdLast4: "4 số cuối căn cước gồm đúng 4 chữ số" });
    const { id } = (await request(app).post("/api/v1/merchants").set(P).send({ ...form, cccdLast4: "2468" }).expect(201)).body;
    expect(db.repos.profile.get(id)!.idLast4).toBe("2468");
    expect(JSON.stringify((await request(app).get(`/api/v1/merchants/${id}`).set(P).expect(200)).body)).not.toContain("2468");
    // the same speaker serial cannot be registered to a second store
    await request(app).post("/api/v1/merchants").set(P).send({ ...form, phone: "0911222444", serial: "QC1-000001", model: "MT" }).expect(201);
    expect((await request(app).post("/api/v1/merchants").set(P).send({ ...form, phone: "0911222555", serial: "qc1-000001", model: "MT" }).expect(400)).body)
      .toEqual({ error: "bad_request", fields: { serial: "Serial loa này đã gắn với một cửa hàng khác" } });
  });
});

describe("one live call per merchant", () => {
  it("a manual outbound or portal inbound call on a merchant already in a call → 409 with a Vietnamese message; free again once that call ends", async () => {
    const { app, db } = mk();
    db.tx(() => db.repos.calls.insertOutbound("bg", db.repos.profile.get("M-000020")!, "nurturing", "r", false)); // a background call in progress
    const busy = { error: "merchant_busy", message: "Merchant đang trong một cuộc gọi khác, thử lại sau ít phút" };
    await request(app).post("/internal/v1/calls/c1/start").set(I).send({ merchantId: "M-000020" }).expect(409, busy);
    await request(app).put("/internal/v1/calls/c2/turn").set(I).send(turn("M-000020")).expect(409, busy);
    db.repos.calls.closeIncomplete("bg", "Đã kết thúc");
    await request(app).post("/internal/v1/calls/c1/start").set(I).send({ merchantId: "M-000020" }).expect(200);
  });
  it("a call whose tab left without /end frees the merchant after 90 s of silence, not after the 4-minute limit", async () => {
    let t = NOW.getTime();
    const { app } = mk(() => new Date(t));
    await request(app).put("/internal/v1/calls/c1/turn").set(I).send({ ...turn("M-000020"), ended: false }).expect(200); // one committed line, then the tab closed
    t += 60_000;
    await request(app).put("/internal/v1/calls/c2/turn").set(I).send({ ...turn("M-000020"), startedAt: new Date(t).toISOString() }).expect(409); // still talking a minute ago
    t += 31_000;
    await request(app).put("/internal/v1/calls/c2/turn").set(I).send({ ...turn("M-000020"), startedAt: new Date(t).toISOString() }).expect(200);
  });
});

describe("do-not-call log and stale calls", () => {
  it("do-not-call log reads as words, the list says who and when (seed rows too)", async () => {
    const { app, db } = mk();
    await request(app).patch("/api/v1/merchants/M-000009/dnc").set(P).send({ doNotCall: true, reason: "Chủ quán yêu cầu", by: "ĐINH QUỐC BẢO" }).expect(200);
    expect(db.repos.audit.list("merchant", "M-000009").find(a => a.kind === "dnc_on")).toMatchObject({ before: "Cho phép gọi", after: "Không gọi" });
    const items = (await request(app).get("/api/v1/dnc").set(P).expect(200)).body.items as { id: string; by: string | null; at: string | null }[];
    expect(items.find(r => r.id === "M-000009")).toMatchObject({ by: "ĐINH QUỐC BẢO", at: NOW.toISOString() });
    expect(items.find(r => r.id === "M-000012")).toMatchObject({ by: null, at: expect.any(String) });
  });
  it("a call cut off by a restart is not 'Đang gọi' forever once past the call time limit", async () => {
    let t = NOW.getTime();
    const { app, db } = mk(() => new Date(t));
    await request(app).put("/internal/v1/calls/c1/turn").set(I).send({ ...turn("M-000020"), ended: false }).expect(200);
    const mine = () => db.repos.calls.list({ merchantId: "M-000020" }).find(c => c.id === "c1")!;
    expect(mine()).toMatchObject({ ended: false, summary: null });
    t += 6 * 60_000; // past the 5-minute call limit
    expect(mine()).toMatchObject({ ended: true, summary: "Cuộc gọi bị gián đoạn, chưa có kết quả" });
  });
});

describe("Tạo sự cố từ file CSV", () => {
  const body = (ids: string[], soundboxText = "MoMo đang khắc phục sự cố.") => ({ title: "Danh sách merchant từ file", description: "", severity: "P2", system: "QR_PAYMENT",
    scope: { merchantIds: ids }, etaText: "", approvedMessage: "", soundboxText, inapp: { title: "", body: "" }, by: "Ops A" });
  it("nhận danh sách hơn 20 mã; loa đọc tối đa 120 ký tự như thông báo trong ứng dụng", async () => {
    const { app } = mk();
    const ids = (await request(app).get("/api/v1/incidents/catalog").set(P).expect(200)).body.merchants.slice(0, 25).map((m: { id: string }) => m.id);
    const made = (await request(app).post("/api/v1/incidents").set(P).set("Idempotency-Key", "csv-25").send(body(ids)).expect(200)).body;
    expect(made.affectedCount).toBe(26); // the 25 + the live phone's merchant
    await request(app).post("/api/v1/incidents").set(P).set("Idempotency-Key", "csv-long").send(body(ids, "x".repeat(121))).expect(400);
  });
});

describe("Gọi trực tiếp: lý do gọi chọn trước khi gọi", () => {
  it("a picked reason opens the call with its trigger and an Ops note, outside the 30-day cap, through the signal gateway; DNC and holdout are never called; no incident reason exists", async () => {
    const { db } = mk(() => NOW), { calls, merchants } = db.repos;
    const { SIGNAL_COUNTS } = await import("./signals.js"), before = SIGNAL_COUNTS.rule;
    expect(calls.startOutbound("sc1", "M-000002", "sim_expiring")).toMatchObject({ trigger: "sim_expiring", reason: "SIM sắp hết hạn", purpose: { source: "ops", trigger: "sim_expiring" } });
    expect(calls.startOutbound("sc2", "M-000004", "checkin")).toMatchObject({ trigger: "nurturing", purpose: { source: "ops" } });
    expect(SIGNAL_COUNTS.rule - before).toBe(2); // each through the gateway's rule path
    merchants.setDnc("M-000005", true, "test", "test");
    expect(() => calls.startOutbound("sc3", "M-000005", "checkin")).toThrow();
    db.raw.prepare("INSERT INTO merchant_flags(merchant_id, flag, set_at) VALUES ('M-000006', 'holdout', ?)").run(NOW.toISOString());
    expect(() => calls.startOutbound("sc4", "M-000006", "checkin")).toThrow("no_call_planned");
    expect(() => calls.startOutbound("sc5", "M-000007", "payment_error" as never)).not.toThrow(); // an unknown reason is ignored by the repo (the routes refuse it: 400)
  });
});
