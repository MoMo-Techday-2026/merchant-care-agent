# Brief — Argus

Argus - Merchant Care Loop E2E là trợ lý AI chăm sóc chủ động merchant dùng loa thanh toán MoMo.

> **Ký hiệu trong tài liệu:** dấu 📊 đánh dấu một con số mà đội đã đo được trên bộ chấm thử của mình. Bộ chấm thử này gồm các kịch bản do đội tự viết và chạy với mô hình AI thật. Dấu 🔶 **[GĐ-n]** đánh dấu một giả định mà đội chưa kiểm chứng được và cần kiểm chứng khi chạy thử với merchant thật.
> **Đề bài:** MoMo Tech Day 2026, chủ đề *Imagine The Future Workspace*, đề tài trợ **Merchant SME 2027**. Đội chọn giải quyết hai nhóm vấn đề của đề tài trợ là **Năng suất chăm sóc merchant** và **Merchant Trust**.

## 1. Vấn đề

Chủ quán dùng loa thanh toán MoMo không rời bỏ MoMo chỉ vì gặp sự cố. Họ rời bỏ khi gặp sự cố mà không có ai giúp xử lý.

Hiện nay, MoMo chỉ biết merchant gặp vấn đề khi chính merchant tự phát hiện rồi tự gọi lên tổng đài. Đây là bước chậm nhất trong cả quá trình hỗ trợ: có khi mất nhiều ngày, và cũng có khi merchant không bao giờ gọi. Hơn nữa, khi đã được hỗ trợ thì mọi merchant đều nhận cùng một kiểu hướng dẫn, trong khi khả năng của họ rất khác nhau: có người tự làm được, có người cần được chỉ từng bước, và có người không thể tự thao tác.

Đề bài cho biết MoMo đang phục vụ khoảng 500.000 merchant SME, phần lớn chưa quen dùng công nghệ, và kỳ vọng mở rộng lên 1 triệu merchant. Thách thức của năm 2027 là tăng gấp đôi quy mô và giữ chân merchant trước sự cạnh tranh của các ngân hàng, nhưng không làm tăng chi phí phục vụ.

🔶 **[GĐ-1]** Đội giả định rằng phần lớn merchant gặp sự cố không chủ động liên hệ MoMo. Đội chưa có số liệu công bố được để chứng minh điều này.

## 2. Người dùng mục tiêu

**Người được hưởng lợi là chủ quán dùng loa thanh toán MoMo.** Argus đánh giá khả năng tự xử lý của từng người theo ba mức:

- **Tự làm được:** những người này chỉ cần một thông báo có sẵn nút để tự làm.
- **Cần hướng dẫn:** những người này cần AI gọi điện và hướng dẫn từng bước.
- **Cần làm giúp:** những người này cần AI làm giúp từ xa. Nếu AI không làm được thì cần có nhân viên đến tận quán.

**Người dùng trực tiếp là nhân viên MoMo làm việc trên trang quản trị Merchant Care Hub**, gồm bốn vai trò:

- **Ops team** duyệt khả năng tự xử lý của merchant, theo dõi sự cố và các cuộc gọi của AI.
- **CS** nhận các ca mà AI chuyển sang.
- **Sale / FO** nhận các ca cần có người đến tận quán.
- **Admin** chỉnh các luật chăm sóc.

## 3. Ba khó khăn chính

1. **MoMo phát hiện vấn đề quá chậm.** MoMo chỉ biết khi merchant tự gọi lên (xem giả định 🔶 **[GĐ-1]**). Với Argus, hệ thống tự nhìn thấy các dấu hiệu như loa mất kết nối, SIM sắp hết hạn, pin yếu, số giao dịch giảm mạnh hoặc đang có sự cố, trước khi merchant phải lên tiếng.
2. **Mọi merchant đều được hỗ trợ theo cùng một cách.** Vì vậy, người tự làm được vẫn bị gọi hỏi thăm dù không cần, còn người cần làm giúp thì lại được bảo tự thao tác dù họ không làm được. 🔶 **[GĐ-2]** Đội giả định rằng có thể đoán được khả năng tự xử lý của một merchant từ dữ liệu vận hành, ví dụ kết quả các ticket trước đây, cách họ gia hạn SIM hoặc kết quả kết nối loa.
3. **Các đội nội bộ bị động và không có hồ sơ chung.** Nhân viên CS, Sale và FO thường phải hỏi lại merchant từ đầu. Với Argus, mỗi ca được chuyển cho nhân viên đều đi kèm một hồ sơ ghi rõ: merchant cần gì, AI đã thử những gì, vì sao chưa xử lý xong và bước tiếp theo nên làm gì.

## 4. Giải pháp

Argus là một ứng dụng web gồm năm chức năng nối với nhau thành một vòng khép kín:

