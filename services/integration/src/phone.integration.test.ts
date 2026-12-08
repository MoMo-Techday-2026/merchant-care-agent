// The live phone (/phone, anh Tân) end to end through the real HTTP boundary (api/index.ts runtime) with the scripted model:
// incidents ring it, the Hub's "MoMo gọi ra" rings it, the owner calls MoMo from it; one device at a time, one driver per call, its session reaches only its own endpoints.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { LIVE_DEMO_ID as TAN, RING_MS } from "@mca/shared";
import { api, errorLog, H, NOW, runtime, scriptedLlm, turn, type Round } from "./harness.js";

const PASSCODE = "246810";
let log: ReturnType<typeof errorLog>;
type Rt = Awaited<ReturnType<typeof runtime>>;

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  vi.stubEnv("ACCESS_CODE", "it"); vi.stubEnv("KB_MODE", "mock"); vi.stubEnv("ADMIN_CODE", "it-admin"); vi.stubEnv("INTERNAL_TOKEN", "it-internal");
  vi.stubEnv("MERCHANT_VIEW_CODE", PASSCODE);
});
afterAll(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
afterEach(() => { log?.restore(); vi.setSystemTime(NOW); });

const later = (ms: number) => vi.setSystemTime(new Date(Date.now() + ms));
async function unlock(rt: Rt) {
  const { token } = (await api(rt).post("/api/v1/phone/unlock").send({ passcode: PASSCODE }).expect(200)).body as { token: string };
  return { "x-phone-session": token };
}
const state = async (rt: Rt, P: Record<string, string>) => (await api(rt).get("/api/v1/phone/state").set(P).expect(200)).body as { ring: { callId: string; reason: string } | null; notices: { text: string }[] };
/** The seeded Ops callbacks would be claimed before a new schedule: cancelled through the API, like an Ops user would. */
async function clearSchedules(rt: Rt) {
  const sch = (await api(rt).get("/api/v1/schedules").set(H).expect(200)).body.items as { id: number; status: string }[];
  for (const x of sch.filter(x => x.status === "pending")) await api(rt).post(`/api/v1/schedules/${x.id}/cancel`).set(H).send({ by: "Lan Ops" }).expect(200);
}
const row = (rt: Rt, sql: string, ...a: string[]) => rt.db.raw.prepare(sql).get(...a);

describe("điện thoại thật của anh Tân", { timeout: 40_000 }, () => {
  it("(a) sự cố bất kỳ: anh Tân luôn trong phạm vi, đầu danh sách gọi → duyệt → thông báo trên điện thoại + đổ chuông ngay ở lần hỏi kế của điện thoại → bắt máy → cuộc gọi chạy → Cập nhật hồ sơ + Đánh giá", async () => {
    log = errorLog();
    const rounds: Round[] = ["Dạ em là trợ lý tự động của MoMo, em gọi báo anh về sự cố thanh toán ạ.", "Dạ tiền của anh vẫn an toàn, MoMo đang xử lý ạ.",
      [{ name: "end_call", input: { outcome: "resolved" } }], [{ name: "end_call", input: { outcome: "resolved" } }], "Dạ em chào anh ạ."]; // the first end_call becomes "còn cần gì thêm"
    const s = scriptedLlm({ callbot: rounds }), rt = await runtime(s), P = await unlock(rt);
    await clearSchedules(rt);
    const users = (await api(rt).get("/api/v1/users").set(H).expect(200)).body.items as { name: string; role: string }[];
    const [creator, pic] = users.filter(u => u.role === "OPS_TEAM" || u.role === "ADMIN").map(u => u.name);
    // a judge's incident: any text, a scope that does not cover anh Tân (Hà Nội), P2
    const inc = (await api(rt).post("/api/v1/incidents").set(H).set("Idempotency-Key", "judge-1").send({ title: "Ví MoMo báo số dư chậm", description: "Giám khảo tạo", severity: "P2", system: "APP",
      scope: { provinces: ["Hà Nội"] }, etaText: "", approvedMessage: "MoMo đang xử lý chậm báo số dư, tiền của anh chị vẫn an toàn.", soundboxText: "MoMo đang xử lý chậm báo số dư.",
      inapp: { title: "Báo số dư chậm", body: "Tiền vẫn về ví an toàn" }, by: creator }).expect(200)).body;
    expect(inc.affectedMerchantIds).toContain(TAN);
    const plan = (await api(rt).post("/api/v1/incidents/plan").set(H).send({ incidentId: inc.id }).expect(200)).body;
    expect(plan.call.proposed[0]).toBe(TAN); expect(plan.call.cap).toBe(3);
    await api(rt).post(`/api/v1/incidents/${inc.id}/approve`).set(H).send({ action: "approve", expectedVersion: 1, by: pic }).expect(200);
    // the phone's next poll shows the notice at once; anh Tân's call is due 5 s after the approval
    expect((await state(rt, P)).ring).toBeNull();
    later(4_000); expect((await state(rt, P)).ring).toBeNull();
    later(1_000); // 5 s: the poll claims the due schedule and it rings, nobody simulated, no model call, no Hub tab needed
    const st = await state(rt, P), ring = st.ring!;
    expect(st.notices[0]).toMatchObject({ text: "Báo số dư chậm: Tiền vẫn về ví an toàn" });
    expect(row(rt, "SELECT status, json_extract(purpose, '$.incidentId') AS inc FROM schedules WHERE call_id = ?", ring.callId)).toEqual({ status: "running", inc: inc.id });
    expect([s.simPrompts.length, s.of("callbot").length]).toEqual([0, 0]);
    // single driver: the Hub can neither talk nor end the phone's call
    await api(rt).post("/api/ai/calls/turn").set(H).send({ callId: ring.callId, merchantId: TAN, direction: "outbound", utterance: null, seq: 0 }).expect(409);
    await api(rt).post(`/api/ai/calls/${ring.callId}/end`).set(H).send({}).expect(409);
    // nobody talks before the owner picks up
    await api(rt).post("/api/ai/calls/turn").set(P).send({ callId: ring.callId, merchantId: TAN, direction: "outbound", utterance: null, seq: 0 }).expect(409, { error: "not_answered" });
    later(8_000);
    // two taps at once (or two devices racing): one answer wins, the other is 409
    const answers = await Promise.all([1, 2].map(() => api(rt).post(`/api/v1/phone/invites/${ring.callId}/answer`).set(P).send({})));
    expect(answers.map(r => r.status).sort()).toEqual([200, 409]);
    expect(row(rt, "SELECT status, note FROM schedules WHERE call_id = ?", ring.callId)).toEqual({ status: "done", note: null });
    expect(row(rt, "SELECT started_at AS s FROM calls WHERE id = ?", ring.callId)).toEqual({ s: new Date().toISOString() }); // the 5-minute limit starts at the answer
    expect((await api(rt).get(`/api/v1/calls/${ring.callId}`).set(H).expect(200)).body).toMatchObject({ ring: "answered", ended: false }); // the Hub listens
    const e0 = await turn(rt, { callId: ring.callId, merchantId: TAN, seq: 0 }, P);
    expect(e0.filter(x => x.type === "say").map(x => x.data.text).join(" ")).toContain("sự cố thanh toán");
    const e1 = await turn(rt, { callId: ring.callId, merchantId: TAN, seq: 1, utterance: "Tiền của anh có mất không em?" }, P);
    expect(e1.find(x => x.type === "end")!.data).toMatchObject({ seq: 2, ended: false });
    const e2 = await turn(rt, { callId: ring.callId, merchantId: TAN, seq: 2, utterance: "Ừ anh hiểu rồi, cảm ơn em" }, P);
    expect(e2.filter(x => x.type === "say").map(x => x.data.text)).toEqual(["Dạ anh Tân còn cần em hỗ trợ gì thêm không ạ?"]);
    expect(e2.find(x => x.type === "end")!.data).toMatchObject({ seq: 3, ended: false });
    const e3 = await turn(rt, { callId: ring.callId, merchantId: TAN, seq: 3, utterance: "Không em, vậy thôi" }, P);
    expect(e3.filter(x => x.type === "say").map(x => x.data.text)).toEqual(["Dạ em chào anh ạ."]);
    expect(e3.find(x => x.type === "enriched")!.data).toMatchObject({ groupBefore: "B" });
    expect(s.simPrompts).toHaveLength(0); // a person answered: no simulated merchant at any point
    await vi.waitFor(() => expect(row(rt, "SELECT judge IS NOT NULL AS j FROM calls WHERE id = ?", ring.callId)).toEqual({ j: 1 }));
    expect(row(rt, "SELECT incident_id AS i FROM touchpoints WHERE call_id = ?", ring.callId)).toEqual({ i: inc.id });
    expect(log.seen).toEqual([]);
  });

  it("(b) Hub \"MoMo gọi ra\" tới anh Tân: đổ chuông trên điện thoại, Hub chỉ nghe; bắt máy thì cuộc gọi chạy theo luật (quán bình thường, đến kỳ → hỏi thăm định kỳ)", async () => {
    log = errorLog();
    const s = scriptedLlm({ callbot: ["Dạ em là trợ lý tự động của MoMo, em gọi hỏi thăm anh Tân ạ."] }), rt = await runtime(s), P = await unlock(rt);
    const { callId } = (await api(rt).post("/api/v1/phone/ring").set(H).send({ merchantId: TAN }).expect(200)).body;
    await api(rt).post("/api/v1/phone/ring").set(H).send({ merchantId: TAN }).expect(409); // already ringing
    await api(rt).post("/api/v1/phone/ring").set(H).send({ merchantId: "M-H00002" }).expect(400); // only the phone's merchant rings a phone
    const why = "Hỏi thăm định kỳ"; // anh Tân's seed: a calm merchant (steady sales, speaker online, SIM a year out), so the rules pick the routine check-in
    expect((await api(rt).get(`/api/v1/calls/${callId}`).set(H).expect(200)).body).toMatchObject({ ring: "ringing", trigger: "nurturing", reason: why });
    await api(rt).post(`/api/v1/phone/invites/${callId}/answer`).set(H).send({}).expect(403); // the Hub never answers for the owner
    await api(rt).post(`/api/ai/calls/${callId}/end`).set(P).send({}).expect(409, { error: "not_answered" }); // ringing: declined, never "ended" with an empty transcript
    expect((await state(rt, P)).ring).toMatchObject({ callId, reason: why });
    await api(rt).post(`/api/v1/phone/invites/${callId}/answer`).set(P).send({}).expect(200);
    const e0 = await turn(rt, { callId, merchantId: TAN, seq: 0 }, P);
    expect(e0.find(x => x.type === "end")!.data).toMatchObject({ seq: 1 });
    expect((await api(rt).get(`/api/v1/calls/${callId}`).set(H).expect(200)).body.transcript.map((l: { role: string }) => l.role)).toEqual(["agent"]);
    await api(rt).post(`/api/ai/calls/${callId}/end`).set(P).send({}).expect(200);
    expect(log.seen).toEqual([]);
  });

  it("(c) chủ quán gọi MoMo từ điện thoại với vấn đề bất kỳ: Callbot dùng công cụ, số liệu thật của quán; kết thúc → Cập nhật hồ sơ + Đánh giá", async () => {
    log = errorLog();
    const rounds: Round[] = ["Dạ MoMo xin nghe, em là trợ lý tự động ạ.", [{ name: "get_device_status" }], "Dạ loa của anh đang kết nối, pin tám mươi lăm phần trăm ạ.",
      [{ name: "verify_caller", input: { idLast4: "1234" } }], [{ name: "get_recent_transactions", input: { limit: 3 } }], "Dạ em thấy ba giao dịch gần nhất đã về ví ạ.",
      [{ name: "end_call", input: { outcome: "resolved" } }], [{ name: "end_call", input: { outcome: "resolved" } }], "Dạ em chào anh ạ."];
    const s = scriptedLlm({ callbot: rounds }), rt = await runtime(s), P = await unlock(rt);
    const { callId } = (await api(rt).post("/api/v1/phone/call").set(P).send({}).expect(200)).body;
    await api(rt).post("/api/v1/phone/call").set(H).send({}).expect(403); // the Hub never dials as the owner
    const call = (o: { seq: number; utterance?: string | null }) => turn(rt, { callId, merchantId: TAN, direction: "inbound", ...o }, P);
    await call({ seq: 0 });
    // voice out/in of this open call is allowed for the phone, nothing else
    await api(rt).post("/api/ai/tts").set({ ...P, "x-call-id": callId }).send({ text: "Dạ" }).expect(204); // TTS off in tests: 204 = the browser voice reads it
    await api(rt).post("/api/ai/tts").set(P).send({ text: "Dạ" }).expect(403);
    await call({ seq: 1, utterance: "Loa nhà anh hôm nay có sao không em?" });
    await call({ seq: 2, utterance: "Số căn cước của anh là một hai ba bốn, em xem giúp tiền về chưa" });
    const asked = await call({ seq: 3, utterance: "Vậy được rồi, cảm ơn em" });
    expect(asked.filter(x => x.type === "say").map(x => x.data.text)).toEqual(["Dạ anh Tân còn cần em hỗ trợ gì thêm không ạ?"]);
    const last = await call({ seq: 4, utterance: "Dạ không em" });
    expect(last.find(x => x.type === "enriched")!.data).toMatchObject({ groupBefore: "B" });
    // the goodbye is fetched while its turn commits the end: the ended call's voice OUT still answers the phone (not 403), its mic does not.
    // 31 s later, so the open-call cache of the first TTS above has expired and the stored call (ended) is read.
    const later = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 31_000);
    try {
      await api(rt).post("/api/ai/tts").set({ ...P, "x-call-id": callId }).send({ text: "Dạ em chào anh ạ." }).expect(204);
      await api(rt).post("/api/ai/stt").set({ ...P, "x-call-id": callId, "content-type": "audio/wav" }).send(Buffer.from("RIFF")).expect(403);
    } finally { later.mockRestore(); }
    const v = (await api(rt).get(`/api/v1/calls/${callId}`).set(P).expect(200)).body; // the phone may read its own call
    const results = Object.fromEntries(v.actions.map((a: { tool: string; result: string }) => [a.tool, JSON.parse(a.result)]));
    expect(results.get_device_status).toMatchObject({ soundboxOnline: true, batteryPct: 85 });
    expect(results.get_device_status.simExpiresInDays).toBeGreaterThan(200);
    expect(results.verify_caller).toEqual({ verified: true });
    expect(results.get_recent_transactions.transactions).toHaveLength(3);
    expect(v.direction).toBe("inbound");
    await vi.waitFor(() => expect(row(rt, "SELECT judge IS NOT NULL AS j FROM calls WHERE id = ?", callId)).toEqual({ j: 1 }));
    expect(s.simPrompts).toHaveLength(0);
    expect(log.seen).toEqual([]);
  });

  it("không bắt máy sau 45 giây → \"Không nghe máy\": lịch đóng với ghi chú đó, cuộc gọi đóng; từ chối → \"Chủ quán từ chối cuộc gọi\"", async () => {
    log = errorLog();
    const s = scriptedLlm(), rt = await runtime(s), P = await unlock(rt);
    await clearSchedules(rt);
    await api(rt).post("/api/v1/schedules").set(H).send({ merchantIds: [TAN], dueAt: new Date().toISOString(), reason: "Ops hẹn gọi lại", by: "Lan Ops" }).expect(200);
    const ran = (await api(rt).post("/api/ai/schedules/run-due").set(H).send({}).expect(200)).body.ran;
    expect(ran).toMatchObject({ status: "ringing", merchantId: TAN });
    later(RING_MS + 1_000);
    expect((await state(rt, P)).ring).toBeNull();
    expect(row(rt, "SELECT status, note FROM schedules WHERE call_id = ?", ran.callId)).toEqual({ status: "failed", note: "Không nghe máy" });
    expect(row(rt, "SELECT ended, summary FROM calls WHERE id = ?", ran.callId)).toEqual({ ended: 1, summary: "Không nghe máy" });
    await api(rt).post(`/api/v1/phone/invites/${ran.callId}/answer`).set(P).send({}).expect(409);
    const { callId } = (await api(rt).post("/api/v1/phone/ring").set(H).send({ merchantId: TAN }).expect(200)).body;
    await api(rt).post(`/api/v1/phone/invites/${callId}/decline`).set(P).send({}).expect(200);
    expect(row(rt, "SELECT ended, summary FROM calls WHERE id = ?", callId)).toEqual({ ended: 1, summary: "Chủ quán từ chối cuộc gọi" });
    expect(s.calls).toHaveLength(0);
    expect(log.seen).toEqual([]);
  });

  it("mật mã: sai thì đếm lượt, 5 lần sai khóa 5 phút theo IP; thiết bị mới mở thì thiết bị cũ bị đẩy ra (poll và bắt máy đều 401 phone_replaced)", async () => {
    const rt = await runtime(scriptedLlm());
    const wrong = () => api(rt).post("/api/v1/phone/unlock").send({ passcode: "000000" });
    expect((await wrong().expect(401)).body).toEqual({ error: "phone_passcode", left: 4 });
    await api(rt).post("/api/v1/phone/unlock").send({ passcode: "12" }).expect(401); // malformed counts too
    for (let i = 0; i < 2; i++) await wrong().expect(401);
    expect((await wrong().expect(429)).body).toMatchObject({ error: "phone_locked_out" });
    await api(rt).post("/api/v1/phone/unlock").send({ passcode: PASSCODE }).expect(429); // even the right code waits out the lock
    later(5 * 60_000 + 1_000);
    const first = await unlock(rt);
    await api(rt).get("/api/v1/phone/state").set(first).expect(200);
    const second = await unlock(rt); // the same passcode on another device
    expect((await api(rt).get("/api/v1/phone/state").set(first).expect(401)).body).toEqual({ error: "phone_replaced" });
    const { callId } = (await api(rt).post("/api/v1/phone/ring").set(H).send({ merchantId: TAN }).expect(200)).body;
    expect((await api(rt).post(`/api/v1/phone/invites/${callId}/answer`).set(first).send({}).expect(401)).body).toEqual({ error: "phone_replaced" });
    expect((await state(rt, second)).ring).toMatchObject({ callId }); // only the active device gets the ring
    await api(rt).post(`/api/v1/phone/invites/${callId}/answer`).set(second).send({}).expect(200);
    await api(rt).get("/api/v1/phone/state").set({ "x-phone-session": "made-up" }).expect(401, { error: "phone_session" });
    later(12 * 3_600_000 + 1_000);
    await api(rt).get("/api/v1/phone/state").set(second).expect(401, { error: "phone_session" }); // a session lasts 12 hours
  });

  it("phạm vi: phiên điện thoại chỉ tới được endpoint của anh Tân (403 ở chỗ khác), không có mã thì 401; reset anh Tân cần mã quản trị", async () => {
    const rt = await runtime(scriptedLlm()), P = await unlock(rt);
    await api(rt).get("/api/v1/merchants").set(P).expect(403, { error: "phone_scope" });
    await api(rt).get(`/api/v1/merchants/${TAN}`).set(P).expect(403, { error: "phone_scope" });
    await api(rt).post("/api/v1/phone/ring").set(P).send({ merchantId: TAN }).expect(403);
    await api(rt).post("/api/v1/phone/reset").set(P).send({}).expect(403);
    await api(rt).post("/api/ai/incidents/draft").set(P).send({}).expect(403, { error: "phone_scope" });
    await api(rt).post("/api/ai/schedules/run-due").set(P).send({}).expect(403, { error: "phone_scope" });
    // deny by default: the call list, the live board of every merchant and any other named call route are closed to the phone
    await api(rt).get("/api/v1/calls?limit=1").set(P).expect(403, { error: "phone_scope" });
    await api(rt).get("/api/v1/calls/active").set(P).expect(403, { error: "phone_scope" });
    await api(rt).post(`/api/v1/calls/${crypto.randomUUID()}/review`).set(P).send({}).expect(403, { error: "phone_scope" });
    const other = (await api(rt).get("/api/v1/calls?limit=1").set(H).expect(200)).body.items[0].id as string;
    await api(rt).get(`/api/v1/calls/${other}`).set(P).expect(403, { error: "phone_scope" });
    await api(rt).post(`/api/ai/calls/${other}/end`).set(P).send({}).expect(403, { error: "phone_scope" });
    await api(rt).post("/api/ai/calls/turn").set(P).send({ callId: crypto.randomUUID(), merchantId: "M-H00002", direction: "inbound", utterance: null, seq: 0 }).expect(403);
    await api(rt).post("/api/ai/calls/turn").set(P).send({ callId: crypto.randomUUID(), merchantId: TAN, direction: "outbound", utterance: null, seq: 0 }).expect(403); // the phone never opens an outbound call itself
    await api(rt).post("/api/ai/stt").set({ ...P, "content-type": "audio/wav" }).send(Buffer.from("RIFF")).expect(403);
    await api(rt).get("/api/v1/phone/state").expect(401, { error: "access_code" });
    // between two judges: anh Tân back to the seed (admin code on top of the access code)
    await api(rt).patch(`/api/v1/merchants/${TAN}/dnc`).set(H).send({ doNotCall: true, by: "Lan Ops", reason: "giám khảo bảo đừng gọi nữa" }).expect(200);
    expect(rt.db.repos.profile.get(TAN)!.flags.doNotCall).toBe(true);
    await api(rt).post("/api/v1/phone/reset").set(H).send({}).expect(403, { error: "admin_code" });
    await api(rt).post("/api/v1/phone/reset").set({ ...H, "x-admin-code": "it-admin" }).send({}).expect(200);
    expect(rt.db.repos.profile.get(TAN)!.flags.doNotCall).toBe(false);
    await api(rt).get("/api/v1/phone/state").set(P).expect(200); // the phone stays unlocked across a reset
  });
});
