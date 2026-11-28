import type { KbEntry } from "./search.js";

// Public demo fixtures written from scratch. Keep merchant and transaction data in the demo tools.
export const mockKb: KbEntry[] = [
  {
    sheet: "Demo", intent: "demo-soundbox-offline",
    text: "Loa offline, không kêu, không phát thông báo, mất Wi-Fi hoặc SIM. Kiểm tra trạng thái loa bằng tool. Với merchant tự thao tác được, hướng dẫn kiểm tra nguồn và kết nối, mỗi lượt một bước. Nếu cần hỗ trợ, chuyển kỹ thuật. Chỉ reset loa sau khi xác thực và được đồng ý.",
  },
  {
    sheet: "Demo", intent: "demo-soundbox-sim",
    text: "SIM loa hết hạn hoặc sắp hết hạn. Đọc trạng thái từ tool, rồi gia hạn theo kịch bản gia hạn SIM bên dưới hoặc gửi đường dẫn để merchant tự làm.",
  },
  {
    sheet: "Demo", intent: "demo-payment",
    text: "Tiền về chưa, chậm nhận, trừ sai, đối soát. Xác thực trước khi đọc số tiền, thời gian và trạng thái do tool trả về. Nếu thiếu thông tin hoặc nghi ngờ giao dịch có vấn đề, giao CS thanh toán (handoff_human). Không đoán dữ liệu và không hứa hoàn tiền.",
  },
  {
    sheet: "Demo", intent: "demo-incident",
    text: "Nghi ngờ sự cố hệ thống. Kiểm tra incident bằng tool, chỉ đọc nội dung đã duyệt và thời gian dự kiến được cung cấp. Nếu chưa có thông tin, nói rõ và giao người hỗ trợ (handoff_human) nếu cần.",
  },
  // Search-only (reached through search_kb, never inlined). Generic wording: no prices, fees, codes, hotlines or contact details.
  {
    sheet: "Demo", intent: "demo-doi-thong-tin", tier: "search",
    text: "Đổi thông tin cửa hàng hoặc đổi chủ cửa hàng (sang tên, đổi tên quán, đổi địa chỉ). Trợ lý không tự sửa thông tin: tạo yêu cầu hỗ trợ cho CS bằng create_ticket loại account_change, ghi rõ phần muốn đổi. Giấy tờ thường cần là căn cước của chủ mới; nhân viên sẽ báo giấy tờ cụ thể khi liên hệ. Không hứa thời gian duyệt, không hứa kết quả.",
  },
  {
    sheet: "Demo", intent: "demo-tien-ve-dau", tier: "search",
    text: "Tiền khách thanh toán về đâu, rút tiền về ngân hàng thế nào. Tiền khách chuyển vào ví MoMo của chủ quán. Muốn rút về tài khoản ngân hàng thì vào mục dành cho chủ quán trong ứng dụng MoMo, chọn rút tiền. Không đọc số dư ví qua điện thoại; muốn xem số dư thì chủ quán tự mở ứng dụng.",
  },
  {
    sheet: "Demo", intent: "demo-qr-cua-hang", tier: "search",
    text: "Khách quét mã mà loa không báo. Loa chỉ báo khi khách quét đúng mã QR của cửa hàng; khách chuyển vào mã QR cá nhân hoặc số điện thoại của chủ quán thì tiền vẫn về ví nhưng loa không báo. Nhắc chủ quán dán mã QR cửa hàng ở chỗ khách dễ quét.",
  },
  {
    sheet: "Demo", intent: "demo-rut-tu-dong", tier: "search",
    text: "Gợi ý tính năng rút tiền tự động: chỉ gợi ý cho chủ quán đã tự thao tác tốt, tối đa một gợi ý mỗi cuộc gọi, không gợi ý trong cuộc gọi về lỗi hay sự cố. Cách làm: vào mục dành cho chủ quán trong ứng dụng MoMo, bật rút tiền tự động về tài khoản ngân hàng.",
  },
  {
    sheet: "Demo", intent: "demo-an-toan-otp", tier: "search",
    text: "Cảnh báo lừa đảo, có người hỏi mã OTP. MoMo không bao giờ hỏi mã OTP, mật khẩu hay mã PIN, kể cả qua điện thoại. Ai hỏi các mã này thì chủ quán không đưa, cúp máy và báo cho MoMo. Trợ lý cũng không bao giờ hỏi các mã này.",
  },
  {
    sheet: "Demo", intent: "demo-xac-thuc-can-cuoc", tier: "search",
    text: "Lỗi xác thực căn cước gắn chip, không quét được chip, xác thực thất bại. Không hướng dẫn xử lý qua điện thoại: giao nhân viên hỗ trợ ngay bằng handoff_human.",
  },
  {
    sheet: "Demo", intent: "demo-loi-rut-tien", tier: "search",
    text: "Lỗi rút tiền, rút tiền không về, mất tiền, tranh chấp giao dịch. Trấn an rằng tiền đang được kiểm tra, không đoán nguyên nhân, không hứa hoàn tiền. Chuyển bộ phận hỗ trợ thanh toán ngay.",
  },
  // Quyết định 6: only what MoMo publishes on momo.vn (checked 29/11/2026):
  // https://www.momo.vn/loa-thong-bao-chuyen-khoan ("Miễn phí giao dịch, phí rút tiền, không phí duy trì")
  // https://www.momo.vn/tin-tuc/khuyen-mai/giai-quyet-bai-toan-kinh-te-cho-chu-quan-nho-loa-8424 (23/01/2026: Tiết Kiệm Wifi 300.000đ, Tiêu Chuẩn Wifi + 4G 400.000đ; "Không tốn phí thuê bao tháng")
  {
    sheet: "Demo", intent: "demo-phi-gia-loa", // inline: in eval the model answered a fee question from the SIM prices without searching
    text: "Phí và giá loa báo tiền MoMo. Dùng loa không tốn phí duy trì hay phí thuê bao hằng tháng, không thu phí trên mỗi giao dịch. Giá MoMo trợ giá đã công bố: loa tiết kiệm (Wifi) 300.000 đồng, giá gốc 600.000 đồng; loa tiêu chuẩn (Wifi và 4G) 400.000 đồng, giá gốc 700.000 đồng. Giá có thể thay đổi theo chương trình: giá mới nhất chủ quán xem trong ứng dụng MoMo lúc đặt mua; trợ lý không hứa giá hay ưu đãi khác. Mạng 4G của loa là khoản riêng (xem gia hạn mạng cho loa).",
  },
  {
    sheet: "Demo", intent: "demo-uu-dai", tier: "search",
    text: "Hỏi về ưu đãi, khuyến mãi cho cửa hàng. Ưu đãi đang có xem trong mục dành cho chủ quán trong ứng dụng MoMo. Trợ lý không tự hứa quà tặng, ưu đãi hay đền bù.",
  },
];

