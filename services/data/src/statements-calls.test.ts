import { afterEach, describe, it, expect, vi } from "vitest";
import request from "supertest";
import { demoNow, FOLLOW_UP_TRIGGERS } from "@mca/shared";
import { createDataApp } from "./app.js";
import { openDb, type Db } from "./db.js";
import { HERO_IDS } from "../seed/heroes.js";

// Shared DB on Turso: every SQL execution is a network round trip. Worst-case loads on the call / Hub tick / replay / incident paths
// (many lines, open calls, replays to catch up, due follow-ups, skipped schedules, a whole-fleet incident) must stay under a fixed budget.
const BUDGET = 50;
const START = demoNow().getTime(); // 12:00 VN: inside the call window
const iso = (t: number) => new Date(t).toISOString();

/** Counts executions (get/all/run on any statement, cached ones included, plus exec); prepare is not an execution. Patches the driver's statement prototype until restore(). */
function counted(db: Db) {
  const raw = db.raw as unknown as { prepare: (s: string) => object; exec: (s: string) => void };
  const proto = Object.getPrototypeOf(raw.prepare("SELECT 1")) as Record<string, (...a: unknown[]) => unknown>, c = { n: 0 }, exec = raw.exec.bind(raw);
  const orig = Object.fromEntries(["get", "all", "run"].map(m => [m, proto[m]!]));
  for (const [m, f] of Object.entries(orig)) proto[m] = function (this: unknown, ...a: unknown[]) { c.n++; return f.apply(this, a); };
  raw.exec = (s: string) => { c.n++; exec(s); };
  return Object.assign(c, { restore: () => { Object.assign(proto, orig); raw.exec = exec; } });
}
const H = { "x-access-code": "x" }, I = { "x-internal-token": "t" };
const turn = (seq: number, merchantId: string, o: Record<string, unknown> = {}) => ({ expectedSeq: seq, merchantId, direction: "outbound", trigger: "nurturing", reason: "Hỏi thăm", startedAt: iso(START),
  agentState: { step: seq }, lines: [{ role: "agent", text: "Dạ em chào chị" }, { role: "merchant", text: "alo" }], actions: [], ended: false, patch: {}, ...o });
const enrich = (needsHuman: boolean) => ({ issue: "soundbox", actionTaken: "Hướng dẫn cắm lại nguồn", selfResolved: !needsHuman, selfServiceOutcome: needsHuman ? "failed" : "succeeded", needsHuman,
  summary: "Loa kêu lại", sentiment: "positive", satisfaction1to5: 5, doNotCallRequested: false, stepsDone: 2, stepsTotal: 3 });
const incident = (n: number) => ({ title: `Sự cố nhà mạng số ${n}`, description: "Đang kiểm tra", system: "TELCO_SIM", severity: n === 0 ? "P1" : "P3", scope: {},
  etaText: "14:00", approvedMessage: "MoMo đang xử lý", soundboxText: "Loa có thể báo chậm", inapp: { title: "Loa mất kết nối", body: "MoMo đang xử lý" }, by: "Ops A" });

