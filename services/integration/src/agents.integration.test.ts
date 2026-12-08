// End-to-end flows of the four agents through the real HTTP boundary (api/index.ts runtime), a fresh seeded DB per test and the scripted model (harness.ts).
// Each flow checks the HTTP answers, the rows written, the model calls (agent, tools, order, count) and that nothing unexpected was logged as an error.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { JOURNEY_SIGNALS } from "@mca/shared";
import { api, DRAFT, errorLog, H, NOW, runtime, scriptedLlm, turn, type Round } from "./harness.js";
import { DECLINE_PAID } from "../../ai/src/sim/merchantSim.js";
import { SIGNAL_COUNTS } from "../../data/src/signals.js";

const REGISTER = { storeName: "Quán Chè Bà Tư", industry: "Ăn uống", businessType: "Hộ kinh doanh", ownerName: "Lê Thị Tư", phone: "0977000111", province: "Hà Nội", district: "Quận Đống Đa",
  ward: "", street: "", houseNumber: "", addressType: "Địa chỉ cố định", operator: "Chủ cửa hàng", purchaseChannel: "Qua Sale", acceptedTerms: true };
const uuid = () => crypto.randomUUID();
let log: ReturnType<typeof errorLog>;

beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  vi.stubEnv("ACCESS_CODE", "it"); vi.stubEnv("KB_MODE", "mock"); vi.stubEnv("ADMIN_CODE", ""); vi.stubEnv("INTERNAL_TOKEN", "it-internal");
});
afterAll(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });
afterEach(() => { log?.restore(); vi.stubEnv("SIM_TRAFFIC", "off"); vi.stubEnv("SCHEDULE_DAILY_CAP", undefined as never); });

describe("1 · merchant_registered (Điều phối, việc merchant mới)", { timeout: 30_000 }, () => {
  it("đăng ký → phan_loai rồi dieu_phoi (một lượt), ghi chú lưu, lịch gọi B/C được xếp; không lỗi", async () => {
    log = errorLog();
    const s = scriptedLlm(), rt = await runtime(s);
    const { id } = (await api(rt).post("/api/v1/merchants").set(H).send(REGISTER).expect(201)).body;
    await vi.waitFor(async () => expect((await api(rt).get(`/api/v1/merchants/${id}`).set(H).expect(200)).body.row.orchestration.status).toBe("done"));
    const row = (await api(rt).get(`/api/v1/merchants/${id}`).set(H).expect(200)).body.row;
    expect(row).toMatchObject({ group: "B", orchestration: { status: "done", note: expect.stringMatching(/^Cần hướng dẫn, nghiêng (tự làm được|cần làm giúp), độ tin cậy (Cao|Trung bình|Thấp) vì merchant mới đăng ký\. Lượt đầu: AI gọi hướng dẫn\.$/) } });
    expect(s.of("merchant_registered").map(c => c.tools)).toEqual([["phan_loai", "dieu_phoi"], ["text"]]);
    expect(s.calls.every(c => c.agent === "merchant_registered")).toBe(true);
    expect(rt.db.raw.prepare("SELECT status FROM orchestrations WHERE merchant_id = ?").get(id)).toEqual({ status: "done" });
    expect(rt.db.raw.prepare("SELECT count(*) AS n FROM schedules WHERE merchant_id = ? AND status = 'pending'").get(id)).toEqual({ n: 1 });
    expect(rt.db.raw.prepare("SELECT count(*) AS n FROM audit WHERE entity_id = ? AND action = 'orchestrated'").get(id)).toEqual({ n: 1 });
    expect(log.seen).toEqual([]);
  });
  it("model lỗi → câu mẫu, nhóm và lịch gọi vẫn đúng theo luật; chỉ có log orchestrator_failed", async () => {
    log = errorLog();
    const s = scriptedLlm({ failOnboarding: true }), rt = await runtime(s);
    const { id } = (await api(rt).post("/api/v1/merchants").set(H).send(REGISTER).expect(201)).body;
    await vi.waitFor(async () => expect((await api(rt).get(`/api/v1/merchants/${id}`).set(H).expect(200)).body.row.orchestration.status).toBe("fallback"));
    const row = (await api(rt).get(`/api/v1/merchants/${id}`).set(H).expect(200)).body.row;
    expect(row).toMatchObject({ group: "B", orchestration: { status: "fallback", note: "Lên kế hoạch chăm sóc chưa phản hồi. Hành động đã chạy theo khả năng tự xử lý." } });
    expect(rt.db.raw.prepare("SELECT count(*) AS n FROM schedules WHERE merchant_id = ? AND status = 'pending'").get(id)).toEqual({ n: 1 });
    expect(log.names()).toEqual(["orchestrator_failed"]);
  });
});

