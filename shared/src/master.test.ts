import { describe, it, expect } from "vitest";
import { MASTER_FIELDS, MASTER_GROUPS } from "./master.js";

// The data team's 29/11 column list, verbatim (78 columns: the 77 catalog fields + "Thời điểm tạo" = MasterData.createdAt).
const LIST_29_11 = `MID
Nhóm 1 · Mã cửa hàng
Nhóm 1 · Serial loa
Nhóm 1 · Dòng loa
Nhóm 1 · Mã SIM
Nhóm 1 · Ví chủ merchant
Nhóm 1 · SĐT liên hệ
Nhóm 2 · Họ tên chủ ví
Nhóm 2 · Tuổi chủ ví (tuổi)
Nhóm 2 · Số tháng dùng MoMo
Nhóm 2 · Số tháng làm Merchant
Nhóm 2 · Điện thoại
Nhóm 2 · Phiên bản app
Nhóm 2 · Tỉnh / thành
Nhóm 2 · Giới tính
Nhóm 3 · Số cửa hàng
Nhóm 3 · Tên cửa hàng / thương hiệu
Nhóm 3 · Hình thức nhận doanh thu
Nhóm 3 · Loại hình kinh doanh
Nhóm 3 · Liên kết tài khoản HKD
Nhóm 3 · Người thao tác thường xuyên
Nhóm 3 · Lĩnh vực kinh doanh
Nhóm 3 · Loại địa chỉ
Nhóm 3 · Quận / huyện
Nhóm 3 · Phường / xã
Nhóm 3 · Tên đường
Nhóm 3 · Số nhà
Nhóm 3 · Địa chỉ đầy đủ
Nhóm 3 · Logo đối tác
Nhóm 3 · Ảnh bảng hiệu & địa chỉ
Nhóm 3 · Ảnh không gian cửa hàng
Nhóm 4 · Kênh mua loa
Nhóm 4 · Người map loa
Nhóm 4 · Thời gian hoàn tất map (giờ)
Nhóm 4 · Số lần map thất bại (lần)
Nhóm 4 · Cần FO lắp đặt
Nhóm 4 · Từ map tới GD đầu (giờ)
Nhóm 4 · Đồng ý điều khoản
Nhóm 5 · Tự đổi WiFi / âm lượng (lần / 28 ngày)
Nhóm 5 · Vào quản lý loa (phiên / 28 ngày)
Nhóm 5 · Xem lịch sử / kiểm tra tiền (phiên / 28 ngày)
Nhóm 5 · Vào Đối tác / mini-app (phiên / 28 ngày)
Nhóm 5 · Số tính năng đã dùng (tính năng / 28 ngày)
Nhóm 5 · Ticket / feedback in-app (lần / 28 ngày)
Nhóm 5 · Đọc FAQ / chatbot (phiên / 28 ngày)
Nhóm 5 · Mở push / deep link (lần / 28 ngày)
Nhóm 5 · Hoàn thành từ deep link (lần / 28 ngày)
Nhóm 5 · Thoát giữa tác vụ (lần / 28 ngày)
Nhóm 6 · Tự tạo QR động (lần / 28 ngày)
Nhóm 6 · Tự rút tiền (lần / 28 ngày)
Nhóm 6 · Tự cài rút tự động
Nhóm 6 · Số ngày có giao dịch (ngày / 28 ngày)
Nhóm 6 · Xu hướng giao dịch
Nhóm 6 · Doanh thu tháng
Nhóm 6 · Giờ cao điểm
Nhóm 7 · Cách gia hạn SIM
Nhóm 7 · Thời gian tự khôi phục (phút)
Nhóm 7 · Tự cấu hình WiFi
Nhóm 7 · Trạng thái kết nối
Nhóm 7 · Mức pin hiện tại
Nhóm 8 · Gọi lại cùng lỗi / 7 ngày (lần)
Nhóm 8 · Kết quả ticket
Nhóm 8 · Kênh hay liên hệ
Nhóm 8 · Thời lượng hướng dẫn (phút)
Nhóm 9 · Phản hồi tin in-app (lần / 28 ngày)
Nhóm 9 · Người nghe máy
Nhóm 9 · Tỷ lệ bắt máy (%)
Nhóm 9 · Khung giờ bắt máy
Nhóm 9 · Đã xin ngừng liên hệ
Nhóm 10 · Câu thể hiện cần hỗ trợ
Nhóm 10 · Mức độ mô tả lỗi
Nhóm 10 · Số bước làm xong / tổng
Nhóm 10 · Sentiment hội thoại
Nhóm 11 · Lượt FO cài đặt / hướng dẫn (lượt / 90 ngày)
Nhóm 11 · Lượt đổi loa hỏng (lượt / 90 ngày)
Nhóm 11 · Lý do FO đến
Nhóm 11 · Ghi chú Sale
Thời điểm tạo`.split("\n");

