/** Master data, current field set: 79 fields in 12 groups, in the source file's column order (MID first; "Thời điểm tạo" is MasterData.createdAt).
 * Group 12 "ML prediction" (churn 30 ngày, pin loa): its fields come after the source list, but the group is listed FIRST in MASTER_GROUPS (catalog and raw
 * table number groups by position, so it reads as group 1; ids stay stable). Its values are never stored: the data service fills them on read from the
 * newest `predictions` rows (repos/master.ts); the rule texts quote the p at which that signal alone lifts the urgency score to B / A (urgency.ts).
 * Keys/labels/units follow the Hub catalog so the Master Data screen lines up. Stored as ONE JSON column per merchant (merchants.master_data).
 * Value conventions: a blank source cell → key absent; fields with a `unit` → numbers; enums keep the exact Vietnamese source strings ("Tự xử lý", "Cần FO",
 * "Tự trước hạn"); "3 / 5", "14:00–16:00", "4.5.2" stay strings; merchant-scope keys live in `profile`, store-scope keys in each `stores[i].data`;
 * `mid` is never stored (it is merchants.id). The v13 → current field set change (keys renamed, dropped) is migration 021 for stored rows and convert-v13.ts for the seed. */
import { CARE_LABEL } from "./segment.js";
import { URGENCY_CONFIG as U, type MlCode } from "./urgency.js";

export type MasterValue = string | number | boolean | null;
export interface MasterGroup { id: number; name: string; short: string }
export interface MasterField { key: string; label: string; group: number; source: string; use: string; rule: string; scope: "merchant" | "store"; unit?: string }

export const MASTER_GROUPS: readonly MasterGroup[] = [
  { id: 12, name: "ML prediction", short: "ML prediction" },
  { id: 1, name: "Định danh và liên kết", short: "Định danh" },
  { id: 2, name: "Nhân khẩu học, hồ sơ user", short: "Hồ sơ user" },
  { id: 3, name: "Hồ sơ cửa hàng", short: "Cửa hàng" },
  { id: 4, name: "Kênh mua và onboarding", short: "Kênh & onboarding" },
  { id: 5, name: "Event trong app MoMo", short: "Event trong app" },
  { id: 6, name: "Hành vi giao dịch", short: "Giao dịch" },
  { id: 7, name: "Thiết bị loa và SIM", short: "Loa & SIM" },
  { id: 8, name: "Lịch sử hỗ trợ", short: "Hỗ trợ" },
  { id: 9, name: "Lịch sử liên hệ chủ động", short: "Liên hệ chủ động" },
  { id: 10, name: "Nội dung hội thoại", short: "Hội thoại" },
  { id: 11, name: "FO và Sale", short: "FO & Sale" },
];
const pct = (p: number) => `${String(Math.round(p * 1000) / 10).replace(".", ",")}%`;
/** The p at which one ML signal alone lifts the urgency score to B and to A: threshold ÷ (w × k); null past 100%. */
const lift = (code: MlCode, k = 1) => (["B", "A"] as const).map(g => U.thresholds[g] / (U.signals[code].w * k)).map(p => (p <= 1 ? pct(p) : null));
const [churnB, churnA] = lift("M1"), bat = (g: "A" | "B" | "C") => lift("M2", U.k[g]);
const [batB, batA] = bat("B"), [batCB, batCA] = bat("C"), [batAB, batAA] = bat("A");

