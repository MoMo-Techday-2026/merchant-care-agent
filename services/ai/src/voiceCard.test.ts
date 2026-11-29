import { describe, it, expect } from "vitest";
import type { CallRecord, MasterData, MasterValues, MerchantProfile, SegmentResult, SignalCode } from "@mca/shared";
import { ASK_QUESTION, TTS_RATES, VOICE, VOICE_LEVELS, voiceCard } from "./voiceCard.js";
import { makeMerchant, makeSegment } from "../../../shared/src/testing.js";

const NOW = new Date("2026-11-28T04:30:00Z"); // 11:30 VN
const AFTERNOON = new Date("2026-11-28T07:30:00Z"); // 14:30 VN
const seg = (group: SegmentResult["group"], o: Partial<SegmentResult> = {}): SegmentResult => makeSegment(group, { reasons: ["tự gia hạn SIM"], E: 8, ...o });
const LOW = { confidence: { level: "Thấp", pct: 50 } } as const; // model v2: little data = confidence "Thấp" (was "tạm tính")
const master = (profile: MasterValues = {}, store: MasterValues = {}): MasterData => ({ source: "Minh họa", profile, stores: [{ code: "CH-1", data: store }] });
const card = (o: Partial<MerchantProfile> = {}, trigger = "nurturing", now = NOW) => voiceCard(makeMerchant({ segment: seg("B"), ...o }), "outbound", trigger, now);
const call = (daysAgo: number, issue: NonNullable<CallRecord["enrich"]>["issue"]): CallRecord => ({ id: "c" + daysAgo, direction: "inbound", startedAt: new Date(NOW.getTime() - daysAgo * 86_400_000).toISOString(), trigger: "inbound",
  transcript: [], actions: [], enrich: { issue, actionTaken: "", selfResolved: false, needsHuman: false, summary: "", sentiment: "neutral", satisfaction1to5: null, doNotCallRequested: false } });

const ask = (...codes: SignalCode[]) => codes.map(code => ({ code, name: code, question: code }));
const MID = { level: "Trung bình", pct: 72 } as const;

