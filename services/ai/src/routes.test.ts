import { describe, it, expect, afterAll, vi } from "vitest";
import request from "supertest";
import Anthropic from "@anthropic-ai/sdk";
import { createApp } from "@mca/http";
import { CONFIG, demoNow } from "@mca/shared";
import { openTurn, runTurn } from "./callService.js";
import { registerRoutes } from "./routes.js";
import type { Llm, TurnMsg } from "./llm.js";

const llm: Llm = {
  async streamTurn(_p, onText) { onText("Dạ em chào chị."); return { stopReason: "end_turn", content: [{ type: "text", text: "Dạ em chào chị." }], toolUses: [] }; },
  async parse(p) { return p.schema.parse({ issue: "none", actionTaken: "hỏi thăm", selfResolved: false, selfServiceOutcome: "not_attempted", needsHuman: false, summary: "ổn", sentiment: "positive", satisfaction1to5: 5, doNotCallRequested: false }); },
  async text() { return "Dạ ổn em"; },
};
import { startData } from "./data.testkit.js";

const NOW = demoNow();
const kits: { close(): void }[] = []; afterAll(() => kits.forEach(k => k.close()));
type Kit = Awaited<ReturnType<typeof startData>>;
const mk = async (l: Llm, kit?: Kit) => {
  if (!kit) { kit = await startData(() => NOW); kits.push(kit); }
  const port = kit.port;
  return { kit, db: kit.db, app: createApp({ accessCode: "c", dailyCap: 1000, perMinute: 1000, mount: "/api/ai", llm: /^\/(calls\/turn|merchant-sim|segment\/explain|incidents\/draft|calls\/[^/]+\/end)$/,
    routes: r => registerRoutes(r, { llm: l, kb: [], tts: async () => null, port }) }) };
};
const data = (kit: Kit) => request(kit.url);
const D = { "x-access-code": "x" }; // the data app's code
const stub = { post() {}, get() {}, patch() {}, delete() {} };
const H = { "x-access-code": "c" };
const uuid = () => crypto.randomUUID();
const turn = (app: unknown, b: object) => request(app as never).post("/api/ai/calls/turn").set(H).send({ merchantId: "M-H00001", direction: "outbound", utterance: null, seq: 0, ...b });
const ev = (text: string, name: string) => text.split("\n\n").filter(b => b.startsWith(`event: ${name}`)).map(b => JSON.parse(b.split("data: ")[1]!));
const endTurn: Llm = { ...llm, async streamTurn(_p, t) { const u = { id: "e", name: "end_call", input: { outcome: "ok" } }; t(""); return { stopReason: "tool_use", content: [{ type: "tool_use", ...u }], toolUses: [u] }; } };

