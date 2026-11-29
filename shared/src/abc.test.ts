import { describe, expect, it } from "vitest";
import { ABC_MODEL, decide, scoreAbc, type SignalCode } from "./abc.js";
import type { MasterData, MasterValues } from "./master.js";

const pct = (p: number) => Math.round(p * 100);
const CODE = /\b[KHP]\d{1,2}\b|\bC[123]\b/; // signal / rule codes never reach the shown texts

describe("doc v2 'Ví dụ tính tay' (c nhân vào W)", () => {
  // [name, signals, c, W, M, E, d_A, d_C, label, P(label)%, hard]
  const CASES: [string, Partial<Record<SignalCode, number>>, Partial<Record<SignalCode, number>>, number, number, number, number, number, "A" | "B" | "C", number][] = [
    ["M1", { K1: 2, K2: 2, K3: 2, H1: 2, H2: 2, H5: 2, H6: 1, H7: 1, P1: 1, P4: 1 }, { K3: 0.4 }, 21.7, 1.70, 12, 6.2, -14.2, "A", 99],
    ["M2", { K1: 0, K2: 0, K3: -1, H3: 0, H4: -0.5, H5: 1, H6: 0, H7: 0, P1: -0.5, P4: -0.5 }, { K3: 0.7 }, 20.6, -0.13, 12, -4.8, -3.2, "B", 88],
    ["M3", { K1: -2, K2: -2, K3: -2, K4: -2, H3: -1.5, H10: -1.5, H12: -1, P2: -1, P4: -0.5 }, { K3: 0.7 }, 21.1, -1.62, 12, -13.7, 5.7, "C", 98],
    ["M4", { P1: 1, P2: 0.5, P4: 1 }, {}, 4.5, 0.89, 4.5, -0.1, -4.1, "B", 51],
    ["M5", { P1: 1, P2: 0.5, P4: 1, K3: 2 }, {}, 7.5, 1.33, 7.5, 2.1, -7.9, "A", 81],
  ];
  it.each(CASES)("%s", (name, signals, c, W, M, E, dA, dC, label, p) => {
    const r = decide(signals, { c, hard: name === "M3" ? ["C3", "C1"] : [] });
    expect(r.W).toBeCloseTo(W, 6); expect(r.M).toBeCloseTo(M, 2); expect(r.E).toBeCloseTo(E, 6);
    expect(r.d.A).toBeCloseTo(dA, 1); expect(r.d.B).toBe(0); expect(r.d.C).toBeCloseTo(dC, 1);
    expect([r.label, pct(r.probs[label])]).toEqual([label, p]);
    expect(r.probs.A + r.probs.B + r.probs.C).toBeCloseTo(1, 12);
  });
  it("M3: luật cứng C1, C3 → C, rule C1; lý do luật cứng đứng đầu, bằng lời", () => {
    const r = decide({ K1: -2, K2: -2, K3: -2, K4: -2, H3: -1.5, H10: -1.5, H12: -1, P2: -1, P4: -0.5 }, { c: { K3: 0.7 }, hard: ["C3", "C1"] });
    expect([r.label, r.rule, r.hard]).toEqual(["C", "C1", ["C1", "C3"]]);
    expect(r.reasons.slice(0, 2)).toEqual([expect.stringMatching(/^Luật cứng: ticket gần nhất cần FO/), expect.stringMatching(/^Luật cứng: gọi lại cùng lỗi/)]);
    expect(r.top.map(t => t.code)).toEqual(["K1", "K2", "K4"]); // most negative c·w·s; K3 is discounted by c = 0.7
  });
  it("M4 → B 51% (A 46%), Thấp, hỏi K3 và H12; M5 → A 81% Trung bình", () => {
    const m4 = decide({ P1: 1, P2: 0.5, P4: 1 });
    expect([m4.label, pct(m4.probs.B), pct(m4.probs.A), m4.confidence, m4.lean]).toEqual(["B", 51, 46, { level: "Thấp", pct: 51 }, "A"]);
    expect(m4.askNext.map(a => a.code)).toEqual(["K3", "H12"]);
    const m5 = decide({ P1: 1, P2: 0.5, P4: 1, K3: 2 });
    expect([m5.label, m5.confidence, m5.lean]).toEqual(["A", { level: "Trung bình", pct: 81 }, undefined]);
    expect(m5.askNext.map(a => a.code)).toEqual(["H12", "H1"]);
  });
  it("ngưỡng tương đương: E = 12 → A khi M > 0,67, C khi M < −0,67", () => {
    const full = (s: number) => decide({ K1: s, K2: s, K3: s, K4: s }); // W 13 → E 12
    expect([full(0.66).label, full(0.68).label, full(-0.66).label, full(-0.68).label]).toEqual(["B", "A", "B", "C"]);
  });
  it("c = 0 bỏ tín hiệu (quá 365 ngày)", () => {
    expect(decide({ K1: 2, P4: 1 }, { c: { K1: 0 } })).toMatchObject({ W: 2, M: 1 });
  });
});

