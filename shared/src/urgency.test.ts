import { describe, it, expect } from "vitest";
import { makeMerchant } from "./testing.js";
import type { Group, MerchantProfile } from "./types.js";
import { generateMerchants } from "../../seed/generate.js";
import {
  URGENCY_CONFIG, buildUrgencySignals, compareUrgency, scoreUrgency, urgencyOf,
  type MlPrediction, type MutableCode, type UrgencyCode, type UrgencyInput, type UrgencyMute, type UrgencySignal, type UrgencyTicket,
} from "./urgency.js";

const NOW = new Date("2026-12-08T03:00:00Z");
const H = 3_600_000;
const at = (h: number) => new Date(NOW.getTime() + h * H); // h hours from NOW (negative = before)
const iso = (h: number) => at(h).toISOString();
const sale = (h: number) => ({ at: iso(h), amount: 100_000, status: "success" as const });
/** Online speaker, SIM 90 days, battery 80%, mapped, sold yesterday: no rule signal. */
const healthy = (o: Partial<MerchantProfile> = {}) => makeMerchant({ transactions: [sale(-24)], ...o });
const pred = (p: number, h = -1): MlPrediction => ({ p, scoredAt: iso(h) });
const sig = (code: UrgencyCode, p = 1, muted = false): UrgencySignal => ({ code, p, muted, text: code });
const codes = (i: UrgencyInput) => buildUrgencySignals(i).map(s => s.code).sort();
const run = (i: Partial<UrgencyInput> & { merchant?: MerchantProfile }) => urgencyOf({ merchant: healthy(), label: "B", now: NOW, ...i })!;
const MUTABLE = new Set<UrgencyCode>(["M1", "M2", "L3"]);
const FLOOR = URGENCY_CONFIG.thresholds.B + URGENCY_CONFIG.floorAboveB;
/** A withdrawn signal holds the Sàn only if, unmuted, it reaches B on its own. */
const strong = (s: UrgencySignal, label: Group) => scoreUrgency([{ ...s, muted: false }], label).score >= URGENCY_CONFIG.thresholds.B;

