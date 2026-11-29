import { describe, it, expect, vi } from "vitest";
import { planTouch, proactiveCalls30d, nextNurtureAt, inCallWindow } from "./journey.js";
import { CONFIG } from "./config.js";
import { MASTER_A, MASTER_B, MASTER_C, makeMerchant, makeSegment } from "./testing.js";
import type { MasterData, MasterValues } from "./master.js";
import type { SegmentResult } from "./types.js";

const NOON = new Date("2026-11-27T05:00:00Z"); // 12:00 giờ VN
const NIGHT = new Date("2026-11-27T15:00:00Z"); // 22:00 giờ VN
const daysAgo = (d: number, from = NOON) => new Date(from.getTime() - d * 86400000).toISOString();
const sale = (d: number) => ({ at: daysAgo(d), amount: 100000, status: "success" as const });

describe("planTouch", () => {
  it("nghi gian lận → không chạm", () => {
    expect(planTouch(makeMerchant({ flags: { doNotCall: false, holdout: false, suspectedFraud: true } }), NOON).touch).toBeNull();
  });
  it("loa offline mà vẫn có GD → AI gọi (nhóm B)", () => {
    const m = makeMerchant({ device: { soundboxOnline: false, offlineSinceDays: 2, simExpiresInDays: 90, batteryPct: 80 }, transactions: [sale(1), sale(0)], master: MASTER_B });
    const t = planTouch(m, NOON).touch!;
    expect(t.trigger).toBe("soundbox_offline_while_selling"); expect(t.channel).toBe("ai_call");
  });
  it("nhóm A luôn nhận in-app", () => {
    const m = makeMerchant({ device: { soundboxOnline: false, offlineSinceDays: 2, simExpiresInDays: 90, batteryPct: 80 }, transactions: [sale(1)], master: MASTER_A });
    expect(planTouch(m, NOON).touch!.channel).toBe("in_app");
  });
  it("sự cố đang mở ưu tiên, không tính trần", () => {
    const m = makeMerchant({ openIncident: { id: "INC-1", title: "Gián đoạn QR", approvedMessage: "x", etaText: "15:00" } });
    const t = planTouch(m, NOON).touch!;
    expect(t.trigger).toBe("incident"); expect(t.countsTowardCap).toBe(false);
  });
  it("không gọi: vẫn chạm nhưng chỉ qua in-app; sự cố cũng in-app", () => {
    const flags = { doNotCall: true, holdout: false, suspectedFraud: false };
    expect(planTouch(makeMerchant({ flags, transactions: [sale(1)], device: { soundboxOnline: false, offlineSinceDays: 3, simExpiresInDays: 90, batteryPct: 80 } }), NOON).touch)
      .toMatchObject({ trigger: "soundbox_offline_while_selling", channel: "in_app", countsTowardCap: false });
    const withInc = planTouch(makeMerchant({ flags, openIncident: { id: "I", title: "t", approvedMessage: "m", etaText: "e" } }), NOON).touch!;
    expect(withInc.channel).toBe("in_app");
  });
  it("ngoài khung giờ → không gọi", () => {
    const m = makeMerchant({ device: { soundboxOnline: false, offlineSinceDays: 2, simExpiresInDays: 90, batteryPct: 80 }, transactions: [sale(0)] });
    const d = planTouch(m, NIGHT);
    expect(d.touch).toBeNull(); expect(d.skipped).toBe("outside_call_window");
    vi.stubEnv("CALL_WINDOW", "off"); // demo switch: same merchant is called at 22:00
    try { expect(planTouch(m, NIGHT).touch!.channel).toBe("ai_call"); } finally { vi.unstubAllEnvs(); }
  });
  it("đủ 2 cuộc gọi chủ động/30 ngày → hạ xuống in-app", () => {
    const call = (d: number) => ({ id: `c${d}`, direction: "outbound" as const, startedAt: daysAgo(d), trigger: "nurturing", transcript: [], actions: [] });
    const m = makeMerchant({ callLog: [call(3), call(10)], device: { soundboxOnline: false, offlineSinceDays: 2, simExpiresInDays: 90, batteryPct: 80 }, transactions: [sale(0)] });
    expect(planTouch(m, NOON).touch!.channel).toBe("in_app");
  });
  it("chưa map sau 2 ngày → map_reminder", () => {
    const m = makeMerchant({ lifecycle: { purchasedAt: daysAgo(3) } });
    expect(planTouch(m, NOON).touch!.trigger).toBe("map_reminder");
  });
  it("đăng ký chưa có loa (REGISTERED): cùng nhịp welcome/map_reminder, lời là chào mừng + đặt loa", () => {
    expect(planTouch(makeMerchant({ lifecycle: { purchasedAt: daysAgo(0) } }), NOON).touch).toMatchObject({ trigger: "welcome", reason: "Mới đăng ký, chưa có loa" });
    expect(planTouch(makeMerchant({ lifecycle: { purchasedAt: daysAgo(3) } }), NOON).touch).toMatchObject({ trigger: "map_reminder", reason: "Chưa có loa sau 2 ngày đăng ký" });
    expect(planTouch(makeMerchant({ lifecycle: { purchasedAt: daysAgo(0), deliveredAt: daysAgo(0) } }), NOON).touch).toMatchObject({ trigger: "welcome", reason: "Vừa nhận loa" });
  });
  it("sentiment tiêu cực, chạm cuối 8 ngày trước → nurturing", () => {
    const m = makeMerchant({ sentimentHistory: "negative", lastProactiveTouchAt: daysAgo(8) });
    expect(planTouch(m, NOON).touch!.trigger).toBe("nurturing");
  });
  it("sentiment tích cực → nurturing qua in-app (G1)", () => {
    const m = makeMerchant({ sentimentHistory: "positive", lastProactiveTouchAt: daysAgo(61), master: MASTER_B });
    expect(planTouch(m, NOON).touch!.channel).toBe("in_app");
  });
  it("peer review 2.4: merchant đã rời bỏ → gọi giữ chân (win_back), không phải hỏi thăm; cùng chu kỳ", () => {
    const churned = (d: number) => makeMerchant({ sentimentHistory: "neutral", lastProactiveTouchAt: daysAgo(d), master: MASTER_B,
      lifecycle: { purchasedAt: daysAgo(200), deliveredAt: daysAgo(199), mappedAt: daysAgo(199), firstTxnAt: daysAgo(198), churnedAt: daysAgo(40) } });
    expect(planTouch(churned(31), NOON).touch).toMatchObject({ trigger: "win_back", reason: "Giữ chân merchant đã ngừng dùng loa" });
    expect(planTouch(churned(29), NOON).touch).toBeNull();
  });
  it("sentiment trung tính: 31 ngày → nurturing, 29 ngày → không", () => {
    expect(planTouch(makeMerchant({ sentimentHistory: "neutral", lastProactiveTouchAt: daysAgo(31) }), NOON).touch!.trigger).toBe("nurturing");
    expect(planTouch(makeMerchant({ sentimentHistory: "neutral", lastProactiveTouchAt: daysAgo(29) }), NOON).touch).toBeNull();
  });
  it("trong chu kỳ (tiêu cực, chạm 3 ngày trước) → không nurturing", () => {
    expect(planTouch(makeMerchant({ sentimentHistory: "negative", lastProactiveTouchAt: daysAgo(3) }), NOON).touch).toBeNull();
  });
  it("sau sự cố 24–72h → recovery", () => {
    const m = makeMerchant({ lastIncidentClosedAt: daysAgo(1.5) });
    expect(planTouch(m, NOON).touch!.trigger).toBe("recovery");
  });
  it("không có gì → null", () => {
    expect(planTouch(makeMerchant({ lastProactiveTouchAt: daysAgo(5) }), NOON).touch).toBeNull();
  });
});

