import { describe, expect, it } from "vitest";
import { decide, scoreAbc } from "./abc.js";
import type { MasterData } from "./master.js";

// Docx "Ví dụ tính tay" (c = 1).
const M5 = { K3: 2, P1: 1, P2: 1, P3: 0.5, P4: 1, P6: 1 };

describe("decide — docx worked examples", () => {
  it("M4: new, Sale-mapped → B, provisional", () => {
    const r = decide({ K3: -1, P1: 1, P2: 1, P3: 0.5, P6: -0.5 });
    expect([r.label, r.band, r.provisional, r.coverage, r.rule]).toEqual(["B", undefined, true, 8.5, "DEFAULT"]);
    expect(r.score).toBeCloseTo(-0.08, 2);
  });
  it("M5: S ≥ 0.8 but one layer-1–2 positive → B+, provisional", () => {
    const r = decide(M5);
    expect([r.label, r.band, r.provisional, r.coverage]).toEqual(["B", "B+", true, 10]);
    expect(r.score).toBeCloseTo(0.89, 2);
  });
  it("M5 + one self-fixed ticket (K1 +2) → A (the call changes the group)", () => {
    const r = decide({ ...M5, K1: 2 });
    expect([r.label, r.provisional, r.coverage, r.rule]).toEqual(["A", false, 14, "SCORE"]);
    expect(r.score).toBeCloseTo(1.14, 2);
    expect(r.reasons).toEqual(["K1 Kết quả ticket (+2)", "K3 Kết quả map loa (+2)", "P6 Kênh mua loa (+1)"]);
  });
  it("M3: hard rules C1, C3 → C, rule C1", () => {
    const r = decide({ K1: -2, K2: -2, K3: -2, K4: -2, H3: -1.5, H12: -1, P3: -1, P4: -0.5, P6: -0.5 }, ["C3", "C1"]);
    expect([r.label, r.rule]).toEqual(["C", "C1"]);
    expect(r.reasons.slice(0, 3)).toEqual([expect.stringMatching(/^Luật cứng C1 · .+/), expect.stringMatching(/^Luật cứng C3 · .+/), "K1 Kết quả ticket (-2)"]);
  });
  it("profile-only bad → B−, never C (needs a layer-1 signal ≤ −1)", () => {
    expect(decide({ P2: -0.5, P3: -1, P4: -1, P6: -0.5 }).label).toBe("B");
    const r = decide({ H3: -1.5, H10: -1.5, H12: -1, P3: -1, P4: -1, P6: -0.5 });
    expect(r.score).toBeLessThanOrEqual(-0.6);
    expect([r.label, r.band]).toEqual(["B", "B-"]);
    expect(decide({ K1: -2, H3: -1.5, H10: -1.5, H12: -1 }).label).toBe("C");
  });
});