describe("Ví dụ (bảng trong kế hoạch)", () => {
  // anh Tân: cần hướng dẫn (B) → after the call the label becomes cần làm giúp (C); the call ends at NOW
  const old = { M1: pred(0.12, -7 * 24), M2: pred(0.10, -7 * 24) };
  it("anh Tân trước khi chấm lại: 9,6 + 0,25 × 7 = 11 → C", () => {
    const u = run({ predictions: old });
    expect(u.score).toBeCloseTo(11.35, 9); expect([u.display, u.group]).toEqual([11, "C"]);
  });
  it("chấm lại, rời bỏ 0,85: 68 + 0,25 × 7 = 69,75 → hiện 70, A", () => {
    const u = run({ predictions: { ...old, M1: pred(0.85, -0.5) } });
    expect(u.score).toBe(69.75); expect([u.display, u.group]).toEqual([70, "A"]); expect(u.lead).toBe("M1");
  });
  const afterCall = { label: "C" as Group, predictions: { M1: pred(0.85, -0.5), M2: pred(0.10, -7 * 24) }, mutes: [{ code: "M1", at: NOW.toISOString() }] as UrgencyMute[] };
  it("gọi xong: rời bỏ m = 0, nhãn cần làm giúp, pin 8,75 → max(35; 8,75) = 35, B", () => {
    const u = run({ ...afterCall, now: at(1) });
    expect(u.parts.find(p => p.code === "M2")!.r).toBe(8.75);
    expect([u.score, u.display, u.group, u.floorApplied]).toEqual([35, 35, "B", true]);
  });
  it("anh Tân ở C 11 (chưa chấm lại), cuộc gọi sửa xong rút rời bỏ 0,12: tín hiệu yếu không giữ Sàn → 8,75, vẫn C", () => {
    const u = run({ label: "C", predictions: old, mutes: afterCall.mutes, now: at(1) });
    expect(u.parts.find(p => p.code === "M1")).toMatchObject({ m: 0, r: 0 });
    expect(u.score).toBeCloseTo(8.75, 9); expect([u.display, u.group, u.floor, u.floorApplied]).toEqual([9, "C", 0, false]);
  });
  const ticket: UrgencyTicket = { to: "CS_PAYMENT", reason: "Tiền khách chuyển chưa về ví", createdAt: iso(2), doneAt: null, doneResult: null };
  it("anh Tân gọi vào báo tiền chưa về, có ticket: 85 + 0,25 × 8,75 = 87 → A", () => {
    const u = run({ ...afterCall, now: at(3), tickets: [ticket] });
    expect(u.score).toBeCloseTo(87.1875, 9); expect([u.display, u.group, u.floor, u.floorApplied]).toEqual([87, "A", FLOOR, false]);
  });
  it("CS bấm Đã xử lý, chọn Làm thay: max(35; 8,75) = 35 → B", () => {
    const u = run({ ...afterCall, now: at(6), tickets: [{ ...ticket, doneAt: iso(5), doneResult: "done_for_merchant" }] });
    expect([u.score, u.group]).toEqual([35, "B"]);
  });
  it("24 giờ sau, model chấm lại rời bỏ 0,20, pin 0,08: 16 + 0,25 × 7 = 18 → C", () => {
    const u = run({ ...afterCall, now: at(25), predictions: { M1: pred(0.20, 24.5), M2: pred(0.08, 24.5) },
      tickets: [{ ...ticket, doneAt: iso(5), doneResult: "done_for_merchant" }] });
    expect(u.score).toBeCloseTo(17.75, 9); expect([u.display, u.group, u.floor]).toEqual([18, "C", 0]);
  });
  it.each([["A", 56, "B"], ["B", 70, "A"], ["C", 88, "A"]] as const)("SIM còn 5 ngày, nhãn %s: %i → %s", (label, display, group) => {
    const u = run({ label, merchant: healthy({ device: { soundboxOnline: true, offlineSinceDays: 0, simExpiresInDays: 5, batteryPct: 80 } }), predictions: { M2: pred(0.10) } });
    expect([u.display, u.group, u.lead]).toEqual([display, group, "L2"]);
  });
  it("quán cần hướng dẫn được gia hạn SIM trong cuộc gọi: còn pin 7 → C", () => {
    const u = run({ merchant: healthy({ device: { soundboxOnline: true, offlineSinceDays: 0, simExpiresInDays: 365, batteryPct: 80 } }), predictions: { M2: pred(0.10) } });
    expect([u.score, u.group]).toEqual([7, "C"]);
  });
  it("SIM còn 5 ngày và rời bỏ 0,80, cần hướng dẫn: 70 + 0,25 × 64 = 86; chỉ gia hạn được SIM → còn 64, vẫn A", () => {
    const sim = (d: number) => healthy({ device: { soundboxOnline: true, offlineSinceDays: 0, simExpiresInDays: d, batteryPct: 80 } });
    const before = run({ merchant: sim(5), predictions: { M1: pred(0.80) } }), after = run({ merchant: sim(365), predictions: { M1: pred(0.80) } });
    expect([before.score, before.group, after.score, after.group, after.lead]).toEqual([86, "A", 64, "A", "M1"]);
  });
  it("model pin 0,9: cần làm giúp 79 → A; tự làm được 50 → B", () => {
    const c = run({ label: "C", predictions: { M2: pred(0.9) } }), a = run({ label: "A", predictions: { M2: pred(0.9) } });
    expect([c.score, c.display, c.group]).toEqual([78.75, 79, "A"]);
    expect([a.score, a.display, a.group]).toEqual([50.4, 50, "B"]);
  });
  it("pin 18% và chưa map loa, cần hướng dẫn: 45 + 0,25 × 40 = 55 → B", () => {
    const m = makeMerchant({ device: { soundboxOnline: true, offlineSinceDays: 0, simExpiresInDays: 90, batteryPct: 18 }, lifecycle: { purchasedAt: iso(-72), deliveredAt: iso(-70) } });
    const u = run({ merchant: m });
    expect(codes({ merchant: m, label: "B", now: NOW })).toEqual(["L3", "L5"]);
    expect([u.score, u.group]).toEqual([55, "B"]);
  });
  it("pin 18%, chưa có giao dịch đầu, trong 72 giờ hỏi lại sau sự cố: cần hướng dẫn 65 → A; cần làm giúp 79", () => {
    const m = makeMerchant({ device: { soundboxOnline: true, offlineSinceDays: 0, simExpiresInDays: 90, batteryPct: 18 },
      lifecycle: { purchasedAt: iso(-120), deliveredAt: iso(-110), mappedAt: iso(-96) }, lastIncidentClosedAt: iso(-10) });
    expect(codes({ merchant: m, label: "B", now: NOW })).toEqual(["L3", "L6", "S3"]);
    const b = run({ merchant: m }), c = run({ merchant: m, label: "C" });
    expect([b.score, b.group]).toEqual([65, "A"]);
    expect([c.score, c.display, c.group]).toEqual([78.75, 79, "A"]);
  });
  it("cuộc gọi làm thay đổi nhãn thành cần làm giúp: model pin 0,8 từ 56 (B) lên 70 (A)", () => {
    expect([run({ predictions: { M2: pred(0.8) } }).score, run({ label: "C", predictions: { M2: pred(0.8) } }).score]).toEqual([56, 70]);
  });
});