describe("guardrails (FR-14)", () => {
  const off = { soundboxOnline: false, offlineSinceDays: 2, simExpiresInDays: 90, batteryPct: 80 };
  const flagged = (f: Partial<{ doNotCall: boolean; holdout: boolean; suspectedFraud: boolean }>) =>
    makeMerchant({ flags: { doNotCall: false, holdout: false, suspectedFraud: false, ...f } });
  const call = (trigger: string, d: number) => ({ id: `${trigger}${d}`, direction: "outbound" as const, startedAt: daysAgo(d), trigger, transcript: [], actions: [] });
  const VN_0800 = new Date("2026-11-27T01:00:00Z");
  const VN_2000 = new Date("2026-11-27T13:00:00Z");
  const VN_2100 = new Date("2026-11-27T14:00:00Z");

  it("suspected_fraud → skipped suspected_fraud", () => {
    expect(planTouch(flagged({ suspectedFraud: true }), NOON).skipped).toBe("suspected_fraud");
  });
  it("doNotCall → in_app, không gọi, không tính trần (docx guardrail)", () => {
    const d = planTouch(flagged({ doNotCall: true }), NOON);
    expect(d.skipped).toBeUndefined(); expect(d.touch).toMatchObject({ trigger: "nurturing", channel: "in_app", countsTowardCap: false });
  });
  it("holdout → skipped holdout", () => {
    expect(planTouch(flagged({ holdout: true }), NOON).skipped).toBe("holdout");
  });
  it("incident + doNotCall vẫn có touch in_app", () => {
    const t = planTouch(makeMerchant({ flags: { doNotCall: true, holdout: false, suspectedFraud: false }, openIncident: { id: "I", title: "t", approvedMessage: "m", etaText: "e" } }), NOON).touch!;
    expect(t.trigger).toBe("incident"); expect(t.channel).toBe("in_app");
  });
  it("proactiveCalls30d bỏ qua incident/recovery và cuộc quá 30 ngày", () => {
    const m = makeMerchant({ callLog: [call("incident", 3), call("recovery", 5), call("nurturing", 10), call("nurturing", 40)] });
    expect(proactiveCalls30d(m, NOON)).toBe(1);
  });
  it("gọi thiết bị được tới 20:59, 21:00 thì ngoài khung", () => {
    const m = makeMerchant({ master: MASTER_B, device: { soundboxOnline: true, offlineSinceDays: 0, simExpiresInDays: 90, batteryPct: 10 } });
    expect(planTouch(m, VN_0800).touch).toMatchObject({ trigger: "battery_low", channel: "ai_call" });
    expect(planTouch(m, VN_2000).touch!.channel).toBe("ai_call");
    const d = planTouch(m, VN_2100);
    expect(d.touch).toBeNull(); expect(d.skipped).toBe("outside_call_window");
  });
  it("quyết định 5: hỏi thăm, gợi ý tính năng chỉ 08–17; sự cố vẫn gọi sau 17:00; giờ lấy từ cấu hình", () => {
    const m = makeMerchant({ master: MASTER_B }), at = (h: string) => new Date(`2026-11-27T${h}:00+07:00`);
    expect(planTouch(m, at("16:59")).touch).toMatchObject({ trigger: "nurturing", channel: "ai_call" });
    expect(planTouch(m, at("17:00"))).toEqual({ touch: null, skipped: "outside_call_window" });
    const inc = makeMerchant({ master: MASTER_B, openIncident: { id: "I", title: "t", approvedMessage: "m", etaText: "e" } });
    expect(planTouch(inc, at("20:00")).touch).toMatchObject({ trigger: "incident", channel: "ai_call" });
    const later = { ...CONFIG, callWindow: { ...CONFIG.callWindow, careEndHour: 18 } };
    expect(planTouch(m, at("17:30"), later).touch!.channel).toBe("ai_call");
    expect(CONFIG.callWindow).toEqual({ startHour: 8, endHour: 21, careEndHour: 17 });
    expect(["nurturing", "txn_drop", "first_txn_followup", "win_back"].map(t => inCallWindow(at("18:00"), CONFIG, t))).toEqual([false, false, false, false]);
    expect(["incident", "recovery", "soundbox_offline_while_selling", "sim_expiring", "battery_low", "map_reminder"].map(t => inCallWindow(at("18:00"), CONFIG, t))).toEqual(Array(6).fill(true));
  });
  it("in_app lúc 22:00 không bị chặn", () => {
    const m = makeMerchant({ master: MASTER_A });
    const d = planTouch(m, NIGHT);
    expect(d.skipped).toBeUndefined(); expect(d.touch!.channel).toBe("in_app");
  });
  it("sự cố lúc 22:00 vẫn có touch in_app (R12)", () => {
    const t = planTouch(makeMerchant({ openIncident: { id: "I", title: "t", approvedMessage: "m", etaText: "e" } }), NIGHT).touch!;
    expect(t.trigger).toBe("incident"); expect(t.channel).toBe("in_app"); expect(t.countsTowardCap).toBe(false);
  });
  it("sim_expiring kích hoạt khi SIM hết hạn trong 7 ngày", () => {
    const m = makeMerchant({ device: { soundboxOnline: true, offlineSinceDays: 0, simExpiresInDays: 5, batteryPct: 80 } });
    expect(planTouch(m, NOON).touch!.trigger).toBe("sim_expiring");
  });
  it("giảm 40% → txn_drop; giảm 30% thì không", () => {
    // 10 GD/30 ngày → kỳ vọng 2.33/7 ngày; ngưỡng 40% = 1.4 → 1 GD là drop, 2 thì không
    const old = [8, 9, 10, 11, 12, 13, 14, 15].map(sale);
    expect(planTouch(makeMerchant({ transactions: [...old, sale(1)] }), NOON).touch!.trigger).toBe("txn_drop");
    expect(planTouch(makeMerchant({ transactions: [...old, sale(1), sale(2)], lastProactiveTouchAt: daysAgo(5) }), NOON).touch).toBeNull();
  });
  it("pin ≤20% → battery_low", () => {
    const m = makeMerchant({ device: { soundboxOnline: true, offlineSinceDays: 0, simExpiresInDays: 90, batteryPct: 20 } });
    expect(planTouch(m, NOON).touch!.trigger).toBe("battery_low");
    expect(planTouch(makeMerchant({ lastProactiveTouchAt: daysAgo(5), device: { ...m.device, batteryPct: 21 } }), NOON).touch).toBeNull();
  });
  it("tiêu cực: lần đầu sau 7 ngày, đã gọi lại sau tiêu cực → 14 ngày", () => {
    const neg = { sentimentHistory: "negative" as const, lastNegativeAt: daysAgo(9) };
    expect(planTouch(makeMerchant({ ...neg, lastProactiveTouchAt: daysAgo(9) }), NOON).touch!.trigger).toBe("nurturing");
    const retried = { ...neg, lastProactiveTouchAt: daysAgo(8) };
    expect(planTouch(makeMerchant(retried), NOON).touch).toBeNull();
    expect(planTouch(makeMerchant({ ...neg, lastProactiveTouchAt: daysAgo(15) }), NOON).touch!.trigger).toBe("nurturing");
    expect(nextNurtureAt(makeMerchant(retried)).toISOString()).toBe(new Date(NOON.getTime() + 6 * 86400000).toISOString());
  });
  it("txn_drop kích hoạt khi 7 ngày gần nhất giảm hơn một nửa", () => {
    const m = makeMerchant({ transactions: [10, 11, 12, 13, 14, 15, 16, 17].map(sale) });
    expect(planTouch(m, NOON).touch!.trigger).toBe("txn_drop");
  });
});

