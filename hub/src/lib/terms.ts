/**
 * Bảng thuật ngữ dùng chung cho cả app. Mọi chữ hiển thị cho các khái niệm dưới đây lấy từ đây, không gõ lại.
 *
 * | Khái niệm                         | Dùng                       | Không dùng                                   |
 * |-----------------------------------|----------------------------|----------------------------------------------|
 * | Tên sản phẩm                      | Merchant Care Loop E2E     | Merchant Core loop E2E                       |
 * | Kênh AI gọi điện                  | AI Call Center             |                                              |
 * | Kênh AI gọi điện (menu, tiêu đề)  | AI Call Center*            |                                              |
 * | Kênh gửi tin trong app và loa     | Thông báo                  | (chuông trên thanh đầu là "Việc cần chú ý")  |
 * | Kênh CS gọi/nhắn (menu, tiêu đề)  | CS/Telesale (online)       | CS/telesale, CS / Telesale                   |
 * | Kênh CS ở chỗ ngắn (ô, cột)       | CS/Telesale                |                                              |
 * | Kênh ra điểm bán (menu, tiêu đề)  | Sale/FO (offline)          | Sale / FO                                    |
 * | Kênh ra điểm bán ở chỗ ngắn       | Sale/FO                    |                                              |
 * | Một việc giao cho người           | ca                         | case                                         |
 * | Ca do sự cố gây ra                | Ca sự cố                   | Case sự cố                                   |
 * | Ca chăm sóc thường kỳ             | Chăm sóc nuôi dưỡng        |                                              |
 * | Trang điều phối                   | Điều phối chăm sóc         | Điều phối chăm sóc (agent tổng)              |
 */
export const TERMS = {
  product: 'Merchant Care Loop E2E',
  aiCall: 'AI Call Center',
  aiCallNav: 'AI Call Center*',
  noti: 'Thông báo',
  attention: 'Việc cần chú ý',
  telesale: 'CS/Telesale',
  telesaleNav: 'CS/Telesale (online)',
  field: 'Sale/FO',
  fieldNav: 'Sale/FO (offline)',
  orchestrator: 'Điều phối chăm sóc',
  orchestratorHint: 'AI điều phối tổng chọn bước chăm sóc kế tiếp cho từng merchant theo thứ tự dưới đây.',
  incidentCase: 'Ca sự cố',
  nurtureCase: 'Chăm sóc nuôi dưỡng',
} as const;