describe("doc 'Thiếu dữ liệu: vẫn xếp vào nhóm khả năng cao nhất'", () => {
  it("không có dữ liệu nào → B 50% (A 25%, C 25%), Thấp, hỏi K3 rồi H12", () => {
    const r = decide({});
    expect([r.label, r.rule, pct(r.probs.A), pct(r.probs.B), pct(r.probs.C), r.confidence.level, r.M, r.E]).toEqual(["B", "SCORE", 25, 50, 25, "Thấp", 0, 0]);
    expect(r.askNext.map(a => a.code)).toEqual(["K3", "H12"]);
    expect(r.reasons).toEqual(["Chưa có dữ liệu hành vi để chấm"]);
  });
  it("mua in-app, dùng MoMo lâu, máy mới → B 51% (A 46%) · Thấp", () => {
    const r = decide({ P1: 1, P2: 0.5, P4: 1 });
    expect([r.label, pct(r.probs.B), pct(r.probs.A), r.confidence.level]).toEqual(["B", 51, 46, "Thấp"]);
    expect(r.reasons[0]).toBe("Dữ liệu còn ít, chưa đủ để xếp A");
  });
  it("mua qua Sale, ví mới mở, máy cũ → B 59% (C 35%) · Thấp, nghiêng C", () => {
    const r = decide({ P1: -0.5, P2: -1, P4: -0.5 });
    expect([r.label, pct(r.probs.B), pct(r.probs.C), r.confidence.level, r.lean]).toEqual(["B", 59, 35, "Thấp", "C"]);
  });
  it("như dòng 2 + tự map trong ngày → A 81% · Trung bình", () => {
    expect(decide({ P1: 1, P2: 0.5, P4: 1, K3: 2 })).toMatchObject({ label: "A", confidence: { level: "Trung bình", pct: 81 } });
  });
  it("như dòng 3 + Sale map hộ → hòa B/C (d_C = 0) → B 50% (C 50%)", () => {
    const r = decide({ P1: -0.5, P2: -1, P4: -0.5, K3: -1 });
    expect(r.d.C).toBeCloseTo(0, 9);
    expect([r.label, pct(r.probs.B), pct(r.probs.C), r.confidence.level]).toEqual(["B", 50, 50, "Thấp"]);
  });
  it("hồ sơ xấu một mình (6 tín hiệu lớp 3 thấp nhất) chỉ ra B", () => {
    expect(decide({ P1: -0.5, P2: -1, P3: 0, P4: -0.5, P5: -0.5, P6: -1.5 }).label).toBe("B");
  });
});

