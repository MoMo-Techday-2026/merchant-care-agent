import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decide, scoreAbc, type MasterData } from "@mca/shared";

type Row = { id: string; source: MasterData["source"]; createdAt: string; master: MasterData };
const ROWS: Row[] = JSON.parse(readFileSync(new URL("../seed/m4b30.json", import.meta.url), "utf8"));
const master = (id: string) => ROWS.find(r => r.id === id)!.master;

// [id, label, band, provisional, S, W, W12] — xlsx "Kết quả v13" tab (team, 27/11)
const EXPECTED: [string, "A"|"B"|"C", "B+"|"B-"|undefined, boolean, number, number, number][] = [
  ["M4B-000016","A",undefined,false,1.38,46.5,38.5], ["M4B-000007","A",undefined,false,1.38,46.5,38.5], ["M4B-000004","A",undefined,false,1.38,46.5,38.5],
  ["M4B-000024","A",undefined,false,1.37,48.0,38.5], ["M4B-000020","A",undefined,false,1.37,48.0,38.5], ["M4B-000011","A",undefined,false,1.37,48.0,38.5],
  ["M4B-000027","A",undefined,false,1.37,48.0,38.5], ["M4B-000021","A",undefined,false,1.36,46.5,38.5], ["M4B-000009","A",undefined,false,1.36,46.5,38.5],
  ["M4B-000022","A",undefined,false,1.35,48.0,38.5], ["M4B-000019","A",undefined,false,1.34,43.5,35.5], ["M4B-000001","A",undefined,false,1.32,43.5,35.5],
  ["M4B-000015","A",undefined,false,1.29,32.5,27.5], ["M4B-000018","A",undefined,false,0.96,20.0,13.0],
  ["M4B-AF9D005450","B","B+",true,0.47,3.5,0.0], ["M4B-88590026EB","B","B+",true,0.47,3.5,0.0],
  ["M4B-000023","B",undefined,false,0.15,54.0,44.5], ["M4B-000013","B",undefined,false,0.15,54.0,44.5], ["M4B-000026","B",undefined,false,0.12,52.5,44.5],
  ["M4B-000002","B",undefined,false,0.12,54.0,44.5], ["M4B-000010","B",undefined,false,0.11,52.5,44.5], ["M4B-000008","B",undefined,false,0.10,52.5,44.5],
  ["M4B-000005","B",undefined,false,0.10,49.5,41.5],
  ["M4B-000028","C",undefined,false,-1.15,45.0,35.5], ["M4B-000017","C",undefined,false,-1.22,43.5,35.5], ["M4B-000025","C",undefined,false,-1.22,43.5,35.5],
  ["M4B-000014","C",undefined,false,-1.22,43.5,35.5], ["M4B-000006","C",undefined,false,-1.22,43.5,35.5], ["M4B-000003","C",undefined,false,-1.22,43.5,35.5],
  ["M4B-000012","C",undefined,false,-1.22,43.5,35.5],
];

describe("m4b30.json (convert-v13 output)", () => {
  it("30 merchants, masked phones, no mid, multi-store split", () => {
    expect(ROWS).toHaveLength(30);
    for (const r of ROWS) {
      expect(r.master.profile.phone).toMatch(/^0900002\d{3}$/);
      expect(JSON.stringify(r)).not.toContain('"mid"');
    }
    expect(master("M4B-000024").stores.map(s => s.code)).toEqual(["CH-0024-01", "CH-0024-02", "CH-0024-03"]);
  });
});

describe("scoreAbc reproduces the team's v13 result tab", () => {
  it.each(EXPECTED)("%s → %s %s", (id, label, band, provisional, S, W, W12) => {
    const r = scoreAbc(master(id));
    expect([r.label, r.band, r.provisional, r.coverage, r.coverage12]).toEqual([label, band, provisional, W, W12]);
    expect(Math.abs(r.score - S)).toBeLessThanOrEqual(0.006);
    if (label === "C") { expect(r.rule).toBe("C1"); expect(r.reasons[0]).toMatch(/^Luật cứng C1 · /); }
    if (band === "B+") expect(r.rule).toBe("DEFAULT");
  });

  it("distribution A 14 · B 7 · B+ 2 · C 7", () => {
    const n: Record<string, number> = {};
    for (const r of ROWS) { const x = scoreAbc(r.master); n[x.band ?? x.label] = (n[x.band ?? x.label] ?? 0) + 1; }
    expect(n).toEqual({ A: 14, B: 7, "B+": 2, C: 7 });
  });

  it("A reasons match the xlsx '3 lý do chính' wording", () => {
    expect(scoreAbc(master("M4B-000016")).reasons).toEqual(["K1 Kết quả ticket (+2)", "K2 Gia hạn SIM (+2)", "K3 Kết quả map loa (+2)"]);
  });
});

describe("what-ifs on real rows", () => {
  it("B archetype after one self-fixed call → B+, not A", () => {
    const { K4: _, ...s } = scoreAbc(master("M4B-000026")).signals;
    const r = decide({ ...s, K1: 2, H10: 1.5, H11: 1 });
    expect([r.label, r.band]).toEqual(["B", "B+"]);
    expect(r.score).toBeCloseTo(0.43, 2);
  });
  it("A archetype after one guided call (K1 0, K4 −1) stays A", () => {
    const r = decide({ ...scoreAbc(master("M4B-000004")).signals, K1: 0, K4: -1 });
    expect(r.label).toBe("A");
    expect(r.score).toBeCloseTo(1.09, 2);
  });
});