describe("ngưỡng, làm tròn, sàn, thứ tự", () => {
  it.each([[0.75, 60, "A"], [0.7495, 60, "B"], [0.375, 30, "B"], [0.374, 30, "C"], [0, 0, "C"]] as const)(
    "rời bỏ %d: hiện %i, nhóm %s (so ngưỡng bằng điểm chưa làm tròn)", (p, display, group) => {
      const u = scoreUrgency([sig("M1", p)], "B");
      expect([u.display, u.group]).toEqual([display, group]);
    });
  it("69,75 → A, hiện 70", () => {
    const u = scoreUrgency([sig("M1", 0.85), sig("M2", 0.10)], "B");
    expect([u.score, u.display, u.group]).toEqual([69.75, 70, "A"]);
  });
  it("cùng loại chỉ lấy tín hiệu nặng nhất; loại khác cộng 0,25", () => {
    const u = scoreUrgency([sig("L2"), sig("L3"), sig("M2", 0.9), sig("L5")], "B"); // Thiết bị: max(70, 45, 63) = 70; Làm quen 40
    expect(u.byType).toEqual({ "Thiết bị": 70, "Làm quen": 40 }); expect(u.score).toBe(80);
  });
  it("ba vấn đề mức B cùng lúc lên A: 45 + 0,25 × (40 + 40) = 65", () => {
    expect(scoreUrgency([sig("L3"), sig("L5"), sig("L7")], "B").group).toBe("A");
  });
  it("k chỉ nhân cho tín hiệu merchant tự sửa được", () => {
    const u = scoreUrgency([sig("M1", 0.5), sig("L7"), sig("S1"), sig("S2"), sig("S3"), sig("L1"), sig("L2"), sig("L3"), sig("L5"), sig("L6"), sig("M2", 0.5)], "C");
    expect(Object.fromEntries(u.parts.map(p => [p.code, p.k]))).toEqual({ M1: 1, L7: 1, S1: 1, S2: 1, S3: 1, L1: 1.25, L2: 1.25, L3: 1.25, L5: 1.25, L6: 1.25, M2: 1.25 });
  });
  it("hai mức cắt 100; quán cùng 100 xếp theo điểm chưa cắt", () => {
    const x = scoreUrgency([sig("S1"), sig("S2")], "B"), y = scoreUrgency([sig("S1")], "B"), z = scoreUrgency([sig("L1", 0.95)], "C");
    expect([x.score, y.score, z.score]).toEqual([100, 100, 100]);
    expect([x.uncapped, y.uncapped, z.uncapped]).toEqual([121.25, 100, 106.875]);
    expect(z.parts[0]!.r).toBe(100);
    const q = [{ id: "y", ...y }, { id: "x", ...x }, { id: "lo", ...scoreUrgency([sig("M1", 0.9)], "B") }, { id: "z", ...z }].sort(compareUrgency);
    expect(q.map(r => r.id)).toEqual(["x", "z", "y", "lo"]);
  });
  it("sàn chỉ là mức thấp nhất, không cộng vào điểm", () => {
    const low = scoreUrgency([sig("M1", 0.85, true), sig("M2", 0.1)], "B"), high = scoreUrgency([sig("M1", 0.85, true), sig("S2")], "B");
    expect([low.score, low.floorApplied, low.lead]).toEqual([35, true, "M2"]);
    expect([high.score, high.floor, high.floorApplied]).toEqual([85, FLOOR, false]);
    expect(scoreUrgency([sig("M1", 0.85)], "B").floor).toBe(0);
  });
  it("sàn chỉ giữ khi tín hiệu bị rút, lúc chưa rút, tự nó đủ lên B: rời bỏ 0,12 (9,6) → không sàn, 8,75, C; rời bỏ 0,87 (69,6) → sàn 35, B", () => {
    const weak = scoreUrgency([sig("M1", 0.12, true), sig("M2", 0.10)], "C"), strongM1 = scoreUrgency([sig("M1", 0.87, true), sig("M2", 0.10)], "C");
    expect(weak.score).toBeCloseTo(8.75, 9); expect([weak.floor, weak.floorApplied, weak.group, weak.lead]).toEqual([0, false, "C", "M2"]);
    expect([strongM1.score, strongM1.floor, strongM1.floorApplied, strongM1.group]).toEqual([35, FLOOR, true, "B"]);
    expect(scoreUrgency([sig("M1", 0.375, true)], "B").floor).toBe(FLOOR); // exactly 30 reaches B
  });
  it("không có tín hiệu: 0, C", () => {
    const u = scoreUrgency([], "C");
    expect([u.score, u.group, u.lead, u.floorApplied]).toEqual([0, "C", null, false]);
  });
  it("công tắc tắt → null", () => {
    expect(urgencyOf({ merchant: healthy(), label: "B", now: NOW }, { ...URGENCY_CONFIG, enabled: false })).toBeNull();
  });
});