describe("2 · Callbot gọi ra trực tiếp: câu chuyện gia hạn SIM của Bình Minh", { timeout: 30_000 }, () => {
  const BM = "M4B-000010";
  it("chưa xác minh thì việc mất tiền bị chặn; sai 4 số; đúng 4 số → báo giá → đồng ý → gia hạn → end_call → Cập nhật hồ sơ (B → B, không giải thích nhóm; điểm khẩn rút tín hiệu SIM thì Điều phối giải thích) → Đánh giá lưu điểm", async () => {
    log = errorLog();
    const enrich = { issue: "soundbox", actionTaken: "Gia hạn SIM 12 tháng", summary: "AI gia hạn SIM 12 tháng cho loa" };
    const s0 = scriptedLlm({ enrich }), rt = await runtime(s0), callId = uuid();
    const before = rt.db.repos.profile.get(BM)!, id4 = before.idLast4, rounds: Round[] = [
      "Dạ em là Mai, trợ lý tự động của MoMo, em gọi về mạng của loa ạ.",                                   // turn 0
      [{ name: "renew_sim", input: { months: 12, consentConfirmed: true } }], [{ name: "verify_caller", input: { idLast4: "0000" } }], "Dạ bốn số chưa khớp, chị đọc lại giúp em ạ.", // turn 1
      [{ name: "verify_caller", input: { idLast4: id4 } }], [{ name: "renew_sim", input: { months: 12, consentConfirmed: false } }], "Dạ gói mười hai tháng, trừ ví MoMo, chị đồng ý không ạ?", // turn 2
      [{ name: "renew_sim", input: { months: 12, consentConfirmed: true } }], "Dạ em gia hạn xong rồi ạ.",   // turn 3
      [{ name: "end_call", input: { outcome: "resolved" } }],                                              // turn 4: the system asks "còn cần gì thêm" instead
      [{ name: "end_call", input: { outcome: "resolved" } }], "Dạ em chào chị ạ.",                           // turn 5 (+ the farewell round)
    ];
    const s = scriptedLlm({ enrich, callbot: rounds }), rt2 = await runtime(s); void s0; void rt;
    const ev = async (seq: number, utterance: string | null) => turn(rt2, { callId, merchantId: BM, seq, utterance });
    const perTurn: number[] = [];
    for (const [seq, u] of [[0, null], [1, "alo em"], [2, "chị đọc lại đây"], [3, "ừ chị đồng ý"]] as const) {
      const n = s.of("callbot").length, e = await ev(seq, u);
      perTurn.push(s.of("callbot").length - n);
      expect(e.find(x => x.type === "end")!.data).toMatchObject({ seq: seq + 1, ended: false });
    }
    const asked = await ev(4, "cảm ơn em");
    expect(asked.find(x => x.type === "end")!.data).toMatchObject({ seq: 5, ended: false });
    expect(asked.filter(x => x.type === "say").map(x => x.data.text)).toEqual([expect.stringMatching(/^Dạ chị .*còn cần em hỗ trợ gì thêm không ạ\?$/)]);
    const last = await ev(5, "không em");
    expect(last.find(x => x.type === "end")!.data).toMatchObject({ seq: 6, ended: true });
    expect(last.find(x => x.type === "enriched")!.data).toMatchObject({ groupBefore: "B", groupAfter: "B" });
    expect(perTurn).toEqual([1, 3, 3, 2]);
    const call = (await api(rt2).get(`/api/v1/calls/${callId}`).set(H).expect(200)).body;
    expect(call.actions.map((a: { tool: string }) => a.tool)).toEqual(["renew_sim", "verify_caller", "verify_caller", "renew_sim", "renew_sim", "end_call", "end_call"]);
    const out = call.actions.map((a: { result: string }) => a.result);
    expect(out[0]).toMatch(/^caller_not_verified/); expect(JSON.parse(out[1])).toEqual({ verified: false }); expect(JSON.parse(out[2])).toEqual({ verified: true });
    expect(out[3]).toMatch(/^consent_required/); expect(JSON.parse(out[4])).toMatchObject({ renewed: true, months: 12, price: 50000 });
    const after = new Date(before.device.simExpiresAt!); after.setUTCMonth(after.getUTCMonth() + 12);
    expect(rt2.db.repos.profile.get(BM)!.device.simExpiresAt).toBe(after.toISOString());
    expect(rt2.db.raw.prepare("SELECT count(*) AS n FROM audit WHERE entity_id = ? AND action = 'sim_renewed'").get(BM)).toEqual({ n: 1 });
    await vi.waitFor(async () => expect((await api(rt2).get(`/api/v1/calls/${callId}`).set(H).expect(200)).body.judge).toMatchObject({ overall: 5, outcome: "resolved" }));
    expect([s.of("enrich").length, s.of("judge").length, s.of("call_regrouped").length]).toEqual([1, 1, 0]); // Bình Minh B → B: no explanation, no model call
    // the renewal took the SIM signal out of the urgency score: Điều phối explains that change (2 rounds), saved on the call
    await vi.waitFor(async () => expect((await api(rt2).get(`/api/v1/calls/${callId}`).set(H).expect(200)).body.finished.urgency.note).toMatchObject({ by: "agent" }));
    expect(s.of("urgency_changed").map(c => c.tools)).toEqual([["diem_khan"], ["ghi_ly_do"]]);
    expect(rt2.db.raw.prepare("SELECT count(*) AS n FROM audit WHERE action = 'regroup_note'").get()).toEqual({ n: 0 });
    expect(log.seen).toEqual([]);
  });
  it("từ khoá chuyển người chạy trước model: merchant nói có người xin mã OTP → chuyển Rủi ro, không gọi model ở lượt đó", async () => {
    log = errorLog();
    const s = scriptedLlm({ callbot: ["Dạ em là Mai, trợ lý tự động của MoMo, em nghe đây ạ."] }), rt = await runtime(s), callId = uuid();
    await turn(rt, { callId, merchantId: "M-H00002", direction: "inbound", seq: 0, utterance: "alo em ơi" });
    const n = s.calls.length, e = await turn(rt, { callId, merchantId: "M-H00002", direction: "inbound", seq: 1, utterance: "có người gọi xin mã OTP của chị" });
    expect(s.calls.slice(n).filter(c => c.agent === "callbot")).toEqual([]);
    expect(e.find(x => x.type === "handoff")!.data).toMatchObject({ handoff: { to: "RISK" } });
    expect(rt.db.repos.handoffs.forMerchant("M-H00002").filter(h => h.callId === callId).map(h => h.to)).toEqual(["RISK"]);
    expect(log.seen).toEqual([]);
  });
  it("sai 4 số ba lần → khoá xác minh lưu trên merchant, chuyển CS; vòng công cụ dừng ở MAX_TOOL_ROUNDS = 6 rồi chuyển CS", async () => {
    log = errorLog();
    const wrong: Round = [{ name: "verify_caller", input: { idLast4: "0000" } }];
    const s = scriptedLlm({ callbot: ["Dạ em nghe ạ.", wrong, "Dạ chưa khớp ạ.", wrong, "Dạ chưa khớp ạ.", wrong] }), rt = await runtime(s), callId = uuid(), M = "M-H00003";
    for (const [seq, u] of [[0, "alo"], [1, "một hai ba bốn"], [2, "bốn ba hai một"]] as const) await turn(rt, { callId, merchantId: M, direction: "inbound", seq, utterance: u });
    const e = await turn(rt, { callId, merchantId: M, direction: "inbound", seq: 3, utterance: "năm sáu bảy tám" });
    expect(e.find(x => x.type === "handoff")!.data).toMatchObject({ handoff: { to: "CS" } });
    expect((await api(rt).get(`/api/v1/merchants/${M}`).set(H).expect(200)).body.verifyLock).toMatchObject({ fails: 3, until: expect.any(String) });
    const loop: Round[] = Array.from({ length: 8 }, () => [{ name: "get_device_status" }]);
    const s2 = scriptedLlm({ callbot: ["Dạ em nghe ạ.", ...loop] }), rt2 = await runtime(s2), c2 = uuid();
    await turn(rt2, { callId: c2, merchantId: "M-000002", direction: "inbound", seq: 0, utterance: "alo" });
    const n = s2.of("callbot").length, e2 = await turn(rt2, { callId: c2, merchantId: "M-000002", direction: "inbound", seq: 1, utterance: "loa nhà chị không kêu" });
    expect(s2.of("callbot").length - n).toBe(6);
    expect(e2.find(x => x.type === "handoff")!.data).toMatchObject({ handoff: { to: "CS", reason: "Trợ lý AI chưa xử lý xong yêu cầu" } });
    expect(log.seen).toEqual([]);
  });
});