describe("voiceCard: mức giọng theo nhãn, nhịp theo độ tin cậy (guideline v2 §4)", () => {
  it.each([
    ["A, Cao", seg("A"), "A", 1.05],
    ["B nghiêng A, Cao", seg("B", { lean: "A" }), "B nghiêng A", 0.95],
    ["B nghiêng C, Cao", seg("B", { lean: "C" }), "B nghiêng C", 0.95],
    ["C, Cao", seg("C"), "C", 0.85],
    ["chưa có nhãn → B nghiêng C (an toàn)", undefined, "B nghiêng C", 0.95],
    ["không có dữ liệu (E 0) → B nghiêng C", seg("B", { ...LOW, E: 0, lean: "C" }), "B nghiêng C", 0.95],
    ["Thấp, có dữ liệu, nghiêng A → vẫn bắt đầu ở B nghiêng C", seg("B", { ...LOW, E: 3, lean: "A" }), "B nghiêng C", 0.95],
  ] as const)("%s", (_d, segment, level, rate) => {
    const c = card({ segment });
    expect(c.voiceLevel).toBe(level); expect(c.ttsRate).toBe(rate);
  });
  it("bảng §4: A tốc độ chuẩn, B chậm ~10%, C chậm ~20%, đủ 6 tiêu chí cho mỗi mức", () => {
    expect(VOICE_LEVELS).toEqual(["A", "B nghiêng A", "B nghiêng C", "C"]);
    expect(VOICE["B nghiêng A"].rate / VOICE.A.rate).toBeCloseTo(0.9, 1); expect(VOICE.C.rate / VOICE.A.rate).toBeCloseTo(0.8, 1);
    expect(VOICE.A).toMatchObject({ perTurn: "cả đường đi trong 1–2 câu", duration: "dưới 90 giây" });
    expect(VOICE["B nghiêng A"]).toMatchObject({ perTurn: "tối đa 2 bước đơn giản", duration: "2–4 phút" });
    expect(VOICE["B nghiêng C"]).toMatchObject({ perTurn: "đúng 1 bước", duration: "3–5 phút" });
    expect(VOICE.C.channel).toMatch(/không gửi đường dẫn/); expect(VOICE.C.speech).toMatch(/10–12 từ/);
    for (const l of VOICE_LEVELS) expect(Object.values(VOICE[l]).every(v => v !== "")).toBe(true);
    expect(TTS_RATES).toEqual([1.05, 0.95, 0.85]);
  });
  it("A, Cao: giọng A, không hỏi thêm, không labelVoiceLevel", () => {
    const c = card({ segment: seg("A", { askNext: ask("K3", "H12") }) });
    expect(c).toMatchObject({ voiceLevel: "A", confidence: "Cao", askNext: [] }); expect(c.labelVoiceLevel).toBeUndefined();
  });
  it("B nghiêng A, Trung bình: giữ giọng nhãn, đúng 1 câu hỏi tự nhiên ở đầu cuộc gọi", () => {
    const c = card({ segment: seg("B", { lean: "A", confidence: MID, askNext: ask("K3", "H12") }) }, "nurturing", AFTERNOON);
    expect(c).toMatchObject({ voiceLevel: "B nghiêng A", confidence: "Trung bình", askNext: [ASK_QUESTION.K3] });
    expect(c.askNext[0]).toBe("Lúc nhận loa, anh/chị tự gắn vào cửa hàng hay có người làm giúm ạ?");
  });
  it("B nghiêng C, Thấp: hỏi đủ 2 câu", () => {
    const c = card({ segment: seg("B", { lean: "C", ...LOW, E: 4, askNext: ask("H1", "K2") }) }, "nurturing", AFTERNOON);
    expect(c).toMatchObject({ voiceLevel: "B nghiêng C", confidence: "Thấp", askNext: [ASK_QUESTION.H1, ASK_QUESTION.K2] });
  });
  it("A, Thấp: bắt đầu ở B nghiêng C, labelVoiceLevel A (đi từng bước tới khi tự làm xong 2 bước)", () => {
    const c = card({ segment: seg("A", { ...LOW, E: 5 }) });
    expect(c).toMatchObject({ voiceLevel: "B nghiêng C", labelVoiceLevel: "A", confidence: "Thấp", ttsRate: 0.95 });
  });
  it("không có dữ liệu: B nghiêng C, Thấp, hỏi K3 và H12 (doc 'Không có dữ liệu nào')", () => {
    for (const segment of [undefined, seg("B", { ...LOW, E: 0, lean: "C", askNext: ask("K3", "H12") })]) {
      expect(card({ segment }, "nurturing", AFTERNOON)).toMatchObject({ voiceLevel: "B nghiêng C", confidence: "Thấp", askNext: [ASK_QUESTION.K3, ASK_QUESTION.H12], memory: [] });
    }
  });
  it("C gọi vào: giọng C, chậm 0.85, không hỏi thêm khi độ tin cậy Cao", () => {
    const c = voiceCard(makeMerchant({ segment: seg("C") }), "inbound", "inbound", AFTERNOON);
    expect(c).toMatchObject({ voiceLevel: "C", confidence: "Cao", askNext: [], ttsRate: 0.85 }); expect(c.byIssue).toBeUndefined();
  });
  it("review-A2 M3: Care lead sửa nhóm thắng 'không có dữ liệu' (độ tin cậy Thấp, E 0)", () => {
    expect(card({ segment: seg("C", { ...LOW, E: 0, confidence: { level: "Cao", pct: 100 } }), groupOverride: { group: "C", reason: "đã gặp tại quán", at: "2026-11-27T00:00:00Z" } }).voiceLevel).toBe("C");
  });
  it("A ít quen công nghệ → 0.95 (lớp chậm nhất thắng); C giữ 0.85", () => {
    const lowTech = master({ phoneModel: "Android đời cũ" });
    expect(card({ segment: seg("A"), master: lowTech })).toMatchObject({ voiceLevel: "A", ttsRate: 0.95 });
    expect(card({ segment: seg("C"), master: lowTech }).ttsRate).toBe(0.85);
  });
  it.each([
    [{ phoneModel: "Android đời cũ" }, {}, true],
    [{ appVersion: "4.0.10" }, {}, true],
    [{ appVersion: "4.3.0" }, {}, false],
    [{ appVersion: "4.5.2" }, {}, false],
    [{}, { abandonedFlows: 5 }, true],
    [{}, { abandonedFlows: 4 }, false],
    [{}, { pushOpens: 4, deepLinkCompleted: 1 }, true],
    [{}, { pushOpens: 4, deepLinkCompleted: 2 }, false],
    [{}, { pushOpens: 4 }, false], // missing field: skip, never guess
  ] as const)("ít quen công nghệ %j %j → %s", (profile, store, low) => {
    expect(card({ master: master(profile, store) }).overlays.includes("ít quen công nghệ")).toBe(low);
  });
});

