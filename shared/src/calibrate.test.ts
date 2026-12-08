import { describe, it, expect } from "vitest";
import { ABC_MODEL } from "./abc.js";
import { ABC_MODEL_VERSION, AUDIT_CAP, agentInputOf, auditPick, calibrate, checkThresholdRationale, cutPct, fmtThreshold, hash32, inReviewQueue, thresholdRationale, thresholdSignature, wilsonLow,
  type LabelQueue, type ReviewLabelInput, type ThresholdAgentInput } from "./calibrate.js";

const NOW = new Date("2026-12-09T03:00:00Z"), DAY = 86_400_000;
const ago = (days: number, hours = 0) => new Date(NOW.getTime() - days * DAY - hours * 3_600_000).toISOString();
const L = (aiPct: number, kept: boolean, o: Partial<ReviewLabelInput> = {}): ReviewLabelInput => ({ merchantId: "M-1", at: ago(1), aiGroup: "B", aiPct, opsGroup: kept ? "B" : "A",
  explicit: true, queue: "low", source: "ops", modelVersion: ABC_MODEL_VERSION, ...o });
/** The seeded history's shape (services/data/seed/reviewLabels.ts): [band, n, kept, queue]; 180 labels, one per merchant and day. */
const SHAPE: [number, number, number, LabelQueue][] = [[50, 18, 12, "low"], [55, 14, 10, "low"], [60, 33, 28, "low"], [65, 50, 48, "low"], [70, 31, 30, "audit"], [75, 18, 18, "audit"],
  [80, 6, 6, "audit"], [85, 4, 4, "audit"], [70, 3, 1, "none"], [75, 2, 0, "none"], [80, 1, 0, "none"]];
function shape(source: "ops" | "seed" = "seed"): ReviewLabelInput[] {
  let i = 0; const out: ReviewLabelInput[] = [];
  for (const [band, n, kept, queue] of SHAPE) for (let k = 0; k < n; k++, i++)
    out.push({ ...L(band + (i % 5), k < kept, { merchantId: `X-${i}`, at: ago(1 + (i * 13) % 59, i % 8), queue, source, explicit: queue !== "none" }) });
  return out;
}
const SEED = { sources: ["ops", "seed"] as const };
const live = (pct = 66, o: Partial<ReviewLabelInput> = {}) => L(pct, true, { merchantId: "M4B-5B1E7C20A4", at: NOW.toISOString(), ...o });

