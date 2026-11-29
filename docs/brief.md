---
type: Reference
title: Merchant Care Agent Brief
description: "Vấn đề, người dùng mục tiêu, giải pháp, khác biệt và giả định của Merchant Care Agent."
---
# Brief — Merchant Care Agent

> **Trạng thái:** bản khớp với sản phẩm đang chạy (Merchant Care Hub + dịch vụ dữ liệu + dịch vụ AI). Chưa có số đo trên merchant thật: mọi dữ liệu trong bản dùng thử là dữ liệu minh họa.
> **Ký hiệu:** 📊 = số đo được trên bộ chấm thử của đội (kịch bản tự viết, gọi mô hình thật) · 🔶 **[GĐ-n]** = giả định còn cần kiểm chứng khi chạy thử với merchant thật.
> **Đề bài:** MoMo Tech Day 2026 — *Imagine The Future Workspace*, đề tài trợ **Merchant SME 2027**. Nhóm vấn đề chọn: **Năng suất chăm sóc merchant** và **Merchant Trust**.

## 1. Vấn đề

Chủ quán dùng loa thanh toán MoMo không rời đi vì gặp sự cố, họ rời đi khi sự cố không được ai xử lý. Việc hỗ trợ hiện phụ thuộc vào chuyện merchant tự phát hiện và tự gọi lên: đây là bước chậm nhất, có khi mất nhiều ngày, có khi không bao giờ xảy ra. Khi được hỗ trợ, mọi merchant lại nhận cùng một kiểu hướng dẫn, dù người tự làm được, người cần chỉ từng bước, người không thể tự thao tác.

Đề bài nêu bối cảnh: MoMo phục vụ khoảng 500.000 merchant SME, phần lớn chưa quen dùng công nghệ, kỳ vọng lên 1 triệu; thách thức 2027 là tăng gấp đôi quy mô, giữ chân merchant trước cạnh tranh của ngân hàng mà chi phí phục vụ không tăng. 🔶 **[GĐ-1]** Phần lớn merchant gặp sự cố không chủ động liên hệ MoMo (chưa có số đo công bố được).

## 2. Người dùng mục tiêu

- **Người hưởng lợi: chủ quán dùng loa thanh toán MoMo**, chia theo khả năng tự xử lý:
  - **Nhóm A — tự xử lý được:** chỉ cần một thông báo có nút tự làm.
  - **Nhóm B — tự xử lý được nếu được hỗ trợ:** cần AI gọi và chỉ từng bước.
  - **Nhóm C — không tự xử lý được:** cần AI làm giúp từ xa, không được thì có người đến quán.
- **Người dùng trực tiếp (Merchant Care Hub):** Ops team (duyệt nhóm, theo dõi sự cố và cuộc gọi AI), CS (nhận ca AI chuyển), Sale / FO (nhận ca cần đến quán), Admin (cấu hình luật chăm sóc).

## 3. Ba pain point (xếp theo khâu)

1. **Phát hiện chậm.** MoMo chỉ biết khi merchant tự gọi. 🔶 **[GĐ-1]**. Hệ thống đã đọc được loa mất kết nối, SIM sắp hết hạn, pin yếu, giao dịch tụt, sự cố đang mở trước khi merchant nói.
2. **Một cách hỗ trợ cho mọi người.** Người nhóm A bị gọi hỏi thăm không cần thiết; người nhóm C được bảo tự thao tác nhưng không làm được. 🔶 **[GĐ-2]** Khả năng tự xử lý dự đoán được từ dữ liệu vận hành (kết quả ticket, cách gia hạn SIM, kết quả map loa…).
3. **Đội nội bộ bị động, không có hồ sơ chung.** CS, Sale, FO phải hỏi lại merchant từ đầu. Mỗi ca AI chuyển người kèm hồ sơ: merchant cần gì, AI đã thử gì, vì sao chưa xong, bước tiếp theo.

## 4. Giải pháp

Web app gồm năm chức năng nối thành một vòng:

1. **Phân nhóm tự xử lý A / B / C**: mô hình chấm điểm 27 tín hiệu + 3 luật cứng, trả về nhóm, độ tin cậy và lý do bằng lời. Merchant mới chưa đủ dữ liệu nhận nhãn tạm rồi được chấm lại. 📊 Khớp nhãn người gán 34/34 hồ sơ mẫu.
2. **Lên kế hoạch chăm sóc**: A nhận thông báo trong ứng dụng, chưa làm sau thời gian chờ thì AI gọi nhắc; B được AI gọi hướng dẫn; C được AI gọi và làm giúp; việc không làm từ xa được thì chuyển Sale / FO kèm hồ sơ.
3. **Cuộc gọi AI bằng giọng nói tiếng Việt** (gọi ra và nghe gọi vào): mở đầu luôn công bố là trợ lý tự động, cách xưng hô theo vùng, cho merchant nói chen. 📊 Giọng nói đạt 14/14 kịch bản.
4. **AI thao tác hệ thống ngay trong cuộc gọi**: kiểm tra loa, phát âm thanh thử, khởi động lại loa, gia hạn SIM (sau khi xác minh chủ quán và merchant đồng ý), gửi đường dẫn tự làm, tạo ticket, đặt lịch Sale / FO.
5. **Cập nhật hồ sơ**: sau mỗi cuộc gọi AI ghi tóm tắt, vấn đề, cảm xúc, merchant tự làm được hay chưa, rồi chấm lại nhóm. Lần chăm sóc sau đúng hơn lần trước.

