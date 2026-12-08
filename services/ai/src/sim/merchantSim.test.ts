import { describe, it, expect } from "vitest";
import { checkEscalation } from "@mca/shared";
import { backgroundPersona, DECLINE_PAID, inboundIssue, merchantReply } from "./merchantSim.js";
import type { Llm } from "../llm.js";
import { makeMerchant } from "../../../../shared/src/testing.js";

const NOW = new Date("2026-11-27T05:00:00Z"); // 12:00 VN
const kinds = (m: ReturnType<typeof makeMerchant>) => Array.from({ length: 6 }, (_, seed) => inboundIssue(m, NOW, seed).kind);

describe("inboundIssue: lý do merchant gọi lên lấy từ dữ liệu của chính họ", () => {
  it("không có vấn đề nào trong dữ liệu → xoay vòng câu hỏi, hộ kinh doanh chỉ 1/4 (hàng TELESALE không ngập ticket)", () => {
    const facts = Array.from({ length: 8 }, (_, seed) => inboundIssue(makeMerchant(), NOW, seed));
    expect(new Set(facts.map(i => i.kind))).toEqual(new Set(["hkd", "info"]));
    expect(facts.filter(i => i.kind === "hkd")).toHaveLength(1); expect(new Set(facts.map(i => i.goal)).size).toBe(8); // HKD 1 in 8
  });
  it("loa offline → hỏi loa, kèm số ngày", () => {
    const i = inboundIssue(makeMerchant({ device: { soundboxOnline: false, offlineSinceDays: 2, simExpiresInDays: 90, batteryPct: 80 } }), NOW, 0);
    expect(i).toMatchObject({ kind: "soundbox", fact: "Loa không báo tiền 2 ngày nay" });
  });
  it("SIM ≤ 7 ngày → hỏi gia hạn SIM; 8 ngày thì không", () => {
    expect(inboundIssue(makeMerchant({ device: { soundboxOnline: true, offlineSinceDays: 0, simExpiresInDays: 7, batteryPct: 80 } }), NOW, 0).kind).toBe("sim");
    expect(inboundIssue(makeMerchant({ device: { soundboxOnline: true, offlineSinceDays: 0, simExpiresInDays: 8, batteryPct: 80 } }), NOW, 0).kind).toBe("hkd");
  });
  it("giao dịch thành công trong 2 ngày → hỏi tiền về chưa với đúng số tiền mới nhất; cũ hơn hoặc lỗi thì không", () => {
    const m = makeMerchant({ transactions: [
      { at: "2026-11-27T03:00:00Z", amount: 35000, status: "success" },
      { at: "2026-11-27T04:10:00Z", amount: 200000, status: "success" },
      { at: "2026-11-27T04:50:00Z", amount: 90000, status: "failed" },
    ] });
    expect(inboundIssue(m, NOW, 0)).toMatchObject({ kind: "payment", fact: expect.stringContaining("200.000 đồng lúc 11:10 27/11") });
    expect(inboundIssue(makeMerchant({ transactions: [{ at: "2026-11-24T04:00:00Z", amount: 35000, status: "success" }] }), NOW, 0).kind).toBe("hkd");
  });
  it("sự cố đang mở → hỏi sự cố; nhiều vấn đề thì seed xoay vòng giữa đúng các vấn đề đó", () => {
    const m = makeMerchant({ openIncident: { id: "INC-1", title: "Loa chậm báo tiền", approvedMessage: "m", etaText: "17:00" },
      device: { soundboxOnline: false, offlineSinceDays: 0, simExpiresInDays: 90, batteryPct: 80 } });
    expect(inboundIssue(m, NOW, 0)).toMatchObject({ kind: "incident", fact: expect.stringContaining("Loa chậm báo tiền") });
    expect(new Set(kinds(m))).toEqual(new Set(["incident", "soundbox"]));
  });
  it("merchant-sim gọi đến: prompt nói đang gọi lên tổng đài; gọi ra giữ nguyên", async () => {
    const systems: string[] = [];
    const llm: Llm = { async streamTurn() { throw new Error("n/a"); }, async parse() { throw new Error("n/a"); }, async text(p) { systems.push(p.system); return "Alo em ơi"; } };
    const call = { id: "c", startedAt: NOW.toISOString(), trigger: "inbound", transcript: [], actions: [] };
    await merchantReply(llm, { style: "s", facts: [], goal: "g" }, { ...call, direction: "inbound" });
    await merchantReply(llm, { style: "s", facts: [], goal: "g" }, { ...call, direction: "outbound" });
    expect(systems[0]).toMatch(/^Bạn đóng vai chủ cửa hàng Việt Nam đang gọi lên tổng đài MoMo\./);
    expect(systems[1]).toMatch(/^Bạn đóng vai chủ cửa hàng Việt Nam đang nghe điện thoại từ MoMo\./);
    expect(systems[0]).not.toContain("trừ ví"); // declining paid actions is a background-traffic persona fact, not a global rule
  });
  it("nền tự chối việc mất tiền; mọi mẫu lý do gọi lên (cả vòng xoay) không chạm luật chuyển người / ticket RISK", () => {
    expect(backgroundPersona({ style: "s", facts: ["a"], goal: "g" })).toEqual({ style: "s", facts: ["a", DECLINE_PAID], goal: "g" });
    const all = makeMerchant({ openIncident: { id: "INC-1", title: "Loa chậm báo tiền", approvedMessage: "m", etaText: "17:00" },
      device: { soundboxOnline: false, offlineSinceDays: 2, simExpiresInDays: 3, batteryPct: 80 }, transactions: [{ at: "2026-11-27T04:10:00Z", amount: 200000, status: "success" }] });
    const issues = [...Array.from({ length: 8 }, (_, seed) => inboundIssue(makeMerchant(), NOW, seed)), ...Array.from({ length: 4 }, (_, seed) => inboundIssue(all, NOW, seed)),
      inboundIssue(makeMerchant({ device: { soundboxOnline: false, offlineSinceDays: 0, simExpiresInDays: 90, batteryPct: 80 } }), NOW, 0)];
    expect(new Set(issues.map(i => i.kind))).toEqual(new Set(["hkd", "info", "incident", "soundbox", "sim", "payment"]));
    for (const text of [...issues.flatMap(i => [i.fact, i.goal]), DECLINE_PAID, "Chị không muốn mất tiền đâu em, để chị tự làm sau", "Gia hạn có mất tiền không em? Thôi để chị tự làm", "Thôi khỏi, chị không muốn bị trừ tiền đâu"]) expect(checkEscalation({ text, misunderstandCount: 0 }), text).toBeNull();
  });
  it("merchant sim trả 1 câu, bỏ ngoặc kép", async () => {
    const llm: Llm = { async streamTurn() { throw new Error("n/a"); }, async parse() { throw new Error("n/a"); }, async text() { return '"Dạ loa vẫn im em ơi"'; } };
    const call = { id: "c", direction: "outbound" as const, startedAt: NOW.toISOString(), trigger: "t", transcript: [{ role: "agent" as const, text: "Chào chị" }], actions: [] };
    expect(await merchantReply(llm, { style: "s", facts: [], goal: "g" }, call)).toBe("Dạ loa vẫn im em ơi");
  });
  it("merchant sim từ chối câu rỗng", async () => {
    const llm: Llm = { async streamTurn() { throw new Error("n/a"); }, async parse() { throw new Error("n/a"); }, async text() { return '""'; } };
    const call = { id: "c", direction: "outbound" as const, startedAt: NOW.toISOString(), trigger: "t", transcript: [{ role: "agent" as const, text: "Chào chị" }], actions: [] };
    await expect(merchantReply(llm, { style: "s", facts: [], goal: "g" }, call)).rejects.toThrow("empty_utterance");
  });
});
