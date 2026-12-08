import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import request from "supertest";
import { readdirSync, readFileSync } from "node:fs";
import handler, { createHandler } from "../../../api/index.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Llm, TurnMsg } from "./llm.js";
import { CALIBRATION_IDS } from "../../data/seed/heroes.js";

const llm: Llm = {
  async streamTurn(_p, onText) { onText("Dạ em chào chị."); return { stopReason: "end_turn", content: [{ type: "text", text: "Dạ em chào chị." }], toolUses: [] }; },
  async parse(p) { return p.schema.parse({ issue: "none", actionTaken: "hỏi thăm", selfResolved: false, selfServiceOutcome: "not_attempted", needsHuman: false, summary: "ổn", sentiment: "positive", satisfaction1to5: 5, doNotCallRequested: false, deviceConfirmation: null, shopClosed: null, listener: "unknown", stepsDone: null, stepsTotal: null, helpPhrase: null, issueDescription: null, answers: null, voiceShift: null,
    quality: { outcome: "resolved", handling: 5, communication: 5, rating: 5, sentimentStart: "neutral", topic: "check_in", insight: "Merchant ổn, không cần hỗ trợ thêm." } }); }, // scoring fields + call quality
  async text() { return "Dạ ổn em"; },
};
const H = { "x-access-code": "judge" };
type Stats = { cua_so_ngay: number; dai_quyet_dinh: { do_tin_cay: string; ti_le: string; can_duoi_95: string }; bat_buoc_co: string[] };
const rationaleFrom = (s: Stats) => { const d = s.dai_quyet_dinh, [ratio, from, to] = s.bat_buoc_co;
  return `Trong ${s.cua_so_ngay} ngày gần đây, ở độ tin cậy ${d.do_tin_cay} Ops giữ nguyên nhãn AI ${ratio} lượt duyệt (${d.ti_le}, cận dưới 95% là ${d.can_duoi_95}). Hạ ngưỡng từ ${from} xuống ${to} thì merchant có độ tin cậy ${d.do_tin_cay} không cần Ops duyệt khả năng tự xử lý nữa.`; };
let app: Awaited<ReturnType<typeof createHandler>>;
const DEMO_HOUR = new Date("2026-11-27T07:00:00Z");