describe("call (server-held)", () => {
  it("lượt đầu outbound: SSE say + end{seq:1}; state lưu ở server", async () => {
    const { app, kit } = await mk(llm); const callId = uuid();
    const r = await turn(app, { callId });
    expect(r.headers["content-type"]).toMatch(/text\/event-stream/);
    expect(ev(r.text, "end")[0]).toEqual({ type: "end", seq: 1, ended: false });
    const v = (await data(kit).get(`/api/v1/calls/${callId}`).set(D).expect(200)).body;
    expect(v).toMatchObject({ seq: 1, ended: false, transcript: [{ role: "agent", text: "Dạ em chào chị." }] });
  });
  it("FR-14: các tab đặt trần theo merchant trước khi trả lời; retry giữ nguyên lượt", async () => {
    const { app, db } = await mk(llm);
    const callIds = [uuid(), uuid(), uuid()];
    const responses = await Promise.all(callIds.map(callId => turn(app, { callId })));
    expect(responses.map(r => r.status).sort()).toEqual([200, 200, 409]);
    expect(db.repos.profile.get("M-H00001")!.proactiveCalls30d).toBe(2);
    const successfulId = callIds[responses.findIndex(r => r.status === 200)];
    await turn(app, { callId: successfulId, seq: 1, utterance: "alo" }).expect(200);
    expect(db.repos.profile.get("M-H00001")!.proactiveCalls30d).toBe(2);
    await request(app).post(`/api/ai/calls/${successfulId}/end`).set(H).send({}).expect(200);
    expect(db.repos.profile.get("M-H00001")!.proactiveCalls30d).toBe(2);
  });

  it("handoff tồn tại khi finalize lỗi; lời hẹn và hạn dùng SLA lúc bắt đầu", async () => {
    const { kit, db } = await mk(llm);
    db.repos.settings.put({ ...CONFIG, slaMinutes: { ...CONFIG.slaMinutes, CS: 5 } }, "ops", "SLA lúc bắt đầu");
    const id = uuid();
    const state = await openTurn(kit.port, { callId: id, merchantId: "M-H00002", direction: "inbound", seq: 0 });
    db.repos.settings.put({ ...CONFIG, slaMinutes: { ...CONFIG.slaMinutes, CS: 12 } }, "ops", "SLA mới");
    const broken = { ...kit.port, async finish() { throw new Error("finish unavailable"); } };
    const spoken: string[] = [];
    await expect(runTurn({ llm, port: broken, kb: [] }, id, state, "cho tôi gặp nhân viên", e => {
      if (e.type === "say") spoken.push(e.text);
      if (e.type === "handoff") expect(db.repos.handoffs.list(false).some(h => h.callId === id)).toBe(true);
    })).rejects.toThrow("finish unavailable");
    const h = db.repos.handoffs.list(false).filter(h => h.callId === id);
    expect(h).toHaveLength(1);
    expect(h[0].slaDueAt).toBe(new Date(NOW.getTime() + 5 * 60_000).toISOString());
    expect(spoken.join(" ")).toContain("trong 5 phút");
  });

  it("FR-19: chuyển người và yêu cầu không gọi cùng lượt đều được lưu", async () => {
    const { app, db } = await mk(llm);
    const id = uuid();
    await turn(app, { callId: id, merchantId: "M-H00002", direction: "inbound",
      utterance: "cho tôi gặp nhân viên và đừng gọi nữa" }).expect(200);
    expect(db.repos.handoffs.list(false).some(h => h.callId === id)).toBe(true);
    expect(db.repos.profile.get("M-H00002")!.flags.doNotCall).toBe(true);
  });

  it("FR-13: lượt tới sau deadline kết thúc mà không gọi LLM", async () => {
    let now = NOW;
    const kit = await startData(() => now); kits.push(kit);
    let streamed = 0;
    const l: Llm = { ...llm, streamTurn(p, t) { streamed++; return llm.streamTurn(p, t); } };
    const { app } = await mk(l, kit);
    const callId = uuid();
    await turn(app, { callId }).expect(200);
    now = new Date(NOW.getTime() + CONFIG.maxCallMinutes * 60_000);
    const res = await turn(app, { callId, seq: 1, utterance: "alo" }).expect(200);
    expect(ev(res.text, "end")[0]).toMatchObject({ ended: true });
    expect(streamed).toBe(1);
  });

  it.each([
    ["kiểm tra khoản 999.999đ", false],
    ["kiểm tra khoản 1.000.000đ", false],
    ["kiểm tra khoản 1.000.001đ", true],
    ["khách chuyển hai triệu mà chưa thấy về", true],
  ])("FR-11: ngưỡng thanh toán được quyết định trước LLM: %s", async (utterance, over) => {
    const { app } = await mk(llm);
    const r = await turn(app, { callId: uuid(), merchantId: "M-H00002", direction: "inbound", utterance }).expect(200);
    expect(ev(r.text, "handoff").some(e => e.handoff.to === "CS_PAYMENT")).toBe(over);
  });

  it("đóng sau lời chào tính lượt gọi, chưa tính kết nối hay hỗ trợ incident", async () => {
    const { app, db } = await mk(llm);
    const incident = db.repos.incidents.create({
      title: "Lỗi loa kiểm tra kết nối", description: "", severity: "P2", system: "SOUNDBOX_NOTIFY",
      scope: { merchantIds: ["M-H00001"] }, by: "Ops A", approvedMessage: "Đang xử lý sự cố.", soundboxText: "", inapp: { title: "", body: "" },
    }, "no-answer");
    expect(incident.startedAt).toBe(NOW.toISOString());
    db.repos.incidents.approve(incident.id, { action: "approve", expectedVersion: 1, by: "PIC B" });
    const before = db.repos.views.dashboard().firstTouch;
    const id = uuid();
    await turn(app, { callId: id }).expect(200);
    await request(app).post(`/api/ai/calls/${id}/end`).set(H).send({}).expect(200);
    expect(db.repos.incidents.get(incident.id)!.progress).toMatchObject({ called: 1, connected: 0 });
    expect(db.repos.views.dashboard().firstTouch).toEqual(before);
    expect(db.repos.profile.get("M-H00001")!.proactiveCalls30d).toBe(0);
  });

  it("FR-19: tool không gọi vẫn có hiệu lực khi vòng LLM sau đó bị 429", async () => {
    let n = 0;
    const l: Llm = { ...llm, async streamTurn() {
      if (n++ > 0) throw new Anthropic.RateLimitError(429, {}, "busy", new Headers());
      const tool = { id: "dnc", name: "add_to_do_not_call", input: { reason: "merchant xin dừng cuộc gọi" } };
      return { stopReason: "tool_use", content: [{ type: "tool_use", ...tool }], toolUses: [tool] };
    }};
    const { app, db } = await mk(l);
    const id = uuid();
    const res = await turn(app, { callId: id, direction: "inbound", utterance: "chị xin ngưng nhận thông tin chăm sóc" }).expect(200);
    expect(ev(res.text, "error")).toContainEqual(expect.objectContaining({ code: "busy" }));
    expect(db.repos.calls.get(id)).toBeUndefined();
    expect(db.repos.profile.get("M-H00001")!.flags.doNotCall).toBe(true);
  });

  it("seq lệch → 409 stale_seq; body sai → 400; merchant lạ → 404", async () => {
    const { app, kit } = await mk(llm); const callId = uuid();
    await turn(app, { callId });
    await turn(app, { callId, seq: 0, utterance: "alo" }).expect(409, { error: "stale_seq" });
    await turn(app, { callId: "x" }).expect(400);
    await turn(app, { callId: uuid(), merchantId: "constructor", direction: "inbound" }).expect(404);
  });
  it("CR-B#3: outbound khi planTouch không đề xuất gọi (DNC) → 409 no_call_planned", async () => {
    const { app, db } = await mk(llm);
    db.repos.merchants.setDnc("M-H00001", true, "Ops thêm vào danh sách", "ops");
    await turn(app, { callId: uuid() }).expect(409, { error: "no_call_planned" });
  });
  it("CR-A#3 + R18: busy sau 1 vòng tool không ghi gì; retry cùng seq + câu → câu merchant đúng 1 lần", async () => {
    const { kit, db } = await mk(llm); const callId = uuid(); let n = 0; const seen: TurnMsg[][] = [];
    const busy: Llm = { ...llm, async streamTurn(p) {
      seen.push(p.messages.map(m => m));
      if (++n === 1) return { stopReason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "get_open_incident", input: {} }], toolUses: [{ id: "t1", name: "get_open_incident", input: {} }] };
      throw new Anthropic.RateLimitError(429, {}, "x", new Headers());
    } };
    const r1 = await turn((await mk(busy, kit)).app, { callId, direction: "inbound", utterance: "alo" });
    expect(r1.text).toContain('"code":"busy"'); expect(ev(r1.text, "end")[0]).toMatchObject({ seq: 0 });
    await data(kit).get(`/internal/v1/calls/${callId}`).set("x-internal-token", "t").expect(404); // nothing committed
    const ok: Llm = { ...llm, async streamTurn(p, t) { seen.push(p.messages.map(m => m)); return llm.streamTurn(p, t); } };
    await turn((await mk(ok, kit)).app, { callId, direction: "inbound", utterance: "alo" });
    expect(seen.at(-1)!.filter(m => m.content === "alo")).toHaveLength(1);
    const c = (await data(kit).get(`/internal/v1/calls/${callId}`).set("x-internal-token", "t")).body as { transcript: { text: string }[]; actions: unknown[] };
    expect(c.transcript.filter(t => t.text === "alo")).toHaveLength(1); expect(c.actions).toHaveLength(0);
  });
  it("kết thúc: enriched event, callLog có trigger code + reason, audit nhóm nếu đổi", async () => {
    const { app, db } = await mk(endTurn); const callId = uuid();
    const r = await turn(app, { callId });
    expect(ev(r.text, "end")[0]).toMatchObject({ ended: true });
    expect(ev(r.text, "enriched")[0]).toMatchObject({ enrich: { sentiment: "positive" }, groupBefore: "B" });
    const last = db.repos.profile.get("M-H00001")!.callLog.at(-1)!;
    expect(last).toMatchObject({ id: callId, trigger: "soundbox_offline_while_selling", reason: expect.stringMatching(/Loa offline/) });
    await turn(app, { callId, seq: 1, utterance: "alo" }).expect(409, { error: "call_ended" });
    expect((await request(app).post(`/api/ai/calls/${callId}/end`).set(H).send({}).expect(200)).body.groupBefore).toBe("B"); // idempotent
  });
  it("US-08: escalation → handoff vào hàng chờ với tóm tắt Enrich", async () => {
    const { app, kit } = await mk(llm); const callId = uuid();
    await turn(app, { callId, merchantId: "M-H00002", direction: "inbound", utterance: "cho tôi gặp nhân viên" });
    expect((await data(kit).get("/api/v1/handoffs").set(D)).body.items[0]).toMatchObject({ callId, to: "CS", summary: "ổn", group: "A" });
  });
  it("Enrich lỗi: hàng chờ giữ tóm tắt handoff của agent, không phải câu báo lỗi", async () => {
    const { app, kit } = await mk({ ...llm, async parse() { throw new Error("enrich down"); } });
    await turn(app, { callId: uuid(), merchantId: "M-H00002", direction: "inbound", utterance: "cho tôi gặp nhân viên" });
    const row = (await data(kit).get("/api/v1/handoffs").set(D)).body.items[0];
    expect(row.summary).toBeTruthy(); expect(row.summary).not.toMatch(/Enrich lỗi/);
  });
  it("add_to_do_not_call trong cuộc gọi → cờ DNC + audit ngay, có lý do của agent", async () => {
    const dncLlm: Llm = { ...llm, async streamTurn(_p, t) { const u = { id: "d", name: "add_to_do_not_call", input: { reason: "khách bận" } }; t(""); return { stopReason: "tool_use", content: [{ type: "tool_use", ...u }], toolUses: [u] }; } };
    let n = 0; const l: Llm = { ...llm, streamTurn: (p, t) => (n++ === 0 ? dncLlm.streamTurn(p, t) : llm.streamTurn(p, t)) };
    const { app, db } = await mk(l);
    await turn(app, { callId: uuid() });
    expect(db.repos.profile.get("M-H00001")!.flags.doNotCall).toBe(true);
    expect(db.repos.audit.list("merchant", "M-H00001")[0]).toMatchObject({ kind: "dnc_on", reason: "Agent: khách bận" });
  });
  it("FR-19 giữ yêu cầu không gọi khi Ops bỏ cờ trong lúc agent trả lời", async () => {
    const kit=await startData(()=>NOW); kits.push(kit);
    const id="M-H00001";
    kit.db.repos.merchants.setDnc(id,true,"Cờ đã có","Ops");
    let issued=false;
    const l: Llm={...llm, async streamTurn(p,t) {
      if (issued) return llm.streamTurn(p,t);
      issued=true;
      kit.db.repos.merchants.setDnc(id,false,"Ops gỡ giữa lượt","Ops");
      const u={id:"d",name:"add_to_do_not_call",input:{reason:"merchant xin không gọi"}};
      return {stopReason:"tool_use",content:[{type:"tool_use",...u}],toolUses:[u]};
    }};
    const {app}=await mk(l,kit);
    await turn(app,{callId:uuid(),merchantId:id,direction:"inbound",utterance:"chị muốn dừng nhận các cuộc chăm sóc"}).expect(200);
    expect(kit.db.repos.profile.get(id)!.flags.doNotCall).toBe(true);
    expect(kit.db.repos.audit.list("merchant",id)[0]).toMatchObject({kind:"dnc_on",reason:"Agent: merchant xin không gọi"});
  });
  it("R31: đổi nhóm / mở sự cố giữa cuộc gọi không đổi system của các lượt sau", async () => {
    const systems: string[] = [];
    const l: Llm = { ...llm, async streamTurn(p, t) { systems.push(JSON.stringify(p.system)); return llm.streamTurn(p, t); } };
    const { app, db } = await mk(l); const callId = uuid();
    await turn(app, { callId });
    db.repos.merchants.setGroup("M-H00001", "C", "Care lead", "ops");
    const draft = db.repos.incidents.create({ title: "Sự cố mới", description: "", severity: "P2", system: "SOUNDBOX_NOTIFY",
      scope: { merchantIds: ["M-H00001"] }, approvedMessage: "x", etaText: "1h", soundboxText: "", inapp: {title:"",body:""}, by:"ops" }, "frozen-call");
    db.repos.incidents.approve(draft.id,{action:"approve",expectedVersion:draft.version,by:"PIC"});
    await turn(app, { callId, seq: 1, utterance: "alo" }).expect(200);
    expect(systems).toHaveLength(2); expect(systems[1]).toBe(systems[0]);
  });
  it("2 request cùng callId song song → 409 call_busy", async () => {
    let release!: () => void; const gate = new Promise<void>(r => { release = r; });
    const slow: Llm = { ...llm, async streamTurn(p, t) { await gate; return llm.streamTurn(p, t); } };
    const { app, kit } = await mk(slow); const callId = uuid();
    const first = turn(app, { callId }).then(r => r);
    await new Promise(r => setTimeout(r, 50));
    await turn(app, { callId }).expect(409, { error: "call_busy" });
    release(); await first;
  });
  it("GET /calls/:id lạ → 404; /calls/:id/end lạ → 404", async () => {
    const { app, kit } = await mk(llm);
    await data(kit).get(`/api/v1/calls/${uuid()}`).set(D).expect(404);
    await request(app).post(`/api/ai/calls/${uuid()}/end`).set(H).send({}).expect(404);
  });
});

