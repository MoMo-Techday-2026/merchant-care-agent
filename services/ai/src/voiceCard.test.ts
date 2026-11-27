import { describe, it, expect } from "vitest";
import type { CallRecord, MasterData, MasterValues, MerchantProfile, SegmentResult } from "@mca/shared";
import { voiceCard } from "./voiceCard.js";
import { makeMerchant } from "../../../shared/src/testing.js";

const NOW = new Date("2026-11-28T04:30:00Z"); // 11:30 VN
const AFTERNOON = new Date("2026-11-28T07:30:00Z"); // 14:30 VN
const seg = (group: SegmentResult["group"], o: Partial<SegmentResult> = {}): SegmentResult => ({ group, rule: "SCORE", reasons: ["tự gia hạn SIM"], confidence: 0.9, insufficientData: false, coverage: 8, ...o });
const master = (profile: MasterValues = {}, store: MasterValues = {}): MasterData => ({ source: "Minh họa", profile, stores: [{ code: "CH-1", data: store }] });
const card = (o: Partial<MerchantProfile> = {}, trigger = "nurturing", now = NOW) => voiceCard(makeMerchant({ segment: seg("B"), ...o }), "outbound", trigger, now);
const call = (daysAgo: number, issue: NonNullable<CallRecord["enrich"]>["issue"]): CallRecord => ({ id: "c" + daysAgo, direction: "inbound", startedAt: new Date(NOW.getTime() - daysAgo * 86_400_000).toISOString(), trigger: "inbound",
  transcript: [], actions: [], enrich: { issue, actionTaken: "", selfResolved: false, needsHuman: false, summary: "", sentiment: "neutral", satisfaction1to5: null, doNotCallRequested: false } });

describe("voiceCard: nhãn và tốc độ đọc", () => {
  it.each([
    ["A", seg("A"), "A", 1.05],
    ["B+", seg("B", { band: "B+" }), "B+", 0.95],
    ["B", seg("B"), "B", 0.95],
    ["B-", seg("B", { band: "B-" }), "B-", 0.95],
    ["C", seg("C"), "C", 0.85],
    ["chưa có nhãn", undefined, "B- an toàn", 0.95],
    ["DEFAULT không độ phủ", seg("B", { rule: "DEFAULT", coverage: 0 }), "B- an toàn", 0.95],
    ["DEFAULT có độ phủ", seg("B", { rule: "DEFAULT", coverage: 3, band: "B+" }), "B+", 0.95],
  ] as const)("%s", (_d, segment, level, rate) => {
    const c = card({ segment });
    expect(c.labelLevel).toBe(level); expect(c.ttsRate).toBe(rate);
  });
  it("review-A2 M3: Care lead sửa nhóm thắng 'B- an toàn' (DEFAULT, độ phủ 0)", () => {
    expect(card({ segment: seg("C", { rule: "DEFAULT", coverage: 0 }), groupOverride: { group: "C", reason: "đã gặp tại quán", at: "2026-11-27T00:00:00Z" } }).labelLevel).toBe("C");
  });
  it("tạm tính giữ mức theo band và bật provisional", () => {
    const c = card({ segment: seg("B", { band: "B-", provisional: true, coverage: 4 }) });
    expect(c).toMatchObject({ labelLevel: "B-", provisional: true });
    expect(card().provisional).toBe(false);
  });
  it("A ít quen công nghệ → 0.95 (lớp chậm nhất thắng); C giữ 0.85", () => {
    const lowTech = master({ phoneModel: "Android đời cũ" });
    expect(card({ segment: seg("A"), master: lowTech })).toMatchObject({ labelLevel: "A", ttsRate: 0.95 });
    expect(card({ segment: seg("C"), master: lowTech }).ttsRate).toBe(0.85);
  });
  it.each([
    [{ phoneModel: "Android đời cũ" }, {}, true],
    [{ appVersion: "4.0.10" }, {}, true],
    [{ appVersion: "4.3.0" }, {}, false],
    [{ appVersion: "4.5.2" }, {}, false],
    [{ registeredBy: "Sale đăng ký hộ" }, {}, true],
    [{ registeredBy: "Tự đăng ký" }, {}, false],
    [{}, { abandonedFlows: 5 }, true],
    [{}, { abandonedFlows: 4 }, false],
    [{}, { pushOpens: 4, deepLinkCompleted: 1 }, true],
    [{}, { pushOpens: 4, deepLinkCompleted: 2 }, false],
    [{}, { pushOpens: 4 }, false], // missing field: skip, never guess
  ] as const)("ít quen công nghệ %j %j → %s", (profile, store, low) => {
    expect(card({ master: master(profile, store) }).overlays.includes("ít quen công nghệ")).toBe(low);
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
    [{ walletYears: 0 }, {}, "ví mới"],
    [{}, { annualRevenue: 700_000_000 }, "doanh thu cao"],
  ] as const)("lớp phủ %j %j → %s", (profile, store, overlay) => {
    expect(card({ master: master(profile, store) }, "nurturing", AFTERNOON).overlays).toEqual([overlay]);
  });
  it("không gắn lớp phủ khi dưới ngưỡng", () => {
    expect(card({ master: master({ walletYears: 1, storeCount: 1 }, { annualRevenue: 600_000_000, operator: "Chủ cửa hàng", callReceiver: "Chủ" }) }, "nurturing", AFTERNOON).overlays).toEqual([]);
  });
  it("thứ tự lớp phủ cố định", () => {
    const m = master({ phoneModel: "Android đời cũ", walletYears: 0, storeCount: 3 }, { operator: "Nhân viên", repeatCalls7: 2, peakHours: "11:00–13:00", annualRevenue: 900_000_000 });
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
  it("không có tuổi, điểm, lý do nhãn, ghi chú Sale", () => {
    const c = card({ ownerBirthYear: 1950, segment: seg("C", { score: 0.12, reasons: ["FO đến 2 lần"] }),
      master: master({ ownerAge: 76 }, { saleNote: "chú lớn tuổi khó tính", saleNoteStatus: "Đã chuẩn hóa" }) });
    const s = JSON.stringify(c);
    for (const k of ["ownerAge", "score", "reasons", "saleNote", "ownerBirthYear", "FO đến 2 lần", "khó tính", "76", "1950"]) expect(s).not.toContain(k);
  });
});
