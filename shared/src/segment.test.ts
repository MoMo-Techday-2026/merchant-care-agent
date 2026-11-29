import { describe, it, expect } from "vitest";
import { recentCEvent, segment } from "./segment.js";
import { MASTER_A, MASTER_B, MASTER_C, MASTER_M4, MASTER_M5, makeMerchant } from "./testing.js";
import type { CallRecord, EnrichResult } from "./types.js";

const NOW = new Date("2026-11-29T05:00:00Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
const enrich = (o: Partial<EnrichResult>): EnrichResult => ({ issue: "soundbox", actionTaken: "", selfResolved: false, needsHuman: false, summary: "", sentiment: "neutral", satisfaction1to5: null, doNotCallRequested: false, ...o });
const call = (d: number, o: Partial<EnrichResult>, c: Partial<CallRecord> = {}): CallRecord =>
  ({ id: `c${d}`, direction: "outbound", startedAt: daysAgo(d), trigger: "map_reminder", transcript: [], actions: [], enrich: enrich(o), ...c });

describe("segment = model v2 (shared/src/abc.ts)", () => {
  it("chưa có master data → B 50%, độ tin cậy Thấp, nghiêng C (P(A) = P(C)), hỏi K3 rồi H12", () => {
    const r = segment(makeMerchant());
    expect(r).toMatchObject({ group: "B", rule: "SCORE", confidence: { level: "Thấp", pct: 50 }, lean: "C", M: 0, E: 0, stores: [] });
    expect(r.askNext.map(a => a.code)).toEqual(["K3", "H12"]);
  });
  it("doc M4 → B 51% (A 46%), Thấp, nghiêng A; doc M5 → A 81%, Trung bình", () => {
    const m4 = segment(makeMerchant({ master: MASTER_M4 }));
    expect([m4.group, m4.confidence, m4.lean, Math.round(m4.probs.A * 100)]).toEqual(["B", { level: "Thấp", pct: 51 }, "A", 46]);
    const m5 = segment(makeMerchant({ master: MASTER_M5 }));
    expect([m5.group, m5.confidence, m5.lean]).toEqual(["A", { level: "Trung bình", pct: 81 }, undefined]);
  });
  it("một fixture mỗi nhóm: A theo điểm, B theo điểm, C theo luật cứng; luôn có lý do bằng lời", () => {
    const a = segment(makeMerchant({ master: MASTER_A })), b = segment(makeMerchant({ master: MASTER_B })), c = segment(makeMerchant({ master: MASTER_C }));
    expect([a.group, a.rule, a.confidence.level]).toEqual(["A", "SCORE", "Cao"]);
    expect([b.group, b.rule, b.lean]).toEqual(["B", "SCORE", "C"]);
    expect([c.group, c.rule]).toEqual(["C", "C1"]); expect(c.reasons.slice(0, 2)).toEqual([expect.stringMatching(/^Luật cứng: ticket/), expect.stringMatching(/^Luật cứng: gọi lại/)]);
    for (const r of [a, b, c]) { expect(r.reasons.length).toBeGreaterThan(0); expect(r.top.length).toBeGreaterThan(0); }
  });
  it("tuổi chủ ví không vào điểm (P7 tắt): chủ 80 tuổi, gần như không mở app → không phải C", () => {
    expect(segment(makeMerchant({ ownerBirthYear: 1946, appOpenDays30: 0 })).group).toBe("B");
    const old = segment(makeMerchant({ ownerBirthYear: 1946, appOpenDays30: 0, master: { ...MASTER_B, profile: { ...MASTER_B.profile, ownerAge: 80 } } }));
    expect(old).toEqual(segment(makeMerchant({ master: MASTER_B })));
  });
  it("FR-04: Care lead sửa nhóm thắng: độ tin cậy Cao 100, không hỏi thêm, xác suất và lý do mô hình vẫn giữ", () => {
    const m = makeMerchant({ master: MASTER_M4 }), auto = segment(m);
    const r = segment({ ...m, groupOverride: { group: "A", reason: "Đã gặp trực tiếp, dùng được app", at: "2026-11-27T05:00:00Z" } });
    expect(r).toMatchObject({ group: "A", rule: "SCORE", confidence: { level: "Cao", pct: 100 }, askNext: [], probs: auto.probs });
    expect(r.lean).toBeUndefined();
    expect(r.reasons).toEqual(["Care lead sửa nhóm: Đã gặp trực tiếp, dùng được app", ...auto.reasons]);
    const toB = segment({ ...makeMerchant({ master: MASTER_A }), groupOverride: { group: "B", reason: "x", at: "2026-11-27T05:00:00Z" } });
    expect([toB.group, toB.lean]).toEqual(["B", "A"]); // lean is set whenever the label is B (from the model's P(A) vs P(C))
  });
  it("Duyệt nhóm: đồng ý đúng nhóm AI đề xuất thì giữ nguyên nhãn và độ nghiêng (B nghiêng A vẫn gửi thông báo trước)", () => {
    for (const master of [MASTER_A, MASTER_B, MASTER_C, MASTER_M4, MASTER_M5]) {
      const m = makeMerchant({ master }), auto = segment(m);
      const r = segment({ ...m, groupOverride: { group: auto.group, reason: "Đồng ý nhóm AI đề xuất", at: "2026-11-27T05:00:00Z" } });
      expect([r.group, r.lean]).toEqual([auto.group, auto.lean]);
      expect(r.confidence).toEqual({ level: "Cao", pct: 100 });
    }
  });
});

describe("chặn A khi có sự kiện C trong 30 ngày (nhật ký cuộc gọi có ngày)", () => {
  it("hướng dẫn loa chưa xong 10 ngày trước → A về B (CAP30), nghiêng A", () => {
    const m = makeMerchant({ master: MASTER_A, callLog: [call(10, { selfServiceOutcome: "failed" })] });
    expect(segment(m, NOW)).toMatchObject({ group: "B", rule: "CAP30", lean: "A" });
    expect(segment(m, NOW).reasons[0]).toBe("Có sự cố cần hỗ trợ trong 30 ngày gần đây (hướng dẫn chưa xong) nên chưa xếp A");
  });
  it("không tính: quá 30 ngày, cuộc gọi nền, cuộc gọi sự cố, hỏi tiền, tự xử lý xong", () => {
    for (const c of [call(31, { selfServiceOutcome: "failed" }), call(5, { selfServiceOutcome: "failed" }, { background: true }), call(5, { selfServiceOutcome: "failed" }, { trigger: "incident" }),
      call(5, { issue: "payment_status", selfServiceOutcome: "failed" }), call(5, { selfServiceOutcome: "succeeded" })])
      expect(recentCEvent(makeMerchant({ callLog: [c] }), NOW)).toBeUndefined();
    expect(recentCEvent(makeMerchant({ callLog: [call(3, { issue: "account_hkd" }, { handedOff: { to: "FO", reason: "r" } })] }), NOW)).toBe("phải chuyển Sale/FO hỗ trợ");
  });
});