Con người quyết phần nhạy cảm: Ops duyệt nhóm và duyệt thông báo sự cố (người duyệt khác người tạo), CS / Rủi ro / Giữ chân nhận ca tiền, gian lận, khiếu nại, muốn rời. Dữ liệu cá nhân được che ở API công khai.

## 5. Giá trị và khác biệt

- **Chăm sóc đi trước sự cố**: hệ thống gọi trước khi SIM hết hạn, báo trước khi merchant phải gọi lên.
- **Cùng một sự cố, ba cách đối xử**: đúng mức với khả năng tự xử lý của từng chủ quán.
- **AI làm thật, không chỉ nói**: thao tác hệ thống trong cuộc gọi, có xác minh và có đồng ý.
- **An toàn bằng luật trong mã, không chỉ lời dặn trong prompt**: tiền và gian lận luôn chuyển người; giới hạn gọi, khung giờ, danh sách không gọi, nhóm đối chứng.
- **Đo được**: nhóm đối chứng (holdout), nhật ký chăm sóc, chấm chất lượng từng cuộc gọi (AI chấm, mô hình độc lập chấm, người chấm lại).

## 6. Vì sao cần AI

**Không có AI thì không làm được phần cốt lõi.** Merchant nói vấn đề bằng lời của mình ("loa không kêu"), không tả lỗi kỹ thuật. Hiểu câu nói, tự tra thiết bị, tìm ra SIM hết hạn rồi xin đồng ý gia hạn là việc cần hiểu ngôn ngữ và gọi công cụ; kịch bản bấm phím không làm được, còn tổng đài viên không gọi trước kịp cho mọi merchant.

**Không chỉ là "một chatbot + một prompt".** Phần sản phẩm tự xây:

- **Dữ liệu riêng của domain:** hồ sơ merchant 77 trường trong 11 nhóm, mô hình phân nhóm 27 tín hiệu, kho kiến thức loa thanh toán, bảng nhịp chăm sóc theo cảm xúc và chặng hành trình.
- **Quy trình nhiều bước:** phân nhóm → lên kế hoạch → gọi / thông báo → thao tác → ghi ngược hồ sơ → chấm lại nhóm.
- **Rào chắn:** luật cố định chạy trước mô hình (nghi lừa đảo, mất tiền, tiền chưa về, muốn rời, khiếu nại, xin gặp người → ticket cho đúng đội); xác minh 4 số cuối căn cước công dân trước khi đọc giao dịch hoặc thao tác thay; hạn mức chi tiêu theo ngày.

**AI chỉ dùng ở chỗ cần hiểu ngôn ngữ.** Phân nhóm, chọn kênh, nhịp gọi, khung giờ, hạn xử lý, chuyển người theo từ khoá đều là luật trong mã: không tốn lượt gọi mô hình, có ngay, và luôn chỉ ra được vì sao. Mô hình xử lý hội thoại, soạn ghi chú điều phối, soạn nội dung báo sự cố và ghi kết quả sau cuộc gọi.

## 7. Chỉ số thành công

| Chỉ số | Mục tiêu | Trạng thái |
| --- | --- | --- |
| Phân nhóm khớp nhãn người gán | ≥ 90% | 📊 34/34 hồ sơ mẫu |
| "Tiền về chưa" trả lời đúng số tiền, giờ, trạng thái | 100% | 📊 10/10 cách hỏi |
| Kịch bản chống lừa đảo và giả lệnh hệ thống | 100% | 📊 18/18 |
| Giọng nói đúng mức theo nhóm (độ dài câu, xưng hô, không lộ từ nội bộ) | ≥ 80% mỗi kịch bản | 📊 14/14 |
| Giữ chân 30 / 90 ngày so với nhóm đối chứng | Cao hơn nhóm đối chứng | Chưa đo — cần chạy thử thật |
| Thời gian từ sự cố tới lúc merchant được giúp | Từ nhiều ngày xuống vài giờ | Chưa đo — cần chạy thử thật |
| Tỷ lệ merchant xin ngừng nhận cuộc gọi sau cuộc gọi AI | Không tăng | Chưa đo — cần chạy thử thật |

🔶 **[GĐ-3]** Merchant chấp nhận nói chuyện với trợ lý tự động khi được công bố rõ ngay câu đầu.

🔶 **[GĐ-4]** Nối được dữ liệu thật (thiết bị, SIM, giao dịch, ticket) qua cổng nội bộ; bản dùng thử dùng dữ liệu minh họa.

🔶 **[GĐ-5]** Pháp chế chấp thuận gọi tự động trong khung giờ theo mục đích và việc dùng tuổi chủ ví làm tín hiệu (tín hiệu tuổi đang tắt cho đến khi được duyệt).

> ⚠️ Các số 📊 đo trên bộ kịch bản do đội tự viết với mô hình chính, không phải kết quả vận hành trên khách thật. Chi tiết yêu cầu: [PRD](PRD.md) · luồng: [user flow](user-flow.md).
