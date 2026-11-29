import { describe, expect, it } from "vitest";
import { demoNow } from "@mca/shared";
import { openDb } from "../db.js";

describe("views.timeline (tab Hành trình)", () => {
  it("không có merchant → null", () => {
    expect(openDb(":memory:", demoNow).repos.views.timeline("KHONG-CO")).toBeNull();
  });

  it("mỗi lần chăm sóc là một khối; bước theo thời gian; trạng thái theo bước cuối; không có loa phát", () => {
    const db = openDb(":memory:", demoNow);
    for (const m of db.repos.merchants.rows().slice(0, 20)) {
      const t = db.repos.views.timeline(m.id)!;
      expect(t.cases.length).toBeLessThanOrEqual(30);
      expect(t.cases.map(c => c.to)).toEqual([...t.cases.map(c => c.to)].sort().reverse());
      for (const c of t.cases) {
        expect(c.steps.length).toBeGreaterThan(0);
        expect(c.steps.map(s => s.at)).toEqual([...c.steps.map(s => s.at)].sort());
        const last = c.steps.at(-1)!.tone;
        expect(c.status).toBe(last === "green" ? "done" : last === "orange" ? "open" : "watch");
        expect(c.steps.some(s => /loa đã phát/i.test(s.result ?? ""))).toBe(false);
      }
    }
  });

  it("sự cố gom thành một khối có tên sự cố; câu trả lời thông báo không đứng riêng", () => {
    const db = openDb(":memory:", demoNow);
    const withIncident = db.repos.merchants.rows().find(m => m.openIncidentId)!;
    const t = db.repos.views.timeline(withIncident.id)!;
    const inc = t.cases.filter(c => c.kind === "incident");
    expect(inc.length).toBeGreaterThan(0);
    expect(inc.some(c => c.title.startsWith("Sự cố:"))).toBe(true);
    expect(new Set(inc.map(c => c.key)).size).toBe(inc.length);
    for (const m of db.repos.merchants.rows()) for (const c of db.repos.views.timeline(m.id)!.cases)
      if (c.steps[0]!.actor === "Merchant trả lời thông báo") expect(c.steps.length).toBeGreaterThan(1);
  });
});
