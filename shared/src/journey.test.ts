import { describe, it, expect } from "vitest";
import { planTouch, proactiveCalls30d, nextNurtureAt } from "./journey.js";
import { makeMerchant } from "./testing.js";

const NOON = new Date("2026-11-27T05:00:00Z"); // 12:00 giờ VN
const NIGHT = new Date("2026-11-27T15:00:00Z"); // 22:00 giờ VN
const daysAgo = (d: number, from = NOON) => new Date(from.getTime() - d * 86400000).toISOString();
const sale = (d: number) => ({ at: daysAgo(d), amount: 100000, status: "success" as const });

describe("planTouch", () => {
  it("nghi gian lận → không chạm", () => {
    expect(planTouch(makeMerchant({ flags: { doNotCall: false, holdout: false, suspectedFraud: true } }), NOON).touch).toBeNull();
  });
  it("loa offline mà vẫn có GD → AI gọi (nhóm B)", () => {
    const m = makeMerchant({ device: { soundboxOnline: false, offlineSinceDays: 2, simExpiresInDays: 90, batteryPct: 80 }, transactions: [sale(1), sale(0)], selfServe: { success180: 1, fail180: 1, foVisits180: 0 } });
    const t = planTouch(m, NOON).touch!;
    expect(t.trigger).toBe("soundbox_offline_while_selling"); expect(t.channel).toBe("ai_call");
  });
  it("nhóm A luôn nhận in-app", () => {
    const m = makeMerchant({ device: { soundboxOnline: false, offlineSinceDays: 2, simExpiresInDays: 90, batteryPct: 80 }, transactions: [sale(1)], selfServe: { success180: 3, fail180: 0, foVisits180: 0 } });
    expect(planTouch(m, NOON).touch!.channel).toBe("in_app");
  });
  it("sự cố đang mở ưu tiên, không tính trần", () => {
    const m = makeMerchant({ openIncident: { id: "INC-1", title: "Gián đoạn QR", approvedMessage: "x", etaText: "15:00" } });
    const t = planTouch(m, NOON).touch!;
    expect(t.trigger).toBe("incident"); expect(t.countsTowardCap).toBe(false);
  });
  it("không gọi / holdout: chỉ nhận báo sự cố qua in-app", () => {
    const flags = { doNotCall: true, holdout: false, suspectedFraud: false };
    expect(planTouch(makeMerchant({ flags, transactions: [sale(1)], device: { soundboxOnline: false, offlineSinceDays: 3, simExpiresInDays: 90, batteryPct: 80 } }), NOON).touch).toBeNull();
    const withInc = planTouch(makeMerchant({ flags, openIncident: { id: "I", title: "t", approvedMessage: "m", etaText: "e" } }), NOON).touch!;
    expect(withInc.channel).toBe("in_app");
  });
  it("ngoài khung giờ → không gọi", () => {
    const m = makeMerchant({ device: { soundboxOnline: false, offlineSinceDays: 2, simExpiresInDays: 90, batteryPct: 80 }, transactions: [sale(0)] });
    const d = planTouch(m, NIGHT);
    expect(d.touch).toBeNull(); expect(d.skipped).toBe("outside_call_window");
  });
  it("đủ 2 cuộc gọi chủ động/30 ngày → hạ xuống in-app", () => {
    const call = (d: number) => ({ id: `c${d}`, direction: "outbound" as const, startedAt: daysAgo(d), trigger: "nurturing", transcript: [], actions: [] });
    const m = makeMerchant({ callLog: [call(3), call(10)], device: { soundboxOnline: false, offlineSinceDays: 2, simExpiresInDays: 90, batteryPct: 80 }, transactions: [sale(0)] });
    expect(planTouch(m, NOON).touch!.channel).toBe("in_app");
  });
  it("chưa map sau 2 ngày → map_reminder", () => {
    const m = makeMerchant({ lifecycle: { purchasedAt: daysAgo(3) }, selfServe: { success180: 0, fail180: 0, foVisits180: 0 } });
    expect(planTouch(m, NOON).touch!.trigger).toBe("map_reminder");
  });
  it("sentiment tiêu cực, chạm cuối 8 ngày trước → nurturing", () => {
    const m = makeMerchant({ sentimentHistory: "negative", lastProactiveTouchAt: daysAgo(8) });
    expect(planTouch(m, NOON).touch!.trigger).toBe("nurturing");
  });
  it("sentiment tích cực → nurturing qua in-app (G1)", () => {
    const m = makeMerchant({ sentimentHistory: "positive", lastProactiveTouchAt: daysAgo(61), selfServe: { success180: 1, fail180: 1, foVisits180: 0 } });
    expect(planTouch(m, NOON).touch!.channel).toBe("in_app");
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
  it("doNotCall → skipped do_not_call", () => {
    expect(planTouch(flagged({ doNotCall: true }), NOON).skipped).toBe("do_not_call");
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
  it("gọi được tới 20:59, 21:00 thì ngoài khung", () => {
    const m = makeMerchant({ selfServe: { success180: 1, fail180: 0, foVisits180: 0 } });
    expect(planTouch(m, VN_0800).touch!.channel).toBe("ai_call");
    expect(planTouch(m, VN_2000).touch!.channel).toBe("ai_call");
    const d = planTouch(m, VN_2100);
    expect(d.touch).toBeNull(); expect(d.skipped).toBe("outside_call_window");
  });
  it("in_app lúc 22:00 không bị chặn", () => {
    const m = makeMerchant({ selfServe: { success180: 3, fail180: 0, foVisits180: 0 } });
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
