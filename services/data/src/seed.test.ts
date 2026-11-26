import { describe, it, expect } from "vitest";
import { planTouch, type Group } from "@mca/shared";
import { openDb } from "./db.js";
import { loc29 } from "../seed/seed.js";

const NOW = new Date("2026-11-27T05:00:00Z");
const db = openDb(":memory:", () => NOW), { profile, merchants } = db.repos;

describe("seed: Lộc's 29 + 3 heroes", () => {
  it("32 merchant, hero trước; FK đủ; ledger không có giao dịch tương lai", () => {
    const ps = profile.list();
    expect(ps).toHaveLength(32); expect(ps.slice(0, 3).map(p => p.id)).toEqual(["M-H00001", "M-H00002", "M-H00003"]);
    expect(db.raw.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(db.raw.prepare("SELECT count(*) n FROM transactions WHERE at > ?").get(NOW.toISOString())).toMatchObject({ n: 0 });
  });
  it("M-H00001: nhóm B, touch soundbox_offline_while_selling (ai_call)", () => {
    const h = profile.get("M-H00001")!;
    expect(h.segment!.group).toBe("B");
    expect(planTouch(h, NOW, db.repos.settings.get()).touch).toMatchObject({ trigger: "soundbox_offline_while_selling", channel: "ai_call" });
  });
  it("M-H00002: giao dịch mới nhất 200.000, 10 phút trước; M-H00003: nhóm C, sim_expiring", () => {
    const t = profile.get("M-H00002")!.transactions.at(-1)!;
    expect(t).toMatchObject({ amount: 200000, at: new Date(NOW.getTime() - 10 * 60000).toISOString() });
    const h3 = profile.get("M-H00003")!;
    expect(h3.segment!.group).toBe("C"); expect(planTouch(h3, NOW, db.repos.settings.get()).touch?.trigger).toBe("sim_expiring");
  });
  it("reset: dựng lại sạch, settings (và audit settings) sống sót", () => {
    db.repos.settings.put({ ...db.repos.settings.get(), maxProactiveCalls30d: 3 }, "ops", "thử nghiệm reset");
    merchants.setDnc("M-H00001", true, "lý do thử", "ops");
    expect(db.reset()).toBe(32);
    expect(profile.get("M-H00001")!.flags.doNotCall).toBe(false);
    expect(db.repos.settings.get().maxProactiveCalls30d).toBe(3);
    expect(db.repos.audit.list("settings")).toHaveLength(1); expect(db.repos.audit.list("merchant")).toHaveLength(0);
    db.repos.settings.put({ ...db.repos.settings.get(), maxProactiveCalls30d: 2 }, "ops", "trả về mặc định");
  });
  it("phân bố A/B/C của 29 merchant Lộc theo R39 (báo cáo cho Lộc)", () => {
    const hub = new Map(loc29().merchants.map(m => [m.id, m.hubGroup as Group]));
    const ours = profile.list().filter(p => hub.has(p.id)), count = (g: Group) => ours.filter(p => p.segment!.group === g).length;
    const changed = ours.filter(p => p.segment!.group !== hub.get(p.id));
    const hubCount = (g: Group) => [...hub.values()].filter(x => x === g).length;
    console.log(`R39 phân bố (29 của Lộc): A=${count("A")} B=${count("B")} C=${count("C")}  |  Hub gốc: A=${hubCount("A")} B=${hubCount("B")} C=${hubCount("C")}\n`
      + `Đổi nhóm (${changed.length}): ${changed.map(p => `${p.id} ${p.storeName} ${hub.get(p.id)}→${p.segment!.group} (${p.segment!.rule})`).join("; ")}`);
    expect(ours).toHaveLength(29); expect(count("A") + count("B") + count("C")).toBe(29);
  });
});