/** The whole worst-case run: returns statements per step plus every response body (the equivalence check compares those). */
export async function scenario() {
  vi.stubEnv("REPLAY_ACTIVE", "8");
  const clock = { t: START }, db = openDb(":memory:", () => new Date(clock.t)), c = counted(db);
  const app = createDataApp({ db, accessCode: "x", internalToken: "t", dailyCap: 100_000, perMinute: 100_000 });
  const seen: Record<string, number> = {}, bodies: Record<string, unknown> = {};
  const step = async (name: string, f: () => request.Test) => { c.n = 0; const r = await f(); seen[name] = c.n; bodies[name] = { status: r.status, body: r.body }; return r.body; };
  const sql = (s: string, ...a: (string | number | null)[]) => db.raw.prepare(s).run(...a);
  const ids = db.raw.prepare("SELECT id FROM merchants ORDER BY id").all().map(r => String(r.id)).filter(id => !HERO_IDS.has(id));

  await step("GET /calls", () => request(app).get("/api/v1/calls?limit=100").set(H));

  // call path: portal call → long turn (20 lines, 10 actions, 3 writes) → ended turn with a transfer → Enrich write-back
  const sim = String(db.raw.prepare("SELECT merchant_id AS m FROM devices WHERE connection = 'SIM' AND sim_expires_at IS NOT NULL AND merchant_id NOT IN (SELECT merchant_id FROM merchant_flags) ORDER BY merchant_id LIMIT 1").get()!.m);
  await step("call start (portal)", () => request(app).post("/internal/v1/calls/c1/start").set(I).send({ merchantId: sim }));
  const lines = Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? "merchant" : "agent", text: `Câu số ${i}` }));
  const actions = Array.from({ length: 10 }, (_, i) => ({ tool: ["send_self_service_link", "handoff_human", "renew_sim"][i] ?? "search_kb", input: { i }, result: JSON.stringify({ ok: i }) }));
  const writes = [{ kind: "inapp_link", action: 0, screen: "soundbox" }, { kind: "ticket", action: 1, to: "FO", reason: "Loa hỏng cần ghé", summary: "Ghé quán" }, { kind: "sim_renewal", action: 2, months: 6, price: 60_000 }];
  const start = (await request(app).get("/internal/v1/calls/c1").set(I)).body;
  const t1 = { trigger: start.trigger, reason: start.reason, startedAt: start.startedAt };
  await step("turn (20 lines, 10 actions, 3 writes)", () => request(app).put("/internal/v1/calls/c1/turn").set(I).send(turn(0, sim, { ...t1, lines, actions, patch: { deviceReset: true, writes } })));
  await step("turn (ended, transfer)", () => request(app).put("/internal/v1/calls/c1/turn").set(I).send(turn(1, sim, { ...t1, ended: true, handoff: { to: "CS", reason: "Cần người", summary: "Chuyển CS" } })));
  await step("finish (Enrich, transfer)", () => request(app).post("/internal/v1/calls/c1/finish").set(I).send({ enrich: enrich(false), enrichFailed: false }));
  await step("call start (second)", () => request(app).post("/internal/v1/calls/c2/start").set(I).send({ merchantId: ids[3] }));
  const s2 = (await request(app).get("/internal/v1/calls/c2").set(I)).body;
  await step("turn (ended)", () => request(app).put("/internal/v1/calls/c2/turn").set(I).send(turn(0, ids[3]!, { trigger: s2.trigger, reason: s2.reason, startedAt: s2.startedAt, ended: true })));
  await step("finish (Enrich, unresolved → ticket)", () => request(app).post("/internal/v1/calls/c2/finish").set(I).send({ enrich: enrich(true), enrichFailed: false }));
  await step("GET /calls/c1", () => request(app).get("/api/v1/calls/c1").set(H));

  // live board: 6 open real calls with lines + 8 replay lanes
  db.tx(() => ids.slice(10, 16).forEach((id, k) => {
    db.repos.calls.insertInbound(`live-${k}`, db.repos.profile.get(id)!);
    db.repos.calls.commitTurn(`live-${k}`, { ...turn(0, id), direction: "inbound", trigger: "inbound", reason: "Merchant gọi tổng đài", lines: Array.from({ length: 14 }, (_, i) => ({ role: i % 3 ? "agent" : "merchant", text: `L${i}` })) } as never);
  }));
  const board = await step("GET /calls/active", () => request(app).get("/api/v1/calls/active").set(H)) as { items: { id: string }[] };
  const replayId = board.items.find(x => !x.id.startsWith("live-"))?.id;
  expect(replayId).toBeDefined();
  await step("GET /calls/:id (replay on the line)", () => request(app).get(`/api/v1/calls/${replayId}`).set(H));

  // Hub tick, A loop: 20 notifications (25 h old) past inAppFollowupMinutes (2 for one merchant) + 3 stale running schedules
  db.tx(() => {
    for (let k = 0; k < 20; k++) sql(`INSERT INTO touchpoints(merchant_id, at, channel, "trigger", proactive, outcome, summary, follow_up) VALUES(?,?, 'in_app', ?, 1, 'sent', ?, 1)`,
      ids[20 + (k === 19 ? 0 : k)]!, iso(START - 25 * 3_600_000 + k * 1000), FOLLOW_UP_TRIGGERS[k % FOLLOW_UP_TRIGGERS.length]!, `Thông báo ${k}`);
    for (let k = 0; k < 3; k++) sql("INSERT INTO schedules(merchant_id, due_at, reason, status, call_id, created_by, created_at, updated_at) VALUES(?,?,?, 'running', ?, 'ops', ?, ?)",
      ids[k]!, iso(START - 3_600_000), "Hẹn cũ", k === 0 ? "c1" : k === 1 ? "live-0" : null, iso(START - 3_600_000), iso(START - 3_600_000));
  });
  await step("GET /schedules (A loop + recover)", () => request(app).get("/api/v1/schedules").set(H));
  await step("GET /schedules (idle)", () => request(app).get("/api/v1/schedules").set(H));

  // claim: 15 due rows, most skipped (DNC) or busy, one runnable last
  db.tx(() => {
    const due = ids.slice(40, 54);
    for (const id of due.slice(0, 10)) sql("INSERT OR IGNORE INTO merchant_flags(merchant_id, flag, set_at, reason) VALUES(?, 'do_not_call', ?, 'test')", id, iso(START));
    db.repos.schedules.create([...due, ...ids.slice(10, 12), ids[30]!], iso(START - 60_000), "Ops hẹn gọi", "ops");
  });
  await step("schedules claim (hold)", () => request(app).post("/internal/v1/schedules/claim").set(I).send({ hold: "Hết ngân sách gọi" }));
  const claimed = (await step("schedules claim", () => request(app).post("/internal/v1/schedules/claim").set(I).send({}))).claimed as { id: number; callId: string } | null;
  expect(claimed).not.toBeNull();
  await step("schedules result", () => request(app).post(`/internal/v1/schedules/${claimed!.id}/result`).set(I).send({ callId: claimed!.callId, status: "done", note: null }));

  // background traffic: due (no open call), in-app sends scan the fleet, then a call each direction
  vi.stubEnv("SIM_TRAFFIC", "on");
  const reopen = () => { sql("UPDATE calls SET ended = 1 WHERE ended = 0"); sql("DELETE FROM meta WHERE k IN ('trafficAt', 'trafficCall')"); };
  reopen();
  await step("traffic claim (hold)", () => request(app).post("/internal/v1/traffic/claim").set(I).send({ hold: true }));
  reopen();
  await step("traffic claim", () => request(app).post("/internal/v1/traffic/claim").set(I).send({ hold: false }));
  reopen();
  await step("traffic claim (other direction)", () => request(app).post("/internal/v1/traffic/claim").set(I).send({ hold: false }));

  // incidents: 5 created, the P1 approved for the whole fleet (one row per merchant + P1 ticket)
  let first = "";
  for (let n = 0; n < 5; n++) { const b = await step(`incident create ${n}`, () => request(app).post("/api/v1/incidents").set(H).set("Idempotency-Key", `k${n}`).send(incident(n))); first ||= (b as { id: string }).id; }
  await step("incident plan (whole fleet, scope)", () => request(app).post("/api/v1/incidents/plan").set(H).send({ scope: {}, severity: "P1", system: "TELCO_SIM" }));
  await step("incident plan (whole fleet, pending incident)", () => request(app).post("/api/v1/incidents/plan").set(H).send({ incidentId: first }));
  await step("incident approve (whole fleet)", () => request(app).post(`/api/v1/incidents/${first}/approve`).set(H).send({ action: "approve", expectedVersion: 1, by: "PIC B" }));
  await step("incident status", () => request(app).post(`/api/v1/incidents/${first}/status`).set(H).send({ status: "MITIGATED", expectedVersion: 2, by: "PIC B" }));
  await step("GET /incidents", () => request(app).get("/api/v1/incidents").set(H));
  await step("GET /incidents/:id", () => request(app).get(`/api/v1/incidents/${first}`).set(H));
  await step("GET /incidents/catalog", () => request(app).get("/api/v1/incidents/catalog").set(H));
  c.restore();
  return { seen, bodies, db };
}

