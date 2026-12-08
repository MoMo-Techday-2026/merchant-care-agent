import { describe, it, expect, afterAll, afterEach, beforeEach, vi } from "vitest";
import request from "supertest";
import express from "express";
import Anthropic from "@anthropic-ai/sdk";
import { createApp } from "@mca/http";
import { CONFIG, demoNow, thresholdRationale, urgencyChangeTemplate, type ThresholdAgentInput, type UrgencyChange } from "@mca/shared";
import { openTurn, paceMs, runTurn } from "./callService.js";
import { registerRoutes } from "./routes.js";
import { OPENING } from "./agents/call.js";
import { DECLINE_PAID } from "./sim/merchantSim.js";
import type { Llm, TurnMsg } from "./llm.js";

const llm: Llm = {
  async streamTurn(_p, onText) { onText("Dạ em chào chị."); return { stopReason: "end_turn", content: [{ type: "text", text: "Dạ em chào chị." }], toolUses: [] }; },
  async parse(p) { return p.schema.parse({ issue: "none", actionTaken: "hỏi thăm", selfResolved: false, selfServiceOutcome: "not_attempted", needsHuman: false, summary: "ổn", sentiment: "positive", satisfaction1to5: 5, doNotCallRequested: false, deviceConfirmation: null, shopClosed: null, listener: "unknown", stepsDone: null, stepsTotal: null, helpPhrase: null, issueDescription: null, answers: null, voiceShift: null,
    quality: { outcome: "resolved", handling: 5, communication: 5, rating: 5, sentimentStart: "neutral", topic: "check_in", insight: "Merchant ổn, không cần hỗ trợ thêm." } }); }, // scoring fields + call quality
  async text() { return "Dạ ổn em"; },
};
import { startData } from "./data.testkit.js";