describe("voiceCard: câu hỏi thêm (§5)", () => {
  const low = (askNext: SegmentResult["askNext"]) => seg("B", { lean: "C", ...LOW, E: 4, askNext });
  it("H10, K6 chỉ nghe / đếm, không bao giờ thành câu hỏi; câu hỏi không nhắc nhãn, tuổi, 'hệ thống thấy'", () => {
    expect(card({ segment: low(ask("H10", "K6")) }, "nurturing", AFTERNOON).askNext).toEqual([]);
    expect(card({ segment: low(ask("H10", "H5")) }, "nurturing", AFTERNOON).askNext).toEqual([ASK_QUESTION.H5]);
    expect(Object.keys(ASK_QUESTION).sort()).toEqual(["H1", "H12", "H5", "H9", "K2", "K3"]);
    for (const q of Object.values(ASK_QUESTION)) expect(q).not.toMatch(/nhãn|nhóm|tuổi|hệ thống|dữ liệu|%/);
  });
  it("không hỏi khi merchant đang bực, giờ cao điểm, cuộc gọi báo sự cố, hay gọi vào lúc sự cố đang mở", () => {
    const segment = low(ask("K3", "H12"));
    expect(card({ segment, sentimentHistory: "negative" }, "nurturing", AFTERNOON).askNext).toEqual([]);
    expect(card({ segment, industry: "FNB" }, "nurturing", NOW).askNext).toEqual([]); // 11:30 = FNB peak
    expect(card({ segment }, "incident", AFTERNOON).askNext).toEqual([]);
    const inc = { id: "INC-1", title: "t", approvedMessage: "m", etaText: "e" };
    expect(voiceCard(makeMerchant({ segment, openIncident: inc }), "inbound", "inbound", AFTERNOON).askNext).toEqual([]);
    expect(card({ segment }, "nurturing", AFTERNOON).askNext).toHaveLength(2);
  });
  it("không hỏi điều chưa có dịp hay đã biết: chưa có loa / chưa gắn, loa không dùng SIM hay chưa đến hạn, chưa liên kết hộ kinh doanh, đã biết ai thao tác", () => {
    expect(card({ segment: low(ask("K3", "H12")), lifecycle: { purchasedAt: "2026-11-20T00:00:00Z" } }, "welcome", AFTERNOON).askNext).toEqual([ASK_QUESTION.H12]);
    for (const simRenewal of ["Không dùng SIM", "Chưa đến hạn"]) expect(card({ segment: low(ask("K2", "H5")), master: master({}, { simRenewal }) }, "nurturing", AFTERNOON).askNext).toEqual([ASK_QUESTION.H5]);
    expect(card({ segment: low(ask("H9", "H5")), master: master({}, { businessLink: "Chưa liên kết" }) }, "nurturing", AFTERNOON).askNext).toEqual([ASK_QUESTION.H5]);
    expect(card({ segment: low(ask("H12", "H5")), master: master({}, { operator: "Chủ cửa hàng" }) }, "nurturing", AFTERNOON).askNext).toEqual([ASK_QUESTION.H5]);
    expect(card({ segment: low(ask("H12", "H5")), master: master({}, { callReceiver: "Chưa phát sinh" }) }, "nurturing", AFTERNOON).askNext).toEqual([ASK_QUESTION.H12, ASK_QUESTION.H5]);
  });
  it("cuộc gọi ra khi sự cố chưa báo (báo sự cố trước) cũng không hỏi; sự cố đã báo thì hỏi bình thường", () => {
    const inc = { id: "INC-1", title: "t", approvedMessage: "m", etaText: "e" }, segment = low(ask("K3"));
    expect(card({ segment, openIncident: inc }, "nurturing", AFTERNOON).askNext).toEqual([]);
    expect(card({ segment, openIncident: { ...inc, notified: true } }, "nurturing", AFTERNOON).askNext).toEqual([ASK_QUESTION.K3]);
  });
});