describe("3 · call_regrouped (Điều phối sau cuộc gọi) khi luật đổi nhóm thật", { timeout: 30_000 }, () => {
  const M = "M4B-000005", FAILED = { issue: "soundbox", actionTaken: "Hướng dẫn cắm lại nguồn", selfServiceOutcome: "failed", summary: "Loa không kêu, hướng dẫn chưa xong", sentiment: "neutral", satisfaction1to5: null };
  /** Three answered inbound calls about the same unsolved speaker fault: the rules move B → C (hard rule C3) when the third result is written. */
  const threeCalls = async (rt: Awaited<ReturnType<typeof runtime>>) => {
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const callId = uuid();
      expect((await turn(rt, { callId, merchantId: M, direction: "inbound", seq: 0, utterance: "loa nhà chị vẫn không kêu" })).find(x => x.type === "end")!.data).toMatchObject({ ended: false }); // "còn cần gì thêm"
      const e = await turn(rt, { callId, merchantId: M, direction: "inbound", seq: 1, utterance: "không em" });
      expect(e.find(x => x.type === "end")!.data).toMatchObject({ ended: true });
      ids.push(callId);
      if (i === 2) expect(e.find(x => x.type === "enriched")!.data).toMatchObject({ groupBefore: "B", groupAfter: "C" });
    }
    return ids;
  };
  const script = () => scriptedLlm({ enrich: FAILED, callbot: Array.from({ length: 3 }, () => [[{ name: "end_call", input: { outcome: "unresolved" } }], [{ name: "end_call", input: { outcome: "unresolved" } }], "Dạ em chào chị ạ."] as Round[]).flat() });
  it("Điều phối viết đúng một lời giải thích (2 lượt model), lưu một dòng nhật ký; gọi kết thúc lại không chạy lại", async () => {
    log = errorLog();
    const s = script(), rt = await runtime(s), ids = await threeCalls(rt);
    await vi.waitFor(() => expect(rt.db.raw.prepare("SELECT count(*) AS n FROM audit WHERE action = 'regroup_note'").get()).toEqual({ n: 1 }));
    expect(s.of("call_regrouped").map(c => c.tools)).toEqual([["phan_loai", "dieu_phoi"], ["ghi_ly_do"]]);
    const note = rt.db.raw.prepare("SELECT actor, before, after, reason FROM audit WHERE action = 'regroup_note'").get() as { actor: string; before: string; after: string; reason: string };
    expect(note).toMatchObject({ actor: "AI điều phối", after: expect.stringMatching(/^Cần làm giúp · /), reason: expect.stringMatching(/^Sau cuộc gọi, luật chấm lại merchant: Cần hướng dẫn, nghiêng (tự làm được|cần làm giúp) → Cần làm giúp, độ tin cậy/) });
    expect(rt.db.raw.prepare("SELECT regroup_note AS n FROM calls WHERE id = ?").get(ids[2])).toEqual({ n: note.reason });
    await api(rt).post(`/api/ai/calls/${ids[2]}/end`).set(H).send({}).expect(200); // replay
    await new Promise(r => setTimeout(r, 50));
    expect(s.of("call_regrouped")).toHaveLength(2);
    expect(rt.db.raw.prepare("SELECT count(*) AS n FROM audit WHERE action = 'regroup_note'").get()).toEqual({ n: 1 });
    expect(log.seen).toEqual([]);
  });
  it("làn tự động còn ≤ 10 lượt → câu mẫu (Hệ thống), không gọi model", async () => {
    log = errorLog();
    vi.stubEnv("SCHEDULE_DAILY_CAP", "10");
    const s = script(), rt = await runtime(s);
    await threeCalls(rt);
    await vi.waitFor(() => expect(rt.db.raw.prepare("SELECT count(*) AS n FROM audit WHERE action = 'regroup_note'").get()).toEqual({ n: 1 }));
    expect(rt.db.raw.prepare("SELECT actor, reason FROM audit WHERE action = 'regroup_note'").get()).toMatchObject({ actor: "Hệ thống", reason: expect.stringMatching(/^Sau cuộc gọi, luật chấm lại: Cần hướng dẫn, nghiêng (tự làm được|cần làm giúp) \(.+\) → Cần làm giúp \(/) });
    expect(s.of("call_regrouped")).toEqual([]);
    expect(log.names()).toEqual(["orchestrator_failed"]);
    expect(log.seen[0]!.slice(1, 2).concat(log.seen[0]!.slice(3))).toEqual(["call_regrouped", "auto_reserve"]);
  });
});