describe("one-shot routes", () => {
  it("merchant-sim theo callId", async () => {
    const { app } = await mk(llm); const callId = uuid(); await turn(app, { callId });
    expect((await request(app).post("/api/ai/merchant-sim").set(H).send({ callId }).expect(200)).body.utterance).toBe("Dạ ổn em");
  });
  it("CR-A#1: merchant id 'constructor' không làm sập persona lookup", async () => {
    const kit = await startData(() => NOW); kit.db.raw.exec("INSERT INTO merchants(id, store_name, owner_name, phone, id_last4, district, purchased_at, created_at) VALUES('constructor', 'Tiệm Test', 'Chủ', '0900000000', '1234', 'Q.1', '2026-06-01T00:00:00Z', '2026-06-01T00:00:00Z')");
    const { app } = await mk(llm, kit); const callId = uuid();
    await turn(app, { callId, merchantId: "constructor", direction: "inbound", utterance: "alo" });
    await request(app).post("/api/ai/merchant-sim").set(H).send({ callId }).expect(200);
  });
  it("merchant-sim RateLimitError → 503 busy retryable; empty → 502 retryable", async () => {
    const { kit, app: a0 } = await mk(llm); const callId = uuid(); await turn(a0, { callId });
    const rl = await request((await mk({ ...llm, text: async () => { throw new Anthropic.RateLimitError(429, {}, "x", new Headers()); } }, kit)).app).post("/api/ai/merchant-sim").set(H).send({ callId }).expect(503);
    expect(rl.body).toEqual({ error: "busy", retryable: true });
    await request((await mk({ ...llm, text: async () => "" }, kit)).app).post("/api/ai/merchant-sim").set(H).send({ callId }).expect(502, { error: "empty_utterance", retryable: true });
  });
  it("segment/explain theo merchantId; id lạ → 404", async () => {
    const { app, kit } = await mk(llm);
    await request(app).post("/api/ai/segment/explain").set(H).send({ merchantId: "M-H00001" }).expect(200);
    await request(app).post("/api/ai/segment/explain").set(H).send({ merchantId: "nope" }).expect(404);
  });
});

