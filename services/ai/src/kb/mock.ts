import type { KbEntry } from "./search.js";

// Public demo fixtures written from scratch. Keep merchant and transaction data in the demo tools.
export const mockKb: KbEntry[] = [
  {
    sheet: "Demo", intent: "demo-soundbox-offline",
    text: "Loa offline, không kêu, không phát thông báo, mất Wi-Fi hoặc SIM. Kiểm tra trạng thái loa bằng tool. Với merchant tự thao tác được, hướng dẫn kiểm tra nguồn và kết nối, mỗi lượt một bước. Nếu cần hỗ trợ, chuyển kỹ thuật. Chỉ reset loa giả lập sau khi xác thực và được đồng ý.",
  },
  {
    sheet: "Demo", intent: "demo-soundbox-sim",
    text: "SIM loa hết hạn hoặc sắp hết hạn. Đọc trạng thái từ tool, hướng dẫn mở mục thiết bị trong ứng dụng hoặc chuyển nhân viên hỗ trợ. Không mua gói, gia hạn hay cam kết giá thay merchant.",
  },
  {
    sheet: "Demo", intent: "demo-payment",
    text: "Tiền về chưa, chậm nhận, trừ sai, đối soát. Xác thực trước khi đọc số tiền, thời gian và trạng thái do tool trả về. Nếu thiếu thông tin hoặc nghi ngờ giao dịch có vấn đề, chuyển CS thanh toán. Không đoán dữ liệu và không hứa hoàn tiền.",
  },
  {
    sheet: "Demo", intent: "demo-incident",
    text: "Nghi ngờ sự cố hệ thống. Kiểm tra incident bằng tool, chỉ đọc nội dung đã duyệt và thời gian dự kiến được cung cấp. Nếu chưa có thông tin, nói rõ và chuyển hỗ trợ nếu cần.",
  },
];