describe("voiceCard: thẻ hồ sơ (§2) và nhãn cửa hàng (§6)", () => {
  const STORE = (group: SegmentResult["group"], o: Partial<SegmentResult["stores"][number]> = {}) =>
    ({ code: "CH-1", group, confidence: { level: "Cao" as const, pct: 90 }, why: "Người thao tác: Nhân viên", ...(group === "B" ? { lean: "C" as const } : {}), ...o });
  it("sự cố loa ở cửa hàng có nhãn riêng dùng nhãn cửa hàng; việc tiền dùng nhãn MID", () => {
    const m = { segment: seg("A", { stores: [STORE("C")] }), master: master({}, { operator: "Nhân viên" }) };
    const speaker = card(m, "soundbox_offline_while_selling", AFTERNOON);
    expect(speaker).toMatchObject({ voiceLevel: "C", ttsRate: 0.85, byIssue: { "loa, SIM": "C", "ví, tiền về": "A" } });
    const money = voiceCard(makeMerchant(m), "inbound", "inbound", AFTERNOON);
    expect(money).toMatchObject({ voiceLevel: "A", byIssue: { "loa, SIM": "C", "ví, tiền về": "A" } });
  });
  it("nhãn cửa hàng B dùng nghiêng của cửa hàng; cửa hàng khác mã thì bỏ qua", () => {
    expect(card({ segment: seg("A", { stores: [STORE("B", { lean: "A" })] }), master: master() }, "sim_expiring", AFTERNOON).voiceLevel).toBe("B nghiêng A");
    expect(card({ segment: seg("A", { stores: [STORE("C", { code: "CH-9" })] }), master: master() }, "sim_expiring", AFTERNOON)).toMatchObject({ voiceLevel: "A" });
    expect(card({ segment: seg("A", { stores: [STORE("C", { code: "CH-9" })] }), master: master() }, "sim_expiring", AFTERNOON).byIssue).toBeUndefined();
  });
  it("luật cứng C1–C3 đang áp dụng → mở đầu bằng nhận trách nhiệm; luật cứng của cửa hàng khi nói về loa cửa hàng", () => {
    expect(card({ segment: seg("C", { rule: "C3" }) }).takeResponsibility).toBe(true);
    expect(card({ segment: seg("C", { rule: "SCORE" }) }).takeResponsibility).toBeUndefined();
    expect(card({ segment: seg("B", { rule: "CAP30" }) }).takeResponsibility).toBeUndefined();
    const st = { segment: seg("A", { stores: [STORE("C", { why: "Luật cứng: gọi lại cùng lỗi từ 2 lần trong 7 ngày" })] }), master: master() };
    expect(card(st, "soundbox_offline_while_selling").takeResponsibility).toBe(true);
    expect(card(st, "nurturing").takeResponsibility).toBeUndefined();
  });
  it("3 tín hiệu ủng hộ nhãn → chỉ việc merchant tự làm thành câu nhắc lại; không nhãn, không tín hiệu hồ sơ hay điểm trừ", () => {
    const top = [{ code: "K2", name: "", s: 2, text: "Gia hạn SIM: Tự trước hạn" }, { code: "P1", name: "", s: 1, text: "Dùng MoMo 48 tháng" },
      { code: "K4", name: "", s: -1, text: "Gọi lại cùng lỗi 1 lần trong 7 ngày" }] as SegmentResult["top"];
    const c = card({ segment: seg("A", { top }) });
    expect(c.memory).toEqual(["lần trước anh/chị tự gia hạn mạng cho loa trước hạn"]);
    expect(JSON.stringify(c)).not.toMatch(/Dùng MoMo|Gọi lại|Tự trước hạn|"group"|"top"/);
  });
});