describe("rút tín hiệu ML và pin (m = 0)", () => {
  const fix = -30; // fix 30 h ago → the 24 h mute ended 6 h ago
  const mute = (code: MutableCode, h = fix): UrgencyMute => ({ code, at: iso(h) });
  it("hết 24 giờ mà chưa có dự đoán chấm sau mốc: vẫn m = 0 và Sàn (không theo đồng hồ)", () => {
    const u = run({ predictions: { M1: pred(0.85, fix - 1) }, mutes: [mute("M1")] });
    expect([u.score, u.group, u.floorApplied]).toEqual([35, "B", true]);
  });
  it("dự đoán chấm sau mốc hết hạn: m bật lại; điểm cao thì lên A lại (tái phát)", () => {
    expect(run({ predictions: { M1: pred(0.85, -1) }, mutes: [mute("M1")] }).group).toBe("A");
    expect(run({ predictions: { M1: pred(0.85, fix + 24) }, mutes: [mute("M1")] }).group).toBe("A"); // scored exactly at the end
  });
  it("trong 24 giờ, một lần chấm ra dưới ngưỡng B / 80 (0,375): m bật lại sớm", () => {
    const early = (p: number) => run({ predictions: { M1: pred(p, fix + 2) }, mutes: [mute("M1")] });
    expect([early(0.30).score, early(0.30).floor]).toEqual([24, 0]);
    expect(early(0.5).score).toBe(35);   // 40 ≥ 30: still muted
    expect(early(0.375).score).toBe(35); // exactly 30: not below B
  });
  it("model pin: mức bật sớm tính cả k (p × 70 × k < ngưỡng B)", () => {
    const m2 = (label: Group) => run({ label, predictions: { M2: pred(0.4, fix + 2) }, mutes: [mute("M2")] });
    expect([m2("C").score, m2("C").floorApplied]).toEqual([35, true]); // 35 ≥ 30: stays muted
    expect([m2("B").score, m2("B").floor]).toEqual([28, 0]);           // 28 < 30: released
  });
  it("pin ≤ 20% đã cắm sạc: m = 0 trong 24 giờ; dữ liệu báo pin trên 20% thì hết sớm; hết 24 giờ mà vẫn yếu thì quay lại", () => {
    const bat = (pct: number) => healthy({ device: { soundboxOnline: true, offlineSinceDays: 0, simExpiresInDays: 90, batteryPct: pct } });
    const inWindow = run({ merchant: bat(18), mutes: [mute("L3", -2)] });
    expect([inWindow.score, inWindow.group, inWindow.floorApplied]).toEqual([35, "B", true]);
    expect([run({ merchant: bat(50), mutes: [mute("L3", -2)] }).score]).toEqual([0]);
    expect(run({ merchant: bat(18), mutes: [mute("L3", -25)] }).parts[0]).toMatchObject({ code: "L3", m: 1, r: 45 });
  });
  it("không có dự đoán thì không có tín hiệu ML, cũng không có Sàn", () => {
    const u = run({ mutes: [mute("M1", -1)] });
    expect([u.score, u.group, u.floor]).toEqual([0, "C", 0]);
  });
  it("lần sửa mới nhất quyết định", () => {
    const u = run({ predictions: { M1: pred(0.85, -20) }, mutes: [mute("M1", -48), mute("M1", -2)] });
    expect(u.score).toBe(35);
  });
});

