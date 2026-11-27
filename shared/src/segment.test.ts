import { describe, it, expect } from "vitest";
import { segment } from "./segment.js";
import { MASTER_A, MASTER_B, MASTER_C, MASTER_M5, makeMerchant } from "./testing.js";

describe("segment = v13 model (R42)", () => {
  it("chưa có master data → B, DEFAULT, tạm tính, confidence 0", () => {
    expect(segment(makeMerchant())).toMatchObject({ group: "B", rule: "DEFAULT", provisional: true, insufficientData: true, confidence: 0, score: 0, coverage: 0 });
  });
  it("docx M5 (mới, mua in-app, tự map trong ngày) → B+ tạm tính, S ≈ 0.89", () => {
    const r = segment(makeMerchant({ master: MASTER_M5 }));
    expect([r.group, r.band, r.provisional, r.coverage, r.rule]).toEqual(["B", "B+", true, 10, "DEFAULT"]);
    expect(r.score).toBeCloseTo(0.89, 2);
  });
  it("confidence = W / (W + K), K = 4, làm tròn 2 chữ số", () => {
    expect(segment(makeMerchant({ master: MASTER_M5 })).confidence).toBe(0.71); // 10 / 14
    const a = segment(makeMerchant({ master: MASTER_A }));
    expect(a.coverage).toBe(17.5); expect(a.confidence).toBe(0.81); // 17.5 / 21.5
  });
  it("một fixture mỗi nhóm: A theo điểm, B theo điểm, C theo luật cứng; luôn có lý do", () => {
    const a = segment(makeMerchant({ master: MASTER_A })), b = segment(makeMerchant({ master: MASTER_B })), c = segment(makeMerchant({ master: MASTER_C }));
    expect([a.group, a.rule, a.provisional]).toEqual(["A", "SCORE", false]); expect(a.score).toBeCloseTo(1.42, 2);
    expect([b.group, b.rule, b.band, b.provisional]).toEqual(["B", "SCORE", undefined, false]); expect(b.score).toBeCloseTo(-0.19, 2);
    expect([c.group, c.rule]).toEqual(["C", "C1"]); expect(c.reasons.slice(0, 2)).toEqual([expect.stringMatching(/^Luật cứng C1/), expect.stringMatching(/^Luật cứng C3/)]);
    for (const r of [a, b, c]) expect(r.reasons.length).toBeGreaterThan(0);
  });
  it("tuổi chủ ví không vào điểm (P9 tắt): chủ 80 tuổi, gần như không mở app → không phải C", () => {
    expect(segment(makeMerchant({ ownerBirthYear: 1946, appOpenDays30: 0 })).group).toBe("B");
    const old = segment(makeMerchant({ ownerBirthYear: 1946, appOpenDays30: 0, master: { ...MASTER_B, profile: { ...MASTER_B.profile, ownerAge: 80 } } }));
    expect(old).toEqual(segment(makeMerchant({ master: MASTER_B })));
  });
  it("FR-04: Care lead override thắng, confidence 1, bỏ B+/tạm tính, lý do mô hình vẫn giữ", () => {
    const m = makeMerchant({ master: MASTER_M5 }), auto = segment(m);
    const r = segment({ ...m, groupOverride: { group: "A", reason: "Đã gặp trực tiếp, dùng được app", at: "2026-11-27T05:00:00Z" } });
    expect(r).toMatchObject({ group: "A", rule: "DEFAULT", confidence: 1, provisional: false, insufficientData: false, band: undefined });
    expect(r.reasons).toEqual(["Care lead sửa nhóm: Đã gặp trực tiếp, dùng được app", ...auto.reasons]);
  });
});
