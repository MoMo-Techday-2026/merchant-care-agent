import { describe, it, expect } from "vitest";
import { applyEnrich } from "./applyEnrich.js";
import { makeMerchant } from "./testing.js";
import type { CallRecord, EnrichResult } from "./types.js";

const call: CallRecord = { id: "c1", direction: "outbound", startedAt: "2026-11-27T05:00:00Z", trigger: "soundbox_offline_while_selling", transcript: [], actions: [] };
const e = (o: Partial<EnrichResult>): EnrichResult => ({ issue: "soundbox", actionTaken: "reset", selfResolved: false, needsHuman: false, summary: "s", sentiment: "neutral", satisfaction1to5: 4, doNotCallRequested: false, ...o });

describe("applyEnrich", () => {
  it("thất bại lần 2 → B chuyển sang C", () => {
    const m = makeMerchant({ selfServe: { success180: 1, fail180: 1, foVisits180: 0 } });
    const after = applyEnrich(m, call, e({ selfServiceOutcome: "failed" }));
    expect(after.selfServe.fail180).toBe(2); expect(after.segment!.group).toBe("C");
    expect(m.selfServe.fail180).toBe(1); // không sửa object gốc
  });
  it("hai lần agent reset thành công không phải hai lần merchant tự xử lý thất bại", () => {
    let m = makeMerchant({ selfServe: { success180: 0, fail180: 0, foVisits180: 0 } });
    for (let i = 0; i < 2; i++) m = applyEnrich(m, call, e({ selfServiceOutcome: "not_attempted", selfResolved: false }));
    expect(m.selfServe.fail180).toBe(0);
    expect(m.segment!.group).toBe("B");
  });
  it("B (1 thành công 1 thất bại) tự xử lý được → A", () => {
    const after = applyEnrich(makeMerchant({ selfServe: { success180: 1, fail180: 1, foVisits180: 0 } }), call, e({ selfResolved: true }));
    expect(after.segment!.group).toBe("A");
  });
  it("B (mở app 5 ngày, 1 thành công) tự xử lý thêm → A", () => {
    const after = applyEnrich(makeMerchant({ appOpenDays30: 5, selfServe: { success180: 1, fail180: 0, foVisits180: 0 } }), call, e({ selfResolved: true }));
    expect(after.segment!.group).toBe("A");
  });
  it("tự xử lý được → cộng success", () => {
    const after = applyEnrich(makeMerchant({ selfServe: { success180: 1, fail180: 0, foVisits180: 0 } }), call, e({ selfResolved: true }));
    expect(after.selfServe.success180).toBe(2); expect(after.segment!.group).toBe("A");
  });
  it("issue none → không đổi bộ đếm", () => {
    const m = makeMerchant({ selfServe: { success180: 1, fail180: 0, foVisits180: 0 } });
    expect(applyEnrich(m, call, e({ issue: "none", selfResolved: false })).selfServe).toEqual(m.selfServe);
  });
  it("đừng gọi → doNotCall, sentiment cập nhật, call lưu vào log, cập nhật lần chạm", () => {
    const after = applyEnrich(makeMerchant(), call, e({ doNotCallRequested: true, sentiment: "negative" }));
    expect(after.flags.doNotCall).toBe(true); expect(after.sentimentHistory).toBe("negative");
    expect(after.callLog.at(-1)!.enrich).toBeDefined(); expect(after.lastProactiveTouchAt).toBe(call.startedAt);
  });
  it("CR-B#1: hỏi tiền 2 lần không làm A tụt xuống C", () => {
    let m = makeMerchant({ purchaseChannel: "in_app", appOpenDays30: 22, selfServe: { success180: 3, fail180: 0, foVisits180: 0 } });
    for (let i = 0; i < 2; i++) m = applyEnrich(m, { ...call, direction: "inbound", trigger: "inbound" }, e({ issue: "payment_status", selfResolved: false }));
    expect(m.selfServe).toEqual({ success180: 3, fail180: 0, foVisits180: 0 }); expect(m.segment!.group).toBe("A");
  });
  it("account_hkd vẫn đếm", () => { expect(applyEnrich(makeMerchant(), call, e({ issue: "account_hkd", selfServiceOutcome: "failed" })).selfServe.fail180).toBe(1); });
  it("CR-B#3: cuộc gọi sự cố/hồi phục không dời lastProactiveTouchAt", () => {
    const m = makeMerchant({ lastProactiveTouchAt: "2026-11-01T00:00:00Z" });
    expect(applyEnrich(m, { ...call, trigger: "incident" }, e({})).lastProactiveTouchAt).toBe("2026-11-01T00:00:00Z");
    expect(applyEnrich(m, { ...call, trigger: "recovery" }, e({})).lastProactiveTouchAt).toBe("2026-11-01T00:00:00Z");
  });
  it("override sống qua Enrich (FR-04 + FR-05)", () => {
    const m = makeMerchant({ groupOverride: { group: "A", reason: "x", at: "t" } });
    expect(applyEnrich(m, call, e({ selfResolved: false })).segment!.group).toBe("A");
  });
});
