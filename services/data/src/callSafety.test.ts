import { describe, it, expect } from "vitest";
import request from "supertest";
import { VERIFY_LOCK } from "@mca/shared";
import { createDataApp } from "./app.js";
import { openDb } from "./db.js";
import { rows } from "./repos/ctx.js";

// 29/11 cuộc gọi: data side of quyết định 3 (unverified opt-out) and the cross-call owner-check lock (migration 012), plus no OTP / account number stored.
const clock = { t: new Date("2026-11-27T05:00:00Z").getTime() };
const mk = () => { const db = openDb(":memory:", () => new Date(clock.t)); return { db, app: createDataApp({ db, accessCode: "x", internalToken: "t" }) }; };
const I = { "x-internal-token": "t" }, P = { "x-access-code": "x" };
const turn = (callId: string, seq: number, results: boolean[], lines: { role: string; text: string }[] = []) => ({ expectedSeq: seq, merchantId: "M-H00001", direction: "inbound", trigger: "inbound", reason: "r",
  startedAt: new Date(clock.t).toISOString(), agentState: {}, lines, ended: true, patch: {}, // each call ends after one turn (a second open call would be merchant_busy)
  actions: results.map(v => ({ tool: "verify_caller", input: { idLast4: "0000" }, result: JSON.stringify({ verified: v }) })) });

describe("quyết định 3: 'đừng gọi nữa' từ người gọi vào chưa xác thực", () => {
  it("vẫn vào danh sách không gọi, có cờ + lý do 'chưa xác thực'; người đã xác thực thì không gắn cờ", async () => {
    const { app } = mk();
    await request(app).post("/internal/v1/agent-context/M-H00001/dnc").set(I).send({ reason: "đừng gọi nữa", unverified: true }).expect(200);
    await request(app).post("/internal/v1/agent-context/M-H00002/dnc").set(I).send({ reason: "đừng gọi nữa" }).expect(200);
    const items = (await request(app).get("/api/v1/dnc").set(P).expect(200)).body.items as { id: string; doNotCall: boolean; reason: string; unverified?: boolean }[];
    expect(items.find(x => x.id === "M-H00001")).toMatchObject({ doNotCall: true, unverified: true, reason: "Cuộc gọi AI: đừng gọi nữa · người gọi chưa xác thực" });
    expect(items.find(x => x.id === "M-H00002")).toMatchObject({ doNotCall: true, reason: "Cuộc gọi AI: đừng gọi nữa" });
    expect(items.find(x => x.id === "M-H00002")).not.toHaveProperty("unverified");
  });
});

describe("khoá xác thực sau 3 lần đọc sai, giữ qua nhiều cuộc gọi", () => {
  it("2 lần sai ở cuộc 1 + 1 lần sai ở cuộc 2 → khoá; hết hạn khoá thì mở; đọc đúng thì đếm lại từ 0", async () => {
    const { app, db } = mk();
    await request(app).put("/internal/v1/calls/c1/turn").set(I).send(turn("c1", 0, [false, false])).expect(200);
    expect(db.repos.profile.get("M-H00001")!.verifyLockedUntil).toBeUndefined();
    await request(app).put("/internal/v1/calls/c2/turn").set(I).send(turn("c2", 0, [false])).expect(200);
    const locked = db.repos.profile.get("M-H00001")!.verifyLockedUntil!;
    expect(Date.parse(locked) - clock.t).toBe(VERIFY_LOCK.minutes * 60_000);
    // the live profile the call agent reads carries the lock
    expect((await request(app).get("/internal/v1/agent-context/M-H00001?direction=inbound").set(I).expect(200)).body.profile.verifyLockedUntil).toBe(locked);
    expect(rows<{ action: string }>(db.raw, "SELECT action FROM audit WHERE action = 'verify_locked'")).toHaveLength(1);
    clock.t += VERIFY_LOCK.minutes * 60_000 + 1;
    expect(db.repos.profile.get("M-H00001")!.verifyLockedUntil).toBeUndefined();
    await request(app).put("/internal/v1/calls/c3/turn").set(I).send(turn("c3", 0, [false, false, true])).expect(200);
    await request(app).put("/internal/v1/calls/c4/turn").set(I).send(turn("c4", 0, [false, false])).expect(200);
    expect(db.repos.profile.get("M-H00001")!.verifyLockedUntil).toBeUndefined(); // the right answer reset the count
  });
});

describe("review 29/11: khoá xác minh không lệch giữa 2 cuộc gọi", () => {
  const state = (db: ReturnType<typeof openDb>) => db.raw.prepare("SELECT verify_fails AS f, verify_locked_until AS u FROM merchants WHERE id = 'M-H00001'").get() as { f: number; u: string | null };
  it("đọc đúng xoá cả số lần sai lẫn khoá cũ; khoá cuộc khác vừa đặt thì kết quả đúng chạy đua không mở khoá", async () => {
    const { app, db } = mk();
    await request(app).put("/internal/v1/calls/k1/turn").set(I).send(turn("k1", 0, [false, false, false])).expect(200);
    const locked = state(db).u!; expect(locked).toBeTruthy();
    await request(app).put("/internal/v1/calls/k2/turn").set(I).send(turn("k2", 0, [true])).expect(200); // a call that started before the lock answered right
    expect(state(db)).toEqual({ f: 0, u: locked });
    clock.t += VERIFY_LOCK.minutes * 60_000 + 1;
    await request(app).put("/internal/v1/calls/k3/turn").set(I).send(turn("k3", 0, [false, true])).expect(200);
    expect(state(db)).toEqual({ f: 0, u: null });
  });
});

