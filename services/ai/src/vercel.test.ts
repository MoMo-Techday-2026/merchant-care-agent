import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import request from "supertest";
import { createHandler } from "../../../api/index.js";
import type { Llm } from "./llm.js";

const llm: Llm = {
  async streamTurn(_p, onText) { onText("Dạ em chào chị."); return { stopReason: "end_turn", content: [{ type: "text", text: "Dạ em chào chị." }], toolUses: [] }; },
  async parse(p) { return p.schema.parse({ issue: "none", actionTaken: "hỏi thăm", selfResolved: false, selfServiceOutcome: "not_attempted", needsHuman: false, summary: "ổn", sentiment: "positive", satisfaction1to5: 5, doNotCallRequested: false }); },
  async text() { return "Dạ ổn em"; },
};
const H = { "x-access-code": "judge" };
let app: Awaited<ReturnType<typeof createHandler>>;

describe("Vercel function (api/index.ts)", () => {
  beforeAll(async () => {
    vi.stubEnv("ACCESS_CODE", "judge"); vi.stubEnv("INTERNAL_TOKEN", "tok"); vi.stubEnv("KB_MODE", "mock"); vi.stubEnv("ADMIN_CODE", "");
    app = await createHandler({ llm, dbPath: ":memory:" });
  });
  afterAll(() => vi.unstubAllEnvs());

  it("/api/v1/merchants cần mã truy cập", async () => {
    await request(app).get("/api/v1/merchants").expect(401);
    expect((await request(app).get("/api/v1/merchants").set(H).expect(200)).body.items).toHaveLength(32);
  });
  it("/internal/v1 và /healthz không lộ ra công khai, kể cả có token", async () => {
    await request(app).get("/internal/v1/calls/x").set("x-internal-token", "tok").expect(404, { error: "not_found" });
    await request(app).get("/healthz").expect(404);
  });
  it("ADMIN_CODE rỗng → Reset tắt", async () => {
    await request(app).post("/api/v1/reset").set(H).expect(403, { error: "reset_disabled" });
  });
  it("/api/ai/calls/turn stream SSE, ai đọc/ghi data qua localhost trong instance", async () => {
    const callId = crypto.randomUUID();
    const r = await request(app).post("/api/ai/calls/turn").set(H).send({ callId, merchantId: "M-H00001", direction: "outbound", utterance: null, seq: 0 }).expect(200);
    expect(r.headers["content-type"]).toMatch(/text\/event-stream/);
    expect(r.text).toContain("event: end");
    expect((await request(app).get(`/api/v1/calls/${callId}`).set(H).expect(200)).body).toMatchObject({ seq: 1, ended: false });
  });
  it("trust proxy: mỗi IP trong x-forwarded-for (Vercel ghi đè) có hạn mức riêng", async () => {
    vi.stubEnv("PER_MINUTE", "1");
    const limited = await createHandler({ llm, dbPath: ":memory:" });
    vi.stubEnv("PER_MINUTE", undefined as never);
    const post = (ip: string) => request(limited).post("/api/v1/reset").set({ ...H, "x-forwarded-for": ip });
    await post("203.0.113.1").expect(403);
    await post("203.0.113.1").expect(429, { error: "rate_limit" });
    await post("203.0.113.2").expect(403);
  });
  it("lượt tiếp theo của cuộc gọi instance này không biết → 404 not_found (Hub mời gọi lại)", async () => {
    await request(app).post("/api/ai/calls/turn").set(H).send({ callId: crypto.randomUUID(), merchantId: "M-H00001", direction: "outbound", utterance: "alo", seq: 3 }).expect(404, { error: "not_found" });
  });
});