describe("Vercel function (api/index.ts)", () => {
  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: DEMO_HOUR });
    vi.stubEnv("ACCESS_CODE", "judge"); vi.stubEnv("INTERNAL_TOKEN", "tok"); vi.stubEnv("KB_MODE", "mock"); vi.stubEnv("ADMIN_CODE", "");
    app = await createHandler({ llm, dbPath: ":memory:" });
  });
  afterAll(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

  it("/api/v1/merchants cần mã truy cập", async () => {
    await request(app).get("/api/v1/merchants").expect(401);
    expect((await request(app).get("/api/v1/merchants").set(H).expect(200)).body.items).toHaveLength(67);
  });
  it("khởi động lỗi không bị cache: request sau khởi động lại", async () => {
    vi.stubEnv("ACCESS_CODE", "");
    try { await expect(handler({ url: "/api/v1/merchants" } as IncomingMessage, {} as ServerResponse)).rejects.toThrow("ACCESS_CODE is required"); } finally { vi.stubEnv("ACCESS_CODE", "judge"); }
    expect((await request(handler).get("/api/v1/merchants").set(H).expect(200)).body.items).toHaveLength(67);
  });
  it("/internal/v1 và /healthz không lộ ra công khai, kể cả có token", async () => {
    await request(app).get("/internal/v1/calls/x").set("x-internal-token", "tok").expect(404, { error: "not_found" });
    await request(app).get("/healthz").expect(404);
  });
  it("OPEN_ACCESS=1 mở trên preview và production (data và ai không cần mã); thiếu VERCEL_ENV vẫn cần mã; Reset vẫn cần mã quản trị", async () => {
    vi.stubEnv("OPEN_ACCESS", "1"); vi.stubEnv("ADMIN_CODE", "adm");
    try {
      for (const [env, open] of [["preview", true], ["production", true], [undefined, false]] as const) {
        vi.stubEnv("VERCEL_ENV", env);
        const h = await createHandler({ llm, dbPath: ":memory:" });
        await request(h).get("/api/v1/merchants").expect(open ? 200 : 401);
        await request(h).post("/api/ai/khong-co").send({}).expect(open ? 404 : 401); // past the guard: an unknown route
        await request(h).post("/api/v1/reset").expect(open ? 403 : 401);
      }
    } finally { vi.stubEnv("OPEN_ACCESS", undefined); vi.stubEnv("VERCEL_ENV", undefined); vi.stubEnv("ADMIN_CODE", ""); }
  });
  it("ADMIN_CODE rỗng → Reset tắt", async () => {
    await request(app).post("/api/v1/reset").set(H).expect(403, { error: "reset_disabled" });
  });
  it("lịch Vercel đến hạn theo giờ thật thay vì giờ khởi động", async () => {
    try {
      const preview = await createHandler({ llm, dbPath: ":memory:" });
      await request(preview).post("/api/v1/schedules").set(H).send({
        merchantIds: ["M-000002"], by: "Lan Ops", dueAt: "2026-11-27T07:05:00Z",
      }).expect(200);
      const list = () => request(preview).get("/api/v1/schedules").set(H).expect(200);
      const before = (await list()).body;
      vi.setSystemTime(new Date("2026-11-27T07:05:00Z"));
      expect((await list()).body).toMatchObject({ due: before.due + 1, serverNow: "2026-11-27T07:05:00.000Z" });
    } finally { vi.setSystemTime(DEMO_HOUR); }
  });
  it("lịch tự động không tiêu ngân sách Claude của cuộc gọi trực tiếp", async () => {
    vi.stubEnv("DAILY_CAP", "1");
    try {
      const preview = await createHandler({ llm, dbPath: ":memory:" });
      await request(preview).post("/api/ai/schedules/run-due").set(H).expect(200).expect(r => expect(r.body.ran).toMatchObject({ status: "done" })); // ~14 model calls
      // a call's opening turn is one live Claude call: the first is allowed, the next is over DAILY_CAP=1
      const opening = (merchantId: string) => request(preview).post("/api/ai/calls/turn").set(H).send({ callId: crypto.randomUUID(), merchantId, direction: "outbound", utterance: null, seq: 0 });
      await opening("M-H00001").expect(200);
      await opening("M-H00002").expect(429, { error: "daily_cap" });
    } finally { vi.stubEnv("DAILY_CAP", undefined); }
  });
  it("SCHEDULE_DAILY_CAP: tính riêng lượt agent và merchant; hết hạn mức thì đóng ca dở, lịch kế tiếp giữ pending kèm lý do", async () => {
    vi.stubEnv("SCHEDULE_DAILY_CAP", "2");
    try {
      const preview = await createHandler({ llm, dbPath: ":memory:" });
      const tick = () => request(preview).post("/api/ai/schedules/run-due").set(H);
      const { ran } = (await tick().expect(200)).body;
      expect(ran).toMatchObject({ status: "failed" });
      expect((await request(preview).get(`/api/v1/calls/${ran.callId}`).set(H).expect(200)).body).toMatchObject({ ended: true, seq: 1 });
      await tick().expect(200, { ran: null });
      const list = (await request(preview).get("/api/v1/schedules").set(H).expect(200)).body;
      expect(list.due).toBe(1);
      expect(list.items.find((s: { id: number }) => s.id === ran.id)).toMatchObject({ status: "failed", note: "Hết hạn mức gọi tự động hôm nay" });
      expect(list.items.filter((s: { status: string; note: string | null }) => s.status === "pending" && s.note === "Hết hạn mức gọi tự động hôm nay")).toHaveLength(1);
      await request(preview).post("/api/ai/calls/turn").set(H).send({ callId: crypto.randomUUID(), merchantId: "M-H00001", direction: "outbound", utterance: null, seq: 0 }).expect(200); // live budget untouched
    } finally { vi.stubEnv("SCHEDULE_DAILY_CAP", undefined); }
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
  it("đăng ký merchant → 201 ngay; agent điều phối chạy qua route nội bộ trong cùng function, ghi chú hiện trên bảng Merchant; route nội bộ không công khai", async () => {
    const steps: (string[] | string)[] = [["phan_loai"], ["dieu_phoi"], "Cần hướng dẫn, độ tin cậy Thấp, mới đăng ký qua Sale. Lượt đầu: AI gọi hướng dẫn gắn loa."];
    const agent: Llm = { ...llm, async streamTurn() {
      const s = steps.shift()!;
      if (typeof s === "string") return { stopReason: "end_turn", content: [{ type: "text", text: s }], toolUses: [] };
      const u = s.map(name => ({ id: name, name, input: {} }));
      return { stopReason: "tool_use", content: u.map(x => ({ type: "tool_use", ...x })), toolUses: u };
    } };
    const fn = await createHandler({ llm: agent, dbPath: ":memory:" });
    await request(fn).post("/internal/v1/orchestrate").set("x-internal-token", "tok").send({ merchantId: "M-000002" }).expect(404, { error: "not_found" });
    const { id } = (await request(fn).post("/api/v1/merchants").set(H).send({ storeName: "Tạp Hóa Anh Tuấn", industry: "Tạp hóa", businessType: "Hộ kinh doanh", ownerName: "Đỗ Văn Tuấn",
      phone: "0987654321", province: "Hà Nội", district: "Quận Cầu Giấy", ward: "", street: "", houseNumber: "", addressType: "Địa chỉ cố định", operator: "Chủ cửa hàng", purchaseChannel: "Qua Sale",
      acceptedTerms: true }).expect(201)).body;
    let row: { orchestration: { status: string; note: string } } | undefined;
    for (let i = 0; i < 100 && row?.orchestration.status !== "done"; i++) {
      await new Promise(r => setTimeout(r, 20));
      row = (await request(fn).get("/api/v1/merchants").set(H)).body.items.find((r: { id: string }) => r.id === id);
    }
    expect(row).toMatchObject({ group: "B", orchestration: { status: "done", note: "Cần hướng dẫn, độ tin cậy Thấp, mới đăng ký qua Sale. Lượt đầu: AI gọi hướng dẫn gắn loa." } });
  });
  it("Ops tự chọn nhãn trong hàng chờ → đề xuất ngưỡng chạy ngầm; Agent Điều phối đọc thống kê qua route nội bộ rồi viết lý do; không mã hay tên nào tới model", async () => {
    const sent: TurnMsg[][] = [];
    /** the threshold agent writes from the stats it was given (a different wording from the template, still exact) */
    const agent: Llm = { ...llm, async streamTurn(p, onText) {
      if (!(p.tools as { name: string }[]).some(t => t.name === "thong_ke_nhan")) return llm.streamTurn(p, onText);
      sent.push(structuredClone(p.messages));
      const last = p.messages.at(-1)!.content, read = Array.isArray(last) ? JSON.parse((last[0] as { content: string }).content) : null;
      const u = !read ? { id: "s", name: "thong_ke_nhan", input: {} } : { id: "p", name: "de_xuat_nguong", input: { value: 0.65, rationale: rationaleFrom(read) } };
      return { stopReason: "tool_use", content: [{ type: "tool_use", ...u }], toolUses: [u] };
    } };
    const fn = await createHandler({ llm: agent, dbPath: ":memory:" });
    await request(fn).patch(`/api/v1/merchants/${CALIBRATION_IDS[0]}/group`).set(H).send({ group: "B", reason: "Đồng ý nhãn AI đề xuất", by: "ĐINH QUỐC BẢO", explicit: true }).expect(200);
    let v: { pending: { from: number; to: number; rationale: string; rationaleBy: string; agentStatus: string } | null } | undefined;
    for (let i = 0; i < 100 && v?.pending?.agentStatus !== "done"; i++) {
      await new Promise(r => setTimeout(r, 20));
      v = (await request(fn).get("/api/v1/threshold").set(H).expect(200)).body;
    }
    expect(v!.pending).toMatchObject({ from: 0.7, to: 0.65, rationaleBy: "agent", agentStatus: "done", rationale: expect.stringMatching(/^Trong 90 ngày gần đây, ở độ tin cậy 65–69% Ops giữ nguyên nhãn AI \d+\/\d+ lượt duyệt/) });
    expect(sent).toHaveLength(2);
    expect(JSON.stringify(sent)).not.toMatch(/M4B-|M-H|Bún|ĐINH|Đồng ý|storeName/);
  });
  it("hết DAILY_CAP: merchant vẫn tạo được, ghi chú báo hết lượt AI, nhãn engine giữ nguyên", async () => {
    vi.stubEnv("DAILY_CAP", "1");
    try {
      const fn = await createHandler({ llm, dbPath: ":memory:" });
      await request(fn).post("/api/ai/calls/turn").set(H).send({ callId: crypto.randomUUID(), merchantId: "M-H00001", direction: "outbound", utterance: null, seq: 0 }).expect(200); // a call's opening turn spends the only unit
      const { id } = (await request(fn).post("/api/v1/merchants").set(H).send({ storeName: "Quán Chè Bà Tư", industry: "Ăn uống", businessType: "Hộ kinh doanh", ownerName: "Lê Thị Tư",
        phone: "0977000111", province: "Hà Nội", district: "Quận Đống Đa", ward: "", street: "", houseNumber: "", addressType: "Địa chỉ cố định", operator: "Chủ cửa hàng", purchaseChannel: "Qua Sale",
        acceptedTerms: true }).expect(201)).body;
      let row: { group: string; orchestration: { status: string; note: string } } | undefined;
      for (let i = 0; i < 100 && (!row || row.orchestration.status === "pending"); i++) {
        await new Promise(r => setTimeout(r, 20));
        row = (await request(fn).get("/api/v1/merchants").set(H)).body.items.find((r: { id: string }) => r.id === id);
      }
      expect(row).toMatchObject({ group: "B", orchestration: { status: "fallback", note: expect.stringContaining("đã dùng hết lượt AI") } });
    } finally { vi.stubEnv("DAILY_CAP", undefined); }
  });
  it("vercel.json includeFiles có mọi file JSON mà data-service đọc lúc nạp module (thiếu = Production lỗi khi khởi động)", () => {
    const root = new URL("../../../", import.meta.url), include = (JSON.parse(readFileSync(new URL("vercel.json", root), "utf8")).functions["api/index.ts"].includeFiles as string);
    const seedSet = include.match(/services\/data\/seed\/\{([^}]+)\}\.json/)![1]!.split(",");
    const dir = new URL("services/data/seed/", root), read = [...new Set(readdirSync(dir).filter(f => f.endsWith(".ts") && !f.startsWith("gen-") && !f.endsWith(".test.ts"))
      .flatMap(f => [...readFileSync(new URL(f, dir), "utf8").matchAll(/new URL\("\.\/(\w+)\.json"/g)].map(m => m[1]!)))];
    expect(read).toContain("quality");
    for (const f of [...read, "transcripts"]) expect(seedSet, f).toContain(f); // transcripts.json: read by src/repos/replay.ts
  });
});