describe("routes", () => {
  it("tts lỗi/không cấu hình → 204", async () => { const { app } = await mk(llm); await request(app).post("/api/ai/tts").set(H).send({ text: "xin chào" }).expect(204); });
  it("tts có audio → audio/mpeg", async () => {
    const a = createApp({ accessCode: "c", dailyCap: 100, perMinute: 100, mount: "/api/ai", routes: r => registerRoutes(r, { llm, kb: [], tts: async () => Buffer.from("x"), port: {} as never }) });
    const r = await request(a).post("/api/ai/tts").set(H).send({ text: "xin chào" }).expect(200); expect(r.headers["content-type"]).toMatch(/audio\/mpeg/);
  });
  it("kb inject rỗng không throw", () => { expect(() => registerRoutes(stub as never, { llm, kb: [], port: {} as never })).not.toThrow(); });
  it("KB_MODE=mock nạp kịch bản giả lập trên cuộc gọi", async () => {
    vi.stubEnv("KB_MODE", "mock");
    try {
      const seen: string[] = [];
      const model: Llm = { ...llm, streamTurn(p, onText) {
        seen.push(JSON.stringify(p.system));
        return llm.streamTurn(p, onText);
      }};
      const { kit } = await mk(llm);
      const app = createApp({ accessCode: "c", dailyCap: 100, perMinute: 100, mount: "/api/ai",
        routes: r => registerRoutes(r, { llm: model, port: kit.port }) });
      await turn(app, { callId: uuid() }).expect(200);
      expect(seen).toHaveLength(1);
      expect(seen[0]).toContain("demo-soundbox-offline");
    } finally { vi.unstubAllEnvs(); }
  });
  it("không inject kb và kb.json thiếu → throw", () => {
    expect(() => registerRoutes(stub as never, { llm, kbPath: "./kb/does-not-exist.json" })).toThrow("kb.json missing: run npm run kb");
  });
});