1. **Đánh giá khả năng tự xử lý và mức khẩn của merchant.** Argus dùng 3 luật cứng và một bảng chấm điểm gồm 27 tín hiệu để gán cho mỗi merchant một trong ba nhãn: Tự làm được, Cần hướng dẫn hoặc Cần làm giúp. Kết quả luôn kèm theo độ tin cậy và lý do được viết bằng lời. Những merchant mới, chưa có đủ dữ liệu, được gán một nhãn tạm thời và sẽ được chấm lại sau. 📊 Trên 34 hồ sơ mẫu, nhãn của Argus trùng với nhãn do người gán ở cả 34 hồ sơ. Bên cạnh đó, Argus chấm điểm khẩn từ 0 đến 100 dựa trên 11 tín hiệu và xếp merchant vào nhóm A, B hoặc C theo mức khẩn: nhóm A từ 60 điểm, nhóm B từ 30 đến 59 điểm, nhóm C dưới 30 điểm. Nhãn khả năng tự xử lý không phải là nhóm; nó chọn kênh chăm sóc và làm điểm khẩn nặng hơn hoặc nhẹ hơn với những lỗi merchant tự sửa được.
2. **Lên kế hoạch chăm sóc theo khả năng tự xử lý.** Merchant tự làm được nhận thông báo trong ứng dụng trước. Nếu sau một thời gian chờ mà họ chưa làm thì AI mới gọi nhắc. Merchant cần hướng dẫn được AI gọi điện để hướng dẫn. Merchant cần làm giúp được AI gọi điện và làm giúp. Với những việc không thể làm từ xa, Argus chuyển cho Sale / FO kèm theo hồ sơ.
3. **Gọi điện bằng giọng nói tiếng Việt.** Argus vừa gọi ra cho merchant, vừa nghe cuộc gọi đến. Ngay câu đầu tiên, Argus luôn nói rõ mình là trợ lý tự động. Cách xưng hô thay đổi theo vùng miền, và merchant có thể nói chen ngang khi Argus đang nói. 📊 Phần giọng nói đạt cả 14 trên 14 kịch bản chấm thử.
4. **Thao tác trên hệ thống ngay trong cuộc gọi.** Argus có thể kiểm tra loa, phát âm thanh thử ra loa, khởi động lại loa, gia hạn SIM, gửi đường dẫn để merchant tự làm, tạo ticket và đặt lịch cho Sale / FO. Riêng việc gia hạn SIM và khởi động lại loa chỉ được thực hiện sau khi Argus đã xác minh đúng chủ quán và merchant đã nói đồng ý.
5. **Ghi kết quả vào hồ sơ.** Sau mỗi cuộc gọi, Argus ghi lại tóm tắt, vấn đề, cảm xúc của merchant, và việc merchant có tự làm được hay không. Sau đó Argus chấm lại khả năng tự xử lý và điểm khẩn của merchant. Nhờ vậy, lần chăm sóc sau chính xác hơn lần trước.

Những việc nhạy cảm luôn do con người quyết định. Ops duyệt khả năng tự xử lý của merchant và duyệt nội dung thông báo sự cố, trong đó người duyệt phải khác người tạo. Các đội CS, Rủi ro và Giữ chân nhận những ca liên quan đến tiền, gian lận, khiếu nại hoặc merchant muốn rời đi. Ngoài ra, API luôn che dữ liệu cá nhân của merchant.

## 5. Giá trị và điểm khác biệt

- **Chăm sóc trước khi sự cố xảy ra.** Ví dụ, Argus gọi cho merchant trước khi SIM hết hạn, và báo sự cố trước khi merchant phải gọi lên.
- **Cùng một sự cố nhưng có ba cách xử lý.** Mỗi chủ quán được giúp đúng với mức mà họ cần.
- **AI làm việc thật chứ không chỉ nói.** Argus thao tác trên hệ thống ngay trong cuộc gọi, sau khi đã xác minh và được merchant đồng ý.
- **Sự an toàn được bảo đảm bằng luật viết trong mã**, chứ không chỉ bằng lời dặn dành cho AI. Các ca về tiền và gian lận luôn được chuyển cho nhân viên. Hệ thống có giới hạn số lần gọi, khung giờ gọi, danh sách không gọi và nhóm đối chứng.
- **Kết quả đo được.** Hệ thống có nhóm đối chứng (nhóm merchant không được chăm sóc chủ động, dùng để so sánh), có nhật ký chăm sóc, và chấm chất lượng từng cuộc gọi theo ba lớp: AI tự chấm, một mô hình AI khác chấm độc lập, và nhân viên có thể chấm lại.

## 6. Vì sao cần AI

**Nếu không có AI thì không làm được phần cốt lõi.** Merchant mô tả vấn đề bằng lời nói thường ngày, ví dụ "loa không kêu", chứ không mô tả lỗi kỹ thuật. Để giúp được họ, hệ thống phải hiểu câu nói đó, tự kiểm tra thiết bị, tìm ra nguyên nhân (ví dụ SIM đã hết hạn), rồi hỏi merchant có đồng ý gia hạn không. Đây là việc cần hiểu ngôn ngữ và biết dùng công cụ. Một kịch bản bấm phím cố định không làm được việc này, còn tổng đài viên thì không đủ người để gọi trước cho mọi merchant.

