import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createRuntime, type Runtime } from "../../../api/index.js";
import { careTick, tickLog } from "../../../api/schedule-tick.js";
import type { Llm } from "./llm.js";

// Vercel Schedules "care-tick" (api/schedule-tick.ts → runtime.tick → ai internal /schedules/tick): due schedules only, never background traffic.
const DEMO_HOUR = new Date("2026-11-27T07:00:00Z"); // 14:00 VN, inside the call window
const H = { "x-access-code": "judge" };
let n = 0;
const llm: Llm = {
  async streamTurn(_p, onText) { n++; onText("Dạ em chào chị."); return { stopReason: "end_turn", content: [{ type: "text", text: "Dạ em chào chị." }], toolUses: [] }; },
  async parse(p) { n++; return p.schema.parse({ issue: "none", actionTaken: "hỏi thăm", selfResolved: false, selfServiceOutcome: "not_attempted", needsHuman: false, summary: "ổn", sentiment: "positive", satisfaction1to5: 5, doNotCallRequested: false, deviceConfirmation: null, shopClosed: null, listener: "unknown", stepsDone: null, stepsTotal: null, helpPhrase: null, issueDescription: null, answers: null, voiceShift: null,
    quality: { outcome: "resolved", handling: 5, communication: 5, rating: 5, sentimentStart: "neutral", topic: "check_in", insight: "Merchant ổn, không cần hỗ trợ thêm." } }); },
  async text() { n++; return "Dạ ổn em"; },
};
let seq = 0;
const occurrence = (late = 0) => ({ executionId: `exec-${++seq}`, scheduledAt: new Date(Date.now() - late) });
const calls = async (rt: Runtime) => (await request(rt.handler).get("/api/v1/calls?limit=500").set(H).expect(200)).body.items.length as number;
const schedules = async (rt: Runtime) => (await request(rt.handler).get("/api/v1/schedules").set(H).expect(200)).body as { items: { id: number; status: string; note: string | null; merchantId: string }[]; due: number };

describe("Vercel Schedules care-tick", { timeout: 30_000 }, () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: DEMO_HOUR });
    vi.stubEnv("ACCESS_CODE", "judge"); vi.stubEnv("KB_MODE", "mock"); vi.stubEnv("ADMIN_CODE", "");
  });
  afterEach(() => { vi.stubEnv("SIM_TRAFFIC", "off"); vi.stubEnv("SCHEDULE_DAILY_CAP", undefined as never); });
  afterAll(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

  it("chỉ chạy lịch đến hạn, mỗi lần một lịch; hết lịch thì không khởi động lưu lượng nền dù SIM_TRAFFIC bật (nhịp của Hub thì có)", async () => {
    const rt = await createRuntime({ llm, dbPath: ":memory:" });
    expect((await schedules(rt)).due).toBe(2); // seed: 2 overdue schedules
    expect(await rt.tick(occurrence())).toMatchObject({ ran: { status: "done" } });
    expect(await rt.tick(occurrence())).toMatchObject({ ran: { status: "done" } });
    expect(await rt.tick(occurrence())).toEqual({ ran: null });
    vi.stubEnv("SIM_TRAFFIC", "on");
    const before = await calls(rt);
    expect(await rt.tick(occurrence())).toEqual({ ran: null });
    expect(await calls(rt)).toBe(before); // the cron never starts background traffic
    expect((await request(rt.handler).post("/api/ai/schedules/run-due").set(H).expect(200)).body.ran).toMatchObject({ status: "done" }); // the Hub tick still does
    expect(await calls(rt)).toBe(before + 1);
  });
  it("idempotent theo executionId: giao lại cùng một lần chạy thì không làm gì", async () => {
    const rt = await createRuntime({ llm, dbPath: ":memory:" });
    const once = occurrence();
    expect(await rt.tick(once)).toMatchObject({ ran: { status: "done" } });
    const pending = (await schedules(rt)).items.filter(s => s.status === "pending").length;
    expect(await rt.tick(once)).toEqual({ skipped: "duplicate" });
    expect((await schedules(rt)).items.filter(s => s.status === "pending").length).toBe(pending);
  });
  it("lần chạy trễ quá 2 phút (giao bù sau sự cố) không làm gì", async () => {
    const rt = await createRuntime({ llm, dbPath: ":memory:" });
    const before = n;
    expect(await rt.tick(occurrence(5 * 60_000))).toEqual({ skipped: "late" });
    expect((await schedules(rt)).due).toBe(2);
    expect(n).toBe(before);
  });
  it("CARE_TICK=off: lần chạy của lịch không làm gì (không khởi động ứng dụng, không nhận việc)", async () => {
    vi.stubEnv("CARE_TICK", "off");
    try { expect(await careTick(occurrence())).toEqual({ skipped: "off" }); expect(await careTick(occurrence(5 * 60_000))).toEqual({ skipped: "off" }); }
    finally { vi.stubEnv("CARE_TICK", undefined as never); }
    expect(await careTick(occurrence(5 * 60_000))).toEqual({ skipped: "late" }); // switch back on: the late check runs, still before any cold start
  });
  it("tôn trọng hạn mức: làn tự động hết thì lịch giữ chờ kèm lý do, không gọi model", async () => {
    vi.stubEnv("SCHEDULE_DAILY_CAP", "0");
    const rt = await createRuntime({ llm, dbPath: ":memory:" }), before = n;
    expect(await rt.tick(occurrence())).toEqual({ ran: null });
    const s = await schedules(rt);
    expect(s.items.filter(x => x.status === "pending" && x.note === "Hết hạn mức gọi tự động hôm nay").length).toBeGreaterThanOrEqual(2);
    expect(n).toBe(before);
  });
});

describe("care_tick log line", () => {
  it("keeps the outcome and ids, never the schedule's reason or purpose (Ops free text)", () => {
    const ran = { id: 7, merchantId: "M-000001", callId: "c1", reason: "Gọi lại cho chị Lan số 09xx", purpose: { source: "ops", trigger: "incident", reason: "ghi chú Ops" }, status: "done" };
    expect(tickLog({ ran })).toEqual({ ran: { id: 7, callId: "c1", status: "done" } });
    expect(JSON.stringify(tickLog({ ran }))).not.toMatch(/Lan|ghi chú/);
    expect(tickLog({ ran: null })).toEqual({ ran: null });
    expect(tickLog({ skipped: "late" })).toEqual({ skipped: "late" });
  });
});
