import { describe, it, expect } from "vitest";
import { planTouch, scoreAbc, type Group, type MasterData } from "@mca/shared";
import { openDb } from "./db.js";
import { HERO_PATCH, loc29 } from "../seed/seed.js";
import { ARCHETYPE_OF, m4b30 } from "../seed/archetype.js";
import { HERO_IDS, SIM_STORY } from "../seed/heroes.js";

const NOW = new Date("2026-11-27T05:00:00Z");
const db = openDb(":memory:", () => NOW), { profile, merchants } = db.repos;

describe("seed: Lộc's 29 + 3 heroes + v13 30", () => {
  it("62 merchant, hero trước; FK đủ; ledger không có giao dịch tương lai; ai cũng có master data", () => {
    const ps = profile.list();
    expect(ps).toHaveLength(62); expect(ps.slice(0, 3).map(p => p.id)).toEqual(["M-H00001", "M-H00002", "M-H00003"]);
    expect(db.raw.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(db.raw.prepare("SELECT count(*) n FROM transactions WHERE at > ?").get(NOW.toISOString())).toMatchObject({ n: 0 });
    expect(ps.every(p => p.master)).toBe(true);
  });
  it("32 merchant cũ: nhóm v13 = archetype; hero B/A/C", () => {
    expect(Object.keys(ARCHETYPE_OF)).toHaveLength(32);
    for (const [id, g] of Object.entries(ARCHETYPE_OF)) expect([id, profile.get(id)!.segment!.group]).toEqual([id, g]);
    expect(["M-H00001", "M-H00002", "M-H00003"].map(id => profile.get(id)!.segment!.group)).toEqual(["B", "A", "C"]);
  });
  it("hàng chờ duyệt có 2 hồ sơ form tạm tính (B+)", () => {
    const form = m4b30().filter(r => r.source === "Đăng ký từ form").map(r => r.id), review = merchants.rows({ review: true });
    expect(form).toHaveLength(2);
    expect(review.filter(r => form.includes(r.id)).map(r => [r.group, r.band, r.provisional])).toEqual([["B", "B+", true], ["B", "B+", true]]);
    expect(review.every(r => r.provisional || r.confidence < 0.7)).toBe(true);
  });
  it("30 merchant v13: A 14 · B 9 (2 form = B+ tạm) · C 7; SĐT 0900xxxxxx; xin ngừng liên hệ → do_not_call", () => {
    const rows = m4b30(), ps = rows.map(r => profile.get(r.id)!), res = ps.map(p => scoreAbc(p.master));
    expect(ps.every(Boolean)).toBe(true);
    expect(["A", "B", "C"].map(g => res.filter(r => r.label === g).length)).toEqual([14, 9, 7]);
    const form = rows.flatMap((r, i) => (r.source === "Đăng ký từ form" ? [res[i]] : []));
    expect(form).toHaveLength(2); expect(form.every(r => r.label === "B" && r.band === "B+" && r.provisional)).toBe(true);
    expect(ps.every(p => /^0900\d{6}$/.test(p.phone))).toBe(true);
    const dnc = rows.filter(r => r.master.profile.doNotContact === "Có").map(r => r.id);
    expect(dnc).toHaveLength(2); expect(ps.filter(p => p.flags.doNotCall).map(p => p.id)).toEqual(dnc);
  });
  it("master data đúng danh tính của chính merchant, không chữ demo/mô phỏng/giả lập", () => {
    const rows = db.raw.prepare("SELECT id, store_name, owner_name, phone, address, master_data FROM merchants").all() as
      { id: string; store_name: string; owner_name: string; phone: string; address: string; master_data: string }[];
    expect(rows).toHaveLength(62);
    for (const r of rows) {
      const m = JSON.parse(r.master_data) as MasterData, s = m.stores[0].data;
      expect([r.id, m.profile.ownerName, m.profile.phone, s.storeName, s.address]).toEqual([r.id, r.owner_name, r.phone, r.store_name, r.address]);
      expect([r.id, r.master_data.match(/demo|mô phỏng|giả lập/i)?.[0]]).toEqual([r.id, undefined]);
    }
    const ps = profile.list(), ids = (k: "walletId" | "serial" | "simId") => ps.flatMap(p => [p.master!.profile[k], ...p.master!.stores.map(s => s.data[k])].filter(v => v !== undefined));
    for (const k of ["walletId", "serial", "simId"] as const) expect([k, ids(k).length - new Set(ids(k)).size]).toEqual([k, 0]); // no two merchants share an id
    expect(ids("simId").length).toBeGreaterThan(30);
    expect(ps.filter(p => (p.master!.profile.doNotContact === "Có") !== p.flags.doNotCall).map(p => p.id)).toEqual([]); // master guardrail = live flag
    expect(profile.get("M-000012")!.master!.profile.doNotContact).toBe("Có");
    const loc = new Map(loc29().merchants.map(m => [m.id, m.birthYear]));
    expect(ps.slice(0, 32).map(p => [p.id, p.master!.profile.ownerAge])).toEqual(ps.slice(0, 32).map(p => {
      const y = loc.get(p.id) ?? (p.id === "M-H00003" ? 1958 : undefined); return [p.id, y && 2026 - y];
    }));
    for (const id of Object.keys(ARCHETYPE_OF)) {
      const m = profile.get(id)!.master!;
      expect([m.source, m.createdAt, m.profile.walletId, m.stores.length, m.stores[0].code]).toEqual(["Minh họa", undefined, `WALLET-${id}`, 1, `CH-${id}`]);
      expect(["ward", "street", "houseNumber"].filter(k => k in m.stores[0].data)).toEqual([]);
    }
  });
  it("demo seed #26: M4B-000014 SIM đã hết hạn nên loa im; M4B-000009 (A) / M4B-000010 (B) SIM hết hạn trong 7 ngày; traffic nền không đụng", () => {
    expect(SIM_STORY).toEqual({ "M4B-000014": -1, "M4B-000009": 6, "M4B-000010": 6 });
    const dead = profile.get("M4B-000014")!;
    expect(dead.device).toMatchObject({ soundboxOnline: false, offlineSinceDays: 1, simExpiresInDays: -1 }); // silent since the SIM lapsed
    expect(dead.master!.stores[0].data).toMatchObject({ simRenewal: "Không gia hạn", connectivity: "Mất kết nối" });
    for (const [id, g, channel] of [["M4B-000014", "C", null], ["M4B-000009", "A", "in_app"], ["M4B-000010", "B", "ai_call"]] as const) {
      const p = profile.get(id)!;
      expect([id, scoreAbc(p.master).label, HERO_IDS.has(id)]).toEqual([id, g, true]);
      if (channel) {
        expect(p.device.soundboxOnline).toBe(true); expect(p.device.simExpiresInDays).toBeGreaterThan(0); expect(p.device.simExpiresInDays).toBeLessThanOrEqual(7);
        expect(planTouch(p, NOW, db.repos.settings.get()).touch).toMatchObject({ trigger: "sim_expiring", channel });
      }
    }
  });
  it("hero: chỉ M-H00003 cần vá câu chuyện (SIM được gia hạn hộ, ticket cần FO)", () => {
    expect(Object.keys(HERO_PATCH)).toEqual(["M-H00003"]);
    expect(profile.get("M-H00003")!.master!.stores[0].data).toMatchObject({ simRenewal: "Được gia hạn hộ", ticketResult: "Cần FO" });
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
    db.repos.settings.put({ ...db.repos.settings.get(), maxProactiveCalls30d: 1 }, "ops", "thử nghiệm reset");
    merchants.setDnc("M-H00001", true, "lý do thử", "ops");
    expect(db.reset()).toBe(62);
    expect(profile.get("M-H00001")!.flags.doNotCall).toBe(false);
    expect(db.repos.settings.get().maxProactiveCalls30d).toBe(1);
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