describe("che OTP / số tài khoản trong lời thoại lưu lại", () => {
  it("dòng thoại lưu xuống đã che, dữ liệu trả về Hub cũng che", async () => {
    const { app, db } = mk();
    const said = "Mã OTP chị vừa nhận là 482913, hoàn vào tài khoản Vietcombank 0071000123456 giúp chị";
    await request(app).put("/internal/v1/calls/c9/turn").set(I).send(turn("c9", 0, [], [{ role: "merchant", text: said }])).expect(200);
    const stored = rows<{ text: string }>(db.raw, "SELECT text FROM call_lines WHERE call_id = 'c9'")[0]!.text;
    expect(stored).toBe("Mã OTP chị vừa nhận là ••••••, hoàn vào tài khoản Vietcombank ••••456 giúp chị");
    const pub = (await request(app).get("/api/v1/calls/c9").set(P).expect(200)).body;
    expect(JSON.stringify(pub)).not.toMatch(/482913|0071000123456/);
  });
  it("review 29/11: tham số công cụ AI (tóm tắt, hồ sơ ticket) che khi lưu và khi trả về, kể cả dòng cũ đã lưu thô", async () => {
    const { app, db } = mk();
    const said = "Merchant đọc mã OTP 482913, nhờ hoàn vào tài khoản 0071000123456";
    const t = { ...turn("c8", 0, []), actions: [{ tool: "create_ticket", input: { to: "RISK", summary: said, dossier: { tried: [said] } }, result: JSON.stringify({ ok: true }) }] };
    await request(app).put("/internal/v1/calls/c8/turn").set(I).send(t).expect(200);
    const stored = rows<{ input: string }>(db.raw, "SELECT input FROM call_actions WHERE call_id = 'c8'")[0]!.input;
    expect(stored).not.toMatch(/482913|0071000123456/); expect(JSON.parse(stored).summary).toBe("Merchant đọc mã OTP ••••••, nhờ hoàn vào tài khoản ••••456");
    db.raw.prepare("UPDATE call_actions SET input = ? WHERE call_id = 'c8'").run(JSON.stringify({ to: "RISK", summary: said })); // a row stored before this fix
    const pub = (await request(app).get("/api/v1/calls/c8").set(P).expect(200)).body;
    expect(JSON.stringify(pub)).not.toMatch(/482913|0071000123456/); expect(pub.actions[0].input.to).toBe("RISK");
  });
});

describe("Tiến 29/11: Merchant 360 hiện khoá xác minh, Ops/Admin mở khoá", () => {
  const detail = async (app: ReturnType<typeof mk>["app"]) => (await request(app).get("/api/v1/merchants/M-H00001").set(P).expect(200)).body;
  const unlock = (app: ReturnType<typeof mk>["app"], by: string, reason = "Chủ quán xác nhận tại quầy") => request(app).patch("/api/v1/merchants/M-H00001/verify-lock").set(P).send({ by, reason });
  it("chi tiết trả hạn khoá + số lần sai; Telesale/FO bị chặn, thiếu lý do bị chặn; Ops mở khoá → xoá khoá, ghi audit + hành trình; mở lần 2 → 409", async () => {
    const { app, db } = mk();
    expect((await detail(app)).verifyLock).toBeNull();
    await request(app).put("/internal/v1/calls/u1/turn").set(I).send(turn("u1", 0, [false, false, false])).expect(200);
    const lock = (await detail(app)).verifyLock;
    expect(lock).toEqual({ until: new Date(clock.t + VERIFY_LOCK.minutes * 60_000).toISOString(), fails: VERIFY_LOCK.fails });
    expect((await unlock(app, "TELESALE")).status).toBe(403);
    expect((await unlock(app, "FIELD_SALE")).status).toBe(403);
    expect((await unlock(app, "OPS_TEAM", "x")).status).toBe(400);
    const after = (await unlock(app, "OPS_TEAM").expect(200)).body;
    expect(after.verifyLock).toBeNull();
    expect(db.raw.prepare("SELECT verify_fails AS f, verify_locked_until AS u FROM merchants WHERE id = 'M-H00001'").get()).toEqual({ f: 0, u: null });
    expect(after.audit.find((a: { kind: string }) => a.kind === "verify_unlocked")).toMatchObject({ actor: "OPS_TEAM", reason: "Chủ quán xác nhận tại quầy", after: "Đã mở khoá" });
    expect(after.touchpoints[0]).toMatchObject({ trigger: "verify_unlocked", channel: "ai_call" });
    expect((await unlock(app, "ADMIN")).status).toBe(409);
  });
  it("mở khoá chỉ ghi hành trình: cột 'AI đã xử lý' và 'lần liên lạc gần nhất' không coi đó là cuộc gọi AI", async () => {
    const { app, db } = mk();
    await request(app).put("/internal/v1/calls/u3/turn").set(I).send(turn("u3", 0, [false, false, false])).expect(200);
    const rowNow = () => db.repos.merchants.rows().find(r => r.id === "M-H00001")!;
    const before = rowNow();
    clock.t += 60_000;
    await unlock(app, "OPS_TEAM").expect(200);
    const after = rowNow();
    expect(after.lastTouchAt).toBe(before.lastTouchAt);
    expect(after.aiNote).toEqual(before.aiNote);
    expect((await detail(app)).touchpoints[0]).toMatchObject({ trigger: "verify_unlocked" });
  });
  it("hết hạn khoá thì chi tiết tự trả null (không cần mở)", async () => {
    const { app } = mk();
    await request(app).put("/internal/v1/calls/u2/turn").set(I).send(turn("u2", 0, [false, false, false])).expect(200);
    clock.t += VERIFY_LOCK.minutes * 60_000 + 1;
    expect((await detail(app)).verifyLock).toBeNull();
    expect((await unlock(app, "ADMIN")).status).toBe(409);
  });
});