describe("đầu ra: độ tin cậy, nghiêng, lý do, nên hỏi thêm", () => {
  it("mức độ tin cậy theo % của nhãn: Cao ≥ 85, Trung bình 60–84, Thấp < 60", () => {
    const lv = (s: number, n: number) => decide(Object.fromEntries((["K1", "K2", "K3", "K4", "K5", "K6"] as SignalCode[]).slice(0, n).map(k => [k, s]))).confidence;
    expect(lv(2, 6)).toMatchObject({ level: "Cao" });
    expect(lv(2, 2)).toEqual({ level: "Cao", pct: 95 }); // W 7: d_A = −1 + 7·1,5/2 = 4,25
    expect(decide({ P1: 1, P2: 0.5, P4: 1, K3: 2 }).confidence.level).toBe("Trung bình");
    expect(decide({}).confidence).toEqual({ level: "Thấp", pct: 50 });
  });
  it("B nghiêng A khi P(A) > P(C), ngược lại nghiêng C; chỉ có ở nhãn B", () => {
    expect(decide({ K1: 0, K2: 0, H5: 2 }).lean).toBe("A");
    expect(decide({ K1: 0, K2: 0, K4: -1 }).lean).toBe("C");
    expect(decide({ K1: 2, K2: 2, K3: 2 }).lean).toBeUndefined();
  });
  it("Nên hỏi thêm: tối đa 2, chỉ tín hiệu trống, theo thứ tự K3, H12, H1, H10, K6, K2, H5, H9; không có khi độ tin cậy Cao", () => {
    expect(decide({ K3: 0, H12: -1, H10: 0, P4: 1 }).askNext.map(a => a.code)).toEqual(["H1", "K6"]);
    expect(decide({ K1: 2, K2: 2, K3: 2, H1: 2 }).askNext).toEqual([]);
    for (const a of decide({}).askNext) expect(`${a.name} ${a.question}`).not.toMatch(CODE);
  });
  it("3 lý do ủng hộ nhãn, bằng lời (không lộ mã tín hiệu)", () => {
    const a = decide({ K1: 2, K2: 2, K3: 1, P4: 1, K4: -1 });
    expect(a.top.map(t => t.code)).toEqual(["K1", "K2", "K3"]);
    const b = decide({ K1: 0, K2: 0, K4: -1, H5: 2, P1: 1 });
    expect(b.top.map(t => t.code)).toEqual(["K1", "K2", "K4"]); // B: zeros first (the B evidence), then the mildest
    for (const r of [a, b, decide({})]) for (const x of [...r.reasons, ...r.top.map(t => t.text + t.name)]) expect(x).not.toMatch(CODE);
  });
  it("A có sự kiện C trong 30 ngày → B (CAP30), nghiêng A; luật cứng vẫn thắng", () => {
    const r = decide({ K1: 2, K2: 2, K3: 2, H1: 2 }, { recentC: "hướng dẫn chưa xong" });
    expect([r.label, r.rule, r.lean]).toEqual(["B", "CAP30", "A"]);
    expect(r.reasons[0]).toBe("Có sự cố cần hỗ trợ trong 30 ngày gần đây (hướng dẫn chưa xong) nên chưa xếp A");
    expect(decide({ K1: 0 }, { recentC: "x" })).toMatchObject({ label: "B", rule: "SCORE" }); // the cap only touches an A
    expect(decide({ K1: 2 }, { recentC: "x", hard: ["C2"] })).toMatchObject({ label: "C", rule: "C2" });
  });
  it("27 tín hiệu; tỷ trọng lớp khi đủ dữ liệu ~43% · 42% · 15% (tuổi tắt)", () => {
    const w = ABC_MODEL.weights, sum = (p: string) => Object.entries(w).filter(([k]) => k[0] === p && k !== "P7").reduce((a, [, v]) => a + v, 0);
    expect(Object.keys(w)).toHaveLength(27);
    const all = sum("K") + sum("H") + sum("P");
    expect([sum("K") / all, sum("H") / all, sum("P") / all].map(x => Math.round(x * 100))).toEqual([43, 42, 15]);
  });
});

const one = (data: MasterValues, profile: MasterValues = {}): MasterData => ({ source: "Minh họa", profile, stores: [{ code: "CH-1", data }] });
const sig = (data: MasterValues, profile: MasterValues = {}) => scoreAbc(one(data, profile)).signals;