describe("master data catalog (bộ trường 29/11, 77 trường)", () => {
  it("77 unique keys in 11 groups", () => {
    expect(MASTER_FIELDS).toHaveLength(77);
    expect(new Set(MASTER_FIELDS.map(f => f.key)).size).toBe(77);
    expect(MASTER_GROUPS.map(g => g.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(MASTER_GROUPS.map(g => MASTER_FIELDS.filter(f => f.group === g.id).length)).toEqual([7, 8, 16, 7, 10, 7, 5, 4, 5, 4, 4]);
  });
  it("same columns, labels and order as the 29/11 list; a unit in the list is the field's unit", () => {
    const cols = LIST_29_11.slice(1, -1).map(h => /^Nhóm (\d+) · (.+?)(?: \(([^()]+)\))?$/.exec(h)!);
    expect(LIST_29_11[0]).toBe("MID"); expect(LIST_29_11.at(-1)).toBe("Thời điểm tạo");
    expect(MASTER_FIELDS[0]!.key).toBe("mid");
    expect(MASTER_FIELDS.slice(1).map(f => `${f.group} · ${f.label}`)).toEqual(cols.map(c => `${c[1]} · ${c[2]}`));
    MASTER_FIELDS.slice(1).forEach((f, i) => { if (cols[i]![3]) expect(f.unit, f.key).toBe(cols[i]![3]); });
  });
  it("dropped v13 fields are gone; renamed ones use the new keys", () => {
    const keys = new Set<string>(MASTER_FIELDS.map(f => f.key));
    for (const k of ["ekycMethod", "registeredBy", "phoneHotspot", "speakerResponse", "saleNoteStatus", "segment", "walletYears", "annualRevenue"]) expect(keys.has(k), k).toBe(false);
    expect(MASTER_FIELDS.filter(f => ["monthsOnMoMo", "monthsAsMerchant", "monthlyRevenue", "phoneModel", "battery", "revenueMethod"].includes(f.key))
      .map(f => [f.key, f.label, f.group, f.scope, f.unit ?? null])).toEqual([
      ["monthsOnMoMo", "Số tháng dùng MoMo", 2, "merchant", "tháng"], ["monthsAsMerchant", "Số tháng làm Merchant", 2, "merchant", "tháng"],
      ["phoneModel", "Điện thoại", 2, "merchant", null], ["revenueMethod", "Hình thức nhận doanh thu", 3, "store", null],
      ["monthlyRevenue", "Doanh thu tháng", 6, "store", "đồng / tháng"], ["battery", "Mức pin hiện tại", 7, "store", null]]);
  });
  it("merchant-scope keys", () => {
    expect(MASTER_FIELDS.filter(f => f.scope === "merchant").map(f => f.key).sort()).toEqual(
      ["acceptedTerms", "doNotContact", "gender", "mid", "ownerAge", "ownerName", "phone", "phoneModel", "storeCount", "walletId", "monthsOnMoMo", "monthsAsMerchant", "appVersion"].sort());
  });
  it("numeric fields carry a unit", () => {
    for (const k of ["monthsOnMoMo", "monthsAsMerchant", "mapHours", "mapFailures", "repeatCalls7", "foGuideVisits", "selfRecoveryMinutes", "monthlyRevenue", "pickupRate"])
      expect(MASTER_FIELDS.find(f => f.key === k)?.unit, k).toBeTruthy();
  });
  it("no demo / simulation wording in user-facing texts", () => {
    for (const f of MASTER_FIELDS) expect(`${f.label} ${f.source} ${f.rule}`, f.key).not.toMatch(/demo|mô phỏng/i);
  });
});