afterEach(() => { vi.unstubAllEnvs(); });
describe(`statement budget, call / tick / replay / incident paths under worst-case load (< ${BUDGET} per request)`, () => {
  it("every step stays under budget and succeeds", async () => {
    vi.stubEnv("SCHEDULE_MAX_ACTIVE", "100"); // the claim walks every due row (worst case), not stopped by the simulated-call cap
    const { seen, bodies, db } = await scenario();
    console.log(JSON.stringify(seen, null, 1));
    expect(Object.entries(bodies).filter(([, b]) => (b as { status: number }).status >= 300).map(([k, b]) => [k, b])).toEqual([]);
    expect(Object.entries(seen).filter(([, n]) => n >= BUDGET)).toEqual([]);
    // the load really was worst-case
    const n = (s: string) => Number(Object.values(db.raw.prepare(s).get()!)[0]);
    expect(n("SELECT count(*) FROM calls WHERE replay IS NOT NULL")).toBe(0); // replays are never written to the history
    expect(n("SELECT count(*) FROM touchpoints WHERE follow_up = 1 AND outcome != 'sent' AND summary LIKE 'Thông báo %'")).toBe(20);
    expect(n("SELECT count(*) FROM schedules WHERE status = 'skipped'")).toBeGreaterThanOrEqual(10);
    expect(n("SELECT count(*) FROM incident_merchants")).toBeGreaterThan(50);
    db.close();
  }, 60_000);
});