describe("4 · incident_created (Điều phối, việc sự cố) → duyệt → gửi theo kế hoạch → care-tick gọi một cuộc sự cố", { timeout: 40_000 }, () => {
  it("kế hoạch theo luật; vòng công cụ soạn nội dung, máy chủ trả lại số bịa và hứa hoàn tiền; người thứ hai duyệt; gửi đủ; tick gọi một cuộc sự cố có DECLINE_PAID", async () => {
    log = errorLog();
    const s = scriptedLlm({ incidentDraft: (attempt, note) => attempt === 0 ? { ...DRAFT, speakerText: "Thanh toán quét mã sẽ ổn định sau 30 phút.", note }
      : attempt === 1 ? { ...DRAFT, inAppBody: "MoMo sẽ hoàn tiền cho mọi giao dịch lỗi.", note } : { ...DRAFT, note } });
    const rt = await runtime(s);
    const users = (await api(rt).get("/api/v1/users").set(H).expect(200)).body.items as { name: string; role: string }[];
    const [creator, pic] = users.filter(u => u.role === "OPS_TEAM" || u.role === "ADMIN").map(u => u.name);
    const incident = { title: "Gián đoạn thanh toán QR tại Hà Nội", description: "Giao dịch quét mã đang chậm", etaText: "" };
    const created = (await api(rt).post("/api/v1/incidents").set(H).set("Idempotency-Key", "it-1").send({ ...incident, severity: "P1", system: "QR_PAYMENT", scope: { provinces: ["Hà Nội"] },
      approvedMessage: "", soundboxText: "", inapp: { title: "", body: "" }, by: creator }).expect(200)).body;
    const plan = (await api(rt).post("/api/v1/incidents/plan").set(H).send({ incidentId: created.id }).expect(200)).body;
    expect({ total: plan.total, byGroup: plan.byGroup, inApp: plan.inApp.length, speaker: plan.speaker.length, offline: plan.speakerOffline, call: { ...plan.call, proposed: plan.call.proposed.length } })
      .toEqual({ total: 15, byGroup: { A: 6, B: 5, C: 4 }, inApp: 15, speaker: 13, offline: 2, call: { proposed: 5, eligible: 8, held: 1, cap: 5, reason: null } }); // Hà Nội + anh Tân (the live phone)
    const draft = (await api(rt).post("/api/ai/incidents/draft").set(H).send({ incident, affectedCount: 1, incidentId: created.id }).expect(200)).body;
    expect(draft).toMatchObject({ ...DRAFT, by: "agent", note: expect.stringMatching(/^Phạm vi có 15 merchant, 15 merchant nhận thông báo trong ứng dụng và 13 loa sẽ đọc\. Luật đề xuất 5 merchant cho AI gọi trên 8 merchant/) });
    expect(draft.plan).toEqual(plan);
    const rounds = s.of("incident_created");
    expect(rounds.map(c => c.tools)).toEqual([["pham_vi_su_co", "ke_hoach_kenh"], ["soan_noi_dung"], ["soan_noi_dung"], ["soan_noi_dung"]]);
    expect(rounds[2]!.results).toEqual([{ tool: "soan_noi_dung", error: true, content: expect.stringMatching(/^Chỉ dùng giờ và số có trong tiêu đề/) }]);
    expect(rounds[3]!.results).toEqual([{ tool: "soan_noi_dung", error: true, content: "Không hứa bồi hoàn, hoàn tiền hay đền bù." }]);
    expect(JSON.stringify(rounds)).not.toMatch(/M4B-|M-0|INC-/); // the model sees numbers, never ids
    const message = { approvedMessage: draft.callScript, soundboxText: draft.speakerText, inapp: { title: draft.inAppTitle, body: draft.inAppBody } };
    const approve = (by: string) => api(rt).post(`/api/v1/incidents/${created.id}/approve`).set(H).send({ action: "approve", expectedVersion: 1, by, message });
    await approve(creator!).expect(409, { error: "self_approval" });
    const done = (await approve(pic!).expect(200)).body;
    expect(done.timeline.at(-1)).toMatchObject({ label: "Gửi theo kế hoạch đã duyệt: thông báo trong ứng dụng 15 · loa đọc 13 · 5 cuộc gọi AI đã xếp" });
    const count = (sql: string) => (rt.db.raw.prepare(sql).get(created.id) as { n: number }).n;
    expect([count("SELECT count(*) AS n FROM touchpoints WHERE incident_id = ? AND channel = 'in_app'"), count("SELECT count(*) AS n FROM touchpoints WHERE incident_id = ? AND channel = 'soundbox'"),
      count("SELECT count(*) AS n FROM schedules WHERE json_extract(purpose, '$.incidentId') = ?"), count("SELECT count(*) AS n FROM handoffs WHERE incident_id = ? AND to_team = 'INCIDENT_P1'")]).toEqual([15, 13, 5, 1]);
    // the cron tick: the seeded Ops callbacks are cancelled through the API so the next due work is an incident call
    const sch = (await api(rt).get("/api/v1/schedules").set(H).expect(200)).body.items as { id: number; status: string; reason: string }[];
    for (const x of sch.filter(x => x.status === "pending" && !x.reason.startsWith("Gọi báo sự cố"))) await api(rt).post(`/api/v1/schedules/${x.id}/cancel`).set(H).send({ by: pic }).expect(200);
    // the live phone's merchant is first in the plan but due 5 s after the approval, so the first tick runs a simulated incident call
    const ran = await rt.tick({ executionId: "exec-incident", scheduledAt: new Date() }) as { ran: { status: string; callId: string; purpose: { trigger: string; incidentId: string } } };
    expect(ran.ran).toMatchObject({ status: "done", purpose: { trigger: "incident", incidentId: created.id } });
    // an incident call does not restart the merchant's care cadence (not proactive) and holds no 30-day cap slot
    expect(rt.db.raw.prepare("SELECT proactive, counts_toward_cap AS cap, incident_id AS inc FROM touchpoints WHERE call_id = ?").get(ran.ran.callId)).toEqual({ proactive: 0, cap: 0, inc: created.id });
    expect(s.simPrompts.length).toBeGreaterThan(0);
    expect(s.simPrompts.every(p => p.includes(DECLINE_PAID))).toBe(true); // the simulated merchant of an incident call never agrees to pay
    // anh Tân's incident call is due exactly 5 s after the approval; his phone's own poll claims it then (phone.integration.test.ts)
    const due = rt.db.raw.prepare("SELECT due_at AS d, created_at AS c FROM schedules WHERE merchant_id = 'M-H00005' AND json_extract(purpose, '$.incidentId') = ?").get(created.id) as { d: string; c: string };
    expect(Date.parse(due.d) - Date.parse(due.c)).toBe(5_000);
    // the Callbot of the incident call is told to speak the approved message, and not that the merchant was already told (on the call list only an answered call counts)
    expect(s.callbotSystems.at(-1)).toContain("tạm nhận tiền theo cách khác"); expect(s.callbotSystems.at(-1)).not.toContain('\\"notified\\":true');
    expect((await api(rt).get(`/api/v1/incidents/${created.id}`).set(H).expect(200)).body.progress.called).toBe(1);
    expect(count("SELECT count(*) AS n FROM schedules WHERE json_extract(purpose, '$.incidentId') = ? AND status = 'pending'")).toBe(4); // one call per tick; anh Tân's (due 5 s later) is still pending
    expect(log.seen).toEqual([]);
  });
});