describe("calibrate: rule", () => {
  it("seed shape at 70% → lower to exactly 0.65 (Wilson 48/50 ≈ 0.865); + the live label 49/51; raise does not fire (70–74 at 30/31)", () => {
    const c = calibrate(shape(), 0.7, NOW, SEED);
    expect([c.code, c.proposed, c.direction, c.cut]).toEqual(["lower", 0.65, "lower", 70]);
    expect(c.proposed).toBe(0.65);
    expect(c.below).toMatchObject({ from: 65, to: 69, n: 50, kept: 48, seeded: 50, audit: 0 }); expect(c.below.low).toBeCloseTo(0.865, 3);
    expect(c.above).toMatchObject({ from: 70, to: 74, n: 31, kept: 30, audit: 31 });
    expect(c.bands.map(b => [b.from, b.to, b.n, b.kept])).toEqual([[0, 54, 18, 12], [55, 59, 14, 10], [60, 64, 33, 28], [65, 69, 50, 48], [70, 74, 31, 30], [75, 79, 18, 18], [80, 84, 6, 6], [85, 100, 4, 4]]);
    expect([c.counted, c.audit, c.seeded, c.reference, c.stale]).toEqual([174, 59, 174, 6, 0]);
    expect(c.deciding).toBe(c.below);
    expect(c.reason).toBe("Ở độ tin cậy 65–69%, Ops giữ nhãn AI 48/50 lượt duyệt; cận dưới 95% là 87%, đạt mức 80% để hạ ngưỡng.");
    const c2 = calibrate([...shape(), live()], 0.7, NOW, SEED);
    expect([c2.code, c2.below.n, c2.below.kept]).toEqual(["lower", 51, 49]); expect(c2.below.low).toBeCloseTo(0.868, 3);
  });
  it("65% → keep (no back-and-forth); 60% → raise 65%; 75% → lower 70%; 85% → not enough labels", () => {
    const ls = [...shape(), live()], at = (t: number) => calibrate(ls, t, NOW, SEED);
    expect([at(0.65).code, at(0.65).proposed]).toEqual(["keep", null]);
    expect(at(0.65).reason).toBe("Ngưỡng 65% đang phù hợp: ở 60–64% cận dưới 95% là 69%, chưa đạt 80% để hạ; ở 65–69% Ops giữ nhãn AI 96%, không cần nâng.");
    expect([at(0.6).code, at(0.6).proposed]).toEqual(["raise", 0.65]);
    expect([at(0.75).code, at(0.75).proposed]).toEqual(["lower", 0.7]);
    expect([at(0.85).code, at(0.85).proposed]).toEqual(["not_enough_labels", null]);
    expect(at(0.85).reason).toBe("Chưa đủ lượt duyệt để đề xuất: mỗi dải cần ít nhất 30 lượt, dải 80–84% mới có 6 và dải 85–89% mới có 4.");
  });
  it("raise wins when both rules fire; raise at 85% and lower at 60% stop at the bound", () => {
    const both = [...Array.from({ length: 30 }, (_, i) => L(66, true, { merchantId: `B${i}` })), ...Array.from({ length: 30 }, (_, i) => L(71, i < 20, { merchantId: `A${i}`, queue: "audit" }))];
    expect([calibrate(both, 0.7, NOW).code, calibrate(both, 0.7, NOW).proposed]).toEqual(["raise", 0.75]);
    const top = Array.from({ length: 30 }, (_, i) => L(86, i < 20, { merchantId: `T${i}`, queue: "audit" }));
    expect(calibrate(top, 0.85, NOW)).toMatchObject({ code: "at_bound", proposed: null, reason: "Ngưỡng đã ở giới hạn 85% (cho phép từ 60% đến 85%)." });
    const low = Array.from({ length: 40 }, (_, i) => L(57, true, { merchantId: `L${i}` }));
    expect(calibrate(low, 0.6, NOW)).toMatchObject({ code: "at_bound", proposed: null, direction: null, deciding: null });
  });
  it("manual for values off the 5-point grid or out of 60–85%; cutPct is float-safe", () => {
    for (const t of [0.653, 0.67, 0.3, 0.9]) expect([t, calibrate(shape(), t, NOW, SEED).code, calibrate(shape(), t, NOW, SEED).proposed]).toEqual([t, "manual", null]);
    expect(calibrate([], 0.653, NOW).reason).toBe("Ngưỡng 65,3% được đặt tay, không thuộc các mức 60%, 65%, …, 85%, nên hệ thống không tự đề xuất.");
    expect(calibrate([], 0.67, NOW).reason).toContain("Ngưỡng 67% được đặt tay");
    expect([cutPct(0.55), cutPct(0.653), cutPct(0.7), cutPct(0.7 - 0.05), cutPct(0.65)]).toEqual([55, 66, 70, 65, 65]);
    expect(0.55 * 100).not.toBe(55); // the float trap cutPct exists for
  });
  it("one step only, and the lowering needs strong evidence (Wilson ≥ 80%), the raise only the point rate", () => {
    const weak = Array.from({ length: 30 }, (_, i) => L(67, i < 26, { merchantId: `W${i}` })); // 87% kept, Wilson ≈ 0,70
    expect(calibrate(weak, 0.7, NOW).code).toBe("keep");
    expect(calibrate(weak, 0.7, NOW).reason).toContain("cận dưới 95% là 70%, chưa đạt 80% để hạ");
  });
});

