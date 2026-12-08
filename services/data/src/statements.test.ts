import { afterEach, describe, it, expect, vi } from "vitest";
import request from "supertest";
import { demoNow } from "@mca/shared";
import { createDataApp } from "./app.js";
import { openDb, type Db } from "./db.js";

// Shared DB on Turso: every SQL execution is a network round trip, so each request has a statement budget. Runs under both drivers (DB_DRIVER=libsql too).
const BUDGET = 50;
const START = demoNow().getTime(); // 12:00 VN: inside the call window

/** Counts executions (get/all/run/exec) on the raw connection; prepare is not an execution. */
function counted(db: Db) {
  const raw = db.raw as unknown as { prepare: (s: string) => Record<string, (...a: unknown[]) => unknown>; exec: (s: string) => void };
  const c = { n: 0 }, prepare = raw.prepare.bind(raw), exec = raw.exec.bind(raw);
  raw.prepare = (s: string) => {
    const st = prepare(s);
    for (const m of ["get", "all", "run"]) { const f = st[m]!.bind(st); st[m] = (...a: unknown[]) => { c.n++; return f(...a); }; }
    return st;
  };
  raw.exec = (s: string) => { c.n++; exec(s); };
  return c;
}
const mk = () => {
  const clock = { t: START }, work: Promise<unknown>[] = [];
  const db = openDb(":memory:", () => new Date(clock.t)), c = counted(db);
  const app = createDataApp({ db, accessCode: "x", internalToken: "t", dailyCap: 10_000, perMinute: 10_000, orchestrate: async () => ({ status: "done", note: "Ghi chú" }), waitUntil: p => { work.push(p); } });
  return { clock, db, app, c, work };
};
const H = { "x-access-code": "x" }, I = { "x-internal-token": "t" };
afterEach(() => { vi.unstubAllEnvs(); });

const enrich = { issue: "soundbox", actionTaken: "Hướng dẫn cắm lại nguồn", selfResolved: true, selfServiceOutcome: "succeeded", needsHuman: false, summary: "Loa kêu lại", sentiment: "positive", satisfaction1to5: 5, doNotCallRequested: false };
const turn = (seq: number, ended: boolean) => ({ expectedSeq: seq, merchantId: "M-H00001", direction: "outbound", trigger: "soundbox_offline_while_selling", reason: "Loa offline", startedAt: new Date(START).toISOString(),
  agentState: {}, lines: [{ role: "agent", text: "Dạ em chào chị" }, { role: "merchant", text: "alo" }], actions: [], ended, patch: {} });