describe("luật đọc dữ liệu hồ sơ", () => {
  const dev = (d: Partial<MerchantProfile["device"]>) => ({ soundboxOnline: true, offlineSinceDays: 0, simExpiresInDays: 90, batteryPct: 80, ...d });
  const has = (m: MerchantProfile, o: Partial<UrgencyInput> = {}) => codes({ merchant: m, label: "B", now: NOW, ...o });
  it("L1 loa offline mà vẫn bán trong 2 ngày", () => {
    expect(has(healthy({ device: dev({ soundboxOnline: false, offlineSinceDays: 2 }) }))).toEqual(["L1"]);
    expect(has(healthy({ device: dev({ soundboxOnline: false, offlineSinceDays: 2 }), transactions: [sale(-72)] }))).toEqual([]);
    expect(has(healthy({ device: dev({ soundboxOnline: false, offlineSinceDays: 0 }) }))).toEqual([]);
    const said = { value: "still_works" as const, at: iso(-48), source: "", mismatch: true };
    expect(has(healthy({ device: dev({ soundboxOnline: false, offlineSinceDays: 2 }), deviceConfirmation: said }))).toEqual([]); // the journey's mismatch pause
  });
  it("L2 SIM còn ≤ 7 ngày; L3 pin ≤ 20%", () => {
    expect(has(healthy({ device: dev({ simExpiresInDays: 7 }) }))).toEqual(["L2"]);
    expect(has(healthy({ device: dev({ simExpiresInDays: 8 }) }))).toEqual([]);
    expect(buildUrgencySignals({ merchant: healthy({ device: dev({ simExpiresInDays: -1 }) }), label: "B", now: NOW })[0]!.text).toBe("SIM đã hết hạn");
    expect(has(healthy({ device: dev({ batteryPct: 20 }) }))).toEqual(["L3"]);
    expect(has(healthy({ device: dev({ batteryPct: 21 }) }))).toEqual([]);
  });
  it("L5 chưa map sau 2 ngày; L6 map 3 ngày chưa có giao dịch đầu", () => {
    expect(has(makeMerchant({ lifecycle: { purchasedAt: iso(-48) } }))).toEqual(["L5"]);
    expect(has(makeMerchant({ lifecycle: { purchasedAt: iso(-47) } }))).toEqual([]);
    expect(has(makeMerchant({ lifecycle: { purchasedAt: iso(-100), mappedAt: iso(-72) } }))).toEqual(["L6"]);
    expect(has(makeMerchant({ lifecycle: { purchasedAt: iso(-100), mappedAt: iso(-71) } }))).toEqual([]);
    expect(has(makeMerchant({ lifecycle: { purchasedAt: iso(-100), mappedAt: iso(-80) }, transactions: [sale(-1)] }))).toEqual([]);
  });
  it("L5 nói như hành trình chăm sóc: chưa giao loa thì \"Chưa có loa sau N ngày đăng ký\", đã giao thì \"Chưa map loa sau N ngày\"", () => {
    const text = (lifecycle: MerchantProfile["lifecycle"]) => buildUrgencySignals({ merchant: makeMerchant({ lifecycle }), label: "B", now: NOW }).find(x => x.code === "L5")!.text;
    expect(text({ purchasedAt: iso(-72) })).toBe("Chưa có loa sau 3 ngày đăng ký");
    expect(text({ purchasedAt: iso(-72), deliveredAt: iso(-60) })).toBe("Chưa map loa sau 3 ngày");
  });
  it("L7 ngừng giao dịch 14 ngày liền; khi đó bỏ dự đoán rời bỏ (model chỉ chấm quán còn bán)", () => {
    expect(has(healthy({ transactions: [sale(-14 * 24)] }), { predictions: { M1: pred(0.9) } })).toEqual(["L7"]);
    expect(has(healthy({ transactions: [sale(-13 * 24)] }), { predictions: { M1: pred(0.9) } })).toEqual(["M1"]);
    expect(has(makeMerchant({ lifecycle: { purchasedAt: iso(-24) }, transactions: [] }))).toEqual([]); // never sold: not "stopped"
    expect(has(makeMerchant({ lifecycle: { purchasedAt: iso(-24) }, transactions: [] }), { predictions: { M1: pred(0.9) } })).toEqual([]); // never sold: no churn either
  });
  it("S1 sự cố đang mở; S3 hỏi lại trong 72 giờ sau khi đóng, hết khi đã hỏi lại", () => {
    const inc = { id: "INC-1", title: "Chậm báo tiền", approvedMessage: "", etaText: "" };
    expect(has(healthy({ openIncident: inc }))).toEqual(["S1"]);
    expect(has(healthy({ lastIncidentClosedAt: iso(-71) }))).toEqual(["S3"]);
    expect(has(healthy({ lastIncidentClosedAt: iso(-73) }))).toEqual([]);
    expect(has(healthy({ lastIncidentClosedAt: iso(-10), lastRecoveryAt: iso(-5) }))).toEqual([]);
  });
  describe("S2 ticket", () => {
    const t = (o: Partial<UrgencyTicket>): UrgencyTicket => ({ to: "CS", reason: "Đổi số điện thoại nhận thông báo", createdAt: iso(-10), doneAt: null, doneResult: null, ...o });
    const s2 = (tickets: UrgencyTicket[], m = healthy()) => has(m, { tickets }).includes("S2");
    const call = (h: number, merchantSpeaks: boolean, background = false): MerchantProfile["callLog"][number] => ({ id: `c${h}`, direction: "outbound", startedAt: iso(h), trigger: "nurturing",
      transcript: [{ role: "agent", text: "Alo" }, ...(merchantSpeaks ? [{ role: "merchant" as const, text: "Dạ" }] : [])], actions: [], background });
    it("ticket tiền hoặc khiếu nại đang mở", () => {
      expect(s2([t({ to: "CS_PAYMENT", reason: "Tiền khách chuyển chưa về ví" })])).toBe(true);
      expect(s2([t({ to: "RISK", reason: "Merchant báo mất tiền sau khi bấm link lạ" })])).toBe(true);
      expect(s2([t({ reason: "Khiếu nại" })])).toBe(true);
      expect(s2([t({ reason: "Tiền khách chuyển chưa về ví" })])).toBe(true);
      expect(s2([t({})])).toBe(false);
      expect(s2([t({ to: "FO", reason: "Loa mất kết nối, reset từ xa không lên" })])).toBe(false);
      expect(s2([t({ to: "CS_PAYMENT", reason: "Tiền khách chuyển chưa về ví", doneAt: iso(-1), doneResult: "done_for_merchant" })])).toBe(false);
    });
    it("ticket gần nhất đóng với Chưa xong, tới khi có cuộc gọi nghe máy hoặc ticket mới", () => {
      const nd = t({ to: "FO", reason: "Loa offline khi vẫn bán, nghi hỏng nguồn", doneAt: iso(-5), doneResult: "not_done" });
      expect(s2([nd])).toBe(true);
      expect(s2([nd], healthy({ callLog: [call(-2, false)] }))).toBe(true);        // not answered
      expect(s2([nd], healthy({ callLog: [call(-2, true, true)] }))).toBe(true);   // background traffic
      expect(s2([nd], healthy({ callLog: [call(-6, true)] }))).toBe(true);         // before the close
      expect(s2([nd], healthy({ callLog: [call(-2, true)] }))).toBe(false);
      expect(s2([nd, t({ to: "FO", reason: "Loa offline khi vẫn bán", createdAt: iso(-4) })])).toBe(false);
      expect(s2([t({ doneAt: iso(-8), doneResult: "not_done" }), t({ createdAt: iso(-6), doneAt: iso(-5), doneResult: "merchant_guided" })])).toBe(false);
    });
    it("không tính ticket tạo vì không nghe máy", () => {
      const na = t({ reason: "Không liên lạc được sau 3 cuộc gọi chăm sóc (Hỏi thăm)", createdAt: iso(-3), doneAt: iso(-1), doneResult: "not_done" });
      expect(s2([na])).toBe(false);
      const nd = t({ to: "FO", reason: "Loa offline", doneAt: iso(-5), doneResult: "not_done" });
      expect(s2([nd, na])).toBe(true); // the no-answer ticket is not "a newer ticket"
    });
  });
});

