import { describe, it, expect } from "vitest";
import { planTouch, routeFor, scoreAbc, stageOf, type Group, type MasterData } from "@mca/shared";
import { openDb } from "./db.js";
import { HERO_PATCH, loc29, SEED_SLA_HOLD_MIN } from "../seed/seed.js";
import { ARCHETYPE_OF, m4b30 } from "../seed/archetype.js";
import { HERO_IDS, SIM_STORY } from "../seed/heroes.js";

const NOW = new Date("2026-11-27T05:00:00Z");
const db = openDb(":memory:", () => NOW), { profile, merchants } = db.repos;

describe("seed: 29 base + 4 heroes + v13 30 + 3 threshold-story merchants", () => {
  it("66 merchant, hero trước; FK đủ; ledger không có giao dịch tương lai; ai cũng có master data", () => {
    const ps = profile.list();
    expect(ps).toHaveLength(67); expect(ps.slice(0, 4).map(p => p.id)).toEqual(["M-H00001", "M-H00002", "M-H00003", "M-H00004"]);
    expect(db.raw.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(db.raw.prepare("SELECT count(*) n FROM transactions WHERE at > ?").get(NOW.toISOString())).toMatchObject({ n: 0 });
    expect(ps.every(p => p.master)).toBe(true);
  });
  it("ticket mẫu chưa xong: hạn tính từ giờ reset, không ticket nào quá SLA trong 4 giờ đầu; ticket đã xong giữ nguyên", () => {
    const at = (min: number) => new Date(NOW.getTime() + min * 60_000);
    expect(db.repos.handoffs.list(false, undefined, at(SEED_SLA_HOLD_MIN - 1)).filter(h => h.overdue)).toEqual([]);
    expect(db.repos.views.dashboard().handoffs.overdue).toBe(0);
    const open = db.repos.handoffs.list(false, undefined, NOW).filter(h => !h.doneAt);
    expect(open.length).toBeGreaterThan(10);
    expect(open.every(h => h.slaDueAt >= at(SEED_SLA_HOLD_MIN).toISOString())).toBe(true);
    expect(open.find(h => h.to === "FO" && h.merchantId === "M4B-000003")!.slaDueAt).toBe(at(2880 - 95).toISOString()); // a long SLA keeps created + SLA
    expect(db.raw.prepare("SELECT count(*) AS n FROM handoffs WHERE status = 'done' AND sla_due_at < ?").get(NOW.toISOString())).not.toEqual({ n: 0 }); // history keeps its real deadlines
  });
  it("33 merchant cũ: nhóm v13 = archetype; hero B/A/C/B", () => {
    expect(Object.keys(ARCHETYPE_OF)).toHaveLength(34);
    for (const [id, g] of Object.entries(ARCHETYPE_OF)) expect([id, profile.get(id)!.segment!.group]).toEqual([id, g]);
    expect(["M-H00001", "M-H00002", "M-H00003", "M-H00004"].map(id => profile.get(id)!.segment!.group)).toEqual(["B", "A", "C", "B"]);
  });
  it("hàng chờ duyệt có 2 hồ sơ form: B nghiêng A, độ tin cậy Thấp 53%", () => {
    const form = m4b30().filter(r => r.source === "Đăng ký từ form").map(r => r.id), review = merchants.rows({ review: true });
    expect(form).toHaveLength(2);
    expect(review.filter(r => form.includes(r.id)).map(r => [r.group, r.lean, r.confidence])).toEqual([["B", "A", { level: "Thấp", pct: 53 }], ["B", "A", { level: "Thấp", pct: 53 }]]);
    expect(review.every(r => r.reviewAudit || r.confidence.level === "Thấp" || r.confidence.pct < 70)).toBe(true); // + today's random sample, tagged
    expect(review.filter(r => r.reviewAudit).every(r => r.confidence.level !== "Thấp" && r.confidence.pct >= 70)).toBe(true);
  });
  it("30 merchant v13: A 14 · B 9 (2 form = B 53% Thấp) · C 7; SĐT 0900xxxxxx; xin ngừng liên hệ → do_not_call", () => {
    const rows = m4b30(), ps = rows.map(r => profile.get(r.id)!), res = ps.map(p => scoreAbc(p.master));
    expect(ps.every(Boolean)).toBe(true);
    expect(["A", "B", "C"].map(g => res.filter(r => r.label === g).length)).toEqual([14, 9, 7]);
    const form = rows.flatMap((r, i) => (r.source === "Đăng ký từ form" ? [res[i]] : []));
    expect(form).toHaveLength(2); expect(form.every(r => r.label === "B" && r.lean === "A" && r.confidence.level === "Thấp")).toBe(true);
    expect(ps.every(p => /^0900\d{6}$/.test(p.phone))).toBe(true);
    const dnc = rows.filter(r => r.master.profile.doNotContact === "Có").map(r => r.id);
    expect(dnc).toHaveLength(2); expect(ps.filter(p => p.flags.doNotCall).map(p => p.id)).toEqual(dnc);
  });
  it("master data đúng danh tính của chính merchant, không có chữ đánh dấu dữ liệu mẫu", () => {
    const rows = db.raw.prepare("SELECT id, store_name, owner_name, phone, address, master_data FROM merchants").all() as
      { id: string; store_name: string; owner_name: string; phone: string; address: string; master_data: string }[];
    expect(rows).toHaveLength(67);
    for (const r of rows) {
      const m = JSON.parse(r.master_data) as MasterData, s = m.stores[0].data;
      expect([r.id, m.profile.ownerName, m.profile.phone, s.storeName, s.address]).toEqual([r.id, r.owner_name, r.phone, r.store_name, r.address]);
      expect([r.id, r.master_data.match(/demo|mô phỏng|giả lập/i)?.[0]]).toEqual([r.id, undefined]);
    }
    const ps = profile.list(), ids = (k: "walletId" | "serial" | "simId" | "phone") => ps.flatMap(p => [p.master!.profile[k], ...p.master!.stores.map(s => s.data[k])].filter(v => v !== undefined));
    for (const k of ["walletId", "serial", "simId", "phone"] as const) expect([k, ids(k).length - new Set(ids(k)).size]).toEqual([k, 0]); // no two merchants share an id or a phone
    expect(ids("simId").length).toBeGreaterThan(30);
    expect(ps.filter(p => (p.master!.profile.doNotContact === "Có") !== p.flags.doNotCall).map(p => p.id)).toEqual([]); // master guardrail = live flag
    expect(profile.get("M-000012")!.master!.profile.doNotContact).toBe("Có");
    const loc = new Map(loc29().merchants.map(m => [m.id, m.birthYear]));
    expect(ps.slice(0, 33).map(p => [p.id, p.master!.profile.ownerAge])).toEqual(ps.slice(0, 33).map(p => {
      const y = loc.get(p.id) ?? (p.id === "M-H00003" ? 1958 : undefined); return [p.id, y && 2026 - y];
    }));
    for (const id of Object.keys(ARCHETYPE_OF)) {
      const m = profile.get(id)!.master!;
      expect([m.source, m.createdAt, m.profile.walletId, m.stores.length, m.stores[0].code]).toEqual(["Minh họa", undefined, `WALLET-${id}`, 1, `CH-${id}`]);
      const s = m.stores[0].data; // address parts come from the merchant's own one-line address
      expect([id, String(s.address).startsWith(`${s.houseNumber} ${s.street},`), String(s.ward).startsWith("Phường ")]).toEqual([id, true, true]);
    }
  });
  it("dữ liệu nhất quán giữa các màn: kết nối loa, ngày nhận loa, ngủ đông, merchant mới đã điều phối, tên, địa chỉ, ô trống < 2%", () => {
    const ps = profile.list(), devs = db.raw.prepare("SELECT merchant_id AS mid, serial, online FROM devices").all() as { mid: string; serial: string; online: number }[];
    for (const p of ps) for (const { data } of p.master!.stores) { // Master Data "Trạng thái kết nối" = the device row Merchant 360 shows
      const d = devs.find(x => x.mid === p.id && x.serial === data.serial);
      if (d) expect([p.id, data.connectivity]).toEqual([p.id, d.online ? "Đang kết nối" : "Mất kết nối"]);
    }
    const hasDev = new Set(devs.map(d => d.mid));
    expect(ps.filter(p => hasDev.has(p.id) !== !!p.lifecycle.deliveredAt).map(p => p.id)).toEqual([]); // a speaker ⇔ a delivery date (M-000007 "chưa có loa" bug)
    expect(ps.filter(p => !p.device.soundboxOnline && !p.lifecycle.mappedAt).map(p => p.id)).toEqual([]); // "loa mất kết nối" only for a speaker that was set up
    expect(ps.filter(p => stageOf(p, NOW) === "DORMANT").length).toBeGreaterThanOrEqual(2);
    const fresh = merchants.rows({ review: false }).filter(r => r.orchestration);
    expect(fresh.length).toBeGreaterThanOrEqual(3);
    for (const r of fresh) {
      const p = profile.get(r.id)!;
      expect([p.id, r.orchestration!.status, (NOW.getTime() - Date.parse(p.lifecycle.purchasedAt)) / 864e5 <= 7]).toEqual([p.id, "done", true]);
      expect(db.raw.prepare("SELECT route FROM orchestrations WHERE merchant_id = ?").get(p.id)).toEqual({ route: routeFor(p, p.segment!) });
    }
    const users = db.raw.prepare("SELECT name FROM users").all() as { name: string }[];
    expect([...ps.map(p => p.ownerName), ...users.map(u => u.name)].filter(n => /^mai$/i.test(n.split(" ").at(-1)!))).toEqual([]); // the assistant is "Mai"
    const rows = db.raw.prepare("SELECT id, province, district, address FROM merchants").all() as { id: string; province: string; district: string; address: string }[];
    expect(rows.filter(r => r.province !== "TP.HCM" && /Quận 7|Q\.7/.test(r.district + r.address)).map(r => r.id)).toEqual([]);
    // new fields the source does not fill yet stay blank (the v13 results assume it): "Số tháng làm Merchant", "Hình thức nhận doanh thu"
    const PENDING = ["monthsAsMerchant", "revenueMethod"], items = db.repos.master.page({ page: 1, size: 500 }).items;
    expect(items.every(r => PENDING.every(k => r.values[k as keyof typeof r.values]!.replace(/CH-[\w-]+: /g, "").split(" · ").every(v => v === "Chưa có dữ liệu")))).toBe(true);
    const cells = items.flatMap(r => Object.entries(r.values).filter(([k]) => !PENDING.includes(k)).map(([, v]) => v));
    expect(cells.filter(v => v.includes("Chưa có dữ liệu")).length / cells.length).toBeLessThan(0.02);
  });
  it("seed câu chuyện SIM: M4B-000014 SIM đã hết hạn nên loa im; M4B-000009 (A) / M4B-000010 (B) SIM hết hạn trong 7 ngày; traffic nền không đụng", () => {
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
    expect(h3.segment!.group).toBe("C"); expect(planTouch(h3, NOW, db.repos.settings.get()).touch).toMatchObject({ trigger: "sim_expiring", channel: "ai_call" }); // C is called proactively too
    expect(db.repos.calls.startOutbound("seed-h3", "M-H00003")).toMatchObject({ trigger: "sim_expiring", direction: "outbound" }); // the planned AI call about the SIM
  });
  it("M-H00004 Quán Bún Chị Trang: nhóm B, 4 số 6784, SIM còn 2 ngày → AI gọi gia hạn SIM; không bị gọi nền", () => {
    const h4 = profile.get("M-H00004")!;
    expect([h4.storeName, h4.salutation, h4.idLast4, h4.segment!.group, h4.device.simExpiresInDays]).toEqual(["Quán Bún Chị Trang", "chị Trang", "6784", "B", 2]);
    expect(planTouch(h4, NOW, db.repos.settings.get()).touch).toMatchObject({ trigger: "sim_expiring", channel: "ai_call", reason: "SIM hết hạn sau 2 ngày" });
    expect(db.repos.calls.startOutbound("seed-h4", "M-H00004")).toMatchObject({ trigger: "sim_expiring", direction: "outbound" });
    expect(HERO_IDS.has("M-H00004")).toBe(true); // background and replayed traffic never spend its call or renew its SIM
  });
  it("reset: dựng lại sạch, settings (và audit settings) sống sót", () => {
    db.repos.settings.put({ ...db.repos.settings.get(), maxProactiveCalls30d: 1 }, "ops", "thử nghiệm reset");
    merchants.setDnc("M-H00001", true, "lý do thử", "ops");
    expect(db.reset()).toBe(67);
    expect(profile.get("M-H00001")!.flags.doNotCall).toBe(false);
    expect(db.repos.settings.get().maxProactiveCalls30d).toBe(1);
    expect(db.repos.audit.list("settings")).toHaveLength(1); expect(db.repos.audit.list("merchant")).toHaveLength(0);
    db.repos.settings.put({ ...db.repos.settings.get(), maxProactiveCalls30d: 2 }, "ops", "trả về mặc định");
  });
  it("phân bố A/B/C của 29 merchant mẫu so với nhóm gốc trên Hub", () => {
    const hub = new Map(loc29().merchants.map(m => [m.id, m.hubGroup as Group]));
    const ours = profile.list().filter(p => hub.has(p.id)), count = (g: Group) => ours.filter(p => p.segment!.group === g).length;
    const changed = ours.filter(p => p.segment!.group !== hub.get(p.id));
    const hubCount = (g: Group) => [...hub.values()].filter(x => x === g).length;
    console.log(`Phân bố A/B/C của 29 merchant mẫu: A=${count("A")} B=${count("B")} C=${count("C")}  |  Hub gốc: A=${hubCount("A")} B=${hubCount("B")} C=${hubCount("C")}\n`
      + `Đổi nhóm (${changed.length}): ${changed.map(p => `${p.id} ${p.storeName} ${hub.get(p.id)}→${p.segment!.group} (${p.segment!.rule})`).join("; ")}`);
    expect(ours).toHaveLength(29); expect(count("A") + count("B") + count("C")).toBe(29);
  });
});