describe("calibrate: inputs", () => {
  it("inReviewQueue equals the old rule for every integer pct and threshold 0,60…0,85; pinned/reviewed → out; audit → in", () => {
    for (const lc of [0.6, 0.65, 0.7, 0.75, 0.8, 0.85]) for (let pct = 0; pct <= 100; pct++) for (const level of ["Thấp", "Trung bình", "Cao"] as const) {
      const old = level === "Thấp" || pct < lc * 100;
      expect([lc, pct, level, inReviewQueue({ level, pct, pinned: false, reviewed: false, audit: false }, cutPct(lc))]).toEqual([lc, pct, level, old]);
    }
    expect(inReviewQueue({ level: "Thấp", pct: 40, pinned: true, reviewed: false, audit: true }, 70)).toBe(false);
    expect(inReviewQueue({ level: "Thấp", pct: 40, pinned: false, reviewed: true, audit: false }, 70)).toBe(false);
    expect(inReviewQueue({ level: "Cao", pct: 95, pinned: false, reviewed: false, audit: true }, 70)).toBe(true);
  });
  it("filters: window, default sources ['ops'], other model version → stale, non-explicit / outside the queue → not counted, one label per merchant and VN day", () => {
    const base = Array.from({ length: 30 }, (_, i) => L(66, true, { merchantId: `K${i}` }));
    const c = calibrate([...base, L(66, false, { merchantId: "old", at: ago(91) }), L(66, false, { merchantId: "future", at: new Date(NOW.getTime() + 60_000).toISOString() })], 0.7, NOW);
    expect([c.below.n, c.below.kept]).toEqual([30, 30]);
    expect(calibrate(shape(), 0.7, NOW)).toMatchObject({ code: "not_enough_labels", counted: 0, sources: ["ops"] }); // seeded history only counts when asked for
    const stale = calibrate(base.map(l => ({ ...l, modelVersion: "deadbeef" })), 0.7, NOW);
    expect([stale.code, stale.stale, stale.counted]).toEqual(["not_enough_labels", 30, 0]);
    expect(stale.reason).toMatch(/ 30 lượt cũ thuộc mô hình chấm nhãn trước nên không tính\.$/);
    const odd = calibrate([L(66, false, { explicit: false }), L(66, false, { merchantId: "x", queue: "none", explicit: false }), L(66, false, { merchantId: "y", queue: "none" })], 0.7, NOW);
    expect([odd.counted, odd.reference, odd.below.n]).toEqual([0, 2, 0]);
    const day = calibrate([L(66, false, { at: ago(0, 2) }), L(66, true, { at: ago(0, 1) }), L(66, true, { at: ago(1, 0) })], 0.7, NOW); // same VN day twice: the later one wins
    expect([day.below.n, day.below.kept]).toEqual([2, 2]);
  });
  it("the output does not depend on input order and reads no clock", () => {
    const ls = [...shape(), live(), live(66, { opsGroup: "A", at: new Date(NOW.getTime() - 1000).toISOString() })];
    const a = calibrate(ls, 0.7, NOW, SEED), b = calibrate([...ls].reverse(), 0.7, NOW, SEED);
    expect(b).toEqual(a);
    expect(calibrate(shape(), 0.7, new Date(NOW.getTime() + 32 * DAY), SEED)).toMatchObject({ code: "lower", below: { n: 48, kept: 46 } }); // the history ages out slowly
  });
  it("random-audit disagreements raise the threshold; Ops-only audits can raise without any seeded label", () => {
    const three = Array.from({ length: 3 }, (_, i) => L(72, false, { merchantId: `Y${i}`, queue: "audit" }));
    expect(calibrate([...shape(), ...three], 0.7, NOW, SEED)).toMatchObject({ code: "raise", proposed: 0.75, above: { n: 34, kept: 30 } });
    const audits = Array.from({ length: 30 }, (_, i) => L(66 + (i % 4), i < 25, { merchantId: `Z${i}`, queue: "audit" }));
    expect(calibrate(audits, 0.65, NOW)).toMatchObject({ code: "raise", proposed: 0.7, seeded: 0, audit: 30 });
    expect(calibrate(audits, 0.65, NOW).reason).toBe("Ở độ tin cậy 65–69%, Ops chỉ giữ nhãn AI 25/30 lượt duyệt (83%), dưới mức 90% nên cần nâng ngưỡng.");
  });
  it("wilsonLow", () => {
    expect(wilsonLow(48, 50)).toBeCloseTo(0.865, 3); expect(wilsonLow(0, 0)).toBeNull(); expect(wilsonLow(30, 30)!).toBeLessThan(1);
  });
  it("ABC_MODEL_VERSION: 8 hex characters, changes with a weight", () => {
    expect(ABC_MODEL_VERSION).toMatch(/^[0-9a-f]{8}$/);
    expect(hash32(JSON.stringify({ ...ABC_MODEL, weights: { ...ABC_MODEL.weights, K1: 5 } })).toString(16).padStart(8, "0")).not.toBe(ABC_MODEL_VERSION);
  });
});