**Argus không chỉ là "một chatbot cộng một câu lệnh".** Đội tự xây dựng ba phần sau:

- **Dữ liệu riêng của bài toán.** Phần này gồm hồ sơ merchant có 79 trường chia thành 12 nhóm (nhóm cuối gồm hai điểm dự đoán minh họa, tính bằng công thức trên dữ liệu mẫu), bảng chấm điểm 27 tín hiệu cho khả năng tự xử lý, kho kiến thức về loa thanh toán, và bảng quy định nhịp chăm sóc theo cảm xúc và theo từng giai đoạn sử dụng loa.
- **Quy trình nhiều bước.** Quy trình đi theo thứ tự: đánh giá khả năng tự xử lý và mức khẩn, lên kế hoạch, gọi điện hoặc gửi thông báo, thao tác trên hệ thống, ghi kết quả vào hồ sơ, rồi chấm lại.
- **Các lớp bảo vệ.** Thứ nhất, một bộ luật cố định luôn chạy trước mô hình AI. Khi merchant nhắc đến lừa đảo, mất tiền, tiền chưa về, muốn rời đi, khiếu nại hoặc muốn gặp nhân viên, bộ luật này tạo ngay ticket cho đúng đội phụ trách. Thứ hai, Argus phải xác minh 4 số cuối căn cước công dân trước khi đọc thông tin giao dịch hoặc thao tác thay merchant. Thứ ba, hệ thống có giới hạn chi phí theo ngày.

**Argus chỉ dùng AI ở những chỗ cần hiểu ngôn ngữ.** Các việc như chấm khả năng tự xử lý, chấm điểm khẩn, chọn kênh chăm sóc, nhịp gọi, khung giờ gọi, thời hạn xử lý và chuyển người theo từ khoá đều được viết thành luật trong mã. Cách làm này có ba lợi ích: không tốn chi phí gọi mô hình, có kết quả ngay, và luôn giải thích được vì sao hệ thống quyết định như vậy. Mô hình AI chỉ đảm nhận việc trò chuyện với merchant, soạn ghi chú điều phối, soạn nội dung báo sự cố và ghi kết quả sau cuộc gọi.

## 7. Chỉ số thành công

| Chỉ số | Mục tiêu | Kết quả hiện có |
| --- | --- | --- |
| Nhãn khả năng tự xử lý trùng với nhãn do người gán | Từ 90% trở lên | 📊 Trùng 34 trên 34 hồ sơ mẫu |
| Khi merchant hỏi "tiền về chưa", Argus trả lời đúng số tiền, giờ và trạng thái | 100% | 📊 Đúng 10 trên 10 cách hỏi |
| Các kịch bản chống lừa đảo và chống giả mạo lệnh của hệ thống | 100% | 📊 Đạt 18 trên 18 kịch bản |
| Giọng nói phù hợp với từng mức khả năng tự xử lý (độ dài câu, cách xưng hô, không để lộ từ ngữ nội bộ) | Mỗi kịch bản đạt từ 80% trở lên | 📊 Đạt 14 trên 14 kịch bản |
| Tỷ lệ merchant còn giao dịch sau 30 và 90 ngày, so với nhóm đối chứng | Cao hơn nhóm đối chứng | Chưa đo được vì cần chạy thử với merchant thật |
| Thời gian từ lúc có sự cố đến lúc merchant được giúp | Giảm từ nhiều ngày xuống còn vài giờ | Chưa đo được vì cần chạy thử với merchant thật |
| Tỷ lệ merchant yêu cầu ngừng nhận cuộc gọi sau khi được AI gọi | Không tăng | Chưa đo được vì cần chạy thử với merchant thật |

Các giả định còn lại mà đội cần kiểm chứng:

- 🔶 **[GĐ-3]** Merchant chấp nhận nói chuyện với trợ lý tự động, miễn là trợ lý nói rõ điều đó ngay từ câu đầu tiên.
- 🔶 **[GĐ-4]** Argus có thể nối được với dữ liệu thật về thiết bị, SIM, giao dịch và ticket thông qua cổng nội bộ. Bản dùng thử hiện đang dùng dữ liệu minh họa.
- 🔶 **[GĐ-5]** Bộ phận pháp chế chấp thuận việc gọi tự động trong khung giờ quy định theo từng mục đích, và chấp thuận việc dùng tuổi của chủ ví làm một tín hiệu của khả năng tự xử lý. Hiện tại tín hiệu về tuổi đang được tắt cho đến khi được duyệt.

> ⚠️ Các con số có dấu 📊 được đo trên bộ kịch bản do đội tự viết, chạy với mô hình AI chính. Đây không phải là kết quả vận hành trên khách hàng thật. Yêu cầu chi tiết nằm ở [PRD](PRD.md), còn các bước người dùng đi qua nằm ở [user flow](user-flow.md).
