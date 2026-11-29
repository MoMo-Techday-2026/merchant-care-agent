import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decide, scoreAbc, type MasterData } from "@mca/shared";

type Row = { id: string; source: MasterData["source"]; createdAt: string; master: MasterData };
const ROWS: Row[] = JSON.parse(readFileSync(new URL("../seed/m4b30.json", import.meta.url), "utf8"));
const master = (id: string) => ROWS.find(r => r.id === id)!.master;
const pct = (p: number) => Math.round(p * 100);
const FORM = ["M4B-88590026EB", "M4B-AF9D005450"];

describe("m4b30.json (convert-v13 output, bộ trường 29/11)", () => {
  it("30 merchants, masked phones, no mid, multi-store split, no v13-only keys", () => {
    expect(ROWS).toHaveLength(30);
    for (const r of ROWS) {
      expect(r.master.profile.phone).toMatch(/^0900002\d{3}$/);
      expect(JSON.stringify(r)).not.toMatch(/"(mid|walletYears|annualRevenue|ekycMethod|registeredBy|segment|phoneHotspot|speakerResponse|saleNoteStatus|monthsAsMerchant|revenueMethod)"/);
    }
    expect(master("M4B-000024").stores.map(s => s.code)).toEqual(["CH-0024-01", "CH-0024-02", "CH-0024-03"]);
    expect([master("M4B-000001").profile.monthsOnMoMo, master("M4B-000001").stores[0]!.data.monthlyRevenue]).toEqual([24, 30_000_000]); // 2 năm, 360 triệu/năm
  });
});

// Doc "Chạy trên dữ liệu thật (file v13, model v2)": 14 A · 9 B · 7 C; 28 Cao (7 C by hard rule); all 9 B lean A.
describe("model v2 on the 30 v13 MIDs", () => {
  const res = ROWS.map(r => ({ id: r.id, ...scoreAbc(r.master) }));
  it("14 A · 9 B · 7 C, every MID labelled; 28 with Cao confidence", () => {
    const n = { A: 0, B: 0, C: 0 };
    for (const r of res) n[r.label]++;
    expect(n).toEqual({ A: 14, B: 9, C: 7 });
    expect(res.filter(r => r.confidence.level === "Cao")).toHaveLength(28);
    expect(res.filter(r => r.confidence.level !== "Cao").map(r => r.id).sort()).toEqual(FORM);
  });
  it("7 C all by hard rule (C1–C3 all met), 93–95%, M −1,37 to −1,29", () => {
    const c = res.filter(r => r.label === "C");
    for (const r of c) { expect([r.rule, r.hard]).toEqual(["C1", ["C1", "C2", "C3"]]); expect(r.reasons[0]).toMatch(/^Luật cứng: /); }
    expect([Math.min(...c.map(r => pct(r.probs.C))), Math.max(...c.map(r => pct(r.probs.C)))]).toEqual([93, 95]);
    expect([Math.min(...c.map(r => r.M)), Math.max(...c.map(r => r.M))].map(m => +m.toFixed(2))).toEqual([-1.37, -1.29]);
  });
  it("14 A: 87–97%, M +1,12 to +1,51; M4B-000018 A ~87%", () => {
    const a = res.filter(r => r.label === "A");
    expect([Math.min(...a.map(r => pct(r.probs.A))), Math.max(...a.map(r => pct(r.probs.A)))]).toEqual([87, 97]);
    expect([Math.min(...a.map(r => r.M)), Math.max(...a.map(r => r.M))].map(m => +m.toFixed(2))).toEqual([1.12, 1.51]);
    const r18 = res.find(r => r.id === "M4B-000018")!;
    expect([r18.label, pct(r18.probs.A), r18.rule]).toEqual(["A", 87, "SCORE"]);
    expect(r18.top.map(t => t.text)).toEqual(["Map loa: Tự map, 1 giờ", "Tự cấu hình WiFi cho loa", "Liên kết tài khoản hộ kinh doanh: Tự liên kết"]);
  });
  it("9 B: 53–88%, M +0,10 to +1,00, all lean A", () => {
    const b = res.filter(r => r.label === "B");
    expect(b.every(r => r.lean === "A")).toBe(true);
    expect([Math.min(...b.map(r => pct(r.probs.B))), Math.max(...b.map(r => pct(r.probs.B)))]).toEqual([53, 88]);
    expect([Math.min(...b.map(r => r.M)), Math.max(...b.map(r => r.M))].map(m => +m.toFixed(2))).toEqual([0.10, 1.00]);
  });
  it("the two form sign-ups: B 53% (A 38%), Thấp, only 'mua in-app'; ask K3, H12", () => {
    for (const id of FORM) {
      const r = res.find(x => x.id === id)!;
      expect([r.label, pct(r.probs.B), pct(r.probs.A), r.confidence.level, r.lean, r.signals]).toEqual(["B", 53, 38, "Thấp", "A", { P4: 1 }]);
      expect(r.askNext.map(a => a.code)).toEqual(["K3", "H12"]);
      expect(r.reasons).toEqual(["Dữ liệu còn ít, chưa đủ để xếp A", "Mua loa: Tự mua in-app"]);
    }
  });
  it("A reasons: the three strongest signals, in plain words", () => {
    expect(scoreAbc(master("M4B-000016")).reasons).toEqual(["Ticket gần nhất: Tự xử lý", "Gia hạn SIM: Tự trước hạn", "Map loa: Tự map, 1 giờ"]);
  });
  it("no store label differs from its MID here (no non-owner store with its own data ≥ 4 disagrees)", () => {
    expect(res.flatMap(r => r.stores)).toEqual([]);
  });
});

describe("what-ifs on real rows", () => {
  it("A archetype after one guided call (K1 0, K4 −1) stays A", () => {
    expect(decide({ ...scoreAbc(master("M4B-000004")).signals, K1: 0, K4: -1 }).label).toBe("A");
  });
  it("A archetype with a C event in the last 30 days → B, lean A", () => {
    expect(scoreAbc(master("M4B-000004"), { recentC: "hướng dẫn chưa xong" })).toMatchObject({ label: "B", rule: "CAP30", lean: "A" });
  });
});
