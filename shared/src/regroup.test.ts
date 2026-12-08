import { describe, expect, it } from "vitest";
import { CONFIG } from "./config.js";
import { callRegroup } from "./regroup.js";
import { makeMerchant, makeSegment } from "./testing.js";
import type { Group, MerchantProfile } from "./types.js";

const NOW = new Date("2026-11-27T05:00:00Z");
const m = (group: Group, level: "Cao" | "Trung bình" | "Thấp", pct: number, lean?: "A" | "C", o: Partial<MerchantProfile> = {}) =>
  makeMerchant({ segment: makeSegment(group, { confidence: { level, pct }, ...(lean ? { lean } : {}) }), ...o });

describe("callRegroup: so trước/sau cuộc gọi bằng luật (tín hiệu call_regrouped)", () => {
  it("Bình Minh: chỉ đổi độ nghiêng của nhóm B (B nghiêng A Cao 88% → B nghiêng C Cao 89%) → không có thay đổi, không gọi agent", () => {
    expect(callRegroup(m("B", "Cao", 88, "A"), m("B", "Cao", 89, "C"), NOW, CONFIG)).toBeNull();
  });
  it("đổi vài phần trăm trong cùng dải → không có thay đổi", () => {
    expect(callRegroup(m("A", "Cao", 97), m("A", "Cao", 92), NOW, CONFIG)).toBeNull();
  });
  it("đổi nhóm, dải và kênh → có thay đổi, câu mẫu nêu đúng nhãn", () => {
    const g = callRegroup(m("B", "Cao", 88, "A"), m("A", "Trung bình", 74), NOW, CONFIG)!;
    expect(g.changed).toEqual(["group", "band", "route"]);
    expect([g.before, g.after]).toEqual([{ label: "Cần hướng dẫn, nghiêng tự làm được", level: "Cao", pct: 88, queued: false, route: "call" }, { label: "Tự làm được", level: "Trung bình", pct: 74, queued: false, route: "notify" }]);
    expect(g.template).toBe("Sau cuộc gọi, luật chấm lại: Cần hướng dẫn, nghiêng tự làm được (Cao 88%) → Tự làm được (Trung bình 74%) về khả năng tự xử lý. Kênh chăm sóc: gửi thông báo hướng dẫn trước, chưa xong mới gọi.");
    expect(g.threshold).toBe(70);
  });
  it("vào hàng chờ duyệt (độ tin cậy xuống dưới ngưỡng) → thay đổi 'queue'; Ops đã giữ nhóm thì không vào lại hàng chờ", () => {
    const g = callRegroup(m("B", "Trung bình", 74, "C"), m("B", "Trung bình", 66, "C"), NOW, CONFIG)!;
    expect(g.changed).toEqual(["queue"]); expect(g.after.queued).toBe(true);
    expect(g.template).toMatch(/Merchant vào hàng chờ Ops duyệt khả năng tự xử lý\.$/);
    const kept = { groupReview: { group: "B" as const, pct: 74, at: NOW.toISOString(), by: "Ops" } };
    expect(callRegroup(m("B", "Trung bình", 74, "C", kept), m("B", "Trung bình", 66, "C", kept), NOW, CONFIG)).toBeNull(); // Bún Riêu Cô Hạnh: 8 → 7 stays
  });
  it("merchant xin không gọi nữa → kênh đổi sang thông báo", () => {
    const g = callRegroup(m("C", "Cao", 95), m("C", "Cao", 95, undefined, { flags: { doNotCall: true, holdout: false, suspectedFraud: false } }), NOW, CONFIG)!;
    expect(g.changed).toEqual(["route"]);
  });
});