describe("5 · threshold_proposal (Điều phối, lý do ngưỡng) và dãy hàng chờ 8 → 7 → 5 → 7", { timeout: 30_000 }, () => {
  it("Ops giữ nhãn AI → đề xuất 70% → 65% với lý do do agent viết (máy chủ kiểm) → Admin thật duyệt → cấu hình đổi → hoàn tác", async () => {
    log = errorLog();
    const s = scriptedLlm(), rt = await runtime(s);
    const users = (await api(rt).get("/api/v1/users").set(H).expect(200)).body.items as { name: string; role: string }[];
    const ops = users.find(u => u.role === "OPS_TEAM")!.name, admin = users.find(u => u.role === "ADMIN")!.name;
    const queue = async () => ((await api(rt).get("/api/v1/merchants?review=1").set(H).expect(200)).body.items as unknown[]).length;
    const view = async () => (await api(rt).get("/api/v1/threshold").set(H).expect(200)).body;
    expect(await queue()).toBe(8);
    await api(rt).patch("/api/v1/merchants/M4B-5B1E7C20A4/group").set(H).send({ group: "B", reason: "Đồng ý nhãn AI đề xuất", by: ops, explicit: true }).expect(200); // Bún Riêu Cô Hạnh, 66%
    expect(await queue()).toBe(7);
    await vi.waitFor(async () => expect((await view()).pending?.agentStatus).toBe("done"));
    let v = await view();
    expect(v.pending).toMatchObject({ from: 0.7, to: 0.65, rationaleBy: "agent", rationale: expect.stringMatching(/^Trong 90 ngày gần đây, ở độ tin cậy 65–69% Ops giữ nguyên nhãn AI \d+\/\d+ lượt duyệt/) });
    expect(v.impact).toMatchObject({ now: 7, after: 5 });
    expect(s.of("threshold_proposal").map(c => c.tools)).toEqual([["thong_ke_nhan"], ["de_xuat_nguong"]]);
    expect(s.of("threshold_proposal")[1]!.results[0]!.content).not.toMatch(/M4B-|Bún|ĐINH|Đồng ý/); // numbers only reach the model
    v = (await api(rt).post(`/api/v1/threshold/proposals/${v.pending.id}/approve`).set(H).send({ by: admin }).expect(200)).body;
    expect((await api(rt).get("/api/v1/settings").set(H).expect(200)).body.rules.lowConfidence).toBe(0.65);
    expect(await queue()).toBe(5);
    await api(rt).post(`/api/v1/threshold/proposals/${v.revertableId}/revert`).set(H).send({ by: admin }).expect(200);
    expect(await queue()).toBe(7);
    expect(log.seen).toEqual([]);
  });
});