describe("schedules/run-due (FR-20)", () => {
  it("chạy lịch quá hạn như cuộc gọi mô phỏng: transcript lưu, Enrich xong, done + callId; hết lịch → ran null", async () => {
    const { app, kit, db } = await mk(llm);
    const r = (await request(app).post("/api/ai/schedules/run-due").set(H).send({}).expect(200)).body;
    expect(r.ran).toMatchObject({ merchantId: "M-H00002", status: "done" });
    const s = db.repos.schedules.list().find(x => x.callId === r.ran.callId)!;
    expect(s.status).toBe("done");
    const v = (await data(kit).get(`/api/v1/calls/${r.ran.callId}`).set(D).expect(200)).body;
    expect(v).toMatchObject({ ended: true, trigger: "scheduled", direction: "outbound", finished: { enrich: { summary: "ổn" } } });
    expect(v.transcript.filter((l: { role: string }) => l.role === "merchant")).toHaveLength(6); // turn cap
    expect(v.transcript.filter((l: { role: string }) => l.role === "agent").length).toBeGreaterThan(6);
    expect((await request(app).post("/api/ai/schedules/run-due").set(H).send({}).expect(200)).body.ran).toMatchObject({ merchantId: "M-000001", status: "done" });
    expect((await request(app).post("/api/ai/schedules/run-due").set(H).send({}).expect(200)).body).toEqual({ ran: null });
  });
  it("agent kết thúc sớm (end_call) → done sau 1 lượt", async () => {
    const { app, kit } = await mk(endTurn);
    const r = (await request(app).post("/api/ai/schedules/run-due").set(H).send({}).expect(200)).body;
    expect(r.ran.status).toBe("done");
    expect((await data(kit).get(`/api/v1/calls/${r.ran.callId}`).set(D)).body).toMatchObject({ ended: true, seq: 1 });
  });
  it("LLM lỗi → failed kèm lý do, cuộc gọi vẫn được đóng", async () => {
    const broken: Llm = { ...llm, async streamTurn() { throw new Error("boom"); } };
    const { app, db } = await mk(broken);
    const r = (await request(app).post("/api/ai/schedules/run-due").set(H).send({}).expect(200)).body;
    expect(r.ran.status).toBe("failed");
    expect(db.repos.schedules.list().find(x => x.id === r.ran.id)).toMatchObject({ status: "failed", note: expect.stringContaining("mô phỏng lỗi") });
    expect(db.repos.calls.get(r.ran.callId)!.ended).toBe(true);
  });
});