describe("rationale", () => {
  const lower = agentInputOf(calibrate([...shape(), live()], 0.7, NOW, SEED))!;
  const raise = agentInputOf(calibrate([...shape(), ...Array.from({ length: 3 }, (_, i) => L(72, false, { merchantId: `Y${i}`, queue: "audit" }))], 0.7, NOW, SEED))!;
  it("agent input: numbers only, signature from|to|n/kept", () => {
    expect(lower).toEqual({ current: 0.7, proposed: 0.65, direction: "lower", deciding: { from: 65, to: 69, n: 51, kept: 49, ratePct: 96, lowPct: 87 },
      bands: expect.any(Array), windowDays: 90, minLabels: 30, lowerLowPct: 80, raiseTargetPct: 90 });
    expect(lower.bands).toHaveLength(8); expect(JSON.stringify(lower)).not.toMatch(/M4B|M-|[A-Za-z]{3,}-/);
    expect(thresholdSignature(lower)).toBe("70|65|51/49");
    expect(agentInputOf(calibrate(shape(), 0.65, NOW, SEED))).toBeNull();
    expect(raise.deciding).toEqual({ from: 70, to: 74, n: 34, kept: 30, ratePct: 88, lowPct: expect.any(Number) });
  });
  it("the template is 2 sentences and passes the checker, for lower and raise", () => {
    expect(thresholdRationale(lower)).toBe("Trong 90 ngày qua, ở độ tin cậy 65–69% Ops giữ nguyên nhãn AI 49/51 lượt duyệt (96%, cận dưới 95% là 87%, từ 80% trở lên). "
      + "Hạ ngưỡng từ 70% xuống 65% thì merchant có độ tin cậy 65–69% không cần Ops duyệt khả năng tự xử lý nữa; merchant dưới 65% vẫn do Ops duyệt.");
    expect(thresholdRationale(raise)).toBe("Trong 90 ngày qua, ở độ tin cậy 70–74% Ops chỉ giữ nguyên nhãn AI 30/34 lượt duyệt (88%, dưới mức 90%). "
      + "Nâng ngưỡng từ 70% lên 75% thì merchant có độ tin cậy 70–74% quay lại hàng chờ để Ops duyệt khả năng tự xử lý.");
    expect([checkThresholdRationale(thresholdRationale(lower), lower), checkThresholdRationale(thresholdRationale(raise), raise)]).toEqual([null, null]);
  });
  it("the checker rejects leaks, wrong numbers, wrong direction, too many sentences, too long; accepts NFD", () => {
    const ok = "Ở độ tin cậy 65–69% Ops giữ nhãn AI 49/51 lượt duyệt, cận dưới 95% là 87%. Hạ ngưỡng từ 70% xuống 65% thì merchant 65–69% không cần duyệt khả năng tự xử lý nữa.";
    const chk = (t: string, i: ThresholdAgentInput = lower) => checkThresholdRationale(t, i);
    expect(chk(ok)).toBeNull();
    expect(chk(ok.normalize("NFD"))).toBeNull();
    expect(chk(ok.replace("Ở độ", "Ở M4B-5B1E7C20A4 độ"))).toBe("leak");
    expect(chk(ok.replace("Ở độ", "Theo thong_ke_nhan, ở độ"))).toBe("leak");
    expect(chk(ok.replace("Hạ ngưỡng", "Hạ lowConfidence"))).toBe("leak");
    expect(chk(ok.replace("merchant 65–69%", "hồ sơ 65–69%"))).toBe("leak");
    expect(chk(ok.replace("Ops giữ nhãn AI 49/51", "giu_nhom_AI/so_luot_duyet là 49/51"))).toBe("leak");
    expect(chk(ok.replace("Ở độ", "Agent Insight thấy ở độ"))).toBe("leak");
    expect(chk(ok.replace("49/51", "49 trên 51"))).toBe("missing");
    expect(chk(ok.replace("65% thì", "60% thì"))).toBe("missing");
    expect(chk(ok.replace("Hạ ngưỡng từ 70% xuống", "Nâng ngưỡng từ 70% xuống"))).toBe("direction");
    expect(chk(ok.replace("Hạ ngưỡng", "Hạ (không tăng) ngưỡng"))).toBe("direction");
    expect(chk(ok.replace("là 87%", "là 0,87"))).toBe("decimal");
    expect(chk(ok.replace("từ 70% xuống 65%", "từ 0,70 xuống 0,65"))).toBe("missing"); // one unit on the card: the old decimal form no longer passes
    expect(chk(ok.replace("thì merchant", "(0,65) thì merchant"))).toBe("decimal");
    expect(chk(ok.replace("là 87%", "là 86.5%"))).toBe("decimal");
    expect(chk(ok.replace("là 87%", "là 83%"))).toBe("number");
    expect(chk(ok.replace("nữa.", "nữa. Ops yên tâm."))).toBe("sentences");
    expect(chk(ok + " ".repeat(10) + "x".repeat(400))).toBe("length");
    expect(chk("Hạ 70% 65% 49/51")).toBe("length");
    const r = "Ở độ tin cậy 70–74% Ops chỉ giữ nhãn AI 30/34 lượt duyệt (88%). Nâng ngưỡng từ 70% lên 75% để Ops duyệt lại nhãn các merchant này.";
    expect([chk(r, raise), chk(r.replace("Nâng", "Hạ"), raise), chk(r.replace("duyệt lại", "giảm bớt"), raise)]).toEqual([null, "direction", "direction"]);
  });
  it("fmtThreshold: percent, float-safe", () => { expect([fmtThreshold(0.65), fmtThreshold(0.7), fmtThreshold(0.7 - 0.05), fmtThreshold(0.55)]).toEqual(["65%", "70%", "65%", "55%"]); });
});