describe("nextNurtureAt", () => {
  it("lastProactiveTouchAt + cadence theo sentiment", () => {
    const m = makeMerchant({ lastProactiveTouchAt: NOON.toISOString(), sentimentHistory: "neutral" });
    expect(nextNurtureAt(m).toISOString()).toBe("2026-12-27T05:00:00.000Z");
  });
});

describe("D6: luật chăm sóc theo tài liệu team", () => {
  const off = { soundboxOnline: false, offlineSinceDays: 2, simExpiresInDays: 90, batteryPct: 80 };
  const seg = (lean: "A" | "C" = "C"): SegmentResult => makeSegment("B", { lean });
  const unmapped = { lifecycle: { purchasedAt: daysAgo(3), deliveredAt: daysAgo(3) } }; // → map_reminder
  const vn = (hhmm: string) => new Date(`2026-11-27T${hhmm}:00+07:00`);
  const master = (data: MasterValues, profile: MasterValues = {}): { master: MasterData } => ({ master: { source: "Minh họa", profile, stores: [{ code: "CH-1", data }] } });

  it("SC15/HB8: DNC → in-app, không tính trần; holdout → không chạm; DNC + sự cố → in-app", () => {
    const flags = (f: object) => ({ flags: { doNotCall: false, holdout: false, suspectedFraud: false, ...f } });
    expect(planTouch(makeMerchant({ ...unmapped, ...flags({ doNotCall: true }), segment: seg() }), NOON))
      .toEqual({ touch: { trigger: "map_reminder", reason: "Chưa map loa sau 2 ngày", channel: "in_app", countsTowardCap: false } });
    expect(planTouch(makeMerchant({ ...unmapped, ...flags({ holdout: true }) }), NOON)).toEqual({ touch: null, skipped: "holdout" });
    expect(planTouch(makeMerchant({ ...unmapped, ...flags({ doNotCall: true, holdout: true }) }), NOON)).toEqual({ touch: null, skipped: "holdout" });
    expect(planTouch(makeMerchant({ ...flags({ doNotCall: true }), openIncident: { id: "I", title: "t", approvedMessage: "m", etaText: "e" } }), NOON).touch)
      .toMatchObject({ trigger: "incident", channel: "in_app" });
  });
  it("voice guideline v2 §1: A nhận thông báo in-app trước; B (nghiêng A hay C) vẫn được AI gọi — nghiêng chỉ chọn nhịp; bỏ luật cũ 'B+ thử in-app trước'", () => {
    const m = (segment: SegmentResult) => makeMerchant({ device: off, transactions: [sale(1)], segment });
    expect(planTouch(m(makeSegment("A")), NOON).touch).toMatchObject({ trigger: "soundbox_offline_while_selling", channel: "in_app", countsTowardCap: false });
    expect(planTouch(m(seg("A")), NOON).touch).toMatchObject({ trigger: "soundbox_offline_while_selling", channel: "ai_call", countsTowardCap: true });
    expect(planTouch(m(seg("C")), NOON).touch!.channel).toBe("ai_call");
    const inc = { openIncident: { id: "I", title: "t", approvedMessage: "m", etaText: "e" } };
    expect([planTouch(makeMerchant({ ...inc, segment: makeSegment("A") }), NOON).touch!.channel, planTouch(makeMerchant({ ...inc, segment: seg("A") }), NOON).touch!.channel]).toEqual(["in_app", "ai_call"]);
  });
  it("ngoại lệ giữ từ luồng form: tự đăng ký qua form, ít dữ liệu (B nghiêng A, độ tin cậy Thấp) → thông báo onboarding trước; việc khác thì gọi", () => {
    const form: MasterData = { source: "Đăng ký từ form", profile: {}, stores: [{ code: "CH-F", data: { purchaseChannel: "Tự mua in-app" } }] }; // B 53%, lean A, Thấp
    expect(planTouch(makeMerchant({ ...unmapped, master: form }), NOON).touch).toMatchObject({ trigger: "map_reminder", channel: "in_app" });
    expect(planTouch(makeMerchant({ device: off, transactions: [sale(1)], master: form }), NOON).touch!.channel).toBe("ai_call");
    expect(planTouch(makeMerchant({ ...unmapped, master: { ...form, source: "Minh họa" } }), NOON).touch!.channel).toBe("ai_call"); // not a form sign-up
    expect(planTouch(makeMerchant({ ...unmapped, master: form, segment: seg("A") }), NOON).touch!.channel).toBe("ai_call"); // confidence Cao: plain B
  });
  it("Tiến 29/11: nhóm C không được AI gọi chủ động → việc cho CS (Telesale), ngoài trần và khung giờ gọi; báo sự cố vẫn gọi; A, B giữ nguyên", () => {
    const c = (o: object = {}) => makeMerchant({ device: off, transactions: [sale(1)], segment: makeSegment("C"), ...o });
    expect(planTouch(c(), NOON)).toEqual({ touch: { trigger: "soundbox_offline_while_selling", reason: "Loa offline 2 ngày nhưng vẫn có giao dịch", channel: "telesale", countsTowardCap: false } });
    expect(planTouch(c({ proactiveCalls30d: 99 }), new Date("2026-11-27T15:30:00Z")).touch!.channel).toBe("telesale"); // 22:30 VN, cap reached: a CS task is not an AI call
    expect(planTouch(makeMerchant({ master: MASTER_C, ...unmapped }), NOON).touch!.channel).toBe("telesale"); // the real model's C (hard rules)
    expect(planTouch(c({ openIncident: { id: "I", title: "t", approvedMessage: "m", etaText: "e" } }), NOON).touch).toMatchObject({ trigger: "incident", channel: "ai_call" });
    expect(planTouch(c({ flags: { doNotCall: true, holdout: false, suspectedFraud: false } }), NOON).touch!.channel).toBe("in_app"); // DNC: no proactive contact at all
    expect(planTouch(makeMerchant({ ...unmapped, segment: makeSegment("C") }), NOON).touch).toMatchObject({ trigger: "map_reminder", channel: "telesale" });
    expect(planTouch(makeMerchant({ ...unmapped, segment: seg("C") }), NOON).touch!.channel).toBe("ai_call");
    expect(planTouch(makeMerchant({ ...unmapped, segment: makeSegment("A") }), NOON).touch!.channel).toBe("in_app");
  });
  it("MF2: GD đầu 7–13 ngày trước, chưa chạm từ đó → first_txn_followup", () => {
    const m = (first: number, lastTouch?: number) => makeMerchant({ segment: seg(), lifecycle: { purchasedAt: daysAgo(first + 2), mappedAt: daysAgo(first + 1), firstTxnAt: daysAgo(first) },
      ...(lastTouch === undefined ? {} : { lastProactiveTouchAt: daysAgo(lastTouch) }) });
    expect(planTouch(m(8), NOON).touch).toMatchObject({ trigger: "first_txn_followup", reason: "Hỏi thăm sau giao dịch đầu tiên", channel: "ai_call" });
    expect(planTouch(m(8, 9), NOON).touch!.trigger).toBe("first_txn_followup"); // the welcome touch came before the first txn
    expect(planTouch(m(8, 2), NOON).touch).toBeNull();
    expect(planTouch(m(6), NOON).touch!.trigger).toBe("nurturing");
    expect(planTouch(m(15), NOON).touch!.trigger).toBe("nurturing");
  });
  it("MF4: hỏi thăm định kỳ tạm dừng 14 ngày sau cuộc gọi sau sự cố", () => {
    expect(planTouch(makeMerchant({ lastRecoveryAt: daysAgo(5) }), NOON).touch).toBeNull();
    expect(planTouch(makeMerchant({ lastRecoveryAt: daysAgo(15) }), NOON).touch!.trigger).toBe("nurturing");
  });
  it("CG44: chạm không khẩn chỉ gọi trong khung bắt máy, tránh giờ cao điểm; chạm khẩn vẫn gọi", () => {
    const win = makeMerchant({ segment: seg(), ...master({ bestCallTime: "14:00–16:00" }) });
    expect(planTouch(win, vn("12:00"))).toEqual({ touch: null, skipped: "outside_merchant_window" });
    expect(planTouch(win, vn("15:00")).touch).toMatchObject({ trigger: "nurturing", channel: "ai_call" });
    expect(planTouch(win, vn("16:00")).skipped).toBe("outside_merchant_window");
    const peak = master({ peakHours: "07:00–09:00, 11:00–13:00" });
    expect(planTouch(makeMerchant({ ...unmapped, segment: seg(), ...peak }), vn("11:30"))).toEqual({ touch: null, skipped: "peak_hours" });
    expect(planTouch(makeMerchant({ ...unmapped, segment: seg(), ...peak }), vn("13:00")).touch!.channel).toBe("ai_call");
    expect(planTouch(makeMerchant({ device: off, transactions: [sale(0)], segment: seg(), ...peak }), vn("12:00")).touch)
      .toMatchObject({ trigger: "soundbox_offline_while_selling", channel: "ai_call" });
    expect(planTouch(makeMerchant({ segment: seg(), ...master({}, { bestCallTime: "14:00-16:00" }) }), vn("12:00")).skipped).toBe("outside_merchant_window"); // profile fallback, hyphen
    expect(planTouch(makeMerchant({ segment: seg(), ...master({ bestCallTime: "buổi chiều" }) }), vn("12:00")).touch!.channel).toBe("ai_call"); // unparseable → no limit
    expect(planTouch(makeMerchant({ segment: seg(), ...master({ peakHours: "20:00–09:00" }) }), vn("08:30")).skipped).toBe("peak_hours"); // across midnight
    expect(planTouch(makeMerchant({ segment: { ...seg(), group: "A" }, ...master({ bestCallTime: "14:00–16:00" }) }), vn("12:00")).touch!.channel).toBe("in_app"); // in-app never waits
    vi.stubEnv("CALL_WINDOW", "off"); // demo switch lifts every hour limit
    try { expect(planTouch(win, vn("12:00")).touch!.channel).toBe("ai_call"); } finally { vi.unstubAllEnvs(); }
  });
});