describe("6 · cổng tín hiệu: tín hiệu hành trình đi đường luật, 0 lần gọi AI", { timeout: 30_000 }, () => {
  it("mỗi loại tín hiệu hành trình qua cổng đúng một lần cho mỗi việc luật làm, không gọi model, không chạy trùng", async () => {
    log = errorLog();
    const s = scriptedLlm(), rt = await runtime(s);
    // one signal of every journey type, through the gateway's rule path (the same dispatchSignal the data service calls), counted
    const { dispatchSignal } = await import("../../data/src/signals.js");
    const ran: string[] = [], before = { ...SIGNAL_COUNTS };
    for (const type of JOURNEY_SIGNALS) dispatchSignal({ type, merchantId: "M-000002" }, { rule: () => ran.push(type), agent: () => { throw new Error("agent path for a journey signal"); } });
    expect(ran).toEqual([...JOURNEY_SIGNALS]);
    expect([SIGNAL_COUNTS.rule - before.rule, SIGNAL_COUNTS.agent - before.agent]).toEqual([JOURNEY_SIGNALS.length, 0]);
    // the real entry points: Hub ticks (in-app sends + background traffic), the A-loop read; no orchestrator job is ever asked
    vi.stubEnv("SIM_TRAFFIC", "on");
    const t0 = { ...SIGNAL_COUNTS }, maxId = (rt.db.raw.prepare("SELECT max(id) AS m FROM touchpoints").get() as { m: number }).m;
    await api(rt).get("/api/v1/schedules").set(H).expect(200);
    rt.db.raw.exec("DELETE FROM schedules"); // no due schedule: the Hub tick goes to background traffic (in-app sends via the rule path, then one call)
    await api(rt).post("/api/ai/schedules/run-due").set(H).send({}).expect(200);
    // nothing double-fired: no new in-app row repeats a trigger (or an incident notice) the merchant already has in this cadence
    const fresh = rt.db.raw.prepare(`SELECT t.merchant_id AS m, t."trigger" AS t FROM touchpoints t WHERE t.id > ? AND t.channel = 'in_app'
      AND EXISTS (SELECT 1 FROM touchpoints o WHERE o.id <> t.id AND o.merchant_id = t.merchant_id AND o.channel = 'in_app' AND o."trigger" = t."trigger"
        AND coalesce(o.incident_id, '') = coalesce(t.incident_id, '') AND o.at >= ?)`).all(maxId, new Date(NOW.getTime() - 30 * 86_400_000).toISOString());
    expect(rt.db.raw.prepare("SELECT count(*) AS n FROM touchpoints WHERE id > ? AND channel = 'in_app'").get(maxId)).not.toEqual({ n: 0 });
    expect(fresh).toEqual([]);
    expect(SIGNAL_COUNTS.rule - t0.rule).toBeGreaterThan(0);
    expect(SIGNAL_COUNTS.agent - t0.agent).toBe(0);
    expect(s.calls.filter(c => !["callbot", "sim", "enrich"].includes(c.agent))).toEqual([]); // the background call is the Callbot's own work; no Điều phối job ran
    expect(log.seen).toEqual([]);
  });
});