describe("scoreAbc", () => {
  it("no master → B, DEFAULT, provisional, score 0", () => {
    expect(scoreAbc(undefined)).toMatchObject({ label: "B", rule: "DEFAULT", provisional: true, score: 0, coverage: 0 });
  });

  const one = (data: MasterData["stores"][number]["data"], profile = {}): MasterData => ({ source: "Minh họa", profile, stores: [{ code: "CH-1", data }] });
  it("C1 counts 'Làm thay từ xa' (docx), case-insensitive", () => {
    const r = scoreAbc(one({ ticketResult: "Làm thay từ xa", repeatCalls7: 1 }));
    expect([r.label, r.rule, r.signals.K1, r.signals.K4]).toEqual(["C", "C1", -2, -1]);
  });
  it("C2/C3 thresholds", () => {
    expect(scoreAbc(one({ foGuideVisits: 2 })).rule).toBe("C2");
    expect(scoreAbc(one({ repeatCalls7: 2 })).rule).toBe("C3");
    expect(scoreAbc(one({ repeatCalls7: 1 })).label).toBe("B");
  });
  it("multi-store: mean s over stores with data; hard rule needs at least half the stores", () => {
    const m: MasterData = { source: "Minh họa", profile: { walletYears: 4 }, stores: [
      { code: "a", data: { simRenewal: "Tự trước hạn", repeatCalls7: 3 } }, { code: "b", data: { simRenewal: "Tự sau hạn" } }, { code: "c", data: {} }] };
    const r = scoreAbc(m);
    expect([r.signals.K2, r.signals.P2, r.signals.K4]).toEqual([1, 1, -2]);
    expect(r.rule).not.toBe("C3"); // 1 of 3 stores
    m.stores.pop();
    expect(scoreAbc(m).rule).toBe("C3"); // 1 of 2
  });
  it("reads profile keys, P8 only once normalized, P9 never", () => {
    expect(scoreAbc(one({ purchaseChannel: "Chưa mua loa", saleNote: "Chủ tự sử dụng app", saleNoteStatus: "Chưa chuẩn hóa" }, { ownerAge: 30 })).signals).toEqual({});
    expect(scoreAbc(one({ saleNote: "Chủ tự sử dụng app", saleNoteStatus: "Đã chuẩn hóa" }, { appVersion: "4.0.10" })).signals).toEqual({ P8: 1, P3: -1 });
  });

  describe("fix round 1 — input hardening", () => {
    it("I1 missing stores / profile do not crash", () => {
      expect(scoreAbc({ source: "x" } as unknown as MasterData)).toMatchObject({ label: "B", provisional: true });
      expect(scoreAbc({ source: "x", stores: [{ code: "a" }] } as unknown as MasterData).signals).toEqual({});
      expect(scoreAbc({ source: "Minh họa", profile: { walletYears: 4 }, stores: [] } satisfies MasterData).signals).toEqual({ P2: 1 });
    });
    it("I1 numeric strings fire the hard rules; garbage text does not", () => {
      expect(scoreAbc(one({ foGuideVisits: "2" as never })).rule).toBe("C2");
      expect(scoreAbc(one({ repeatCalls7: " 2 " as never })).rule).toBe("C3");
      expect(scoreAbc(one({ repeatCalls7: "abc" as never })).signals).toEqual({});
    });
    it("I1 NaN/Infinity are missing: never force C", () => {
      const r = scoreAbc(one({ selfRecoveryMinutes: NaN, guideCallMinutes: Infinity, featuresUsed: NaN, firstTransactionHours: NaN }));
      expect([r.label, r.signals]).toEqual(["B", {}]);
      expect(decide({ K1: NaN }).score).toBe(0);
    });
    it("I1 booleans read as Có/Không (K3 stays -2, not +2)", () => {
      expect(scoreAbc(one({ mappedBy: "Tự map", foInstall: true as never })).signals.K3).toBe(-2);
      expect(scoreAbc(one({ mappedBy: "Tự map", foInstall: false as never })).signals.K3).toBe(1);
    });
    it("I3 FO is a whole word: form/inform do not trip C1; 'Cần FO' and 'làm thay' still do", () => {
      expect(scoreAbc(one({ ticketResult: "Đã gửi form hướng dẫn", repeatCalls7: 1 })).rule).not.toBe("C1");
      expect(scoreAbc(one({ ticketResult: "Đã inform khách", foGuideVisits: 1 })).rule).not.toBe("C1");
      expect(scoreAbc(one({ ticketResult: "Cần FO", foGuideVisits: 1 })).rule).toBe("C1");
      expect(scoreAbc(one({ ticketResult: "LÀM THAY từ xa", repeatCalls7: 1 })).rule).toBe("C1");
    });
    it("hard-rule chips carry a readable reason; DEFAULT only on provisional B; K5 reason is case-insensitive; NFD matches", () => {
      expect(scoreAbc(one({ foGuideVisits: 2 })).reasons[0]).toMatch(/^Luật cứng C2 · .*2 lượt FO/);
      expect(decide({ K1: -2 })).toMatchObject({ label: "C", rule: "SCORE" });
      expect(scoreAbc(one({ foInstall: "Có", foReason: "cài đặt", foGuideVisits: 2 })).signals.K5).toBe(-1);
      expect(scoreAbc(one({ ticketResult: "Làm thay từ xa".normalize("NFD"), repeatCalls7: 1 })).rule).toBe("C1");
    });
  });
});
