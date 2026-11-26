import { describe, it, expect } from "vitest";
import { segment } from "./segment.js";
import { CONFIG } from "./config.js";
const NOW = new Date("2026-11-27T05:00:00Z");
import { makeMerchant } from "./testing.js";

describe("segment", () => {
  it("S5 sát ngưỡng success180 = 1 → confidence 0.6", () => {
    const r = segment(makeMerchant({ selfServe: { success180: 1, fail180: 0, foVisits180: 0 } }));
    expect(r.rule).toBe("S5"); expect(r.confidence).toBe(0.6);
  });
  it("S5 in-app sát ngưỡng appOpenDays30 = 13 → confidence 0.6", () => {
    const r = segment(makeMerchant({ purchaseChannel: "in_app", appOpenDays30: 13, selfServe: { success180: 0, fail180: 1, foVisits180: 0 } }));
    expect(r.rule).toBe("S5"); expect(r.confidence).toBe(0.6);
  });
  it("S1: thất bại ≥2 lần → C", () => {
    const r = segment(makeMerchant({ selfServe: { success180: 3, fail180: 2, foVisits180: 0 } }));
    expect(r.group).toBe("C"); expect(r.rule).toBe("S1");
  });
  it("S1: từng cần FO → C (C xét trước A)", () => {
    const r = segment(makeMerchant({ selfServe: { success180: 5, fail180: 0, foVisits180: 1 } }));
    expect(r.group).toBe("C");
  });
  it("S3: tự xử lý ≥2 lần → A", () => {
    const r = segment(makeMerchant({ selfServe: { success180: 2, fail180: 1, foVisits180: 0 } }));
    expect(r.group).toBe("A"); expect(r.rule).toBe("S3");
  });
  it("S4: mua in-app và mở app ≥14 ngày → A", () => {
    const r = segment(makeMerchant({ purchaseChannel: "in_app", appOpenDays30: 15, selfServe: { success180: 1, fail180: 0, foVisits180: 0 } }));
    expect(r.group).toBe("A"); expect(r.rule).toBe("S4");
  });
  it("S5: còn lại → B", () => {
    const r = segment(makeMerchant({ selfServe: { success180: 1, fail180: 1, foVisits180: 0 } }));
    expect(r.group).toBe("B"); expect(r.rule).toBe("S5");
  });
  it("merchant mới chưa có lịch sử → NEW, insufficientData, độ tin cậy thấp", () => {
    const r = segment(makeMerchant({ selfServe: { success180: 0, fail180: 0, foVisits180: 0 }, purchaseChannel: "sale" }));
    expect(r.rule).toBe("NEW"); expect(r.group).toBe("B");
    expect(r.insufficientData).toBe(true); expect(r.confidence).toBeLessThan(0.7);
  });
  it("merchant mới mua in-app, mở app nhiều → A nhưng vẫn insufficientData", () => {
    const r = segment(makeMerchant({ purchaseChannel: "in_app", appOpenDays30: 15 }));
    expect(r.group).toBe("A"); expect(r.insufficientData).toBe(true);
  });
  it("sát ngưỡng hạ độ tin cậy", () => {
    const r = segment(makeMerchant({ purchaseChannel: "in_app", appOpenDays30: 10, selfServe: { success180: 1, fail180: 0, foVisits180: 0 } }));
    expect(r.confidence).toBe(0.6);
  });
  it("luôn có lý do", () => {
    expect(segment(makeMerchant({ selfServe: { success180: 1, fail180: 1, foVisits180: 0 } })).reasons.length).toBeGreaterThan(0);
  });
  it("FR-04: Care lead override thắng luật, confidence 1, lý do đứng đầu", () => {
    const r = segment(makeMerchant({ selfServe: { success180: 0, fail180: 3, foVisits180: 0 }, groupOverride: { group: "B", reason: "Đã gặp trực tiếp, dùng được app", at: "2026-11-27T05:00:00Z" } }));
    expect(r).toMatchObject({ group: "B", rule: "S1", confidence: 1, insufficientData: false });
    expect(r.reasons[0]).toBe("Care lead sửa nhóm: Đã gặp trực tiếp, dùng được app");
  });
  it("không override → như cũ", () => { expect(segment(makeMerchant({ selfServe: { success180: 0, fail180: 3, foVisits180: 0 } })).group).toBe("C"); });
  it("S2: ≥65 tuổi và mở app ≤1 ngày → C", () => expect(segment(makeMerchant({ ownerBirthYear: 1955, appOpenDays30: 1, selfServe: { success180: 1, fail180: 0, foVisits180: 0 } }), NOW).rule).toBe("S2"));
  it("S2 không áp khi mở app 2 ngày", () => expect(segment(makeMerchant({ ownerBirthYear: 1955, appOpenDays30: 2, selfServe: { success180: 1, fail180: 0, foVisits180: 0 } }), NOW).rule).not.toBe("S2"));
  it("S4 cần ≥14 ngày", () => {
    expect(segment(makeMerchant({ purchaseChannel: "in_app", appOpenDays30: 13, selfServe: { success180: 1, fail180: 0, foVisits180: 0 } }), NOW).group).toBe("B");
    expect(segment(makeMerchant({ purchaseChannel: "in_app", appOpenDays30: 14, selfServe: { success180: 1, fail180: 0, foVisits180: 0 } }), NOW).rule).toBe("S4");
  });
  it("cfg tắt tuổi → bỏ S2", () => expect(segment(makeMerchant({ ownerBirthYear: 1955, appOpenDays30: 0, selfServe: { success180: 1, fail180: 0, foVisits180: 0 } }), NOW, { ...CONFIG, useAgeRule: false }).rule).not.toBe("S2"));
});
