import { describe, expect, it } from "vitest";
import { demoNow } from "@mca/shared";
import { openDb } from "../db.js";

const inCohort = (r: { flags: string[]; onboardedAt?: string | null }, lo = -Infinity) => !r.flags.includes("HOLDOUT") && (lo === -Infinity || (!!r.onboardedAt && Date.parse(r.onboardedAt) >= lo));

describe("views.care (Thống kê)", () => {
  it("tầng 1 cộng đủ, không tính nhóm đối chứng", () => {
    const db = openDb(":memory:", demoNow), rs = db.repos.merchants.rows(), v = db.repos.views.care();
    expect(v.merchants).toBe(rs.filter(r => inCohort(r)).length);
    expect(v.holdout).toBe(rs.length - v.merchants);
    const s = v.status;
    expect(s.done + s.inProgress + s.waitingHuman).toBe(v.proactive);
    expect(v.proactive + s.notContacted).toBe(v.merchants);
    const all = (status: "done" | "inProgress" | "waitingHuman" | "notContacted") => db.repos.views.careList({ status, size: Infinity }).items;
    for (const k of ["done", "inProgress", "waitingHuman", "notContacted"] as const) expect(db.repos.views.careList({ status: k }).total).toBe(s[k]);
    for (const m of all("waitingHuman")) expect(m.teams.length).toBeGreaterThan(0);
    for (const m of all("inProgress")) expect(m.openReasons.length).toBeGreaterThan(0);
    for (const m of all("done")) { expect(m.openReasons).toEqual([]); expect(m.teams).toEqual([]); }
    for (const m of all("notContacted")) expect(m.lastAt).toBeNull();
    expect(v.active.merchants).toBe(v.proactive);
    expect(v.passive.beforeProactive + v.passive.afterProactive).toBe(v.passive.merchants);
    for (const r of v.active.reasons) { expect(r.done).toBeLessThanOrEqual(r.merchants); expect(r.merchants).toBeLessThanOrEqual(v.proactive); }
  });

  it("lọc theo ngày onboard: chỉ merchant onboard trong khoảng, số nhảy theo", () => {
    const db = openDb(":memory:", demoNow), all = db.repos.views.care();
    const v = db.repos.views.care({ from: "2026-10-30", to: "2026-11-29" }), lo = Date.parse("2026-10-30T00:00:00+07:00");
    expect(v.merchants).toBe(db.repos.merchants.rows().filter(r => inCohort(r, lo)).length);
    expect(v.merchants).toBeGreaterThan(0);
    expect(v.merchants).toBeLessThan(all.merchants);
    expect(v.from).toBe("2026-10-30");
    const empty = db.repos.views.care({ from: "2030-01-01" });
    expect(empty.merchants).toBe(0); expect(empty.proactive).toBe(0);
    expect(empty.channels.all.every(c => c.handled === 0)).toBe(true);
  });

  it("kênh: chủ động + bị động = tất cả; merchant không tự gửi thông báo", () => {
    const v = openDb(":memory:", demoNow).repos.views.care();
    v.channels.all.forEach((row, i) => {
      expect(row.handled).toBe(v.channels.active[i]!.handled + v.channels.passive[i]!.handled);
      expect(row.resolved).toBeLessThanOrEqual(row.handled);
      if (row.reached !== null) expect(row.reached).toBeLessThanOrEqual(row.handled);
      const sp = row.split; expect(sp.done + sp.forwarded + sp.open + sp.missed).toBe(row.handled);
      expect(Math.min(sp.done, sp.forwarded, sp.open, sp.missed)).toBeGreaterThanOrEqual(0);
    });
    expect(v.channels.passive.find(c => c.channel === "notice")!.handled).toBe(0);
    const ai = v.channels.all.find(c => c.channel === "ai_call")!;
    expect(ai.handled).toBeGreaterThan(0); expect(ai.scored).toBeLessThanOrEqual(ai.handled);
  });

  it("loa đọc không nằm trong giải pháp: lượt loa phát không đổi số nào", () => {
    const db = openDb(":memory:", demoNow), before = db.repos.views.care();
    (db.raw as unknown as { prepare: (q: string) => { run: () => unknown } }).prepare("DELETE FROM touchpoints WHERE channel = 'soundbox'").run();
    const after = db.repos.views.care();
    expect(after.status).toEqual(before.status);
    expect(after.channels.all).toEqual(before.channels.all);
  });

  it("bấm từng lý do: sự cố liệt kê theo mã, loại chăm sóc theo trigger", () => {
    const v = openDb(":memory:", demoNow).repos.views.care();
    const inc = v.active.reasons.find(r => r.reason === "incident")!;
    expect(inc.items.length).toBeGreaterThan(0);
    for (const it of inc.items) if (it.incident) { expect(it.key).toBe("inc:" + it.incident.id); expect(it.incident.affected).toBeGreaterThan(0); }
    for (const r of v.active.reasons) for (const it of r.items) {
      expect(it.done).toBeLessThanOrEqual(it.merchants);
      expect(it.doneBy.notice + it.doneBy.ai_call + it.doneBy.field).toBeLessThanOrEqual(it.done);
      expect(it.merchants).toBeLessThanOrEqual(r.merchants);
    }
    const device = v.active.reasons.find(r => r.reason === "device")!;
    expect(device.items.every(it => it.trigger !== null && it.incident === null)).toBe(true);
  });

  it("bị động: nhóm theo chủ đề cuộc gọi, kết quả theo cuộc gọi gần nhất của merchant", () => {
    const v = openDb(":memory:", demoNow).repos.views.care(), p = v.passive;
    expect(p.groups.reduce((a, g) => a + g.calls, 0)).toBe(p.calls);
    for (const g of p.groups) {
      expect(g.done).toBeLessThanOrEqual(g.merchants);
      expect(g.items.reduce((a, it) => a + it.calls, 0)).toBe(g.calls);
      for (const it of g.items) {
        const sp = it.split; expect(sp.ai + sp.human + sp.waiting + sp.open + sp.missed).toBe(it.merchants);
        expect(it.done).toBe(sp.ai + sp.human);
        expect(it.recent.length).toBe(Math.min(it.calls, 20));
        expect(it.recent.every(c => !/\d{9,}/.test(c.summary))).toBe(true);
      }
    }
  });

  it("danh sách một ô: phân trang, lọc và facets ở server", () => {
    const db = openDb(":memory:", demoNow), views = db.repos.views;
    const k = (["done", "inProgress", "waitingHuman", "notContacted"] as const).reduce((a, b) => views.care().status[a] >= views.care().status[b] ? a : b);
    const full = views.careList({ status: k, size: Infinity });
    expect(full.total).toBeGreaterThan(10);
    // trang 10 dòng ghép lại đúng bằng danh sách đầy đủ, không trùng
    const pages = Math.ceil(full.total / 10), ids: string[] = [];
    for (let p = 1; p <= pages; p++) { const pg = views.careList({ status: k, size: 10, page: p }); expect(pg.items.length).toBeLessThanOrEqual(10); ids.push(...pg.items.map(m => m.id)); }
    expect(ids).toEqual(full.items.map(m => m.id));
    expect(views.careList({ status: k, size: 10, page: 9999 }).page).toBe(pages); // trang vượt quá: kẹp về trang cuối
    // facets đếm trên cả ô, không đổi theo bộ lọc
    const stage = full.items[0]!.stage, byStage = views.careList({ status: k, stage });
    expect(byStage.total).toBe(full.facets.stages[stage]);
    expect(byStage.facets).toEqual(full.facets);
    expect(byStage.items.every(m => m.stage === stage)).toBe(true);
    // tìm theo tên không dấu và theo mã
    const m = full.items[0]!, plain = m.storeName.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase().slice(0, 6);
    expect(views.careList({ status: k, q: plain, size: Infinity }).items.map(x => x.id)).toContain(m.id);
    expect(views.careList({ status: k, q: m.id }).items[0]!.id).toBe(m.id);
    // sắp xếp theo tên
    const named = views.careList({ status: k, sort: "name", size: Infinity }).items.map(x => x.storeName);
    expect(named).toEqual([...named].sort((a, b) => a.localeCompare(b, "vi")));
  });
});
