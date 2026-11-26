# Merchant Care Hub · PRD demo

Website vận hành demo chăm sóc merchant, giữ logo MoMo Business, font và ngôn ngữ thiết kế đã chốt. Site hiện tại dùng Worker ESM + D1 cho incident; các luồng chăm sóc còn lại mô phỏng trong phiên trình duyệt.

## Các luồng chính

- **AI Call Center → Tiếp nhận & Mô phỏng:** chọn Inbound/Outbound và Voice/Chat; nhận diện bằng mã tài khoản hoặc SĐT demo. Hồ sơ, nhóm, loa/SIM, biên nhận và incident được đọc trước câu chào. Thử “tiền về chưa”, “loa không kêu”, “không được”, “gặp nhân viên”, “QR bị dán đè”.
- **A/B/C:** C trước A, còn lại B, theo S1–S5. S1: ≥2 lần hướng dẫn thất bại / 180 ngày hoặc từng cần FO; S2: tuổi ≥65 và mở app ≤1 ngày / 30 ngày; S3: ≥2 lần tự xử lý thành công / 180 ngày; S4: tự mua loa in-app và mở app ≥14 ngày / 30 ngày; S5: còn lại B. Ngưỡng có thể xem/chỉnh tại Cấu hình → Luật phân nhóm. Độ khó, Trust và Risk không quyết định nhóm.
- **Outbound:** tích cực 60 ngày, trung tính/ít dữ liệu 30 ngày, tiêu cực trong 7 ngày và nhắc sau 14 ngày; sau incident trong 24–72 giờ. A nhận in-app/chat; B và C gọi AI ngắn. C không được yêu cầu tự thao tác; ca cần người được chuyển theo vấn đề.
- **Hành trình:** mua loa; kích hoạt/giao dịch đầu; định kỳ; bất thường; incident; sau incident. Chưa map ≥2 ngày, đã map chưa giao dịch ≥3 ngày; SIM còn ≤7 ngày, pin ≤20%, giao dịch tụt kích hoạt ngay, vẫn qua guardrail.
- **Giao ca & SLA:** Risk 15 phút; Ops P1 15 phút; CS thanh toán 30 phút; khiếu nại 2 giờ; Retention 24 giờ; FO 48 giờ. Ca chuyên môn ở hàng `SPECIALIST`; Telesale và FO giữ hàng riêng. Chưa nhận quá SLA chỉ leo thang một lần và ghi cả PIC cùng cấp leo thang trong nhật ký mô phỏng. Incident tạo thật dùng đồng hồ thực; case seed dùng đồng hồ demo.
- **Insight (Enrich Agent):** vấn đề theo khu vực, chuyển nhóm, hiệu quả kịch bản, độ chính xác phân nhóm theo tuần với mẫu số thực tế. Chỉ học kết quả mô phỏng khi bật checkbox; kết quả cuộc gọi bắt buộc được chọn. Kết quả cập nhật trong phiên demo, nhóm được tính lại và ghi lịch sử.
- **Thống kê:** giữ churn sau incident/Holdout, phủ chăm sóc và việc hôm nay; thêm phát hiện/liên hệ trước merchant báo, thời gian đến hỗ trợ, phủ 6 chặng, phân bố nhóm, merchant vẫn chưa xử lý được và ca agent tự xử lý xong. Mẫu trống hiện “Chưa đủ mẫu”.

## Incident Console dùng chung dữ liệu

- `/incident-console`: giao diện tạo riêng; `/incidents`: quản lý tại Hub. Cả hai cùng API `/api/incidents` và D1 binding `DB`.
- Máy chủ tính lại giao phạm vi tỉnh, model, nhà mạng, merchant ID; lưu nguồn tạo, người ghi nhận và lịch sử. Chỉ báo thành công sau khi D1 xác nhận. Main tải mỗi 5 giây và khi focus.
- Console luôn chờ PIC. Chỉ nội dung đã duyệt được đọc; thiếu ETA thì nói rõ chưa xác nhận. PIC có trường ETA khi duyệt. Hỏi thăm sau khắc phục giới hạn 24–72 giờ.
- Tạo có idempotency key; duyệt/đổi trạng thái kiểm tra version. Seed `INSERT OR IGNORE` không ghi đè incident đã lưu.
- Website demo công khai; người ghi nhận chọn trong 5 thành viên, chưa có xác thực danh tính nghiệp vụ.

## Chạy tại máy

Node.js 24, npm:

```sh
npm install
npm run build
# Chỉ lần đầu cho database local:
npx wrangler d1 execute DB --local --config dist/server/wrangler.json --persist-to .wrangler/state --file drizzle/0000_breezy_supernaut.sql
npm run dev:api
# Terminal thứ hai:
npm run dev
```

`npm run test` chạy kiểm thử nghiệp vụ/guardrail/D1; `npm run build` kiểm tra TypeScript và tạo SPA cùng `dist/server/index.js`. Dừng `dev:api` trước khi build lại vì Vite dọn `dist/`. Sau build, chạy lại `dev:api`.

Schema tại `db/schema.ts`, migration tại `drizzle/`; khi đổi schema chạy `npm run db:generate` và review SQL. Sites áp migration trước Worker. Không chạy DDL trong request.

## Dữ liệu và giới hạn

29 merchant, 32 thiết bị, 87 cuộc gọi lịch sử cộng 6 case Inbound, 5 incident seed cộng incident người dùng đã tạo, đúng 5 thành viên và 4 vai trò Ops team/Telesale/Sale-FO/Admin. Dữ liệu case dùng đồng hồ 25/11/2026; incident tạo mới và SLA tương ứng dùng thời gian thực.

Biên nhận trả lời lấy từ cùng phân rã mock của chuỗi giao dịch trong hồ sơ/Knowledge map; không tạo thêm GMV. Không tìm thấy số tiền được hỏi thì không xác nhận khoản đó đã về. Ngưỡng chuyển CS thanh toán mặc định 1.000.000đ, chỉnh trong Cấu hình. Confidence là quy tắc demo minh bạch, chưa phải xác suất đã hiệu chuẩn từ mô hình ML.

Incident tạo/duyệt/trạng thái/ETA/timeline lưu bền vững. Cuộc gọi/nhắn, hướng dẫn, thực thi từ xa, thông báo giao ca, học hồ sơ, luật và task còn là mô phỏng trong phiên; chưa nối tổng đài, Core/CRM/HKD/Risk/FO thật. Không phát cuộc gọi, gửi thông báo, thu tiền hoặc reset thiết bị thật.

Knowledge map và Yêu cầu thực thi giữ nguyên cấu trúc và luồng. Guardrail DNC, Holdout, giới hạn gọi, giờ bảo vệ, retry, PIC và xác nhận hành động giữ nguyên. Đề xuất ngưỡng vẫn cần Ops duyệt, có lý do và audit; chuyển từ trục điểm cũ sang ngưỡng mở app S4 (14 → 12 ngày / 30 ngày).

Chi tiết đối chiếu yêu cầu: `docs/prd-change-checklist.md`. Ghi chú trước đây trong `docs/implementation-notes.md` là lịch sử các phiên bản.