describe("7 · lịch care-tick phía máy chủ", { timeout: 30_000 }, () => {
  it("chỉ chạy việc đến hạn (lịch Ops), không chạy lưu lượng nền dù SIM_TRAFFIC bật; lặp executionId thì không làm gì", async () => {
    log = errorLog();
    const s = scriptedLlm(), rt = await runtime(s);
    const due = () => rt.db.raw.prepare("SELECT count(*) AS n FROM schedules WHERE status = 'pending' AND due_at <= ?").get(NOW.toISOString()) as { n: number };
    expect(due().n).toBe(2);
    const once = { executionId: "exec-1", scheduledAt: new Date() };
    expect(await rt.tick(once)).toMatchObject({ ran: { status: "done", purpose: { source: "ops" } } });
    expect(await rt.tick(once)).toEqual({ skipped: "duplicate" });
    expect(due().n).toBe(1);
    expect(await rt.tick({ executionId: "exec-2", scheduledAt: new Date() })).toMatchObject({ ran: { status: "done" } });
    vi.stubEnv("SIM_TRAFFIC", "on");
    const calls = (rt.db.raw.prepare("SELECT count(*) AS n FROM calls").get() as { n: number }).n;
    expect(await rt.tick({ executionId: "exec-3", scheduledAt: new Date() })).toEqual({ ran: null });
    expect((rt.db.raw.prepare("SELECT count(*) AS n FROM calls").get() as { n: number }).n).toBe(calls); // no background call from the cron
    expect(await rt.tick({ executionId: "exec-4", scheduledAt: new Date(Date.now() - 5 * 60_000) })).toEqual({ skipped: "late" });
    expect(s.calls.some(c => c.agent !== "callbot" && c.agent !== "sim" && c.agent !== "enrich" && c.agent !== "judge")).toBe(false);
    expect(log.seen).toEqual([]);
  });
});