describe(`statement budget (< ${BUDGET} per request)`, () => {
  it("Hub reads, call path, Hub tick, register + orchestrator", async () => {
    vi.stubEnv("SIM_TRAFFIC", "on"); vi.stubEnv("SIM_MAX_ACTIVE", "10"); // the traffic claim must really run, next to the open scheduled call
    const { app, c, work, db } = mk(), seen: Record<string, number> = {};
    const measure = async (name: string, f: () => Promise<unknown>) => { c.n = 0; await f(); seen[name] = c.n; };
    for (const p of ["/merchants", "/views/dashboard", "/master-data", "/handoffs", "/handoffs?status=all", "/merchants/M-H00001", "/calls/active", "/calls", "/schedules", "/incidents", "/notifications"])
      await measure(`GET ${p}`, () => request(app).get(`/api/v1${p}`).set(H).expect(200));
    await measure("call start", () => request(app).post("/internal/v1/calls/c1/start").set(I).send({ merchantId: "M-H00001" }).expect(200));
    await measure("agent-context", () => request(app).get("/internal/v1/agent-context/M-H00001").set(I).expect(200));
    await measure("turn 1", () => request(app).put("/internal/v1/calls/c1/turn").set(I).send(turn(0, false)).expect(200));
    await measure("turn 2 (ended)", () => request(app).put("/internal/v1/calls/c1/turn").set(I).send(turn(1, true)).expect(200));
    await measure("finish (Enrich write-back)", () => request(app).post("/internal/v1/calls/c1/finish").set(I).send({ enrich, enrichFailed: false }).expect(200));
    await measure("GET /calls/c1", () => request(app).get("/api/v1/calls/c1").set(H).expect(200));
    db.repos.schedules.create(["M-000002"], new Date(START).toISOString(), "Hỏi thăm", "ops");
    let claimed: { id: number; callId: string } | null = null;
    await measure("schedules claim", async () => { claimed = (await request(app).post("/internal/v1/schedules/claim").set(I).send({}).expect(200)).body.claimed; });
    expect(claimed).not.toBeNull();
    await measure("schedules result", () => request(app).post(`/internal/v1/schedules/${claimed!.id}/result`).set(I).send({ callId: claimed!.callId, status: "done", note: null }).expect(200));
    let traffic: { callId: string } | null = null;
    await measure("traffic claim", async () => { traffic = (await request(app).post("/internal/v1/traffic/claim").set(I).send({ hold: false }).expect(200)).body.claimed; });
    expect(traffic).not.toBeNull();
    const reg = { storeName: "Bánh Mì Cô Hoa", industry: "Ăn uống", businessType: "Hộ kinh doanh", ownerName: "Phạm Thị Hoa", phone: "0912345678", province: "TP. Hồ Chí Minh", district: "Quận 10",
      ward: "Phường 12", street: "Ba Tháng Hai", houseNumber: "215A", addressType: "Địa chỉ cố định", operator: "Chủ cửa hàng", purchaseChannel: "Tự mua in-app", serial: "MM26-NEW-0001", model: "Y6W", acceptedTerms: true };
    await measure("register merchant + orchestrator", async () => { await request(app).post("/api/v1/merchants").set(H).send(reg).expect(201); await Promise.all(work); });
    // urgency: "Chấm lại ngay" (answers with the note) and a ticket close (recompute in the tx, note in the background)
    await measure("rescore + note", () => request(app).post("/api/v1/merchants/M-H00005/rescore").set(H).send({ by: "Lan" }).expect(200));
    const t = db.repos.handoffs.add({ merchantId: "M-H00005", to: "CS_PAYMENT", reason: "Tiền chưa về", summary: "s" }); db.repos.handoffs.take(t.id, "Lan");
    await measure("handoff done + urgency note", async () => { await request(app).post(`/api/v1/handoffs/${t.id}/done`).set(H).send({ by: "Lan", note: "Tiền đã về", result: "done_for_merchant" }).expect(200); await Promise.all(work); });
    console.log(JSON.stringify(seen, null, 1));
    expect(Object.entries(seen).filter(([, n]) => n >= BUDGET)).toEqual([]);
  });
  it("review threshold: Ops group pick + background proposal (measured together), GET /threshold, approve, Hoàn tác, PUT /settings", async () => {
    const { app, c, work, db } = mk(), seen: Record<string, number> = {};
    const measure = async (name: string, f: () => Promise<unknown>) => { c.n = 0; await f(); seen[name] = c.n; };
    await request(app).get("/api/v1/merchants").set(H).expect(200); // the day's random sample is picked by the first list read
    await measure("PATCH group (explicit) + background proposal", async () => {
      await request(app).patch("/api/v1/merchants/M4B-5B1E7C20A4/group").set(H).send({ group: "B", reason: "Đồng ý nhóm AI đề xuất", by: "ĐINH QUỐC BẢO", explicit: true }).expect(200);
      await Promise.all(work);
    });
    expect(db.repos.thresholds.view().pending).toMatchObject({ from: 0.7, to: 0.65 });
    await measure("PATCH group (pin another group)", () => request(app).patch("/api/v1/merchants/M4B-7D3F92B61C/group").set(H).send({ group: "A", reason: "Chủ quán tự làm hết", by: "ĐINH QUỐC BẢO" }).expect(200));
    let id = 0;
    await measure("GET /threshold", async () => { id = (await request(app).get("/api/v1/threshold").set(H).expect(200)).body.pending.id; });
    await measure("approve", () => request(app).post(`/api/v1/threshold/proposals/${id}/approve`).set(H).send({ by: "VŨ THANH HÀ" }).expect(200));
    await measure("revert", () => request(app).post(`/api/v1/threshold/proposals/${id}/revert`).set(H).send({ by: "VŨ THANH HÀ" }).expect(200));
    await measure("PUT /settings", () => request(app).put("/api/v1/settings").set(H).send({ rules: db.repos.settings.get(), reason: "Lưu cấu hình", by: "VŨ THANH HÀ" }).expect(200));
    await measure("GET /merchants (sample read)", () => request(app).get("/api/v1/merchants").set(H).expect(200));
    console.log(JSON.stringify(seen, null, 1));
    expect(Object.entries(seen).filter(([, n]) => n >= BUDGET)).toEqual([]);
  });
});
