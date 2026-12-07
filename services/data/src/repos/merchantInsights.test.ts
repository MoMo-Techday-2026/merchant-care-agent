import { describe, expect, it } from "vitest";
import { demoNow } from "@mca/shared";
import { openDb } from "../db.js";

describe("views.merchantInsights (Insight khách hàng)", () => {
  it("đếm theo merchant, mẫu số đúng, bỏ cuộc gọi hỏi thăm khỏi danh sách vấn đề", () => {
    const db = openDb(":memory:", demoNow), v = db.repos.views.merchantInsights();
    expect(v.period).toBe("7");
    expect(v.merchants).toBe(db.repos.merchants.rows().length);
    const h = v.health;
    expect(h.spoke.base).toBe(v.merchants); expect(h.churn.base).toBe(v.merchants);
    for (const p of Object.values(h)) { expect(p.now).toBeLessThanOrEqual(p.base); expect(p.now).toBeGreaterThanOrEqual(0); }
    expect(h.negative.base).toBeLessThanOrEqual(h.spoke.now);
    expect(v.problems.length).toBeGreaterThan(0);
    expect(v.problems.some(p => p.topic === "check_in")).toBe(false);
    for (const p of v.problems) { expect(p.negative).toBeLessThanOrEqual(p.merchants); expect(p.unresolved).toBeLessThanOrEqual(p.merchants); }
    expect(v.problems.map(p => p.merchants)).toEqual([...v.problems.map(p => p.merchants)].sort((a, b) => b - a));
    expect(h.open.now).toBeLessThanOrEqual(h.open.base);
  });

  it("hôm nay: chỉ tính từ 0 giờ giờ Việt Nam, không nhiều hơn 7 ngày", () => {
    const db = openDb(":memory:", demoNow), today = db.repos.views.merchantInsights({ period: "today" }), week = db.repos.views.merchantInsights();
    expect(today.period).toBe("today");
    expect(today.health.spoke.now).toBeLessThanOrEqual(week.health.spoke.now);
    for (const p of today.problems) expect(p.merchants).toBeLessThanOrEqual(week.problems.find(w => w.topic === p.topic)?.merchants ?? 0);
  });

  it("tất cả: không ít hơn 30 ngày và không so kỳ trước; tùy chọn 7 ngày khớp lựa chọn 7 ngày", () => {
    const db = openDb(":memory:", demoNow), v = db.repos.views, all = v.merchantInsights({ period: "all" }), month = v.merchantInsights({ period: "30" }), week = v.merchantInsights();
    expect(all.period).toBe("all");
    expect(all.hasBefore).toBe(false);
    expect(all.health.spoke.now).toBeGreaterThanOrEqual(month.health.spoke.now);
    const vn = (t: number) => new Date(t + 7 * 3_600_000).toISOString().slice(0, 10), now = demoNow().getTime();
    const custom = v.merchantInsights({ period: "custom", from: vn(now - 6 * 86_400_000), to: vn(now) });
    expect(custom.period).toBe("custom");
    expect(custom.health.spoke.now).toBeGreaterThanOrEqual(week.health.spoke.now); // từ 0 giờ ngày đầu: không ít hơn 7×24 giờ tính lùi
    expect(custom.health.spoke.now).toBeLessThanOrEqual(month.health.spoke.now);
    const list = v.merchantInsightsList({ period: "all", kind: "problem", key: all.problems[0]!.topic });
    expect(list.total).toBe(all.problems[0]!.merchants);
  });

  it("lọc nhóm và khu vực thu hẹp tập merchant; kỳ trước không có dữ liệu thì không so", () => {
    const db = openDb(":memory:", demoNow), all = db.repos.views.merchantInsights();
    const a = db.repos.views.merchantInsights({ group: "A" });
    expect(a.merchants).toBe(db.repos.merchants.rows().filter(m => m.group === "A").length);
    expect(db.repos.views.merchantInsights({ province: all.provinces[0] }).merchants).toBeLessThan(all.merchants);
    const none = db.repos.views.merchantInsights({ province: "Không có tỉnh này" });
    expect(none.merchants).toBe(0); expect(none.hasBefore).toBe(false); expect(none.health.spoke.before).toBeNull();
  });

  it("bấm vấn đề hoặc lý do rời bỏ: danh sách merchant khớp số đếm, mới nhất trước, theo trang", () => {
    const db = openDb(":memory:", demoNow), v = db.repos.views.merchantInsights();
    const p = v.problems[0]!, list = db.repos.views.merchantInsightsList({ kind: "problem", key: p.topic, size: 2 });
    expect(list.total).toBe(p.merchants); expect(list.items.length).toBe(Math.min(2, p.merchants));
    expect(list.items.map(i => i.at)).toEqual([...list.items.map(i => i.at)].sort().reverse());
    const page2 = db.repos.views.merchantInsightsList({ kind: "problem", key: p.topic, size: 2, page: 2 });
    expect(page2.items.every(i => !list.items.some(j => j.merchantId === i.merchantId))).toBe(true);
    for (const c of v.churn) expect(db.repos.views.merchantInsightsList({ kind: "churn", key: c.reason }).total).toBe(c.merchants);
    expect(db.repos.views.merchantInsightsList({ kind: "problem", key: "không có" }).total).toBe(0);
  });
});
