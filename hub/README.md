# Merchant Care Hub

Giao diện cho demo Merchant Care Agent. Xem [README của repo](../README.md) để chạy Hub, data-service và AI service.

- **Thống kê và Merchant** dùng dữ liệu và phân nhóm từ data-service. Agent tổng hiển thị kế hoạch chăm sóc và merchant cần duyệt.
- **AI Call Center** nhận cuộc gọi và gọi chủ động qua SSE. Nhật ký, Enrich, giao ca SLA và danh sách không gọi dùng dữ liệu server.
- **Incidents** và **Incident Console** cùng dùng `/api/v1/incidents`. Ops ghi nhận phạm vi. PIC duyệt nội dung trước khi incident được gắn vào hồ sơ merchant.
- **Cấu hình chung** cho Admin chỉnh luật, nhịp gọi và SLA. Các vai trò trong Hub dùng danh tính demo.
