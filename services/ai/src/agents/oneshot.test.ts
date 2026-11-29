import { describe, it, expect } from "vitest";
import { enrichCall, EnrichSchema, plainInsight } from "./enrich.js";
import { clip, clipWords } from "./clip.js";
import { explainSegment } from "./segmentExplain.js";
import { merchantReply } from "./merchantSim.js";
import { draftIncident, IncidentDraftLimits } from "./incidentDraft.js";
import type { Llm } from "../llm.js";
import { makeMerchant, makeSegment } from "../../../../shared/src/testing.js";

const fake = (parsed: unknown, text = "Dạ loa vẫn im em ơi"): Llm => ({
  async streamTurn() { throw new Error("n/a"); },
  async parse(p) { return p.schema.parse(parsed); },
  async text() { return text; },
});
const call = { id: "c", direction: "outbound" as const, startedAt: "2026-11-27T05:00:00Z", trigger: "t", transcript: [{ role: "agent" as const, text: "Chào chị" }], actions: [] };

describe("one-shot agents", () => {
  const QUALITY = { outcome: "resolved", handling: 4, communication: 5, rating: 4, sentimentStart: "neutral", topic: "speaker_offline", insight: "Loa mất mạng buổi tối, merchant muốn được báo trước khi sửa." };
  const SCORING_NULL = { listener: "unknown", stepsDone: null, stepsTotal: null, helpPhrase: null, issueDescription: null, deviceConfirmation: null, shopClosed: null, quality: QUALITY, answers: null, voiceShift: null };
  it("enrich trả đúng schema", async () => {
    const out = { issue: "soundbox", actionTaken: "reset từ xa", selfResolved: false, selfServiceOutcome: "not_attempted", needsHuman: false, summary: "Loa offline, reset xong", sentiment: "neutral", satisfaction1to5: 4, doNotCallRequested: false };
    expect(await enrichCall(fake({ ...out, ...SCORING_NULL }), makeMerchant(), call)).toEqual({ ...out, listener: "unknown", quality: QUALITY });
  });
  it("P4-A6: enrich trả 4 trường chấm điểm §13; null → bỏ trường", async () => {
    const out = { issue: "soundbox", actionTaken: "hướng dẫn", selfResolved: true, selfServiceOutcome: "succeeded", needsHuman: false, summary: "Loa im, tự cắm lại", sentiment: "positive", satisfaction1to5: 5, doNotCallRequested: false };
    const full = { listener: "family", stepsDone: 2, stepsTotal: 3, helpPhrase: "guided", issueDescription: "symptom", deviceConfirmation: "still_works", shopClosed: { reason: "Về quê", until: "2026-12-10" }, quality: QUALITY };
    expect(await enrichCall(fake({ ...out, ...full, answers: null, voiceShift: null }), makeMerchant(), call)).toEqual({ ...out, ...full });
    const r = await enrichCall(fake({ ...out, ...SCORING_NULL, stepsTotal: 3 }), makeMerchant(), call);
    expect(r).toMatchObject({ listener: "unknown", stepsTotal: 3 });
    for (const k of ["stepsDone", "helpPhrase", "issueDescription", "deviceConfirmation", "shopClosed"]) expect(r, k).not.toHaveProperty(k);
    // qcfix-contract §1: until must be YYYY-MM-DD or null; an empty reason never reaches the data zod (min 1); "agent" never stored
    const odd = await enrichCall(fake({ ...out, ...SCORING_NULL, summary: "Agent đã reset loa.</summary>", shopClosed: { reason: " ", until: "mùng 10" } }), makeMerchant(), call);
    expect(odd).toMatchObject({ summary: "AI đã reset loa.", shopClosed: { reason: "Merchant báo quán tạm nghỉ", until: null } });
  });
  it("voice guideline v2: input của Enrich nêu giọng xuất phát và độ tin cậy (không B+, tạm tính, không nêu 'nhóm', không xác suất)", async () => {
    let user = "";
    const llm: Llm = { ...fake(null), async parse(p) { user = p.user; return p.schema.parse({ issue: "none", actionTaken: "", selfResolved: false, selfServiceOutcome: "not_attempted", needsHuman: false, summary: "x", sentiment: "neutral", satisfaction1to5: null, doNotCallRequested: false, ...SCORING_NULL }); } };
    await enrichCall(llm, makeMerchant({ segment: makeSegment("B", { lean: "A", confidence: { level: "Thấp", pct: 51 } }) }), call);
    expect(user).toContain("Giọng xuất phát: B nghiêng C · độ tin cậy Thấp\n"); expect(user).not.toMatch(/nhóm|B\+|tạm tính|51/);
    await enrichCall(llm, makeMerchant({ segment: makeSegment("C", { rule: "C1" }) }), call);
    expect(user).toContain("Giọng xuất phát: C · độ tin cậy Cao\n");
  });
  it("voice guideline v2 §9: câu trả lời cho tín hiệu đã hỏi (bỏ null) và đổi giọng giữa cuộc gọi vào quality.voiceShift; không đổi thật thì không ghi", async () => {
    const out = { issue: "soundbox", actionTaken: "", selfResolved: false, selfServiceOutcome: "not_attempted", needsHuman: false, summary: "x", sentiment: "neutral", satisfaction1to5: null, doNotCallRequested: false, ...SCORING_NULL };
    const answers = { mapping: "sale", operator: "family", wifiSelf: null, simRenewal: "self_before", moneySelf: [], hkdLink: null };
    const m = makeMerchant({ segment: makeSegment("B", { lean: "C" }) });
    const r = await enrichCall(fake({ ...out, answers, voiceShift: { to: "làm thay", reason: "Merchant nói không biết làm" } }), m, call);
    expect(r.answers).toEqual({ mapping: "sale", operator: "family", simRenewal: "self_before", moneySelf: [] });
    expect(r.quality!.voiceShift).toEqual({ from: "B nghiêng C", to: "làm thay", reason: "Merchant nói không biết làm" });
    const same = await enrichCall(fake({ ...out, answers: { ...answers, mapping: null, operator: null, simRenewal: null, moneySelf: null }, voiceShift: { to: "B nghiêng C", reason: "r" } }), m, call);
    expect(same).not.toHaveProperty("answers"); expect(same.quality).not.toHaveProperty("voiceShift");
    const c = await enrichCall(fake({ ...out, voiceShift: { to: "làm thay", reason: "r" } }), makeMerchant({ segment: makeSegment("C") }), call);
    expect(c.quality).not.toHaveProperty("voiceShift"); // C already means the AI does it
    let system = "";
    await enrichCall({ ...fake(null), async parse(p) { system = p.system; return p.schema.parse(out); } }, m, call);
    expect(system).toMatch(/answers: điều chính merchant nói rõ[^\n]*không suy từ việc AI làm/); expect(system).toMatch(/voiceShift: AI đổi cách hướng dẫn/);
    expect(system).toMatch(/needsHuman = true[^\n]*hết thời gian/);
  });
  it("QC B-07 / D9: luật Enrich cho các trường chấm điểm: đồng ý cho AI làm giúp không phải 'cannot'; không tả lỗi → null; SIM là soundbox; transcript ghi 'AI' không 'Agent'", async () => {
    let system = "", user = "";
    const llm: Llm = { ...fake(null), async parse(p) { system = p.system; user = p.user; return p.schema.parse({ issue: "soundbox", actionTaken: "", selfResolved: false, selfServiceOutcome: "not_attempted", needsHuman: false, summary: "x", sentiment: "neutral", satisfaction1to5: null, doNotCallRequested: false, ...SCORING_NULL }); } };
    await enrichCall(llm, makeMerchant(), call);
    expect(system).toMatch(/cannot CHỈ khi chính merchant nói[^\n]*"ừ em làm giúp chị"\) không phải cannot/);
    expect(system).toMatch(/issueDescription: chỉ khi chính merchant tả một lỗi[^\n]*chỉ gia hạn SIM[^\n]*thì null/);
    expect(system).toMatch(/gia hạn mạng cho loa[^\n]*"soundbox" \(không phải account_hkd\)/);
    expect(user).toContain("AI: Chào chị"); expect(user).not.toMatch(/Agent:/); expect(user).toContain("Ngày gọi: 12:00 27/11 (giờ Việt Nam, năm 2026)");
  });
  it("chất lượng 29/11: Enrich chấm điểm cùng lượt; insight sạch (không 'agent', không thẻ), gian lận → chủ đề fraud; thiếu quality → throw", async () => {
    const out = { issue: "soundbox", actionTaken: "", selfResolved: false, selfServiceOutcome: "not_attempted", needsHuman: false, summary: "Loa im", sentiment: "neutral", satisfaction1to5: null, doNotCallRequested: false, ...SCORING_NULL };
    let system = "";
    const spy: Llm = { ...fake(null), async parse(p) { system = p.system; return p.schema.parse({ ...out, quality: { ...QUALITY, insight: "Agent đã hẹn kỹ thuật " + "x".repeat(300) + "</insight>" } }); } };
    const r = await enrichCall(spy, makeMerchant(), call);
    expect(system).toMatch(/quality: chấm chất lượng[\s\S]*outcome: resolved[\s\S]*in_progress[\s\S]*unresolved[\s\S]*handling 1–5[\s\S]*communication 1–5[\s\S]*insight:/);
    expect(r.quality).toMatchObject({ outcome: "resolved", handling: 4, communication: 5, rating: 4, topic: "speaker_offline" });
    expect(r.quality!.insight.length).toBeLessThanOrEqual(200); expect(r.quality!.insight).not.toMatch(/agent|<\//i);
    expect(plainInsight("Cần hỗ trợ HKD; team FO gửi link trên app, chưa có ticket")).toBe("Cần hỗ trợ hộ kinh doanh; bộ phận nhân viên đến quán gửi đường dẫn trên ứng dụng, chưa có yêu cầu hỗ trợ");
    const risk = { ...call, handedOff: { to: "RISK" as const, reason: "Nghi gian lận" } };
    expect((await enrichCall(fake(out), makeMerchant(), risk)).quality!.topic).toBe("fraud");
    const { quality: _, ...noQuality } = out;
    await expect(enrichCall(fake(noQuality), makeMerchant(), call)).rejects.toThrow();
    await expect(enrichCall(fake({ ...out, quality: { ...QUALITY, rating: 7 } }), makeMerchant(), call)).rejects.toThrow();
  });
  it("QC retest: cuộc gọi gian lận (ticket RISK) không bao giờ ghi vấn đề hộ kinh doanh", async () => {
    const out = { issue: "account_hkd", actionTaken: "", selfResolved: false, selfServiceOutcome: "not_attempted", needsHuman: true, summary: "Nghi gian lận", sentiment: "negative", satisfaction1to5: null, doNotCallRequested: false, ...SCORING_NULL };
    const risk = { ...call, actions: [{ tool: "create_ticket", input: { team: "RISK", category: "fraud", summary: "x" }, result: "{}" }] };
    expect((await enrichCall(fake(out), makeMerchant(), risk)).issue).toBe("complaint");
    expect((await enrichCall(fake(out), makeMerchant(), { ...call, handedOff: { to: "RISK", reason: "Nghi gian lận" } })).issue).toBe("complaint");
    expect((await enrichCall(fake(out), makeMerchant(), call)).issue).toBe("account_hkd");
  });
  it("I2: enrich thiếu selfServiceOutcome → throw (không mặc định not_attempted)", async () => {
    const out = { issue: "soundbox", actionTaken: "hướng dẫn", selfResolved: false, needsHuman: false, summary: "Loa im", sentiment: "negative", satisfaction1to5: null, doNotCallRequested: false, deviceConfirmation: null, shopClosed: null };
    await expect(enrichCall(fake(out), makeMerchant(), call)).rejects.toThrow();
    expect(EnrichSchema.safeParse({ ...out, selfServiceOutcome: "failed", ...SCORING_NULL }).success).toBe(true);
  });
  it("enrich sai schema → throw", async () => {
    await expect(enrichCall(fake({ issue: "x" }), makeMerchant(), call)).rejects.toThrow();
  });
  it("enrich cắt summary quá 300 ký tự thay vì throw", async () => {
    const out = { issue: "none", actionTaken: "", selfResolved: false, selfServiceOutcome: "not_attempted", needsHuman: false, summary: "x".repeat(400), sentiment: "neutral", satisfaction1to5: null, doNotCallRequested: false, ...SCORING_NULL };
    expect((await enrichCall(fake(out), makeMerchant(), call)).summary).toHaveLength(300);
  });
  it("merchant sim trả 1 câu, bỏ ngoặc kép", async () => {
    expect(await merchantReply(fake(null, '"Dạ loa vẫn im em ơi"'), { style: "s", facts: [], goal: "g" }, call)).toBe("Dạ loa vẫn im em ơi");
  });
  it("merchant sim từ chối câu rỗng", async () => {
    await expect(merchantReply(fake(null, '""'), { style: "s", facts: [], goal: "g" }, call)).rejects.toThrow("empty_utterance");
  });
  it("incident draft cắt trường quá dài thay vì throw", async () => {
    const d = await draftIncident(fake({ speakerText: "s".repeat(500), inAppTitle: "t".repeat(60), inAppBody: "b".repeat(300), callScript: "c".repeat(900) }), { title: "t", description: "d", etaText: "e" }, 3);
    expect(IncidentDraftLimits.safeParse(d).success).toBe(true);
  });
  it("clip cắt ở cuối câu, rồi ở khoảng trắng, không cụt từ", () => {
    expect(clip("Câu một. Câu hai dài hơn nhiều nữa.", 20)).toBe("Câu một.");
    expect(clip("Chậm báo tiền giao dịch QR hôm nay", 20)).toBe("Chậm báo tiền giao");
    expect(clip("Ngắn", 20)).toBe("Ngắn");
    const r = clip("abcdefghi. xyz uvw", 9);
    expect(r.length).toBeLessThanOrEqual(9);
    expect(r).toBe("abcdefghi");
  });
  it("clipWords giới hạn 40 từ", () => {
    const w = Array.from({ length: 60 }, (_, i) => `từ${i}`).join(" ");
    expect(clipWords(w, 40, 1000).split(" ")).toHaveLength(40);
  });
  it("explainSegment trả văn bản thuần", async () => {
    const out = await explainSegment(fake(null, "**Lưu ý:** x\n\n- Nhóm A vì tự phục vụ tốt.\n## Dấu hiệu: đổi nhóm khi fail."), makeMerchant());
    expect(out).toBe("Lưu ý: x Nhóm A vì tự phục vụ tốt. Dấu hiệu: đổi nhóm khi fail.");
  });
  it("EnrichSchema chặn satisfaction ngoài 1–5", () => {
    expect(EnrichSchema.safeParse({ issue: "none", actionTaken: "", selfResolved: false, needsHuman: false, summary: "", sentiment: "neutral", satisfaction1to5: 9, doNotCallRequested: false, deviceConfirmation: null, shopClosed: null }).success).toBe(false);
  });
});
