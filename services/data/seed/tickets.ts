import type { DossierInput, Group, HandoffPriority, HandoffResult } from "@mca/shared";

/** Flow v2 work queues (Tiến 28/11): open + done Sale/FO, Telesale and CS tickets with the dossier the agent hands over. Never on heroes or Lộc's personas M-000001..6.
 * `ago` = minutes before the seed clock; `taken` / `done` = minutes after creation. */
export interface SeedTicket { merchantId: string; label: Group; to: "CS" | "CS_PAYMENT" | "RISK" | "TELESALE" | "FO"; priority?: HandoffPriority; reason: string; summary: string; dossier: DossierInput;
  ago: number; taken?: { by: string; after: number }; done?: { after: number; result: HandoffResult; note: string } }

const FO = "Bùi Minh Khang", TS = "Lâm Gia Hân", CS = "Trần Ngọc Mai";
export const SEED_TICKETS: SeedTicket[] = [
  // Sale / FO
  { merchantId: "M4B-000003", label: "C", to: "FO", reason: "Loa mất kết nối, reset từ xa không lên", ago: 95,
    summary: "Loa offline từ hôm qua, quán vẫn bán. AI đã reset loa từ xa 2 lần qua cuộc gọi, loa không nhận lệnh.",
    dossier: { issue: "Loa mất kết nối nhưng quán vẫn có giao dịch, chủ quán không nghe báo tiền", tried: ["Kiểm tra trạng thái loa: mất kết nối từ 1 ngày", "Reset loa từ xa 2 lần", "Hướng dẫn rút nguồn cắm lại"],
      whyFailed: "Loa không nhận lệnh reset; chị Hồng không tự kiểm tra được dây nguồn", nextStep: "Ghé quán kiểm tra nguồn và SIM, thay adapter nếu cần", contact: "Chị Hồng, chủ quán · sau 14:00" } },
  { merchantId: "M4B-000028", label: "C", to: "FO", reason: "Loa offline khi vẫn bán, nghi hỏng nguồn", ago: 340, taken: { by: FO, after: 40 },
    summary: "Loa tắt hẳn, không lên đèn. Merchant đồng ý để FO ghé trong ngày.",
    dossier: { issue: "Loa không lên đèn sau khi cúp điện tối qua", tried: ["Kiểm tra trạng thái loa", "Hướng dẫn sạc bằng dây khác"], whyFailed: "Loa không lên nguồn với cả hai dây sạc",
      nextStep: "Mang loa thay thế, đổi máy tại quán nếu hỏng phần cứng", contact: "Anh Bình, quản lý ca · 0909 xxx 214" } },
  { merchantId: "M4B-000012", label: "C", to: "FO", reason: "Cần hướng dẫn map loa tại quán", ago: 600,
    summary: "Cô Mai nhận loa 3 ngày chưa map. Gửi link hướng dẫn và gọi hướng dẫn từng bước nhưng chưa xong.",
    dossier: { issue: "Chưa gắn loa vào cửa hàng sau 3 ngày nhận loa", tried: ["Gửi thông báo hướng dẫn trong app", "Gọi hướng dẫn từng bước"], whyFailed: "Cô không thấy mục Quản lý thiết bị trong app, mắt kém khó đọc mã",
      nextStep: "Ghé quán map loa giúp và chỉ cô thử nhận một giao dịch", contact: "Cô Mai · gọi trước 10:00" } },
  { merchantId: "M-000013", label: "C", to: "FO", reason: "Loa đọc sai số tiền, merchant muốn đổi máy", ago: 1320, taken: { by: FO, after: 180 },
    summary: "Merchant phản ánh loa đọc thiếu số 0 ở các giao dịch lớn. Đã đối chiếu giao dịch: tiền về đủ.",
    dossier: { issue: "Loa đọc sai số tiền ở giao dịch trên 1 triệu", tried: ["Đối chiếu 5 giao dịch gần nhất: tiền về đủ", "Cập nhật firmware từ xa"], whyFailed: "Vẫn đọc sai sau cập nhật; merchant không yên tâm dùng tiếp",
      nextStep: "Đổi loa mới, kiểm tra đọc thử 3 giao dịch tại quán" } },
  { merchantId: "M4B-000017", label: "C", to: "FO", reason: "Loa mất kết nối Wi-Fi sau khi đổi mạng", ago: 2900, taken: { by: FO, after: 60 }, done: { after: 1500, result: "fixed_on_site", note: "Kết nối lại Wi-Fi mới, đọc thử 2 giao dịch OK" },
    summary: "Quán đổi nhà mạng, loa không vào được Wi-Fi mới.",
    dossier: { issue: "Loa không kết nối Wi-Fi mới", tried: ["Gửi hướng dẫn kết nối Wi-Fi", "Gọi hướng dẫn"], whyFailed: "Chú Sáu không nhớ mật khẩu Wi-Fi mới, cần người tại chỗ", nextStep: "Ghé quán cài lại Wi-Fi" } },
  { merchantId: "M4B-000025", label: "C", to: "FO", reason: "Map loa cho quầy thứ hai", ago: 4300, taken: { by: FO, after: 120 }, done: { after: 2600, result: "done_for_merchant", note: "Đã map loa thứ hai vào quầy nước" },
    summary: "Cô Tám mua thêm loa cho quầy nước, chưa biết gắn vào cửa hàng.",
    dossier: { issue: "Loa thứ hai chưa gắn vào cửa hàng", tried: ["Gửi link hướng dẫn map loa"], whyFailed: "Cô chưa tự làm, nhờ người làm giúp", nextStep: "Map loa giúp và hướng dẫn cô cách kiểm tra" } },
  { merchantId: "M-000015", label: "C", to: "FO", reason: "SIM loa hết hạn, merchant không gia hạn được", ago: 5800, taken: { by: FO, after: 90 }, done: { after: 1300, result: "merchant_guided", note: "Hướng dẫn anh Tâm gia hạn trong app, anh tự làm xong" },
    summary: "SIM loa hết hạn 2 ngày, anh Tâm không tìm thấy mục gia hạn.",
    dossier: { issue: "SIM loa đã hết hạn, loa không báo tiền", tried: ["Gửi link gia hạn SIM", "Gọi hướng dẫn gia hạn"], whyFailed: "Ví không đủ số dư lúc gọi, anh hẹn làm sau", nextStep: "Ghé quán hướng dẫn gia hạn khi anh nạp tiền" } },
  // Telesale
  { merchantId: "M-000010", label: "B", to: "TELESALE", reason: "Nâng cấp hộ kinh doanh", ago: 50,
    summary: "Chị Hải Yến muốn nâng cấp hộ kinh doanh để xuất hóa đơn cho khách sỉ.",
    dossier: { issue: "Nâng cấp tài khoản lên hộ kinh doanh", tried: ["Giải thích giấy tờ cần chuẩn bị", "Ghi nhận thời gian chị tiện nghe máy"], whyFailed: "Cần chuyên viên kiểm tra giấy phép kinh doanh",
      nextStep: "Gọi lại tư vấn hồ sơ, hẹn nhận bản chụp giấy phép", contact: "Chị Hải Yến · 9:00–11:00" } },
  { merchantId: "M4B-000005", label: "B", to: "TELESALE", reason: "Tư vấn thêm loa cho quầy mới", ago: 210, taken: { by: TS, after: 30 },
    summary: "Nhà thuốc mở thêm quầy, hỏi giá loa thứ hai và cách gắn chung cửa hàng.",
    dossier: { issue: "Mua thêm loa cho quầy thuốc mới", tried: ["Báo giá loa theo bảng giá công khai"], whyFailed: "Merchant hỏi ưu đãi số lượng, ngoài phạm vi trợ lý", nextStep: "Tư vấn gói thiết bị và chương trình ưu đãi hiện hành" } },
  { merchantId: "M-000024", label: "B", to: "TELESALE", reason: "Hỏi phí nhận tiền QR cho doanh nghiệp", ago: 420,
    summary: "Quán sắp tách thành công ty, hỏi biểu phí và thủ tục chuyển tài khoản.",
    dossier: { issue: "Chuyển từ hộ cá nhân sang doanh nghiệp", tried: ["Tra cứu hướng dẫn chung về loại tài khoản"], whyFailed: "Câu hỏi về biểu phí doanh nghiệp cần chuyên viên", nextStep: "Gọi tư vấn biểu phí và thủ tục chuyển đổi" } },
  { merchantId: "M4B-000023", label: "B", to: "TELESALE", reason: "Đăng ký thêm chi nhánh", ago: 3100, taken: { by: TS, after: 45 }, done: { after: 400, result: "merchant_guided", note: "Hướng dẫn tạo chi nhánh 2 trong app, merchant tự làm xong" },
    summary: "Nhà hàng mở chi nhánh 2, muốn nhận tiền riêng từng chi nhánh.",
    dossier: { issue: "Tạo chi nhánh mới để tách doanh thu", tried: ["Giải thích tính năng nhiều cửa hàng"], whyFailed: "Merchant muốn có người hướng dẫn qua điện thoại", nextStep: "Gọi hướng dẫn tạo chi nhánh" } },
  { merchantId: "M-000019", label: "A", to: "TELESALE", reason: "Nâng cấp hộ kinh doanh", ago: 7200, taken: { by: TS, after: 200 }, done: { after: 2900, result: "not_done", note: "Merchant chưa có giấy phép, hẹn liên hệ lại khi có" },
    summary: "Chị hỏi thủ tục nâng cấp hộ kinh doanh.",
    dossier: { issue: "Nâng cấp tài khoản lên hộ kinh doanh", tried: ["Giải thích giấy tờ cần chuẩn bị"], whyFailed: "Cần chuyên viên tư vấn hồ sơ", nextStep: "Gọi lại tư vấn hồ sơ" } },
  // CS / Risk (urgent: lost money, fraud)
  { merchantId: "M-000027", label: "C", to: "CS_PAYMENT", priority: "urgent", reason: "Tiền khách chuyển chưa về ví", ago: 6,
    summary: "Khách chuyển 2.350.000đ lúc 11:42, loa không báo, ví chưa thấy tiền.",
    dossier: { issue: "Giao dịch 2.350.000đ khách đã chuyển nhưng chưa về ví merchant", tried: ["Tra 10 giao dịch gần nhất: không thấy khoản này", "Xác minh chủ cửa hàng"], whyFailed: "Cần tra soát với ngân hàng của khách",
      nextStep: "Tra soát mã giao dịch khách cung cấp, gọi lại merchant trong 15 phút", contact: "Chị Hân, chủ siêu thị" } },
  { merchantId: "M4B-000008", label: "B", to: "RISK", priority: "urgent", reason: "Merchant báo mất tiền sau khi bấm link lạ", ago: 9,
    summary: "Nhân viên quán bấm link nhận quà qua tin nhắn, ví bị trừ 1.200.000đ.",
    dossier: { issue: "Ví bị trừ 1.200.000đ sau khi bấm link lạ", tried: ["Hướng dẫn đổi mật khẩu và khóa thanh toán tạm thời", "Ghi nhận thời điểm và nội dung tin nhắn"], whyFailed: "Cần bộ phận Rủi ro khóa phiên đăng nhập lạ và tra soát",
      nextStep: "Khóa phiên lạ, tra soát giao dịch, gọi lại merchant", contact: "Anh Khoa, chủ quán" } },
  { merchantId: "M4B-000006", label: "C", to: "CS", reason: "Đổi số điện thoại nhận thông báo", ago: 160, taken: { by: CS, after: 25 },
    summary: "Chủ tiệm đổi số điện thoại, muốn thông báo giao dịch về số mới.",
    dossier: { issue: "Cập nhật số điện thoại liên hệ", tried: ["Xác minh chủ cửa hàng bằng 4 số CCCD"], whyFailed: "Đổi số liên hệ cần nhân viên xác nhận", nextStep: "Gọi xác nhận và cập nhật số mới" } },
];