describe("QC 28/11: merchant confirmation + shop closed", () => {
  const offSelling = { device: { soundboxOnline: false, offlineSinceDays: 2, simExpiresInDays: 90, batteryPct: 80 }, transactions: [sale(1), sale(0)], master: MASTER_B };
  const claim = (d: number, mismatch = true) => ({ deviceConfirmation: { value: "still_works" as const, at: daysAgo(d), source: "s", mismatch } });
  it("mismatch pauses the offline trigger 7 days, then it comes back; no mismatch → no pause", () => {
    expect(planTouch(makeMerchant({ ...offSelling, ...claim(6.9) }), NOON).touch?.trigger).not.toBe("soundbox_offline_while_selling");
    expect(planTouch(makeMerchant({ ...offSelling, ...claim(7) }), NOON).touch?.trigger).toBe("soundbox_offline_while_selling");
    expect(planTouch(makeMerchant({ ...offSelling, ...claim(1, false) }), NOON).touch?.trigger).toBe("soundbox_offline_while_selling");
  });
  it("shop closed → no touch until the reopen instant, except an incident notice", () => {
    const closed = (until: string) => ({ shopClosed: { reason: "Về quê", until } });
    expect(planTouch(makeMerchant({ ...offSelling, ...closed(daysAgo(-1)) }), NOON)).toEqual({ touch: null, skipped: "shop_closed" });
    expect(planTouch(makeMerchant({ ...offSelling, ...closed(daysAgo(0)) }), NOON).touch?.trigger).toBe("soundbox_offline_while_selling");
    expect(planTouch(makeMerchant({ ...offSelling, ...closed(daysAgo(-1)), openIncident: { id: "I", title: "t", approvedMessage: "m", etaText: "" } }), NOON).touch?.trigger).toBe("incident");
  });
});