const NOW = demoNow();
const kits: { close(): void }[] = []; afterAll(() => kits.forEach(k => k.close()));
type Kit = Awaited<ReturnType<typeof startData>>;
const mk = async (l: Llm, kit?: Kit) => {
  if (!kit) { kit = await startData(() => NOW); kits.push(kit); }
  const port = kit.port;
  return { kit, db: kit.db, app: createApp({ accessCode: "c", dailyCap: 1000, perMinute: 1000, mount: "/api/ai", llm: /^\/(calls\/turn|merchant-sim|incidents\/draft|calls\/[^/]+\/end)$/,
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

describe("call (server-held)", { timeout: 20_000 }, () => { // each test boots a data service: give CPU-loaded runs room
  it("lượt đầu outbound: SSE say + end{seq:1}; state lưu ở server", async () => {
    const { app, kit } = await mk(llm); const callId = uuid();
    const r = await turn(app, { callId });
    expect(r.headers["content-type"]).toMatch(/text\/event-stream/);
    expect(ev(r.text, "end")[0]).toEqual({ type: "end", seq: 1, ended: false });
    const v = (await data(kit).get(`/api/v1/calls/${callId}`).set(D).expect(200)).body;
    expect(v).toMatchObject({ seq: 1, ended: false, transcript: [{ role: "agent", text: "Dạ em chào chị." }] });
  });
  it("FAST_OPENING bật → say đầu tiên trên SSE là câu công bố của hệ thống; câu model sau nó mang cả dòng ghép, transcript lưu 1 dòng", async () => {
    vi.stubEnv("FAST_OPENING", "on"); vi.stubEnv("GOOGLE_API_KEY", ""); // no real Google warm-up from a test
    try {
      const { app, kit } = await mk(llm); const callId = uuid();
      const r = await turn(app, { callId });
      const line = "Dạ em là Mai, trợ lý tổng đài tự động của MoMo. Dạ em chào chị.";
      expect(ev(r.text, "say")).toEqual([{ type: "say", text: OPENING }, { type: "say", text: "Dạ em chào chị.", line }]);
      const v = (await data(kit).get(`/api/v1/calls/${callId}`).set(D).expect(200)).body;
      expect(v).toMatchObject({ seq: 1, transcript: [{ role: "agent", text: line }] });
    } finally { vi.unstubAllEnvs(); }
  });
  it("các tab đặt trần theo merchant trước khi trả lời; retry giữ nguyên lượt", async () => {
    const { app, db } = await mk(llm);
    const callIds = [uuid(), uuid(), uuid()];
    const responses = await Promise.all(callIds.map(callId => turn(app, { callId })));
    expect(responses.map(r => r.status).sort()).toEqual([200, 409, 409]); // one live call per merchant, the other tabs are refused (merchant_busy)
    expect(db.repos.profile.get("M-H00001")!.proactiveCalls30d).toBe(1);
    const successfulId = callIds[responses.findIndex(r => r.status === 200)];
    await turn(app, { callId: successfulId, seq: 1, utterance: "alo" }).expect(200);
    expect(db.repos.profile.get("M-H00001")!.proactiveCalls30d).toBe(1); // retry keeps the same slot
    await request(app).post(`/api/ai/calls/${successfulId}/end`).set(H).send({}).expect(200);
    expect(db.repos.profile.get("M-H00001")!.proactiveCalls30d).toBe(1);
  });

  it("handoff tồn tại khi finalize lỗi; lời hẹn và hạn dùng SLA lúc bắt đầu", async () => {
    const { kit, db } = await mk(llm);
    db.repos.settings.put({ ...CONFIG, slaMinutes: { ...CONFIG.slaMinutes, CS: 5 } }, "ops", "SLA lúc bắt đầu");
    const id = uuid();
    const state = await openTurn(kit.port, { callId: id, merchantId: "M-H00002", direction: "inbound", seq: 0 });
    state.agentState.guards = { askedMore: true }; // "còn cần hỗ trợ gì thêm" already asked: the handoff ends the call, so finalize runs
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

  it("chuyển người và yêu cầu không gọi cùng lượt đều được lưu", async () => {
    const { app, db } = await mk(llm);
    const id = uuid();
    await turn(app, { callId: id, merchantId: "M-H00002", direction: "inbound",
      utterance: "cho tôi gặp nhân viên và đừng gọi nữa" }).expect(200);
    expect(db.repos.handoffs.list(false).some(h => h.callId === id)).toBe(true);
    expect(db.repos.profile.get("M-H00002")!.flags.doNotCall).toBe(true);
  });

  it("lượt tới sau deadline kết thúc mà không gọi LLM", async () => {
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
  ])("ngưỡng thanh toán được quyết định trước LLM: %s", async (utterance, over) => {
    const { app } = await mk(llm);
    const r = await turn(app, { callId: uuid(), merchantId: "M-H00002", direction: "inbound", utterance }).expect(200);
    expect(ev(r.text, "handoff").some(e => e.handoff.to === "CS_PAYMENT")).toBe(over);
  });

  it("lý do gọi lạ (vd tình huống sự cố cũ 'payment_error') → 400; lý do hợp lệ mở cuộc gọi với lý do đó", async () => {
    const { app, kit } = await mk(llm);
    await turn(app, { callId: uuid(), scenario: "payment_error" }).expect(400, { error: "bad_request" });
    await data(kit).post("/internal/v1/calls/x1/start").set({ "x-internal-token": "t" }).send({ merchantId: "M-000002", scenario: "speaker_offline" }).expect(400);
    const callId = uuid();
    await turn(app, { callId, merchantId: "M-000002", scenario: "checkin" }).expect(200);
    expect((await data(kit).get(`/api/v1/calls/${callId}`).set(D).expect(200)).body).toMatchObject({ trigger: "nurturing", reason: "Hỏi thăm" });
  });
  it("đóng sau lời chào tính lượt gọi, chưa tính kết nối hay hỗ trợ incident", async () => {
    const { app, db } = await mk(llm);
    const incident = db.repos.incidents.create({
      title: "Lỗi loa kiểm tra kết nối", description: "", severity: "P2", system: "SOUNDBOX_NOTIFY",
      scope: { merchantIds: ["M-H00001"] }, by: "Ops A", approvedMessage: "Đang xử lý sự cố.", soundboxText: "Loa có thể báo chậm", inapp: { title: "Sự cố loa", body: "MoMo đang xử lý" }, // approve needs all texts
    }, "no-answer");
    expect(incident.startedAt).toBe(NOW.toISOString());
    db.repos.incidents.approve(incident.id, { action: "approve", expectedVersion: 1, by: "PIC B" });
    db.raw.prepare("DELETE FROM touchpoints WHERE merchant_id = 'M-H00001' AND incident_id = ? AND channel = 'in_app'").run(incident.id); // not yet told (approval sent the notice): the manual call is the incident call
    const before = db.repos.views.dashboard().affected.cared;
    const id = uuid();
    await turn(app, { callId: id }).expect(200);
    await request(app).post(`/api/ai/calls/${id}/end`).set(H).send({}).expect(200);
    expect(db.repos.incidents.get(incident.id)!.progress).toMatchObject({ called: 1, connected: 0 });
    expect(db.repos.views.dashboard().affected.cared).toEqual(before); // a no-answer is a touch, not care
    expect(db.repos.profile.get("M-H00001")!.proactiveCalls30d).toBe(0);
  });

  it("renew SIM + reset + link ghi thật, cuộc gọi tiếp tục; ticket (mã ticket, audit, hồ sơ) kết thúc cuộc gọi, tóm tắt ticket giữ nguyên sau Enrich", async () => {
    let id4 = "";
    const rounds: { name: string; input: object }[][] = [ // turn 1: verify, quote, reset, link; turn 2 ("đồng ý"): renew + ticket → "còn cần gì thêm", the call stays open
      [{ name: "verify_caller", input: {} }],
      [{ name: "renew_sim", input: { months: 12, consentConfirmed: false } }, { name: "get_device_status", input: {} }, { name: "remote_reset_device", input: { consentConfirmed: true } },
        { name: "send_self_service_link", input: { screen: "wifi_setup" } }],
      [],
      [{ name: "renew_sim", input: { months: 12, consentConfirmed: true } }, { name: "create_ticket", input: { team: "TELESALE", category: "hkd_upgrade", summary: "Muốn lên hộ kinh doanh" } }],
    ];
    let n = 0;
    const l: Llm = { ...llm, async streamTurn(_p, t) {
      const uses = (rounds[n++] ?? []).map((u, k) => ({ id: `u${n}${k}`, ...u, input: u.name === "verify_caller" ? { idLast4: id4 } : u.input }));
      if (!uses.length) { t("Dạ em đã xong ạ."); return { stopReason: "end_turn", content: [{ type: "text", text: "Dạ em đã xong ạ." }], toolUses: [] }; }
      return { stopReason: "tool_use", content: uses.map(u => ({ type: "tool_use", ...u })), toolUses: uses };
    }};
    const { app, kit, db } = await mk(l);
    const m = db.repos.profile.get("M-H00001")!; id4 = m.idLast4;
    const before = m.device.simExpiresAt!, callId = uuid();
    const res = await turn(app, { callId }).expect(200);
    expect(ev(res.text, "end")[0]).toEqual({ type: "end", seq: 1, ended: false });
    expect(db.repos.profile.get("M-H00001")!.device.simExpiresAt).toBe(before); // quote only
    const t2 = await turn(app, { callId, seq: 1, utterance: "ừ chị đồng ý" }).expect(200);
    expect(ev(t2.text, "end")[0]).toEqual({ type: "end", seq: 2, ended: false });
    expect(ev(t2.text, "say").at(-1)).toMatchObject({ text: expect.stringMatching(/^Dạ em đã ghi nhận, bên chăm sóc khách hàng sẽ liên hệ .+ trong 3–7 ngày ạ\..* còn cần em hỗ trợ gì thêm không ạ\?$/) });
    const v = (await data(kit).get(`/api/v1/calls/${callId}`).set(D).expect(200)).body;
    const ticket = db.repos.handoffs.forMerchant("M-H00001").find(h => h.callId === callId)!;
    expect(ticket).toMatchObject({ to: "TELESALE", reason: "Nâng cấp hộ kinh doanh", summary: "Muốn lên hộ kinh doanh", priority: "normal",
      dossier: { issue: "Muốn lên hộ kinh doanh", tried: ["Xác thực người gọi", "Báo giá / gia hạn SIM", "Kiểm tra trạng thái loa", "Reset loa từ xa", "Gửi đường dẫn tự xử lý"], merchantId: "M-H00001", callId } });
    expect(JSON.parse(v.actions.find((a: { tool: string }) => a.tool === "create_ticket").result)).toMatchObject({ created: true, ticketId: ticket.id });
    const after = new Date(before); after.setUTCMonth(after.getUTCMonth() + 12);
    const v360 = (await data(kit).get("/api/v1/merchants/M-H00001").set(D).expect(200)).body;
    expect(v360.devices[0]).toMatchObject({ simExpiresAt: after.toISOString(), online: true, lastHeartbeatAt: NOW.toISOString() });
    expect(v360.touchpoints).toEqual(expect.arrayContaining([expect.objectContaining({ channel: "in_app", trigger: "self_service_link", outcome: "sent" })])); // the ended call's own touchpoint is newer
    expect(v360.audit.map((a: { kind: string }) => a.kind)).toEqual(expect.arrayContaining(["sim_renewed", "device_reset", "inapp_sent"]));
    expect(db.repos.audit.list("handoff", String(ticket.id))[0]).toMatchObject({ kind: "ticket_created", actor: "agent", after: "TELESALE" });
    const renewed = v.actions.filter((a: { tool: string }) => a.tool === "renew_sim").map((a: { result: string }) => a.result);
    expect(renewed[0]).toMatch(/^consent_required/);
    expect(JSON.parse(renewed[1])).toMatchObject({ renewed: true, expiresAt: after.toISOString() }); // the commit's real expiry is written back
    expect((await data(kit).get(`/internal/v1/calls/${callId}`).set({ "x-internal-token": "t" }).expect(200)).body.agentState.guards).toMatchObject({ simRenewed: true });
    await request(app).post(`/api/ai/calls/${callId}/end`).set(H).send({}).expect(200);
    const hs = db.repos.handoffs.forMerchant("M-H00001").filter(h => h.callId === callId);
    expect(hs.map(h => [h.to, h.summary])).toEqual([["TELESALE", "Muốn lên hộ kinh doanh"]]);
  });

  it("PII: verify_caller lấy bí mật qua internal route (token) và so ở server; bí mật không vào prompt, tool result, SSE hay API public", async () => {
    let id4 = "", n = 0;
    const sent: { system: string; results: string[] }[] = [];
    const l: Llm = { ...llm, async streamTurn(p, t) {
      sent.push({ system: JSON.stringify(p.system), results: p.messages.flatMap(m => Array.isArray(m.content) ? (m.content as { type: string; tool_use_id?: string; content?: unknown }[])
        .filter(b => b.type === "tool_result" && b.tool_use_id?.startsWith("v")).map(b => String(b.content)) : []) });
      const round = [[{ id: "v0", name: "verify_caller", input: { idLast4: id4 === "0000" ? "1111" : "0000" } }],
        [{ id: "v1", name: "verify_caller", input: { idLast4: id4 } }, { id: "g1", name: "get_recent_transactions", input: { limit: 1 } }]][n++];
      if (!round) { t("Dạ khoản gần nhất đã về ạ."); return { stopReason: "end_turn", content: [{ type: "text", text: "Dạ khoản gần nhất đã về ạ." }], toolUses: [] }; }
      return { stopReason: "tool_use", content: round.map(u => ({ type: "tool_use", ...u })), toolUses: round };
    }};
    const { app, kit } = await mk(l);
    await data(kit).get("/internal/v1/agent-context/M-H00002").expect(401);
    const ctx = (await data(kit).get("/internal/v1/agent-context/M-H00002").set({ "x-internal-token": "t" }).expect(200)).body;
    id4 = ctx.profile.idLast4; expect(id4).toMatch(/^\d{4}$/);
    const callId = uuid(), r = await turn(app, { callId, merchantId: "M-H00002", direction: "inbound", utterance: "tiền về chưa em" }).expect(200);
    const tools = ev(r.text, "tool");
    expect(tools.map(e => [e.name, e.isError, e.name === "verify_caller" ? e.result : "-"])).toEqual([["verify_caller", false, '{"verified":false}'], ["verify_caller", false, '{"verified":true}'], ["get_recent_transactions", false, "-"]]);
    for (const x of sent) { expect(x.system).not.toContain(id4); expect(x.system).not.toContain(ctx.profile.phone); x.results.forEach(c => expect(c).not.toContain(id4)); }
    expect(sent.at(-1)!.results).toEqual(['{"verified":false}', '{"verified":true}']); // the model's history: verify_caller results carry only the verdict
    // SSE: only the tool event echoes the model's own verify_caller input (the caller's answer); nothing the server adds carries the secret
    expect(r.text.split("\n\n").filter(b => !b.startsWith("event: tool")).join("\n")).not.toContain(id4);
    const v = (await data(kit).get(`/api/v1/calls/${callId}`).set(D).expect(200)).body;
    expect(v.actions.filter((a: { tool: string }) => a.tool === "verify_caller")).toEqual([{ tool: "verify_caller", result: '{"verified":false}' }, { tool: "verify_caller", result: '{"verified":true}' }]);
    expect((await data(kit).get("/api/v1/merchants/M-H00002").set(D).expect(200)).body.merchant).not.toHaveProperty("idLast4");
  });

  it("cuộc gọi nền (deps.background) → renew_sim bị chặn bằng code, noCharge lưu trong agentState cho các lượt sau", async () => {
    const use = { id: "r", name: "renew_sim", input: { months: 12, consentConfirmed: true } };
    let n = 0;
    const l: Llm = { ...llm, async streamTurn(_p, t) {
      if (n++ % 2) { t("Dạ."); return { stopReason: "end_turn", content: [{ type: "text", text: "Dạ." }], toolUses: [] }; }
      return { stopReason: "tool_use", content: [{ type: "tool_use", ...use }], toolUses: [use] };
    }};
    const { kit } = await mk(l); const callId = uuid(), events: { type: string; name?: string; result?: string }[] = [];
    const d = { port: kit.port, llm: l, kb: [], background: true };
    await runTurn(d, callId, await openTurn(kit.port, { callId, merchantId: "M-H00001", direction: "inbound", seq: 0 }), "gia hạn SIM giùm chị", e => events.push(e));
    expect(events.find(e => e.type === "tool")?.result).toMatch(/^no_charge/);
    expect((await kit.port.getCall(callId))!.agentState.guards).toMatchObject({ noCharge: true });
  });

  it("tool không gọi vẫn có hiệu lực khi vòng LLM sau đó bị 429", async () => {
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
  it("gọi ra từ portal luôn chạy: đã đủ trần 30 ngày (không còn kế hoạch AI gọi) → hỏi thăm định kỳ, không tính trần", async () => {
    const { app, db } = await mk(llm);
    for (let i = 0; i < 2; i++) { await turn(app, { callId: uuid() }).expect(200); db.raw.exec("UPDATE calls SET ended = 1 WHERE merchant_id = 'M-H00001'"); } // the two planned calls fill the cap (each ends first: one live call per merchant)
    const callId = uuid();
    await turn(app, { callId }).expect(200);
    expect(db.repos.calls.get(callId)).toMatchObject({ direction: "outbound", trigger: "nurturing", reason: "Hỏi thăm định kỳ", seq: 1 });
    expect(db.repos.profile.get("M-H00001")!.proactiveCalls30d).toBe(2);
  });
  it("outbound khi planTouch không đề xuất gọi (DNC) → 409 no_call_planned", async () => {
    const { app, db } = await mk(llm);
    db.repos.merchants.setDnc("M-H00001", true, "Ops thêm vào danh sách", "ops");
    await turn(app, { callId: uuid() }).expect(409, { error: "no_call_planned" });
  });
  it("busy sau 1 vòng tool không ghi gì; retry cùng seq + câu → câu merchant đúng 1 lần", async () => {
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
  it("escalation → handoff vào hàng chờ với tóm tắt Enrich", async () => {
    const { app, kit } = await mk(llm); const callId = uuid();
    await turn(app, { callId, merchantId: "M-H00002", direction: "inbound", utterance: "cho tôi gặp nhân viên" });
    expect((await data(kit).get("/api/v1/handoffs").set(D)).body.items.find((h: { callId: string | null }) => h.callId === callId)).toMatchObject({ to: "CS" }); // queued with its "đã ghi nhận" line
    await request(app).post(`/api/ai/calls/${callId}/end`).set(H).send({}).expect(200); // the line asked "còn cần gì thêm": the merchant hangs up
    const items: { callId: string | null }[] = (await data(kit).get("/api/v1/handoffs").set(D)).body.items; // urgent seeded tickets sort first
    expect(items.find(h => h.callId === callId)).toMatchObject({ callId, to: "CS", summary: "ổn", group: "A", priority: "normal",
      dossier: { issue: 'Merchant nói: "cho tôi gặp nhân viên"', whyFailed: "Merchant xin gặp người", merchantId: "M-H00002", callId } });
  });
  it("Enrich lỗi: hàng chờ giữ tóm tắt handoff của agent, không phải câu báo lỗi", async () => {
    const { app, kit } = await mk({ ...llm, async parse() { throw new Error("enrich down"); } });
    const callId = uuid();
    await turn(app, { callId, merchantId: "M-H00002", direction: "inbound", utterance: "cho tôi gặp nhân viên" });
    await request(app).post(`/api/ai/calls/${callId}/end`).set(H).send({}).expect(200);
    const row = (await data(kit).get("/api/v1/handoffs").set(D)).body.items.find((h: { callId: string | null }) => h.callId === callId);
    expect(row.summary).toBeTruthy(); expect(row.summary).not.toMatch(/Enrich lỗi/);
  });
  it("play_test_sound gọi data thật; data trả kết quả và mục đích cuộc gọi đi tới prompt", async () => {
    let n = 0, system = "";
    const l: Llm = { ...llm, async streamTurn(p, t) {
      system = JSON.stringify(p.system);
      if (n++ === 0) { const u = { id: "s1", name: "play_test_sound", input: {} }; return { stopReason: "tool_use", content: [{ type: "tool_use", ...u }], toolUses: [u] }; }
      t("Dạ chị nghe loa đọc câu thử chưa ạ?"); return { stopReason: "end_turn", content: [{ type: "text", text: "x" }], toolUses: [] };
    }};
    const { app, kit } = await mk(l); const callId = uuid();
    await turn(app, { callId, merchantId: "M-H00001" }).expect(200);
    const v = (await data(kit).get(`/api/v1/calls/${callId}`).set(D).expect(200)).body;
    const r = JSON.parse(v.actions.find((a: { tool: string }) => a.tool === "play_test_sound").result);
    expect(typeof r.delivered).toBe("boolean");
    const stored = (await data(kit).get(`/internal/v1/calls/${callId}`).set({ "x-internal-token": "t" }).expect(200)).body;
    if (stored.purpose) expect(system).toContain(stored.purpose.trigger === "incident" ? "approvedMessage" : "Lý do"); // manual call: data's purpose reaches the opening
  });
  it("add_to_do_not_call trong cuộc gọi → cờ DNC + audit ngay, có lý do của agent", async () => {
    const dncLlm: Llm = { ...llm, async streamTurn(_p, t) { const u = { id: "d", name: "add_to_do_not_call", input: { reason: "khách bận" } }; t(""); return { stopReason: "tool_use", content: [{ type: "tool_use", ...u }], toolUses: [u] }; } };
    let n = 0; const l: Llm = { ...llm, streamTurn: (p, t) => (n++ === 0 ? dncLlm.streamTurn(p, t) : llm.streamTurn(p, t)) };
    const { app, db } = await mk(l);
    await turn(app, { callId: uuid() });
    expect(db.repos.profile.get("M-H00001")!.flags.doNotCall).toBe(true);
    expect(db.repos.audit.list("merchant", "M-H00001")[0]).toMatchObject({ kind: "dnc_on", reason: "Cuộc gọi AI: khách bận" });
  });
  it("giữ yêu cầu không gọi khi Ops bỏ cờ trong lúc agent trả lời", async () => {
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
    expect(kit.db.repos.audit.list("merchant",id)[0]).toMatchObject({kind:"dnc_on",reason:"Cuộc gọi AI: merchant xin không gọi · người gọi chưa xác thực"});
  });
  it("đổi nhóm / mở sự cố giữa cuộc gọi không đổi system của các lượt sau", async () => {
    const systems: string[] = [];
    const l: Llm = { ...llm, async streamTurn(p, t) { systems.push(JSON.stringify(p.system)); return llm.streamTurn(p, t); } };
    const { app, db } = await mk(l); const callId = uuid();
    await turn(app, { callId });
    db.repos.merchants.setGroup("M-H00001", "C", "Care lead", "ops");
    const draft = db.repos.incidents.create({ title: "Sự cố mới", description: "", severity: "P2", system: "SOUNDBOX_NOTIFY",
      scope: { merchantIds: ["M-H00001"] }, approvedMessage: "x", etaText: "1h", soundboxText: "x", inapp: {title:"x",body:"x"}, by:"ops" }, "frozen-call");
    db.repos.incidents.approve(draft.id,{action:"approve",expectedVersion:draft.version,by:"PIC"});
    await turn(app, { callId, seq: 1, utterance: "alo" }).expect(200);
    expect(systems).toHaveLength(2); expect(systems[1]).toBe(systems[0]);
  });
  it("master data đổi giữa cuộc gọi không đổi system (thẻ voice dựng 1 lần)", async () => {
    const systems: string[] = [];
    const l: Llm = { ...llm, async streamTurn(p, t) { systems.push(JSON.stringify(p.system)); return llm.streamTurn(p, t); } };
    const { app, db } = await mk(l); const callId = uuid();
    const r = await turn(app, { callId });
    db.raw.prepare("UPDATE merchants SET master_data = ? WHERE id = 'M-H00001'").run(JSON.stringify({ source: "Minh họa", profile: { storeCount: 4, phoneModel: "Android đời cũ" },
      stores: [{ code: "CH-1", data: { model: "Y6W", serial: "SN0801", operator: "Người nhà", monthlyRevenue: 75_000_000 } }] }));
    expect(db.repos.profile.get("M-H00001")!.master).toBeDefined();
    const r2 = await turn(app, { callId, seq: 1, utterance: "alo" }).expect(200);
    expect(systems).toHaveLength(2); expect(systems[1]).toBe(systems[0]); expect(systems[0]).not.toContain("Y6W");
    expect(ev(r2.text, "voice")).toEqual(ev(r.text, "voice")); // TTS rate from the frozen profile too
  });
  it("lượt gửi đúng 1 sự kiện voice (tốc độ đọc theo nhãn) trước câu nói đầu", async () => {
    const { app } = await mk(llm);
    const r = await turn(app, { callId: uuid() }).expect(200);
    const names = r.text.split("\n\n").filter(Boolean).map(b => b.split("\n")[0]!.slice("event: ".length));
    expect(names.filter(n => n === "voice")).toHaveLength(1);
    expect(names.indexOf("voice")).toBeLessThan(names.indexOf("say"));
    const [v] = ev(r.text, "voice");
    expect(v).toEqual({ type: "voice", rate: expect.any(Number) });
    expect([0.85, 0.95, 1.05]).toContain(v.rate);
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
  it("merchant id 'constructor' không làm sập lượt gọi", async () => {
    const kit = await startData(() => NOW); kit.db.raw.exec("INSERT INTO merchants(id, store_name, owner_name, phone, id_last4, district, purchased_at, created_at) VALUES('constructor', 'Tiệm Test', 'Chủ', '0900000000', '1234', 'Q.1', '2026-06-01T00:00:00Z', '2026-06-01T00:00:00Z')");
    const { app } = await mk(llm, kit); const callId = uuid();
    await turn(app, { callId, merchantId: "constructor", direction: "inbound", utterance: "alo" }).expect(200);
    await request(app).post("/api/ai/merchant-sim").set(H).send({ callId }).expect(404); // removed: the simulated merchant reads its CCCD digits, a public oracle for the secret
  });
});

describe("routes", () => {
  it("tts lỗi/không cấu hình → 204", async () => { const { app } = await mk(llm); await request(app).post("/api/ai/tts").set(H).send({ text: "xin chào" }).expect(204); });
  it("tts có audio → audio/mpeg", async () => {
    const a = createApp({ accessCode: "c", dailyCap: 100, perMinute: 100, mount: "/api/ai", routes: r => registerRoutes(r, { llm, kb: [], tts: async () => Buffer.from("x"), port: {} as never }) });
    const r = await request(a).post("/api/ai/tts").set(H).send({ text: "xin chào" }).expect(200); expect(r.headers["content-type"]).toMatch(/audio\/mpeg/);
  });
  it("tts hết ngân sách ký tự trong ngày → 204, request Google chạy song song bị huỷ", async () => {
    const seen: boolean[] = [], tts = vi.fn(async (_t: string, s?: AbortSignal) => { await new Promise(r => setTimeout(r, 20)); seen.push(s!.aborted); return Buffer.from("x"); });
    const a = createApp({ accessCode: "c", dailyCap: 100, perMinute: 100, mount: "/api/ai", routes: r => registerRoutes(r, { llm, kb: [], tts, port: {} as never, ttsDailyChars: 12 }) });
    await request(a).post("/api/ai/tts").set(H).send({ text: "xin chào" }).expect(200); // 8 of 12 chars
    await request(a).post("/api/ai/tts").set(H).send({ text: "xin chào" }).expect(204);
    await request(a).post("/api/ai/tts").set(H).send({ text: "dạ" }).expect(200);
    expect(seen).toEqual([false, true, false]); // the over-budget one started beside the count and was cancelled
  });
  it("chống đốt chi phí: hạn mức ngày lưu trong CSDL, chung mọi máy chủ và giữ nguyên khi máy chủ khởi động lại", async () => {
    const kit = await startData(() => NOW); kits.push(kit);
    const seen: boolean[] = [], tts = vi.fn(async (_t: string, s?: AbortSignal) => { await new Promise(r => setTimeout(r, 50)); seen.push(s!.aborted); return Buffer.from("x"); });
    const server = () => createApp({ accessCode: "c", dailyCap: 100, perMinute: 100, mount: "/api/ai", routes: r => registerRoutes(r, { llm, kb: [], tts, port: kit.port, ttsDailyChars: 12, dailyCap: 1 }) });
    const a = server(), b = server();
    await request(a).post("/api/ai/tts").set(H).send({ text: "xin chào" }).expect(200); // 8 of 12 chars, counted in the DB
    await request(b).post("/api/ai/tts").set(H).send({ text: "xin chào" }).expect(204); // another instance sees the same count
    await request(server()).post("/api/ai/tts").set(H).send({ text: "xin chào" }).expect(204); // a restarted instance too
    expect(seen).toEqual([false, true, true]);
    await turn(a, { callId: uuid(), merchantId: "M-H00001" }).expect(200); // the one Claude call of the day (a call's opening turn)
    await turn(b, { callId: uuid(), merchantId: "M-H00002" }).expect(429, { error: "daily_cap" });
    expect(kit.db.raw.prepare("SELECT kind, used FROM spend ORDER BY kind").all().map(r => ({ ...r }))).toEqual([{ kind: "live", used: 1 }, { kind: "tts", used: 8 }]);
  });
  it("bộ đếm hạn mức lỗi mạng/CSDL → ghi log và vẫn chạy (lượt AI, giọng đọc); chỉ chặn khi CSDL báo vượt hạn mức", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const kit = await startData(() => NOW); kits.push(kit);
      let mode: "down" | "over" = "down";
      const port = { ...kit.port, spend: async () => { if (mode === "down") throw new Error("fetch failed"); return { ok: false, left: 0 }; } };
      const tts = vi.fn(async (_t: string, _s?: AbortSignal) => Buffer.from("x"));
      const a = createApp({ accessCode: "c", dailyCap: 100, perMinute: 100, mount: "/api/ai", routes: r => registerRoutes(r, { llm, kb: [], tts, port, ttsDailyChars: 12, dailyCap: 5 }) });
      await request(a).post("/api/ai/tts").set(H).send({ text: "xin chào" }).expect(200);
      await turn(a, { callId: uuid(), merchantId: "M-H00001" }).expect(200);
      expect(err.mock.calls.some(c => c[0] === "budget_unavailable")).toBe(true);
      mode = "over";
      await request(a).post("/api/ai/tts").set(H).send({ text: "xin chào" }).expect(204);
      await turn(a, { callId: uuid(), merchantId: "M-H00002" }).expect(429, { error: "daily_cap" });
    } finally { err.mockRestore(); }
  });
  it("tts nhận rate 0.8–1.1 và chuyển tiếp; rate 2 → 400", async () => {
    const tts = vi.fn(async (_t: string, _s?: AbortSignal, _r?: number) => Buffer.from("x"));
    const a = createApp({ accessCode: "c", dailyCap: 100, perMinute: 100, mount: "/api/ai", routes: r => registerRoutes(r, { llm, kb: [], tts, port: {} as never }) });
    await request(a).post("/api/ai/tts").set(H).send({ text: "xin chào", rate: 2 }).expect(400);
    await request(a).post("/api/ai/tts").set(H).send({ text: "xin chào", rate: 0.85 }).expect(200);
    await request(a).post("/api/ai/tts").set(H).send({ text: "xin chào" }).expect(200);
    expect(tts.mock.calls.map(c => c[2])).toEqual([0.85, undefined]);
  });
  it("tts: trình duyệt ngắt (barge-in) → huỷ request Google", async () => {
    let signal: AbortSignal | undefined;
    const tts = (_t: string, s?: AbortSignal) => { signal = s; return new Promise<null>(done => s!.addEventListener("abort", () => done(null))); };
    const a = createApp({ accessCode: "c", dailyCap: 100, perMinute: 100, mount: "/api/ai", routes: r => registerRoutes(r, { llm, kb: [], tts, port: {} as never }) });
    await request(a).post("/api/ai/tts").set(H).send({ text: "xin chào" }).timeout(200).catch(() => undefined);
    await vi.waitFor(() => expect(signal?.aborted).toBe(true));
  });
  describe("stt", () => {
    const fetchStt = vi.fn<typeof fetch>();
    const sttApp = (deps: Parameters<typeof registerRoutes>[1] = {}) => createApp({ accessCode: "c", dailyCap: 100, perMinute: 100, mount: "/api/ai", routes: r => registerRoutes(r, { llm, kb: [], port: {} as never, ...deps }) });
    const speak = (a: unknown, type = "audio/webm;codecs=opus") => request(a as never).post("/api/ai/stt").set(H).set("Content-Type", type).send(Buffer.from("OpusHead-audio"));
    const billed = (transcript: string, seconds: number) => Response.json({ results: [{ alternatives: [{ transcript }] }], totalBilledTime: `${seconds}s` });
    beforeEach(() => { fetchStt.mockReset(); vi.stubGlobal("fetch", fetchStt); vi.stubEnv("GOOGLE_API_KEY", "test-key"); });
    afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

    it("audio thô → Google → { text }; cần mã truy cập", async () => {
      fetchStt.mockResolvedValueOnce(billed("loa không kêu", 2));
      const a = sttApp();
      expect((await speak(a).expect(200)).body).toEqual({ text: "loa không kêu" });
      expect(JSON.parse(fetchStt.mock.calls[0]![1]!.body as string).config.encoding).toBe("WEBM_OPUS");
      await request(a).post("/api/ai/stt").set("Content-Type", "audio/webm").send(Buffer.from("x")).expect(401);
    });
    it("sai định dạng hoặc rỗng → 400, không gọi Google", async () => {
      const a = sttApp();
      await speak(a, "audio/mp4").expect(400);
      await request(a).post("/api/ai/stt").set(H).send({ text: "x" }).expect(400);
      await request(a).post("/api/ai/stt").set(H).set("Content-Type", "audio/webm").expect(400);
      expect(fetchStt).not.toHaveBeenCalled();
    });
    it("không có khóa hoặc Google lỗi → 503 stt_unavailable", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const a = sttApp();
      fetchStt.mockResolvedValueOnce(new Response("{}", { status: 500 }));
      expect((await speak(a).expect(503)).body).toEqual({ error: "stt_unavailable" });
      vi.stubEnv("GOOGLE_API_KEY", undefined);
      await speak(a).expect(503);
      expect(fetchStt).toHaveBeenCalledOnce();
    });
    it("hết ngân sách giây trong ngày → 429 stt_budget, không gọi Google", async () => {
      fetchStt.mockImplementation(async () => billed("dạ", 3));
      const a = sttApp({ sttDailySeconds: 5 });
      await speak(a).expect(200); // 3 of 5 s
      await speak(a).expect(200); // 6 of 5 s: charged after Google bills it
      expect((await speak(a).expect(429)).body).toEqual({ error: "stt_budget" });
      expect(fetchStt).toHaveBeenCalledTimes(2);
    });
    it("?digits=1 (AI vừa hỏi 4 số cuối căn cước) → nhận dạng kiểu đọc số; không có → bình thường", async () => {
      const seen: unknown[] = [];
      const a = sttApp({ stt: async (_a, _t, _s, digits) => { seen.push(digits); return { text: "3001", seconds: 1 }; } });
      await request(a).post("/api/ai/stt?digits=1").set(H).set("Content-Type", "audio/webm").send(Buffer.from("x")).expect(200, { text: "3001" });
      await speak(a).expect(200);
      expect(seen).toEqual([true, false]);
    });
    it("trình duyệt ngắt → huỷ request Google", async () => {
      let signal: AbortSignal | undefined;
      const stt = (_a: Buffer, _t: string, s?: AbortSignal) => { signal = s; return new Promise<null>(done => s!.addEventListener("abort", () => done(null))); };
      await speak(sttApp({ stt })).timeout(200).catch(() => undefined);
      await vi.waitFor(() => expect(signal?.aborted).toBe(true));
    });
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
  it("lý do gọi dữ liệu không tới model: prompt chỉ có lý do an toàn theo mã trigger", async () => {
    const seen: string[] = [];
    const model: Llm = { ...llm, streamTurn(p, onText) { seen.push(JSON.stringify(p.system[1])); // dynamic block only: the static rules list "giảm" as a forbidden word
       return llm.streamTurn(p, onText); } };
    const { kit } = await mk(llm);
    const app = createApp({ accessCode: "c", dailyCap: 100, perMinute: 100, mount: "/api/ai", routes: r => registerRoutes(r, { llm: model, kb: [], port: kit.port }) });
    await turn(app, { callId: uuid() }).expect(200);
    expect(seen[0]).toContain("loa báo tiền đang không có mạng"); expect(seen[0]).not.toMatch(/Loa offline|giảm/);
  });
  it("không inject kb và kb.json thiếu → throw", () => {
    expect(() => registerRoutes(stub as never, { llm, kbPath: "./kb/does-not-exist.json" })).toThrow("kb.json missing: run npm run kb");
  });
});

describe("schedules/run-due", () => {
  it("chạy lịch quá hạn như cuộc gọi mô phỏng: transcript lưu, Enrich xong, done + callId; hết lịch → ran null", async () => {
    const { app, kit, db } = await mk(llm);
    const r = (await request(app).post("/api/ai/schedules/run-due").set(H).send({}).expect(200)).body;
    expect(r.ran).toMatchObject({ merchantId: "M-H00002", status: "done" });
    const s = db.repos.schedules.list().find(x => x.callId === r.ran.callId)!;
    expect(s.status).toBe("done");
    const v = (await data(kit).get(`/api/v1/calls/${r.ran.callId}`).set(D).expect(200)).body;
    expect(v).toMatchObject({ ended: true, trigger: "scheduled", direction: "outbound", finished: { enrich: { summary: "ổn" } } });
    expect(v.transcript.filter((l: { role: string }) => l.role === "merchant")).toHaveLength(7); // turn cap (6 + the answer to "còn cần gì thêm")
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
    expect(db.repos.schedules.list().find(x => x.id === r.ran.id)).toMatchObject({ status: "failed", note: "Cuộc gọi lỗi" });
    expect(db.repos.calls.get(r.ran.callId)!.ended).toBe(true);
  });
});

describe("POST /incidents/draft: Điều phối, tín hiệu incident_created", { timeout: 20_000 }, () => {
  const TEXTS = { speakerText: "MoMo thông báo: thanh toán quét mã đang chậm, dự kiến ổn định trước 14:00.", inAppTitle: "Thanh toán QR đang chậm",
    inAppBody: "Giao dịch không mất, tiền vào ví khi hệ thống ổn định.", callScript: "Thanh toán quét mã đang chậm. Tiền vẫn vào ví. Dự kiến ổn định trước 14:00." };
  const incident = { title: "Gián đoạn thanh toán QR tại Hà Nội", description: "Giao dịch quét mã QR đang chậm", etaText: "trước 14:00 hôm nay" };
  /** Reads both tools, then submits a note built from the plan numbers it read (as a model would). */
  const agent = (): Llm => {
    let numbers: { total: number; inApp: number; speaker: number; proposed: number; eligible: number } | null = null;
    return { ...llm, async streamTurn(p) {
      if (p.messages.length === 1) { numbers = null; const uses = ["pham_vi_su_co", "ke_hoach_kenh"].map(name => ({ id: `t-${name}`, name, input: {} })); return { stopReason: "tool_use", content: uses.map(u => ({ type: "tool_use", ...u })), toolUses: uses }; }
      const res = (p.messages.at(-1)!.content as { content: string }[]).map(r => JSON.parse(r.content));
      if (!res[1].chua_co_pham_vi) numbers = { total: res[0].tong_merchant, inApp: res[1].thong_bao_trong_ung_dung, speaker: res[1].loa_doc, proposed: res[1].ai_goi.de_xuat, eligible: res[1].ai_goi.du_dieu_kien };
      const note = numbers ? `Sự cố ảnh hưởng ${numbers.total} merchant, ${numbers.inApp} merchant nhận thông báo trong ứng dụng và ${numbers.speaker} loa sẽ đọc. Luật đề xuất AI gọi ${numbers.proposed} merchant trên ${numbers.eligible} merchant đủ điều kiện, ưu tiên nhóm C, và mở ca trực.` : "";
      const u = { id: "t-submit", name: "soan_noi_dung", input: { ...TEXTS, note } };
      return { stopReason: "tool_use", content: [{ type: "tool_use", ...u }], toolUses: [u] };
    } };
  };
  it("body cũ (incident + affectedCount): 200 với 4 trường cũ, không có kế hoạch nên note null", async () => {
    const { app } = await mk(agent());
    const r = (await request(app).post("/api/ai/incidents/draft").set(H).send({ incident, affectedCount: 3 }).expect(200)).body;
    expect(r).toEqual({ ...TEXTS, note: null, plan: null, by: "agent" });
  });
  it("scope + severity (trang tạo) và incidentId (trang duyệt): kế hoạch trùng route chỉ dùng luật của dịch vụ dữ liệu; lời giải thích có đúng số", async () => {
    const { app, kit } = await mk(agent());
    const plan = (await data(kit).post("/api/v1/incidents/plan").set(D).send({ incidentId: "INC-2026-1125-04" }).expect(200)).body;
    const byId = (await request(app).post("/api/ai/incidents/draft").set(H).send({ incident, affectedCount: 1, incidentId: "INC-2026-1125-04" }).expect(200)).body;
    expect(byId.plan).toEqual(plan);
    expect(byId.note).toBe("Sự cố ảnh hưởng 15 merchant, 15 merchant nhận thông báo trong ứng dụng và 13 loa sẽ đọc. Luật đề xuất AI gọi 5 merchant trên 8 merchant đủ điều kiện, ưu tiên nhóm C, và mở ca trực.");
    const byScope = (await request(app).post("/api/ai/incidents/draft").set(H).send({ incident, affectedCount: 0, scope: { provinces: ["Hà Nội"] }, severity: "P1", system: "QR_PAYMENT" }).expect(200)).body;
    expect(byScope.plan).toEqual((await data(kit).post("/api/v1/incidents/plan").set(D).send({ scope: { provinces: ["Hà Nội"] }, severity: "P1", system: "QR_PAYMENT" }).expect(200)).body);
    await request(app).post("/api/ai/incidents/draft").set(H).send({ incident, affectedCount: 1, incidentId: "INC-nope" }).expect(404, { error: "not_found" });
    await request(app).post("/api/ai/incidents/draft").set(H).send({ incident, affectedCount: 1, incidentId: "INC-2026-1125-04", scope: {} }).expect(400);
  });
  it("dịch vụ dữ liệu lỗi khi lấy kế hoạch theo incidentId → vẫn soạn (không kế hoạch, note null), không trả 404", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const kit = await startData(() => NOW); kits.push(kit);
      const port = { ...kit.port, incidentPlan: async () => { throw new Error("data GET /incidents/plan: 500"); } };
      const app = createApp({ accessCode: "c", dailyCap: 1000, perMinute: 1000, mount: "/api/ai", routes: r => registerRoutes(r, { llm: agent(), kb: [], tts: async () => null, port }) });
      const r = (await request(app).post("/api/ai/incidents/draft").set(H).send({ incident, affectedCount: 3, incidentId: "INC-2026-1125-04" }).expect(200)).body;
      expect(r).toEqual({ ...TEXTS, note: null, plan: null, by: "agent" });
      expect(err.mock.calls.map(c => c[0])).toEqual(["incident_plan_failed"]);
    } finally { err.mockRestore(); }
  });
  it("model lỗi → 502 agent_failed; hết hạn mức → 429 daily_cap (như cũ)", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const { app } = await mk({ ...llm, async streamTurn() { throw new Error("boom"); } });
      await request(app).post("/api/ai/incidents/draft").set(H).send({ incident, affectedCount: 3 }).expect(502, { error: "agent_failed" });
      expect(err.mock.calls.some(c => c[0] === "orchestrator_failed" && c[1] === "incident_created")).toBe(true);
      const kit = await startData(() => NOW); kits.push(kit);
      const capped = createApp({ accessCode: "c", dailyCap: 1000, perMinute: 1000, mount: "/api/ai", routes: r => registerRoutes(r, { llm: agent(), kb: [], tts: async () => null, port: kit.port, dailyCap: 0 }) });
      await request(capped).post("/api/ai/incidents/draft").set(H).send({ incident, affectedCount: 3 }).expect(429, { error: "daily_cap" });
    } finally { err.mockRestore(); }
  });
});

describe("Điều phối sau cuộc gọi (tín hiệu call_regrouped)", { timeout: 20_000 }, () => {
  const G = { before: { label: "Cần hướng dẫn, nghiêng tự làm được", level: "Cao", pct: 88, queued: false, route: "call" }, after: { label: "Tự làm được", level: "Trung bình", pct: 74, queued: false, route: "notify" },
    changed: ["group", "band", "route"], threshold: 70, signals: [], template: "Sau cuộc gọi, luật chấm lại: Cần hướng dẫn, nghiêng tự làm được (Cao 88%) → Tự làm được (Trung bình 74%)." } as const;
  const NOTE = "Merchant chuyển từ Cần hướng dẫn, nghiêng tự làm được sang Tự làm được, độ tin cậy 74%. Kênh mới là gửi thông báo hướng dẫn trước.";
  const writer = () => { let n = 0; const llmR: Llm = { ...llm, async streamTurn(p) { n++;
    const uses = p.messages.length === 1 ? [{ id: "a", name: "phan_loai", input: {} }, { id: "b", name: "dieu_phoi", input: {} }] : [{ id: "c", name: "ghi_ly_do", input: { note: NOTE } }];
    return { stopReason: "tool_use", content: uses.map(u => ({ type: "tool_use", ...u })), toolUses: uses }; } }; return { llmR, calls: () => n }; };
  const setup = async (o: { regroup?: boolean; regroupLlm?: Llm; scheduleCap?: number }) => {
    const kit = await startData(() => NOW); kits.push(kit);
    const saved: { id: string; b: unknown }[] = [], jobs: Promise<unknown>[] = [];
    const port = { ...kit.port, finish: async (id: string, f: Parameters<typeof kit.port.finish>[1]) => ({ ...(await kit.port.finish(id, f)), ...(o.regroup ? { regroup: G } : {}) }),
      saveRegroupNote: async (id: string, b: unknown) => { saved.push({ id, b }); } };
    const app = createApp({ accessCode: "c", dailyCap: 1000, perMinute: 1000, mount: "/api/ai", routes: r => registerRoutes(r, { llm: endTurn, kb: [], tts: async () => null, port: port as never,
      regroupLlm: o.regroupLlm, scheduleCap: o.scheduleCap, waitUntil: p => { jobs.push(p); } }) });
    return { app, saved, settle: () => Promise.all(jobs) };
  };
  it("có thay đổi: Điều phối viết đúng một lời giải thích (2 lượt model, làn tự động); /end lần hai không chạy lại; thẻ kết quả cuộc gọi không đổi", async () => {
    const w = writer(), { app, saved, settle } = await setup({ regroup: true, regroupLlm: w.llmR }), callId = uuid();
    const r = await turn(app, { callId }).expect(200);
    expect(ev(r.text, "enriched")[0]).not.toHaveProperty("regroup");
    await request(app).post(`/api/ai/calls/${callId}/end`).set(H).send({}).expect(200);
    await settle();
    expect(saved).toEqual([{ id: callId, b: { note: NOTE, by: "agent", before: "Cần hướng dẫn, nghiêng tự làm được · Cao 88%", after: "Tự làm được · Trung bình 74%" } }]);
    expect(w.calls()).toBe(2);
  });
  it("không có thay đổi (như Bình Minh B → B): không gọi model, không ghi gì", async () => {
    const w = writer(), { app, saved, settle } = await setup({ regroup: false, regroupLlm: w.llmR });
    await turn(app, { callId: uuid() }).expect(200); await settle();
    expect([w.calls(), saved.length]).toEqual([0, 0]);
  });
  it("làn tự động còn ≤ 10 lượt: nhường cho lý do ngưỡng, lưu câu mẫu (Hệ thống), không gọi model; không truyền model thì cũng lưu câu mẫu", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const w = writer(), low = await setup({ regroup: true, regroupLlm: w.llmR, scheduleCap: 8 });
      await turn(low.app, { callId: uuid() }).expect(200); await low.settle();
      expect(low.saved.map(s => s.b)).toEqual([{ note: G.template, by: "system", before: "Cần hướng dẫn, nghiêng tự làm được · Cao 88%", after: "Tự làm được · Trung bình 74%" }]);
      expect(w.calls()).toBe(0);
      expect(err.mock.calls.some(c => c[0] === "orchestrator_failed" && c[1] === "call_regrouped" && c[3] === "auto_reserve")).toBe(true);
      const none = await setup({ regroup: true });
      await turn(none.app, { callId: uuid() }).expect(200); await none.settle();
      expect(none.saved.map(s => (s.b as { by: string }).by)).toEqual(["system"]);
    } finally { err.mockRestore(); }
  });
});

/** 70 A → 35 B after a call that withdrew churn (plan "Ví dụ", anh Tân); parts left out: the job reads the sides and the withdrawn signal. */
const UCHANGE: UrgencyChange = { cause: "call", merchantId: "M-H00001", before: { score: 69.75, display: 70, group: "A", lead: "M1" }, after: { score: 35, display: 35, group: "B", lead: null },
  withdrawn: ["M1"], parts: [], at: NOW.toISOString() };
const UNOTE = "Điểm khẩn 70 → 35, nhóm A → B vì Rời bỏ trong 30 ngày vừa tạm rút khỏi phép tính. Quán chờ model chấm lại.";
const urgencyWriter = () => { let n = 0; const llmU: Llm = { ...llm, async streamTurn(p) { n++;
  const u = p.messages.length === 1 ? { id: "a", name: "diem_khan", input: {} } : { id: "b", name: "ghi_ly_do", input: { note: UNOTE } };
  return { stopReason: "tool_use", content: [{ type: "tool_use", ...u }], toolUses: [u] }; } }; return { llmU, calls: () => n }; };

describe("Điều phối sau cuộc gọi (tín hiệu urgency_changed)", { timeout: 20_000 }, () => {
  const setup = async (o: { urgency?: UrgencyChange; regroupLlm?: Llm }) => {
    const kit = await startData(() => NOW); kits.push(kit);
    const saved: unknown[] = [], jobs: Promise<unknown>[] = [];
    const port = { ...kit.port, finish: async (id: string, f: Parameters<typeof kit.port.finish>[1]) => ({ ...(await kit.port.finish(id, f)), ...(o.urgency ? { urgency: o.urgency } : {}) }),
      saveUrgencyNote: async (ref: unknown, b: unknown) => { saved.push({ ref, b }); } };
    const app = createApp({ accessCode: "c", dailyCap: 1000, perMinute: 1000, mount: "/api/ai", routes: r => registerRoutes(r, { llm: endTurn, kb: [], tts: async () => null, port: port as never,
      regroupLlm: o.regroupLlm, waitUntil: p => { jobs.push(p); } }) });
    return { app, saved, settle: () => Promise.all(jobs) };
  };
  it("đổi nhóm, rút tín hiệu: Điều phối viết đúng một lời giải thích (2 lượt model) gắn vào cuộc gọi; /end lần hai không chạy lại", async () => {
    const w = urgencyWriter(), { app, saved, settle } = await setup({ urgency: UCHANGE, regroupLlm: w.llmU }), callId = uuid();
    await turn(app, { callId }).expect(200);
    await request(app).post(`/api/ai/calls/${callId}/end`).set(H).send({}).expect(200);
    await settle();
    expect(saved).toEqual([{ ref: { cause: "call", callId }, b: { note: UNOTE, by: "agent" } }]);
    expect(w.calls()).toBe(2);
  });
  it("không đổi nhóm và không rút gì (11 → 18, C → C): không gọi model, không ghi; không có model thì lưu câu mẫu (Hệ thống)", async () => {
    const w = urgencyWriter(), same = await setup({ urgency: { ...UCHANGE, before: { score: 11, display: 11, group: "C", lead: "M1" }, after: { score: 18, display: 18, group: "C", lead: "M1" }, withdrawn: [] }, regroupLlm: w.llmU });
    await turn(same.app, { callId: uuid() }).expect(200); await same.settle();
    expect([w.calls(), same.saved.length]).toEqual([0, 0]);
    const none = await setup({ urgency: UCHANGE }), callId = uuid();
    await turn(none.app, { callId }).expect(200); await none.settle();
    expect(none.saved).toEqual([{ ref: { cause: "call", callId }, b: { note: urgencyChangeTemplate(UCHANGE), by: "system" } }]);
  });
});

describe("Agent Điều phối, chế độ urgency (route nội bộ, ticket đóng và chấm lại)", () => {
  const ai = (l: Llm, scheduleCap?: number) => {
    const internal = express.Router();
    return createApp({ accessCode: "c", dailyCap: 1000, perMinute: 1000, mount: "/api/ai", internalToken: "t", internal: r => r.use(internal),
      routes: r => registerRoutes(r, { llm: l, kb: [], tts: async () => null, port: {} as never, internal, scheduleCap }) });
  };
  const body = { mode: "urgency", ref: { cause: "ticket", handoffId: 3 }, change: { ...UCHANGE, cause: "ticket" } };
  const ask = (app: unknown, b: unknown = body) => request(app as never).post("/internal/v1/orchestrate").set("x-internal-token", "t").send(b as object);
  it("trả lời của agent; làn tự động còn ≤ 10 lượt → fallback cap không gọi model; model lỗi → fallback error; thân sai → 400 (không bao giờ 5xx)", async () => {
    const w = urgencyWriter();
    expect((await ask(ai(w.llmU)).expect(200)).body).toEqual({ status: "done", note: UNOTE });
    const low = urgencyWriter();
    expect((await ask(ai(low.llmU, 8)).expect(200)).body).toEqual({ status: "fallback", reason: "cap" });
    expect(low.calls()).toBe(0);
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try { expect((await ask(ai({ ...llm, async streamTurn() { throw new Error("boom"); } })).expect(200)).body).toEqual({ status: "fallback", reason: "error" }); }
    finally { err.mockRestore(); }
    await ask(ai(w.llmU), { ...body, extra: 1 }).expect(400);
  });
});

describe("cuộc gọi báo sự cố theo kế hoạch đã duyệt", { timeout: 20_000 }, () => {
  it("lịch sự cố: merchant mô phỏng từ chối việc mất tiền (như lưu lượng nền); lịch Ops cho quán đã nghe báo là cuộc gọi cập nhật sự cố; lịch Ops thường thì không", async () => {
    const prompts: string[] = [];
    const sim: Llm = { ...llm, async text(p) { prompts.push(p.system); return "Dạ ổn em"; } };
    const kit = await startData(() => NOW); kits.push(kit);
    kit.db.raw.exec("DELETE FROM schedules");
    const app = createApp({ accessCode: "c", dailyCap: 1000, perMinute: 1000, mount: "/api/ai", routes: r => registerRoutes(r, { llm, simLlm: sim, kb: [], tts: async () => null, port: kit.port }) });
    const { incidents, schedules } = kit.db.repos;
    const inc = incidents.create({ title: "Gián đoạn thanh toán QR", description: "", severity: "P1", system: "QR_PAYMENT", scope: { provinces: ["Hà Nội"] }, by: "Ops A",
      approvedMessage: "MoMo đang xử lý.", soundboxText: "Thanh toán QR đang chậm.", inapp: { title: "QR chậm", body: "MoMo đang xử lý" } }, "hn");
    const done = incidents.approve(inc.id, { action: "approve", expectedVersion: 1, by: "PIC B" });
    const queued = schedules.list().filter(s => s.status === "pending");
    expect(queued).toHaveLength(5); expect(done.timeline.at(-1)!.label).toMatch(/5 cuộc gọi AI đã xếp$/);
    // the live phone's merchant is first in the plan but due 5 s after the others (the in-app notice lands first), so the first run-due is a simulated incident call
    const tan = queued.find(x => x.merchantId === "M-H00005")!, other = queued.find(x => x.merchantId !== "M-H00005")!;
    expect(Date.parse(tan.dueAt) - Date.parse(other.dueAt)).toBe(5_000);
    const r = (await request(app).post("/api/ai/schedules/run-due").set(H).send({}).expect(200)).body;
    expect(r.ran).toMatchObject({ status: "done", purpose: { trigger: "incident", incidentId: inc.id } });
    expect(prompts.length).toBeGreaterThan(0);
    expect(prompts.every(p => p.includes(DECLINE_PAID))).toBe(true);
    expect(kit.db.repos.incidents.get(inc.id)!.progress.called).toBe(1); // the call counts for the incident
    kit.db.raw.exec("DELETE FROM schedules WHERE status = 'pending'");
    // an Ops call to a merchant already told about a still-open incident (here a seeded one) stays on the incident route: an incident update
    const told = kit.db.repos.profile.get("M-000002")!.openIncident!;
    expect(told.notified).toBe(true);
    schedules.create(["M-000002"], NOW.toISOString(), "Ops hẹn gọi", "Lan Ops");
    expect((await request(app).post("/api/ai/schedules/run-due").set(H).send({}).expect(200)).body.ran).toMatchObject({ status: "done", merchantId: "M-000002", purpose: { source: "ops", trigger: "incident", incidentId: told.id } });
    // an ordinary Ops call (a merchant outside the incident): no incident persona
    const plain = (kit.db.raw.prepare("SELECT id FROM merchants WHERE id LIKE 'M-0%' AND id NOT IN (SELECT merchant_id FROM incident_merchants) AND id NOT IN (SELECT merchant_id FROM merchant_flags) ORDER BY id LIMIT 1").get() as { id: string }).id;
    schedules.create([plain], NOW.toISOString(), "Ops hẹn gọi", "Lan Ops");
    prompts.length = 0;
    expect((await request(app).post("/api/ai/schedules/run-due").set(H).send({}).expect(200)).body.ran).toMatchObject({ status: "done", merchantId: plain });
    expect(prompts.length).toBeGreaterThan(0); expect(prompts.some(p => p.includes(DECLINE_PAID))).toBe(false);
    // the incident is resolved: the "fixed" call to the merchant the first call reached is a system call too, the simulated merchant declines paid actions
    kit.db.raw.exec("DELETE FROM schedules WHERE status = 'pending'");
    incidents.status(inc.id, "RESOLVED", incidents.get(inc.id)!.version, "PIC B");
    prompts.length = 0;
    expect((await request(app).post("/api/ai/schedules/run-due").set(H).send({}).expect(200)).body.ran).toMatchObject({ status: "done", merchantId: r.ran.merchantId, purpose: { trigger: "recovery", incidentId: inc.id } });
    expect(prompts.length).toBeGreaterThan(0); expect(prompts.every(p => p.includes(DECLINE_PAID))).toBe(true);
  });
  it("lịch gọi khẩn của quán khác (mô phỏng): Callbot mở đầu theo tín hiệu, merchant mô phỏng từ chối việc mất tiền", async () => {
    const prompts: string[] = [], system: string[] = [];
    const sim: Llm = { ...llm, async text(p) { prompts.push(p.system); return "Dạ ổn em"; } };
    const agentSpy: Llm = { ...llm, async streamTurn(p, t) { system.push(JSON.stringify(p.system)); return llm.streamTurn(p, t); } };
    const kit = await startData(() => NOW); kits.push(kit);
    const plain = (kit.db.raw.prepare("SELECT id FROM merchants WHERE id LIKE 'M-0%' AND id NOT IN (SELECT merchant_id FROM incident_merchants) AND id NOT IN (SELECT merchant_id FROM merchant_flags) AND id NOT IN (SELECT merchant_id FROM handoffs WHERE status != 'done') ORDER BY id LIMIT 1").get() as { id: string }).id;
    kit.db.raw.exec("DELETE FROM schedules");
    // an urgent row rings only while the merchant is at A: a ticket closed "Chưa xong" keeps it there (S2) without being an open case
    kit.db.raw.prepare("INSERT INTO handoffs(merchant_id, to_team, reason, summary, created_at, sla_due_at, escalate_to, status, done_at, done_result) VALUES(?2, 'CS', 'Đổi số điện thoại', 's', ?1, ?1, 'x', 'done', ?1, 'not_done')").run(NOW.toISOString(), plain);
    const app = createApp({ accessCode: "c", dailyCap: 1000, perMinute: 1000, mount: "/api/ai", routes: r => registerRoutes(r, { llm: agentSpy, simLlm: sim, kb: [], tts: async () => null, port: kit.port }) });
    expect(kit.db.repos.schedules.createUrgentSchedule(plain, { score: 70, uncapped: 70, code: "M1", reason: "Điểm khẩn 70" }, "Điều phối")).toHaveProperty("schedule");
    const r = (await request(app).post("/api/ai/schedules/run-due").set(H).send({}).expect(200)).body;
    expect(r.ran).toMatchObject({ status: "done", merchantId: plain, purpose: { trigger: "txn_drop", urgent: { code: "M1", score: 70 } } });
    expect(system[0]).toContain("giao dịch qua MoMo của quán giảm");
    expect(prompts.length).toBeGreaterThan(0); expect(prompts.every(p => p.includes(DECLINE_PAID))).toBe(true);
  });
});

describe("background traffic on the run-due tick", { timeout: 20_000 }, () => {
  afterEach(() => { vi.unstubAllEnvs(); });
  const never: Llm = { async streamTurn() { throw new Error("no LLM call expected"); }, async parse() { throw new Error("no LLM call expected"); }, async text() { throw new Error("no LLM call expected"); } };
  const appWith = async (agent: Llm, sim: Llm, scheduleCap = Infinity) => {
    const kit = await startData(() => NOW); kits.push(kit);
    kit.db.raw.exec("DELETE FROM schedules"); // no due schedule: the tick falls through to traffic
    return { kit, app: createApp({ accessCode: "c", dailyCap: 1000, perMinute: 1000, mount: "/api/ai",
      routes: r => registerRoutes(r, { llm: agent, simLlm: sim, kb: [], tts: async () => null, port: kit.port, scheduleCap }) }) };
  };
  const tick = (app: unknown) => request(app as never).post("/api/ai/schedules/run-due").set(H).send({});

  it("cuộc gọi đến: merchant (SIM model) nêu vấn đề theo dữ liệu, agent đi đường gọi thường, Enrich xong; tick sau chờ SIM_INTERVAL_SEC", async () => {
    vi.stubEnv("SIM_TRAFFIC", "on");
    const prompts: string[] = [];
    const sim: Llm = { ...never, async text(p) { prompts.push(p.system); return "Alo em, cho chị hỏi chút"; } };
    const agent: Llm = { ...llm, async text() { throw new Error("merchant side must use the SIM model"); } };
    const { app, kit } = await appWith(agent, sim);
    const r = (await tick(app).expect(200)).body;
    expect(r.ran).toMatchObject({ direction: "inbound", status: "done", merchantId: expect.not.stringMatching(/^M-H/) });
    const v = (await data(kit).get(`/api/v1/calls/${r.ran.callId}`).set(D).expect(200)).body;
    expect(v).toMatchObject({ direction: "inbound", trigger: "inbound", ended: true, finished: { enrich: { summary: "ổn" } } });
    expect(v.transcript[0]).toEqual({ role: "agent", text: "Dạ em chào chị.", at: expect.any(String) });
    expect(v.transcript.filter((l: { role: string }) => l.role === "merchant")).toHaveLength(7); // turn cap
    expect(prompts[0]).toMatch(/đang gọi lên tổng đài MoMo[\s\S]*Mong muốn: Gọi lên/);
    expect((await tick(app).expect(200)).body).toEqual({ ran: null });
  });
  it("SIM_TRAFFIC=off hoặc hết SCHEDULE_DAILY_CAP → không tạo cuộc gọi, không gọi LLM", async () => {
    const off = await appWith(never, never);
    expect((await tick(off.app).expect(200)).body).toEqual({ ran: null }); // vitest env: SIM_TRAFFIC=off
    vi.stubEnv("SIM_TRAFFIC", "on");
    const capped = await appWith(never, never, 0);
    expect((await tick(capped.app).expect(200)).body).toEqual({ ran: null });
    expect((await data(capped.kit).get("/api/v1/calls/active").set(D).expect(200)).body.items).toEqual([]);
  });
  it("gọi nền dừng trước hạn mức tự động 10 lượt, để dành cho lý do đề xuất ngưỡng", async () => {
    vi.stubEnv("SIM_TRAFFIC", "on");
    const reserved = await appWith(never, never, 10);
    expect((await tick(reserved.app).expect(200)).body).toEqual({ ran: null });
    expect((await data(reserved.kit).get("/api/v1/calls/active").set(D).expect(200)).body.items).toEqual([]);
    const over = await appWith({ ...llm, async streamTurn() { throw new Error("boom"); } }, llm, 11);
    expect((await tick(over.app).expect(200)).body.ran).toMatchObject({ status: "failed" }); // 11 left: traffic still claims
  });
  it("agent lỗi giữa chừng → failed, cuộc gọi được đóng (không treo trên bảng)", async () => {
    vi.stubEnv("SIM_TRAFFIC", "on");
    const { app, kit } = await appWith({ ...llm, async streamTurn() { throw new Error("boom"); } }, llm);
    const r = (await tick(app).expect(200)).body;
    expect(r.ran).toMatchObject({ status: "failed" });
    expect((await data(kit).get(`/api/v1/calls/${r.ran.callId}`).set(D)).body).toMatchObject({ ended: true });
    expect((await data(kit).get("/api/v1/calls/active").set(D)).body.items).toEqual([]);
  });
});

describe("server-side pacing", { timeout: 20_000 }, () => {
  afterEach(() => { vi.unstubAllEnvs(); });
  it("paceMs: 800 ms + 70 ms/ký tự của các câu agent mới, không vượt thời gian còn lại trước phần giữ cho Enrich", () => {
    expect(paceMs(0, 60_000)).toBe(800);
    expect(paceMs(100, 60_000)).toBe(7800);
    expect(paceMs(100, 5000)).toBe(5000); // capped by what is left
    expect(paceMs(100, -1)).toBe(0); // past the cap: no wait
  });
  it("chạy nền: merchant trả lời sau khi câu agent có thể đã nói xong (song song với LLM merchant)", async () => {
    vi.stubEnv("SIM_TRAFFIC", "on"); vi.stubEnv("SIM_PACE", "on");
    const kit = await startData(() => NOW); kits.push(kit); kit.db.raw.exec("DELETE FROM schedules");
    let turns = 0; // agent says 10 chars, then ends the call on its 2nd model call: exactly one paced merchant reply
    const agent: Llm = { ...llm, async streamTurn(p, t) { if (++turns > 1) return endTurn.streamTurn(p, t); t("Dạ em nghe"); return { stopReason: "end_turn", content: [{ type: "text", text: "Dạ em nghe" }], toolUses: [] }; } };
    const sim: Llm = { ...llm, async text() { return "Dạ hết rồi em"; } }; // "nothing else": the end_call ends at once, no "còn cần gì thêm" turn
    const app = createApp({ accessCode: "c", dailyCap: 1000, perMinute: 1000, mount: "/api/ai", routes: r => registerRoutes(r, { llm: agent, simLlm: sim, kb: [], tts: async () => null, port: kit.port }) });
    const t0 = Date.now();
    const r = (await request(app).post("/api/ai/schedules/run-due").set(H).send({}).expect(200)).body;
    expect(r.ran).toMatchObject({ status: "done" });
    expect(Date.now() - t0).toBeGreaterThanOrEqual(paceMs("Dạ em nghe".length, Infinity)); // 1500 ms
    expect((await data(kit).get(`/api/v1/calls/${r.ran.callId}`).set(D).expect(200)).body.transcript.filter((l: { role: string }) => l.role === "merchant")).toEqual([{ role: "merchant", text: "Dạ hết rồi em", at: expect.any(String) }]);
  });
});

describe("Agent Điều phối, chế độ hiệu chỉnh ngưỡng (route nội bộ)", () => {
  const INPUT: ThresholdAgentInput = { current: 0.7, proposed: 0.65, direction: "lower", deciding: { from: 65, to: 69, n: 51, kept: 49, ratePct: 96, lowPct: 87 },
    bands: [{ from: 60, to: 64, n: 33, kept: 28 }, { from: 65, to: 69, n: 51, kept: 49 }], windowDays: 90, minLabels: 30, lowerLowPct: 80, raiseTargetPct: 90 };
  /** stats, then the template as the rationale; counts the model calls */
  const agent = (calls = { n: 0 }): Llm => ({ ...llm, async streamTurn() {
    const u = calls.n++ % 2 === 0 ? { id: "s", name: "thong_ke_nhan", input: {} } : { id: "p", name: "de_xuat_nguong", input: { value: 0.65, rationale: thresholdRationale(INPUT) } };
    return { stopReason: "tool_use", content: [{ type: "tool_use", ...u }], toolUses: [u] };
  } });
  const ai = (l: Llm, o: { dailyCap?: number; scheduleCap?: number; port?: unknown } = {}) => {
    const internal = express.Router();
    return createApp({ accessCode: "c", dailyCap: 1000, perMinute: 1000, mount: "/api/ai", internalToken: "t", internal: r => r.use(internal),
      routes: r => registerRoutes(r, { llm: l, kb: [], tts: async () => null, port: (o.port ?? {}) as never, internal, dailyCap: o.dailyCap, scheduleCap: o.scheduleCap }) });
  };
  const ask = (app: unknown, body: unknown) => request(app as never).post("/internal/v1/orchestrate").set("x-internal-token", "t").send(body as object);

  it("{mode:\"threshold\"} → agent gọi thống kê rồi đề xuất; trả giá trị hệ thống tính và lý do", async () => {
    const calls = { n: 0 };
    expect((await ask(ai(agent(calls)), { mode: "threshold", input: INPUT }).expect(200)).body).toEqual({ status: "done", value: 0.65, rationale: thresholdRationale(INPUT) });
    expect(calls.n).toBe(2);
  });
  it("chạy trên làn tự động: hết hạn mức tự động → fallback cap; hết hạn mức trực tiếp thì vẫn chạy", async () => {
    expect((await ask(ai(agent(), { scheduleCap: 0, dailyCap: 1000 }), { mode: "threshold", input: INPUT }).expect(200)).body).toEqual({ status: "fallback", reason: "cap" });
    expect((await ask(ai(agent(), { scheduleCap: 1000, dailyCap: 0 }), { mode: "threshold", input: INPUT }).expect(200)).body).toMatchObject({ status: "done", value: 0.65 });
  });
  it("agent không đưa được đề xuất hợp lệ → fallback invalid; model lỗi → fallback error (không bao giờ 5xx)", async () => {
    const stuck: Llm = { ...llm, async streamTurn() { const u = { id: "s", name: "thong_ke_nhan", input: {} }; return { stopReason: "tool_use", content: [{ type: "tool_use", ...u }], toolUses: [u] }; } };
    expect((await ask(ai(stuck), { mode: "threshold", input: INPUT }).expect(200)).body).toEqual({ status: "fallback", reason: "invalid" });
    expect((await ask(ai({ ...llm, async streamTurn() { throw new Error("boom"); } }), { mode: "threshold", input: INPUT }).expect(200)).body).toEqual({ status: "fallback", reason: "error" });
  });
  it("đầu vào chỉ nhận số theo hợp đồng: khoá lạ ở bất kỳ đâu, số lẻ, thiếu input → 400; model không được gọi", async () => {
    const never: Llm = { ...llm, async streamTurn() { throw new Error("no LLM call expected"); } }, app = ai(never);
    for (const body of [{ mode: "threshold", input: { ...INPUT, merchantId: "M-H00001" } }, { mode: "threshold", input: INPUT, reason: "x" },
      { mode: "threshold", input: { ...INPUT, deciding: { ...INPUT.deciding, storeName: "Bún" } } }, { mode: "threshold", input: { ...INPUT, bands: [{ from: 65, to: 69, n: 51, kept: 49, by: "Bảo" }] } },
      { mode: "threshold", input: { ...INPUT, deciding: { ...INPUT.deciding, n: 51.5 } } }, { mode: "threshold", merchantId: "M-H00001" }])
      await ask(app, body).expect(400, { error: "bad_request" });
  });
  it("đường đăng ký merchant cũ ({merchantId}) giữ nguyên", async () => {
    await ask(ai(llm, { port: { context: async () => null } }), { merchantId: "M-X" }).expect(404, { error: "not_found" });
  });
});