describe("voiceCard: vùng, giai đoạn, lý do", () => {
  it.each([["Hà Nội", "Bắc"], ["Hải Phòng", "Bắc"], ["Đà Nẵng", "Trung"], ["Thừa Thiên Huế", "Trung"], ["TP.HCM", "Nam"], [undefined, "Nam"],
    ["Khánh Hoà", "Trung"], ["Khánh Hòa", "Trung"], ["Kha\u0301nh Hoa\u0300", "Trung"], ["Hue\u0302\u0301", "Trung"], ["Thái Bình", "Bắc"], ["Hưng Yên", "Bắc"], ["Hoà Bình", "Bắc"], ["Lào Cai", "Bắc"]] as const)("%s → %s", (province, region) => {
    expect(card({ province }).region).toBe(region);
  });
  it("vùng lấy từ master khi hồ sơ không có tỉnh", () => { expect(card({ master: master({}, { province: "Huế" }) }).region).toBe("Trung"); });
  it("giai đoạn theo trigger và lifecycle", () => {
    expect(card({}, "incident").stage).toBe("GĐ3");
    expect(card({}, "recovery").stage).toBe("GĐ4");
    expect(card({}, "welcome").stage).toBe("GĐ1");
    expect(card({}, "first_txn_followup").stage).toBe("GĐ1");
    expect(card({}, "nurturing").stage).toBe("GĐ2");
    expect(card({ lifecycle: { purchasedAt: "2026-11-20T00:00:00Z", mappedAt: "2026-11-21T00:00:00Z" } }, "inbound").stage).toBe("GĐ1");
  });
  it("safeReason theo mã trigger", () => { expect(card({}, "sim_expiring").safeReason).toBe("mạng của loa sắp hết hạn"); });
  it("đăng ký chưa có loa: lý do gọi và lớp phủ nói về đặt loa, không phải gắn loa", () => {
    const lifecycle = { purchasedAt: "2026-11-28T00:00:00Z" };
    expect(card({ lifecycle }, "welcome")).toMatchObject({ safeReason: "chào mừng anh/chị đến với MoMo và hướng dẫn đặt loa báo tiền", overlays: ["chưa có loa"] });
    expect(card({ lifecycle }, "map_reminder").safeReason).toBe("hỗ trợ anh/chị đặt loa báo tiền cho cửa hàng");
    expect(card({ lifecycle: { ...lifecycle, deliveredAt: lifecycle.purchasedAt } }, "welcome")).toMatchObject({ safeReason: "chào mừng anh/chị dùng loa MoMo", overlays: ["mới mua loa"] });
  });
});