// F6: grounding for what the agent now does itself (SIM renewal) or tickets (HKD upgrade). Appended to the real kb.json too (routes, eval).
export const actionKb: KbEntry[] = [
  {
    sheet: "Demo", intent: "demo-sim-gia-han",
    text: "Gia hạn SIM loa MoMo (bảng giá niêm yết): gói 12 tháng 50.000đ, gói 24 tháng 100.000đ, trừ ví MoMo của merchant. Hạn mới tính nối tiếp từ ngày hết hạn hiện tại; SIM đã hết hạn thì tính từ hôm nay. Trợ lý gia hạn thay được: xác thực 4 số cuối căn cước công dân, đọc lại gói, giá, hạn mới, chờ merchant nói đồng ý rồi mới gia hạn. Merchant muốn tự làm: ứng dụng MoMo, mục Loa thông báo, Gia hạn SIM.",
  },
  {
    sheet: "Demo", intent: "demo-nang-cap-ho-kinh-doanh",
    text: "Nâng cấp tài khoản lên hộ kinh doanh. Hồ sơ cần chuẩn bị: giấy chứng nhận đăng ký hộ kinh doanh (giấy phép đăng ký kinh doanh); căn cước công dân gắn chip của chủ hộ, chụp hai mặt; mã số thuế hộ kinh doanh; tài khoản ngân hàng đứng tên chủ hộ để nhận tiền. Cách nộp: chụp ảnh và tải lên trong ứng dụng MoMo, mục Hộ kinh doanh, hoặc gửi nhân viên chăm sóc khách hàng khi được gọi lại. Trợ lý tạo ticket chăm sóc khách hàng để nhân viên liên hệ trong thời hạn hệ thống báo. Kết quả do bộ phận chuyên trách xét duyệt: không hứa được duyệt, không hứa ngày duyệt.",
  },
];