describe("scoreAbc — tín hiệu từ bộ trường 29/11", () => {
  it("không có master → B 50% Thấp, không nhãn cửa hàng", () => {
    expect(scoreAbc(undefined)).toMatchObject({ label: "B", rule: "SCORE", confidence: { level: "Thấp", pct: 50 }, M: 0, E: 0, stores: [], signals: {} });
  });
  it("P1 kinh nghiệm MoMo: ≥ 36 tháng hoặc ≥ 12 tháng trước khi làm merchant +1; < 12 tháng và mở ví cùng lúc −0,5; thiếu Số tháng làm Merchant: < 12 → −0,5", () => {
    const p1 = (profile: MasterValues) => sig({}, profile).P1;
    expect([p1({ monthsOnMoMo: 36 }), p1({ monthsOnMoMo: 24 }), p1({ monthsOnMoMo: 11 })]).toEqual([1, 0, -0.5]);
    expect([p1({ monthsOnMoMo: 24, monthsAsMerchant: 12 }), p1({ monthsOnMoMo: 23, monthsAsMerchant: 12 }), p1({ monthsOnMoMo: 6, monthsAsMerchant: 6 }), p1({ monthsOnMoMo: 6, monthsAsMerchant: 3 })])
      .toEqual([1, 0, -0.5, 0]);
    expect([p1({ monthsAsMerchant: 12 }), p1({ monthsOnMoMo: "Ví mới mở" })]).toEqual([undefined, undefined]); // blank without Số tháng dùng MoMo
  });
  it("P2 điện thoại, app (so số với 4.5.2); P3 quy mô w 1,5; P4 kênh mua w 2; P5 map → GD đầu; P7 tuổi luôn tắt", () => {
    expect([sig({}, { appVersion: "4.3.9" }).P2, sig({}, { appVersion: "4.2.0" }).P2, sig({}, { appVersion: "4.0.10" }).P2, sig({}, { phoneModel: "Android đời cũ", appVersion: "4.5.2" }).P2])
      .toEqual([0.5, -1, -1, -1]);
    expect(sig({}, { phoneModel: "iPhone 13" }).P2).toBeUndefined();
    expect([sig({}, { storeCount: 2 }).P3, sig({ businessType: "Doanh nghiệp" }).P3, sig({ businessType: "Hộ kinh doanh" }, { storeCount: 1 }).P3]).toEqual([1, 1, undefined]);
    expect([sig({ purchaseChannel: "Tự mua in-app" }).P4, sig({ purchaseChannel: "Đại lý" }).P4, sig({ purchaseChannel: "Chưa mua loa" }).P4]).toEqual([1, -0.5, undefined]);
    expect([ABC_MODEL.weights.P3, ABC_MODEL.weights.P4]).toEqual([1.5, 2]);
    expect([sig({ firstTransactionHours: 24 }).P5, sig({ firstTransactionHours: 168 }).P5, sig({ firstTransactionHours: 169 }).P5]).toEqual([0.5, 0, -0.5]);
    expect(sig({}, { ownerAge: 80 })).toEqual({});
  });
  it("P6 ghi chú Sale theo từ khóa, xét theo thứ tự (không cần trạng thái chuẩn hóa)", () => {
    const p6 = (saleNote: string) => sig({ saleNote }).P6;
    expect([p6("Người nhà thường thao tác hộ"), p6("Cần hướng dẫn từng bước"), p6("Chủ không tự sử dụng app"), p6("Chủ tự sử dụng app"), p6("Chủ rành công nghệ"),
      p6("Đã hướng dẫn cách dùng"), p6("Khách quen"), p6("Chưa có ghi chú")]).toEqual([-1.5, -1.5, -1.5, 1, 1, 0, undefined, undefined]);
  });
  it("H1 không còn phát WiFi; H8 chỉ phản hồi tin in-app: ≥ 5 +2 · 2–4 +1 · 1 lần 0 · 0 trống", () => {
    expect([sig({ selfWifi: "Có" }).H1, sig({ selfSettings: 2 }).H1, sig({ selfSettings: 1 }).H1, sig({ selfWifi: "Không", selfSettings: 0 }).H1]).toEqual([2, 1, 0.5, undefined]);
    expect(sig({ phoneHotspot: "Có" } as never)).toEqual({});
    expect([1, 2, 4, 5, 0].map(r => sig({ inAppResponse: r }).H8)).toEqual([0, 1, 1, 2, undefined]);
    expect(sig({ speakerResponse: 10 } as never)).toEqual({});
  });
  it("trường đã bỏ (eKYC, người đăng ký, trạng thái chuẩn hóa) không còn vào điểm", () => {
    expect(sig({ saleNoteStatus: "Đã chuẩn hóa" } as never, { ekycMethod: "Tự quét chip CCCD", registeredBy: "Tự đăng ký", walletYears: 5 } as never)).toEqual({});
  });
  it("K3/K5: lượt lắp đặt đầu tiên chỉ tính ở K3", () => {
    expect(sig({ mappedBy: "FO map hộ", foInstall: "Có", foGuideVisits: 1 })).toMatchObject({ K3: -2 });
    expect(sig({ mappedBy: "FO map hộ", foInstall: "Có", foGuideVisits: 1 }).K5).toBeUndefined();
    expect([sig({ foInstall: "Có", foGuideVisits: 2 }).K5, sig({ foInstall: "Có", foGuideVisits: 3 }).K5, sig({ foInstall: "Không", foGuideVisits: 2 }).K5]).toEqual([-1, -2, -2]);
  });
  it("K6 số bước: 5/5 và ≤ 8 phút +0,5 · ≥ 80% 0 · 50–79% −1 · < 50% −2", () => {
    expect(["5 / 5", "4 / 5", "3 / 5", "2 / 5"].map(s => sig({ stepsCompleted: s, guideCallMinutes: 6 }).K6)).toEqual([0.5, 0, -1, -2]);
    expect(sig({ stepsCompleted: "5 / 5", guideCallMinutes: 12 }).K6).toBe(0);
  });
  it("giá trị mới: HKD theo hướng dẫn 0, 'Tôi đã tự kết nối lại' +1,5, 'Nêu được hiện tượng' 0, 'Đổi thiết bị, chủ tự cấu hình lại' +2", () => {
    expect(sig({ businessLink: "Theo hướng dẫn", helpPhrase: "Tôi đã tự kết nối lại", issueDescription: "Nêu được hiện tượng", ticketResult: "Đổi thiết bị, chủ tự cấu hình lại" }))
      .toEqual({ H9: 0, H10: 1.5, H11: 0, K1: 2 });
  });
  it("lý do lấy từ dữ liệu, bằng lời", () => {
    const r = scoreAbc(one({ ticketResult: "Tự xử lý", simRenewal: "Tự trước hạn", mappedBy: "Tự map", mapHours: 2, mapFailures: 0 }, { monthsOnMoMo: 48 }));
    expect(r.top.map(t => t.text)).toEqual(["Ticket gần nhất: Tự xử lý", "Gia hạn SIM: Tự trước hạn", "Map loa: Tự map, 2 giờ"]);
    expect(r.reasons).toEqual(r.top.map(t => t.text));
  });
});