describe("voiceCard: lặp lỗi, giờ cao điểm, lớp phủ", () => {
  it("repeatIssue7d từ master và từ callLog", () => {
    expect(card({ master: master({}, { repeatCalls7: 1 }) }).repeatIssue7d).toBe(true);
    expect(card({ master: master({}, { repeatCalls7: 0 }) }).repeatIssue7d).toBe(false);
    expect(card({ callLog: [call(1, "soundbox"), call(5, "soundbox")] })).toMatchObject({ repeatIssue7d: true, overlays: ["đang bực hoặc đã gọi nhiều lần"] });
    expect(card({ callLog: [call(1, "soundbox"), call(10, "soundbox")] }).repeatIssue7d).toBe(false);
    expect(card({ callLog: [call(1, "soundbox"), call(2, "payment_status")] }).repeatIssue7d).toBe(false);
    expect(card({ callLog: [call(1, "none"), call(2, "none")] }).repeatIssue7d).toBe(false);
  });
  it("peakNow từ master peakHours: 11:30 trong, 14:30 ngoài; không có master thì FNB theo luật cũ", () => {
    const m = master({}, { peakHours: "07:00–09:00, 11:00–13:00" });
    expect(card({ master: m }, "nurturing", NOW).peakNow).toBe(true);
    expect(card({ master: m }, "nurturing", AFTERNOON).peakNow).toBe(false);
    expect(card({ industry: "FNB" }, "nurturing", NOW)).toMatchObject({ peakNow: true, overlays: ["giờ cao điểm"] });
    expect(card({ industry: "FNB" }, "nurturing", AFTERNOON).peakNow).toBe(false);
    expect(card({ industry: "RETAIL" }, "nurturing", NOW).peakNow).toBe(false);
  });
  it.each([
    [{}, { operator: "Người nhà" }, "người nhà/nhân viên hay nghe máy"],
    [{}, { callReceiver: "Nhân viên" }, "người nhà/nhân viên hay nghe máy"],
    [{ storeCount: 2 }, {}, "nhiều cửa hàng"],
    [{}, { businessType: "Doanh nghiệp" }, "nhiều cửa hàng"],
    [{ monthsOnMoMo: 11 }, {}, "ví mới"],
    [{}, { monthlyRevenue: 58_400_000 }, "doanh thu cao"], // ≥ 700 triệu / năm
  ] as const)("lớp phủ %j %j → %s", (profile, store, overlay) => {
    expect(card({ master: master(profile, store) }, "nurturing", AFTERNOON).overlays).toEqual([overlay]);
  });
  it("không gắn lớp phủ khi dưới ngưỡng", () => {
    expect(card({ master: master({ monthsOnMoMo: 12, storeCount: 1 }, { monthlyRevenue: 50_000_000, operator: "Chủ cửa hàng", callReceiver: "Chủ" }) }, "nurturing", AFTERNOON).overlays).toEqual([]);
  });
  it("thứ tự lớp phủ cố định", () => {
    const m = master({ phoneModel: "Android đời cũ", monthsOnMoMo: 0, storeCount: 3 }, { operator: "Nhân viên", repeatCalls7: 2, peakHours: "11:00–13:00", monthlyRevenue: 75_000_000 });
    expect(card({ master: m, lifecycle: { purchasedAt: "2026-11-20T00:00:00Z", deliveredAt: "2026-11-21T00:00:00Z" } }, "map_reminder").overlays).toEqual([
      "ít quen công nghệ", "ví mới", "mới mua loa", "người nhà/nhân viên hay nghe máy", "nhiều cửa hàng", "đang bực hoặc đã gọi nhiều lần", "giờ cao điểm", "doanh thu cao"]);
  });
});

describe("voiceCard: trí nhớ và dữ liệu không được lộ", () => {
  it("dòng loa, 4 số cuối serial, lần FO trước", () => {
    const c = card({ master: master({}, { model: "Y6W", serial: "SN-2026-000801", foGuideVisits: 1 }) });
    expect(c).toMatchObject({ speakerModel: "Y6W", serialLast4: "0801", lastFo: "Lần trước có bạn nhân viên MoMo đến quán hỗ trợ" });
    expect(card({ master: master({}, { foGuideVisits: 0 }) }).lastFo).toBeUndefined();
  });
  it("không có tuổi, điểm, xác suất, lý do nhãn, ghi chú Sale", () => {
    const c = card({ ownerBirthYear: 1950, segment: seg("C", { M: 0.12, reasons: ["FO đến 2 lần"], probs: { A: 0.01, B: 0.12, C: 0.87 }, confidence: { level: "Cao", pct: 87 },
      top: [{ code: "P6", name: "Ghi chú Sale", s: -1.5, text: "Ghi chú Sale: “chú lớn tuổi khó tính”" }] }),
      master: master({ ownerAge: 76 }, { saleNote: "chú lớn tuổi khó tính" }) });
    const s = JSON.stringify(c);
    for (const k of ["ownerAge", "score", "reasons", "saleNote", "ownerBirthYear", "FO đến 2 lần", "khó tính", "76", "1950", "probs", "87", "pct"]) expect(s).not.toContain(k);
  });
});