describe("bất biến: rút tập R → điểm mới = max(Sàn, điểm tính như thể không có R)", () => {
  /** Every subset of `xs`. */
  const subsets = <T,>(xs: T[]): T[][] => xs.reduce<T[][]>((acc, x) => [...acc, ...acc.map(s => [...s, x])], [[]]);
  it("trên tín hiệu: mọi tập con R của đủ 11 tín hiệu, mọi nhãn mới", () => {
    const all = (["M1", "M2", "L1", "L2", "L3", "L5", "L6", "L7", "S1", "S2", "S3"] as UrgencyCode[]).map((c, i) => sig(c, [0.85, 0.6, 0.95, 1, 1, 1, 1, 1, 0.3, 0.5, 1][i]));
    const sets = [all, [sig("M1", 0.85), sig("M2", 0.10)], [sig("L2"), sig("M1", 0.8)], [sig("L3"), sig("L6"), sig("S3")], [sig("S2"), sig("M2", 0.1)], [sig("M2", 0.9)]];
    let checked = 0;
    for (const set of sets) for (const R of subsets(set.map(s => s.code))) for (const label of ["A", "B", "C"] as Group[]) {
      const r = new Set(R);
      const after = set.filter(s => !r.has(s.code) || MUTABLE.has(s.code)).map(s => (r.has(s.code) ? { ...s, muted: true } : s));
      const floor = set.some(s => r.has(s.code) && MUTABLE.has(s.code) && strong(s, label)) ? FLOOR : 0;
      const want = Math.max(floor, scoreUrgency(set.filter(s => !r.has(s.code)), label).score), got = scoreUrgency(after, label);
      expect(got.score).toBeCloseTo(want, 9);
      expect(got.parts.filter(p => r.has(p.code)).every(p => p.r === 0)).toBe(true);
      checked++;
    }
    expect(checked).toBe(3 * (2 ** 11 + 4 + 4 + 8 + 4 + 2));
  });

  /** The event that withdraws each signal (plan "Việc đã làm nối với tín hiệu nào"): data-confirmed rules change the data, ML and battery ≤ 20% get a mute. */
  function withdraw(i: UrgencyInput, R: UrgencyCode[], label: Group): UrgencyInput {
    const m = structuredClone(i.merchant) as MerchantProfile, now = i.now.toISOString();
    let tickets = i.tickets ?? [];
    const mutes: UrgencyMute[] = [...(i.mutes ?? [])];
    for (const c of R) switch (c) {
      case "L1": m.device = { ...m.device, soundboxOnline: true, offlineSinceDays: 0 }; break; // remote reset OK
      case "L2": m.device = { ...m.device, simExpiresInDays: 365 }; break;                     // SIM renewed
      case "L5": m.lifecycle = { ...m.lifecycle, mappedAt: now }; break;
      case "L6": m.lifecycle = { ...m.lifecycle, firstTxnAt: now }; break;
      case "L7": m.transactions = [...m.transactions, { at: now, amount: 50_000, status: "success" }]; break;
      case "S1": m.lastIncidentClosedAt = now; m.openIncident = undefined; break;
      case "S2": tickets = tickets.map(t => (t.doneAt ? t : { ...t, doneAt: now, doneResult: "done_for_merchant" as const })); break;
      case "S3": m.lastRecoveryAt = now; break;
      default: mutes.push({ code: c, at: now }); // M1, M2, L3
    }
    return { ...i, merchant: m, tickets, mutes, label };
  }
  const check = (before: UrgencyInput) => {
    const present = buildUrgencySignals(before).map(s => s.code);
    let n = 0;
    for (const R of subsets(present)) for (const label of ["A", "B", "C"] as Group[]) {
      const after = withdraw(before, R, label), r = new Set(R);
      const got = urgencyOf(after)!;
      // score on the profile after the event, without R, no new mute; Sàn when a muted signal of R is still present and, unmuted, reaches B on its own
      const unmuted = buildUrgencySignals({ ...after, mutes: before.mutes });
      const floor = unmuted.some(s => r.has(s.code) && MUTABLE.has(s.code) && strong(s, label)) ? FLOOR : 0;
      const want = Math.max(floor, scoreUrgency(unmuted.filter(s => !r.has(s.code)), label).score);
      expect(got.score, `${R.join("+") || "∅"} → ${label}`).toBeCloseTo(want, 9);
      expect(got.parts.filter(p => r.has(p.code)).every(p => p.r === 0)).toBe(true);
      n++;
    }
    return n;
  };
  it("trên mọi hồ sơ mẫu (seed), kèm dự đoán và ticket", () => {
    const ms = generateMerchants(NOW);
    let n = 0;
    ms.forEach((m, i) => {
      const tickets: UrgencyTicket[] = i % 3 === 0 ? [{ to: "CS_PAYMENT", reason: "Tiền khách chuyển chưa về ví", createdAt: iso(-2), doneAt: null, doneResult: null }] : [];
      n += check({ merchant: m, label: m.segment?.group ?? "B", now: NOW, tickets, predictions: { M1: pred(0.85, -3), M2: pred(i % 2 ? 0.6 : 0.1, -3) } });
    });
    expect(ms.length).toBeGreaterThan(30);
    expect(n).toBeGreaterThan(ms.length * 3 * 4);
  });
  it("trên các tình huống của bảng ví dụ", () => {
    const bat18 = { soundboxOnline: true, offlineSinceDays: 0, simExpiresInDays: 90, batteryPct: 18 };
    const cases: UrgencyInput[] = [
      { merchant: healthy(), label: "B", now: NOW, predictions: { M1: pred(0.85), M2: pred(0.10) },
        tickets: [{ to: "CS_PAYMENT", reason: "Tiền khách chuyển chưa về ví", createdAt: iso(-1), doneAt: null, doneResult: null }] },
      { merchant: healthy({ device: { ...bat18, batteryPct: 80, simExpiresInDays: 5 } }), label: "B", now: NOW, predictions: { M1: pred(0.80), M2: pred(0.10) } },
      { merchant: makeMerchant({ device: bat18, lifecycle: { purchasedAt: iso(-72) } }), label: "B", now: NOW },
      { merchant: makeMerchant({ device: bat18, lifecycle: { purchasedAt: iso(-120), mappedAt: iso(-96) }, lastIncidentClosedAt: iso(-10) }), label: "B", now: NOW },
      { merchant: healthy({ device: { ...bat18, soundboxOnline: false, offlineSinceDays: 2 }, openIncident: { id: "I", title: "x", approvedMessage: "", etaText: "" } }), label: "C", now: NOW, predictions: { M2: pred(0.9) } },
    ];
    expect(cases.reduce((a, c) => a + check(c), 0)).toBeGreaterThan(cases.length * 3);
  });
});