describe("QC D1/D2: once per incident, once per recovery", () => {
  const inc = (notified?: boolean) => ({ openIncident: { id: "I1", title: "Chậm báo số dư", approvedMessage: "m", etaText: "", ...(notified ? { notified } : {}) }, master: MASTER_B });
  it("D1: an incident is raised once; after the notice normal care resumes and that incident never comes back", () => {
    expect(planTouch(makeMerchant(inc()), NOON).touch?.trigger).toBe("incident");
    expect(planTouch(makeMerchant({ ...inc(true), lastProactiveTouchAt: daysAgo(1) }), NOON)).toEqual({ touch: null, skipped: "incident_notified" }); // nothing else due
    const sim = { device: { soundboxOnline: true, offlineSinceDays: 0, simExpiresInDays: 3, batteryPct: 80 } };
    expect(planTouch(makeMerchant({ ...inc(true), ...sim }), NOON).touch?.trigger).toBe("sim_expiring");
  });
  it("D2: one follow-up per resolved incident, then the 14-day nurture pause", () => {
    const closed = { lastIncidentClosedAt: daysAgo(30 / 24), master: MASTER_B, lastProactiveTouchAt: daysAgo(60) };
    expect(planTouch(makeMerchant(closed), NOON).touch?.trigger).toBe("recovery");
    expect(planTouch(makeMerchant({ ...closed, lastRecoveryAt: daysAgo(40 / 24) }), NOON).touch?.trigger).toBe("recovery"); // a recovery from an older incident
    expect(planTouch(makeMerchant({ ...closed, lastRecoveryAt: daysAgo(1 / 24) }), NOON).touch).toBeNull();
  });
});