describe("scoreAbc — luật cứng, nhiều cửa hàng, nhãn cửa hàng", () => {
  it("C1 cần sự kiện thứ hai (1 lượt FO hoặc 1 lần gọi lại); 'Làm thay từ xa' tính, không phân biệt hoa thường; FO là từ nguyên vẹn", () => {
    expect(scoreAbc(one({ ticketResult: "Cần FO" })).hard).toEqual([]);
    expect(scoreAbc(one({ ticketResult: "Cần FO", foGuideVisits: 1 })).rule).toBe("C1");
    expect(scoreAbc(one({ ticketResult: "LÀM THAY từ xa", repeatCalls7: 1 })).rule).toBe("C1");
    expect(scoreAbc(one({ ticketResult: "Làm thay từ xa".normalize("NFD"), repeatCalls7: 1 })).rule).toBe("C1");
    expect(scoreAbc(one({ ticketResult: "Đã gửi form hướng dẫn", repeatCalls7: 1 })).rule).not.toBe("C1");
  });
  it("C2 ≥ 2 lượt FO (đếm cả lượt lắp đặt) · C3 ≥ 2 lần gọi lại", () => {
    expect(scoreAbc(one({ foGuideVisits: 2, foInstall: "Có" })).rule).toBe("C2");
    expect(scoreAbc(one({ repeatCalls7: 2 })).rule).toBe("C3");
    expect(scoreAbc(one({ repeatCalls7: 1 })).label).toBe("B");
  });
  it("MID nhiều cửa hàng: s trung bình trên cửa hàng có dữ liệu; luật cứng khi ≥ nửa số cửa hàng thỏa; cửa hàng thỏa vẫn nhận C riêng", () => {
    const m: MasterData = { source: "Minh họa", profile: { monthsOnMoMo: 48 }, stores: [
      { code: "a", data: { simRenewal: "Tự trước hạn", repeatCalls7: 3 } }, { code: "b", data: { simRenewal: "Tự sau hạn" } }, { code: "c", data: {} }] };
    const r = scoreAbc(m);
    expect([r.signals.K2, r.signals.P1, r.signals.K4, r.hard]).toEqual([1, 1, -2, []]); // 1 of 3 stores
    expect(r.stores).toEqual([{ code: "a", group: "C", confidence: expect.any(Object), why: expect.stringMatching(/^Luật cứng: gọi lại/) }]);
    m.stores.pop();
    const two = scoreAbc(m);
    expect([two.label, two.rule, two.stores]).toEqual(["C", "C3", []]); // 1 of 2 binds the MID
    expect(two.reasons[0]).toMatch(/\(1\/2 cửa hàng\)$/);
  });
  it("nhãn cửa hàng: người thao tác khác chủ và W riêng ≥ 4, khác nhãn MID", () => {
    const m: MasterData = { source: "Minh họa", profile: { monthsOnMoMo: 48 }, stores: [
      { code: "a", data: { operator: "Chủ cửa hàng", ticketResult: "Tự xử lý", simRenewal: "Tự trước hạn", mappedBy: "Tự map", mapHours: 2, mapFailures: 0 } },
      { code: "b", data: { operator: "Nhân viên", stepsCompleted: "1 / 5", supportChannel: "Gọi thẳng Sale / FO", helpPhrase: "Không biết làm" } },
      { code: "c", data: { operator: "Nhân viên", supportChannel: "Gọi thẳng Sale / FO" } }] }; // c: own W 1.5 < 4
    const r = scoreAbc(m);
    expect(r.label).toBe("B");
    expect(r.stores).toEqual([{ code: "b", group: "C", confidence: expect.objectContaining({ level: expect.any(String) }), why: "Người thao tác: Nhân viên" }]);
  });

  describe("đọc dữ liệu (giữ từ v1)", () => {
    it("thiếu stores / profile không lỗi", () => {
      expect(scoreAbc({ source: "x" } as unknown as MasterData)).toMatchObject({ label: "B", confidence: { level: "Thấp" } });
      expect(scoreAbc({ source: "x", stores: [{ code: "a" }] } as unknown as MasterData).signals).toEqual({});
      expect(scoreAbc({ source: "Minh họa", profile: { monthsOnMoMo: 48 }, stores: [] } satisfies MasterData).signals).toEqual({ P1: 1 });
    });
    it("chuỗi số kích hoạt luật cứng; chữ rác thì không", () => {
      expect(scoreAbc(one({ foGuideVisits: "2" as never })).rule).toBe("C2");
      expect(scoreAbc(one({ repeatCalls7: " 2 " as never })).rule).toBe("C3");
      expect(scoreAbc(one({ repeatCalls7: "Chưa phát sinh" as never })).signals).toEqual({});
    });
    it("NaN/Infinity là trống: không bao giờ ép C", () => {
      const r = scoreAbc(one({ selfRecoveryMinutes: NaN, guideCallMinutes: Infinity, featuresUsed: NaN, firstTransactionHours: NaN }));
      expect([r.label, r.signals]).toEqual(["B", {}]);
      expect(decide({ K1: NaN }).W).toBe(0);
    });
    it("boolean đọc như Có/Không (K3 vẫn −2, không +2)", () => {
      expect(sig({ mappedBy: "Tự map", foInstall: true as never }).K3).toBe(-2);
      expect(sig({ mappedBy: "Tự map", foInstall: false as never }).K3).toBe(1);
    });
    it("ô 'Chưa có dữ liệu', 'Không dùng SIM', 'Chưa map' là trống; số 0 vẫn là dữ liệu", () => {
      expect(sig({ simRenewal: "Không dùng SIM", mappedBy: "Chưa map", ticketResult: "Chưa có ticket" })).toEqual({});
      expect(sig({ featuresUsed: 0 })).toEqual({ H7: -1 });
    });
  });
});