describe("auditPick", () => {
  const cands = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `M-${String(i).padStart(6, "0")}`, pct: 70 + (i % 30) }));
  it("deterministic per (day, candidates); K = 5% (min 1, max AUDIT_CAP); 0 when off or nobody qualifies", () => {
    expect(auditPick("2026-12-09", cands(54), 70, 5)).toEqual(auditPick("2026-12-09", [...cands(54)].reverse(), 70, 5));
    expect([auditPick("d", cands(54), 70, 5).length, auditPick("d", cands(5), 70, 5).length, auditPick("d", cands(1000), 70, 5).length]).toEqual([3, 1, AUDIT_CAP]);
    expect([auditPick("d", cands(54), 70, 0), auditPick("d", [], 70, 5)]).toEqual([[], []]);
  });
  it("the decision band [cut, cut+10) first; the pick changes across days", () => {
    const pick = auditPick("2026-12-09", cands(54), 70, 5);
    expect(pick.every(id => cands(54).find(c => c.id === id)!.pct < 80)).toBe(true);
    expect(new Set(["2026-12-09", "2026-12-10", "2026-12-11"].map(d => auditPick(d, cands(54), 70, 5).join())).size).toBeGreaterThan(1);
    const few = [{ id: "a", pct: 95 }, { id: "b", pct: 71 }];
    expect(auditPick("d", few, 70, 50)).toEqual(["b"]);
  });
});

