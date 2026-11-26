# Đối chiếu brief cập nhật PRD · 26/11/2026

Phạm vi: chỉ các mục 1–11 trong brief. Giao diện tiếp tục dùng font/brand MoMo Business, nền trung tính và các component hiện tại.

| Mục | Hành vi đã triển khai | Nơi kiểm tra |
| --- | --- | --- |
| 1. Inbound | Voice/Chat; nhận diện SĐT/tài khoản; snapshot profile/nhóm/loa/SIM/giao dịch/incident trước greeting; Inbound/Outbound ở live và log; bảng vấn đề × nhóm | AI Call Center → Tiếp nhận & Mô phỏng, Đang diễn ra, Lịch sử |
| 2. Tiền/loa, chống lặp | 10 cách hỏi; đọc đúng amount/time/status; không nhận nhầm khoản không thấy; chuyển người khi yêu cầu, 2 lượt chưa hiểu, tiêu cực, tiền vượt ngưỡng; B hướng dẫn 1 lần rồi chuyển cách C | Phòng mô phỏng; `src/lib/prd.test.ts` |
| 3. A/B/C | S1–S5, C trước A; chỉ khả năng; tuổi + app, lịch sử 180 ngày, nguồn mua; rule/confidence; queue duyệt và Ops xác nhận/đổi có lý do | Merchant, hồ sơ, Agent tổng, hàng đợi |
| 4. Outbound | 60/30/7 ngày, nhắc tiêu cực 14 ngày; 24–72h sau incident; A app/chat, B AI hướng dẫn, C AI hỏi/hẹn người | Cấu hình → Nhịp; quyết định và mô phỏng |
| 5. Sáu chặng | Mua loa; kích hoạt/GD đầu; định kỳ; bất thường; incident; sau incident. Map 2N / chưa GD 3N; SIM, pin, giao dịch tụt chạm ngay | Thống kê, playbook WELCOME/ANOMALY, trigger |
| 6. Nội dung | C được AI đọc giao dịch; loa xác nhận/hỗ trợ; 4 mẫu Soundbox khác nhau; thông tin incident chỉ đọc khi PIC đã duyệt, thiếu ETA không tự bịa | Soundbox & Noti, form PIC, mô phỏng C |
| 7. KPI | Thay Trust/matrix/Trust curve bằng KPI PRD; mẫu số merchant/case/incident minh bạch; giữ churn/Holdout, coverage, todo | Thống kê |
| 8. Trust UI | Hồ sơ dùng sentiment + trải nghiệm; risk phụ; hàng đợi nhóm+sentiment; cấu hình S1–S5 | Merchant, Telesale, FO, Cấu hình |
| 9. Enrich | Trang riêng khu vực, chuyển nhóm, hiệu quả, accuracy tuần; học sau khi kết thúc có kết quả và bật ghi hồ sơ | Insight; Bún Bò Huế O Hà thử 2 GUIDANCE_FAILED → C/S1 |
| 10. Handoff | Đúng team/SLA, SPECIALIST tách Telesale; quá hạn chưa nhận tự leo thang, ghi 2 recipient; nhận ca dừng leo thang tiếp | AI Call Center → Giao ca & SLA |
| 11. Thời lượng | Các case outbound B/C thông thường ngắn 70–113 giây; giữ các đoạn xác nhận của ca nhạy cảm/thu phí và timestamp bằng chứng | Live, lịch sử, playbook metrics |

## Quyết định mặc định có thể chỉnh

- “Gần như không dùng app”: ≤1 ngày mở / 30 ngày.
- “Dùng app thường xuyên”: ≥14 ngày / 30 ngày. Đề xuất S4 hạ xuống 12 vẫn có bằng chứng, Ops duyệt và audit.
- Khoản tiền vượt 1.000.000đ chuyển CS thanh toán; tiền treo/trừ sai cũng chuyển. Không thực hiện giao dịch tài chính thật.
- Sentiment: 3 trải nghiệm mới nhất trong cửa sổ 180 ngày; có tiêu cực → tiêu cực; ít nhất 2 và tất cả tích cực → tích cực; còn lại trung tính/ít dữ liệu. Khi trạng thái đã tích cực trở lại, trải nghiệm tiêu cực cũ không ép nhắc 14 ngày.
- Confidence minh họa dựa theo luật/bằng chứng. Nhóm thiếu dữ liệu cần duyệt; Ops xác nhận cùng nhóm hoặc đổi nhóm có lý do. Không dùng Trust/Risk/độ khó để phân nhóm.

## Biên dữ liệu và hệ thống

- D1 incident và link Console giữ nguyên, không thay schema hoặc ghi đè bản ghi đã lưu. ETA tùy chọn thuộc nội dung PIC duyệt; trạng thái sau incident nhận giờ 24–72 và chống ghi đè version như trước.
- Phần hỗ trợ còn là demo trong tab: tổng đài/chat gateway, Core/ledger thật, CRM ticket, Risk/HKD/FO và push tới người phụ trách chưa tích hợp. Nhật ký handoff là thông báo mô phỏng trong UI. Học từ cuộc gọi mô phỏng chỉ ghi profile khi bật checkbox.
- Giao dịch tra cứu dùng biên nhận mô phỏng phân rã từ chính daily ledger của Knowledge map, không cộng thêm GMV.
- Trust/a/b còn trong dữ liệu lịch sử/Knowledge map được yêu cầu giữ; không tham gia thuật toán nhóm mới. Source của Knowledge map, màn Yêu cầu thực thi và scoring lịch sử không sửa.

## Xác minh

138 kiểm thử nghiệp vụ (bao gồm baseline và case PRD), TypeScript strict, D1 API local, và UI trực tiếp: tiền/loa, B → C sau 2 lần hướng dẫn thất bại, nhận ca, hai đầu nhận leo thang, nội dung 4 mẫu loa, Insight, bản đồ và responsive. Kiểm tra lại bản công khai sau khi deploy.