// Same order as the source column list. Rule texts follow the table "Trường nào được chấm" (no placeholder or simulation wording in UI texts).
const FIELDS = [
  { key: "mid", label: "Merchant ID (MID)", group: 1, source: "M4B / Core", use: "Khóa nối", rule: "Một merchant có thể có nhiều cửa hàng.", scope: "merchant" },
  { key: "storeCode", label: "Mã cửa hàng", group: 1, source: "M4B", use: "Khóa nối", rule: "Mã cửa hàng thuộc merchant; nhiều mã cùng hiển thị trong một hàng MID.", scope: "store" },
  { key: "serial", label: "Serial loa", group: 1, source: "Device Platform", use: "Khóa nối", rule: "Serial duy nhất; cửa hàng chưa có loa để trống.", scope: "store" },
  { key: "model", label: "Dòng loa", group: 1, source: "Device Platform", use: "Khóa nối", rule: "Chuẩn hóa MT, WL, Y6W, Y6G.", scope: "store" },
  { key: "simId", label: "Mã SIM", group: 1, source: "SIM Platform", use: "Khóa nối", rule: "Có thể chưa có với thiết bị chỉ dùng WiFi.", scope: "store" },
  { key: "walletId", label: "Ví chủ merchant", group: 1, source: "Core Wallet", use: "Khóa nối", rule: "Khóa ví của chủ merchant.", scope: "merchant" },
  { key: "phone", label: "SĐT liên hệ", group: 1, source: "M4B", use: "Khóa nối", rule: "Số liên hệ không thay thế MID.", scope: "merchant" },
  { key: "ownerName", label: "Họ tên chủ ví", group: 2, source: "Core Wallet", use: "Onboarding", rule: "Tên minh họa; không dùng để phân nhóm.", scope: "merchant" },
  { key: "ownerAge", label: "Tuổi chủ ví", group: 2, source: "Core / eKYC", use: "Cần duyệt", rule: "Chỉ dùng khi pháp chế duyệt và thiếu bằng chứng hành vi. Hiện chưa vào điểm.", scope: "merchant", unit: "tuổi" },
  { key: "monthsOnMoMo", label: "Số tháng dùng MoMo", group: 2, source: "Core Wallet", use: "Phân nhóm", rule: "Dùng MoMo từ 36 tháng, hoặc đã dùng từ 12 tháng trước khi làm merchant, nghiêng A; dưới 12 tháng và ví mở cùng lúc làm merchant nghiêng C.", scope: "merchant", unit: "tháng" },
  { key: "monthsAsMerchant", label: "Số tháng làm Merchant", group: 2, source: "M4B / Core", use: "Phân nhóm", rule: "So với số tháng dùng MoMo để biết ví có được mở cùng lúc làm merchant không.", scope: "merchant", unit: "tháng" },
  { key: "phoneModel", label: "Điện thoại", group: 2, source: "App telemetry", use: "Phân nhóm", rule: "Máy đời cũ nghiêng C; chỉ là tín hiệu hỗ trợ, không tự quyết định nhóm.", scope: "merchant" },
  { key: "appVersion", label: "Phiên bản app", group: 2, source: "App telemetry", use: "Phân nhóm", rule: "Chậm từ 3 bản phụ so với bản mới nhất nghiêng C; so theo số, không so chuỗi.", scope: "merchant" },
  { key: "province", label: "Tỉnh / thành", group: 2, source: "M4B", use: "Bối cảnh", rule: "Chỉ là bối cảnh, không vào điểm; định kỳ so tỷ lệ Cần làm giúp giữa các tỉnh.", scope: "store" },
  { key: "gender", label: "Giới tính", group: 2, source: "Không thu thập", use: "Không sử dụng", rule: "Không sử dụng cho phân nhóm.", scope: "merchant" },
  { key: "storeCount", label: "Số cửa hàng", group: 3, source: "M4B", use: "Phân nhóm", rule: "Từ 2 cửa hàng nghiêng A.", scope: "merchant" },
  { key: "storeName", label: "Tên cửa hàng / thương hiệu", group: 3, source: "M4B onboarding", use: "Onboarding", rule: "Giữ tên được khai báo trong form đăng ký.", scope: "store" },
  { key: "revenueMethod", label: "Hình thức nhận doanh thu", group: 3, source: "M4B", use: "Bối cảnh", rule: "Chỉ là bối cảnh, chưa vào điểm; chờ danh sách giá trị.", scope: "store" },
  { key: "businessType", label: "Loại hình kinh doanh", group: 3, source: "M4B", use: "Phân nhóm", rule: "Doanh nghiệp nghiêng A.", scope: "store" },
  { key: "businessLink", label: "Liên kết tài khoản HKD", group: 3, source: "M4B / Core HKD", use: "Phân nhóm", rule: "Tự liên kết nghiêng A; theo hướng dẫn là B; được làm hộ nghiêng C.", scope: "store" },
  { key: "operator", label: "Người thao tác thường xuyên", group: 3, source: "M4B / CRM", use: "Phân nhóm", rule: "Chủ, nhân viên hoặc người nhà; người nhà nghiêng C. Cửa hàng có người thao tác khác chủ được chấm nhãn riêng.", scope: "store" },
  { key: "industry", label: "Lĩnh vực kinh doanh", group: 3, source: "M4B onboarding", use: "Nội dung & giờ gọi", rule: "Dùng chọn nội dung, giờ gọi; không xếp nhóm.", scope: "store" },
  { key: "addressType", label: "Loại địa chỉ", group: 3, source: "M4B onboarding", use: "Onboarding", rule: "Địa chỉ cố định hoặc không cố định.", scope: "store" },
  { key: "district", label: "Quận / huyện", group: 3, source: "M4B onboarding", use: "Onboarding", rule: "Thông tin địa chỉ theo UI mẫu.", scope: "store" },
  { key: "ward", label: "Phường / xã", group: 3, source: "M4B onboarding", use: "Onboarding", rule: "Thông tin địa chỉ theo UI mẫu.", scope: "store" },
  { key: "street", label: "Tên đường", group: 3, source: "M4B onboarding", use: "Onboarding", rule: "Lưu riêng để đối soát địa chỉ.", scope: "store" },
  { key: "houseNumber", label: "Số nhà", group: 3, source: "M4B onboarding", use: "Onboarding", rule: "Giữ định dạng chuỗi, hỗ trợ số nhà có chữ.", scope: "store" },
  { key: "address", label: "Địa chỉ đầy đủ", group: 3, source: "M4B onboarding", use: "Onboarding", rule: "Lưu từ các thành phần địa chỉ.", scope: "store" },
  { key: "logo", label: "Logo đối tác", group: 3, source: "M4B onboarding", use: "Onboarding", rule: "Logo mặc định hoặc hình tải lên.", scope: "store" },
  { key: "signagePhotos", label: "Ảnh bảng hiệu & địa chỉ", group: 3, source: "M4B onboarding", use: "Onboarding", rule: "Tối đa 2 hình.", scope: "store" },
  { key: "spacePhotos", label: "Ảnh không gian cửa hàng", group: 3, source: "M4B onboarding", use: "Onboarding", rule: "Tối đa 5 hình.", scope: "store" },
  { key: "purchaseChannel", label: "Kênh mua loa", group: 4, source: "M4B / Sale / Đại lý", use: "Phân nhóm", rule: "Tự mua in-app nghiêng A; qua Sale, đại lý nghiêng C nhẹ.", scope: "store" },
  { key: "mappedBy", label: "Người map loa", group: 4, source: "Device Platform", use: "Phân nhóm", rule: "Tự map nghiêng A; Sale hoặc FO map hộ nghiêng C.", scope: "store" },
  { key: "mapHours", label: "Thời gian hoàn tất map", group: 4, source: "Device Platform", use: "Phân nhóm", rule: "Tự map trong 24 giờ, không lỗi là tín hiệu mạnh cho A.", scope: "store", unit: "giờ" },
  { key: "mapFailures", label: "Số lần map thất bại", group: 4, source: "Device Platform", use: "Phân nhóm", rule: "Thất bại từ 3 lần nghiêng C rõ.", scope: "store", unit: "lần" },
  { key: "foInstall", label: "Cần FO lắp đặt", group: 4, source: "CRM / FO", use: "Phân nhóm", rule: "Cần FO đến lắp đặt nghiêng C; lượt lắp đặt này không tính lại ở lượt FO hướng dẫn.", scope: "store" },
  { key: "firstTransactionHours", label: "Từ map tới GD đầu", group: 4, source: "Core / Device Platform", use: "Phân nhóm", rule: "Chỉ tính khi cả hai mốc đã được quan sát.", scope: "store", unit: "giờ" },
  { key: "acceptedTerms", label: "Đồng ý điều khoản", group: 4, source: "M4B onboarding", use: "Onboarding", rule: "Ghi nhận đồng ý tại thời điểm tạo hồ sơ.", scope: "merchant" },
  { key: "selfSettings", label: "Tự đổi WiFi / âm lượng", group: 5, source: "App events", use: "Phân nhóm", rule: "Gộp việc khó với việc dễ nên chỉ nghiêng A nhẹ.", scope: "store", unit: "lần / 28 ngày" },
  { key: "deviceViews", label: "Vào quản lý loa", group: 5, source: "App events", use: "Phân nhóm", rule: "Đo số phiên truy cập màn hình.", scope: "store", unit: "phiên / 28 ngày" },
  { key: "historyViews", label: "Xem lịch sử / kiểm tra tiền", group: 5, source: "App events", use: "Phân nhóm", rule: "Tự kiểm tra tiền về nghiêng A.", scope: "store", unit: "phiên / 28 ngày" },
  { key: "partnerVisits", label: "Vào Đối tác / mini-app", group: 5, source: "App events", use: "Phân nhóm", rule: "Phân biệt mở app với hoàn thành tác vụ.", scope: "store", unit: "phiên / 28 ngày" },
  { key: "featuresUsed", label: "Số tính năng đã dùng", group: 5, source: "App events", use: "Phân nhóm", rule: "Đếm tính năng merchant có hành vi hợp lệ.", scope: "store", unit: "tính năng / 28 ngày" },
  { key: "inAppTickets", label: "Ticket / feedback in-app", group: 5, source: "CRM / App events", use: "Phân nhóm", rule: "Chủ động tạo ticket thay vì gọi tổng đài nghiêng A, B.", scope: "store", unit: "lần / 28 ngày" },
  { key: "faqReads", label: "Đọc FAQ / chatbot", group: 5, source: "App events", use: "Phân nhóm", rule: "Cần xem thêm tác vụ sau khi đọc.", scope: "store", unit: "phiên / 28 ngày" },
  { key: "pushOpens", label: "Mở push / deep link", group: 5, source: "CRM / App events", use: "Phân nhóm", rule: "Mở thông báo cần đối chiếu hoàn thành.", scope: "store", unit: "lần / 28 ngày" },
  { key: "deepLinkCompleted", label: "Hoàn thành từ deep link", group: 5, source: "CRM / App events", use: "Phân nhóm", rule: "Tự làm xong nghiêng A.", scope: "store", unit: "lần / 28 ngày" },
  { key: "abandonedFlows", label: "Thoát giữa tác vụ", group: 5, source: "App events", use: "Phân nhóm", rule: "Nghiêng C; cần loại trừ lỗi hệ thống.", scope: "store", unit: "lần / 28 ngày" },
  { key: "dynamicQr", label: "Tự tạo QR động", group: 6, source: "Core / M4B", use: "Phân nhóm", rule: "Tự thực hiện nghiêng A.", scope: "store", unit: "lần / 28 ngày" },
  { key: "selfWithdraw", label: "Tự rút tiền", group: 6, source: "Core Wallet", use: "Phân nhóm", rule: "Tự thực hiện nghiêng A.", scope: "store", unit: "lần / 28 ngày" },
  { key: "autoWithdraw", label: "Tự cài rút tự động", group: 6, source: "Core Wallet", use: "Phân nhóm", rule: "Tự thiết lập nghiêng A.", scope: "store" },
  { key: "activeDays28", label: "Số ngày có giao dịch", group: 6, source: "Core Payments", use: "Ưu tiên chạm", rule: "Dùng để ưu tiên chạm, không xếp nhóm.", scope: "store", unit: "ngày / 28 ngày" },
  { key: "transactionTrend", label: "Xu hướng giao dịch", group: 6, source: "Core Payments", use: "Ưu tiên chạm", rule: "So 28 ngày gần nhất với 28 ngày trước; không xếp nhóm.", scope: "store" },
  { key: "monthlyRevenue", label: "Doanh thu tháng", group: 6, source: "Core Payments", use: "Nội dung & giờ gọi", rule: "Dùng chọn nội dung cuộc gọi, không xếp nhóm; không phải doanh thu kế toán.", scope: "store", unit: "đồng / tháng" },
  { key: "peakHours", label: "Giờ cao điểm", group: 6, source: "Core Payments / iPOS", use: "Nội dung & giờ gọi", rule: "Chọn nội dung và tránh gọi trong giờ bận.", scope: "store" },
  { key: "simRenewal", label: "Cách gia hạn SIM", group: 7, source: "SIM Platform", use: "Phân nhóm", rule: "Tự trước hạn A; tự sau hạn B; làm hộ hoặc không gia hạn C.", scope: "store" },
  { key: "selfRecoveryMinutes", label: "Thời gian tự khôi phục", group: 7, source: "Device telemetry / CRM", use: "Phân nhóm", rule: "Chỉ tính khi không có ticket hỗ trợ; từ 15 phút trở xuống nghiêng A.", scope: "store", unit: "phút" },
  { key: "selfWifi", label: "Tự cấu hình WiFi", group: 7, source: "Device Platform", use: "Phân nhóm", rule: "Tự cấu hình WiFi là tín hiệu mạnh cho A.", scope: "store" },
  { key: "connectivity", label: "Trạng thái kết nối", group: 7, source: "Device telemetry", use: "Kích hoạt chăm sóc", rule: "Mất kết nối kích hoạt hỗ trợ; không xếp nhóm.", scope: "store" },
  { key: "battery", label: "Mức pin hiện tại", group: 7, source: "Device telemetry", use: "Kích hoạt chăm sóc", rule: "Chỉ dùng để nhắc sạc pin; không xếp nhóm.", scope: "store" },
  { key: "repeatCalls7", label: "Gọi lại cùng lỗi / 7 ngày", group: 8, source: "CRM / Call Center", use: "Phân nhóm", rule: "Gọi lại từ 2 lần trong 7 ngày vào thẳng Cần làm giúp.", scope: "store", unit: "lần" },
  { key: "ticketResult", label: "Kết quả ticket", group: 8, source: "CRM", use: "Phân nhóm", rule: "Tự xử lý nghiêng A; theo hướng dẫn là B; cần FO hoặc làm thay từ xa nghiêng C.", scope: "store" },
  { key: "supportChannel", label: "Kênh hay liên hệ", group: 8, source: "CRM", use: "Phân nhóm", rule: "In-app, chat nghiêng A; tổng đài là B; gọi thẳng Sale / FO nghiêng C.", scope: "store" },
  { key: "guideCallMinutes", label: "Thời lượng hướng dẫn", group: 8, source: "Call Center", use: "Phân nhóm", rule: "Dài bất thường nghiêng C; tạm dùng ngưỡng 8 và 20 phút.", scope: "store", unit: "phút" },
  { key: "inAppResponse", label: "Phản hồi tin in-app", group: 9, source: "CRM / App events", use: "Phân nhóm", rule: "Phản hồi bằng thao tác từ 5 lần nghiêng A; chưa phản hồi thì không chấm.", scope: "store", unit: "lần / 28 ngày" },
  { key: "callReceiver", label: "Người nghe máy", group: 9, source: "Call Center / CRM", use: "Phân nhóm", rule: "Chủ, người nhà hoặc nhân viên; người nhà nghe máy nghiêng C, gộp với người thao tác.", scope: "store" },
  { key: "pickupRate", label: "Tỷ lệ bắt máy", group: 9, source: "Call Center", use: "Chọn kênh", rule: "Tỷ lệ trên các cuộc gọi hợp lệ; không xếp nhóm.", scope: "store", unit: "%" },
  { key: "bestCallTime", label: "Khung giờ bắt máy", group: 9, source: "Call Center", use: "Chọn kênh", rule: "Chọn giờ liên hệ theo lịch sử; không xếp nhóm.", scope: "store" },
  { key: "doNotContact", label: "Đã xin ngừng liên hệ", group: 9, source: "CRM preferences", use: "Guardrail", rule: "Có yêu cầu thì dừng liên hệ chủ động; nhãn vẫn được tính.", scope: "merchant" },
  { key: "helpPhrase", label: "Câu thể hiện cần hỗ trợ", group: 10, source: "Transcript / AI", use: "Phân nhóm", rule: "“Tôi đã tự …” nghiêng A; “Không biết làm”, “để con làm” nghiêng C.", scope: "store" },
  { key: "issueDescription", label: "Mức độ mô tả lỗi", group: 10, source: "Transcript / AI", use: "Phân nhóm", rule: "Mô tả cụ thể nghiêng A; chỉ nói “nó dở” nghiêng C.", scope: "store" },
  { key: "stepsCompleted", label: "Số bước làm xong / tổng", group: 10, source: "CRM / AI", use: "Phân nhóm", rule: "Làm xong dưới một nửa số bước nghiêng C rõ.", scope: "store" },
  { key: "sentiment", label: "Sentiment hội thoại", group: 10, source: "Transcript / AI", use: "Nội dung & giờ gọi", rule: "Dùng chọn giọng và nhịp chạm, không xếp nhóm.", scope: "store" },
  { key: "foGuideVisits", label: "Lượt FO cài đặt / hướng dẫn", group: 11, source: "FO / CRM", use: "Phân nhóm", rule: "Từ 2 lượt trong 90 ngày vào thẳng Cần làm giúp; lượt lắp đặt đầu tiên không tính lại khi chấm.", scope: "store", unit: "lượt / 90 ngày" },
  { key: "foHardwareVisits", label: "Lượt đổi loa hỏng", group: 11, source: "FO / CRM", use: "Không sử dụng", rule: "Không suy luận khả năng từ việc đổi thiết bị hỏng.", scope: "store", unit: "lượt / 90 ngày" },
  { key: "foReason", label: "Lý do FO đến", group: 11, source: "FO / CRM", use: "Phân nhóm", rule: "Chỉ cài đặt, hướng dẫn mới là tín hiệu.", scope: "store" },
  { key: "saleNote", label: "Ghi chú Sale", group: 11, source: "Sale / CRM", use: "Phân nhóm", rule: "Chấm theo từ khóa: “người nhà”, “thao tác hộ”, “từng bước”, “không tự” nghiêng C; “tự sử dụng”, “tự dùng”, “rành” nghiêng A.", scope: "store" },
  { key: "churnPrediction", label: "Prediction churn", group: 12, source: "Công thức tính điểm / Giao dịch, hồ sơ merchant, cuộc gọi", use: "Ưu tiên chạm",
    rule: `Khả năng merchant churn trong 30 ngày tới, điểm minh họa chấm lại lúc 02:00 mỗi ngày từ giao dịch 7 và 28 ngày, số ngày có giao dịch, doanh thu tháng, số tháng làm merchant, số tính năng đã dùng, tự rút tiền, kết quả ticket, sentiment, tỷ lệ bắt máy và trạng thái kết nối. Riêng điểm này từ ${churnB} đưa merchant lên mức khẩn B, từ ${churnA} lên mức khẩn A để ưu tiên chạm; chỉ tính khi merchant còn giao dịch trong ${U.stoppedDays} ngày gần nhất. Không xếp mức độ tự xử lý.`,
    scope: "merchant", unit: "%" },
  { key: "batteryIssuePrediction", label: "Prediction battery issue", group: 12, source: "Công thức tính điểm / Device telemetry, hồ sơ cửa hàng", use: "Kích hoạt chăm sóc",
    rule: `Khả năng pin loa cạn trong 48 giờ tới, điểm minh họa chấm lại lúc 02:00 mỗi ngày từ mức pin và lịch sử pin, trạng thái kết nối, dòng loa và giờ cao điểm; dùng để chủ động nhắc sạc hoặc kiểm tra pin. Riêng điểm này từ ${batB} đưa merchant ${CARE_LABEL.B} lên mức khẩn B, từ ${batA} lên mức khẩn A; merchant ${CARE_LABEL.C}: ${batCB} và ${batCA}; merchant ${CARE_LABEL.A}: ${batAB}${batAA ? ` và ${batAA}` : ", không tự lên A"}. Cửa hàng chưa có loa để trống. Không xếp mức độ tự xử lý.`,
    scope: "store", unit: "%" },
] as const satisfies readonly MasterField[];

export type MasterKey = (typeof FIELDS)[number]["key"];
// Widened so `f.unit` type-checks on every entry; keys stay literal through MasterKey.
export const MASTER_FIELDS: readonly (MasterField & { key: MasterKey })[] = FIELDS;
export type MasterValues = Partial<Record<MasterKey, MasterValue>>;
export interface MasterStore { code: string; data: MasterValues }
export interface MasterData { source: "Minh họa" | "Đăng ký từ form"; createdAt?: string; profile: MasterValues; stores: MasterStore[] }
