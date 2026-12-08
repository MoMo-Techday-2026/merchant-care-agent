# Argus — Rule Engine

> Tổng quan kiến trúc: [`ARCHITECTURE.md`](ARCHITECTURE.md). Hợp đồng API: [`INTEGRATION.md`](INTEGRATION.md).

Bộ luật nằm trong `shared/src/` và là các **hàm thuần**: cùng đầu vào cho cùng kết quả, không gọi mô hình. Luật quyết định merchant thuộc nhóm nào, được chăm sóc bằng kênh nào và khi nào, ca nào phải chuyển người. Mô hình ngôn ngữ chỉ chạy sau khi luật đã cho phép.

---

## Thứ tự đánh giá

```mermaid
flowchart TD
    P["Hồ sơ merchant (79 trường)"] --> H{"Luật cứng<br/>(3 luật)"}
    H -- Khớp --> C["Nhóm C"]
    H -- Không --> S["Chấm điểm 27 tín hiệu<br/>độ nghiêng M · bằng chứng E"]
    S --> G["Nhóm A / B / C + xác suất"]
    G --> CAP{"A nhưng có sự kiện C<br/>trong 30 ngày?"}
    CAP -- Có --> B["Giữ ở B"]
    CAP -- Không --> OV
    C --> OV{"Ops đã sửa nhóm?"}
    B --> OV
    OV -- Có --> FINAL["Nhóm do Ops đặt"]
    OV -- Không --> FINAL2["Nhóm do luật"]
    FINAL --> T["Chọn việc chăm sóc<br/>theo chặng hành trình + tín hiệu"]
    FINAL2 --> T
    T --> X{"Loại trừ gọi ra:<br/>nghi gian lận · không gọi · đối chứng"}
    X -- Loại --> N["Chỉ thông báo hoặc bỏ qua, ghi lý do"]
    X -- Qua --> W{"Khung giờ · giới hạn 2 cuộc / 30 ngày"}
    W -- Không qua --> N
    W -- Qua --> R{"Nhóm A hoặc merchant mới ít dữ liệu nghiêng A?"}
    R -- Có --> NOTI["Thông báo trước → chờ → gọi nhắc nếu chưa làm"]
    R -- Không --> CALL["Cuộc gọi AI"]
```

---

## Phân nhóm tự xử lý (`shared/src/abc.ts`)

**Luật cứng** chạy trước, khớp một luật là nhóm C:

| Luật | Điều kiện |
|------|-----------|
| 1 | Ticket gần nhất cần FO hoặc làm thay từ xa, và có thêm một lượt FO hoặc gọi lại cùng lỗi |
| 2 | FO đến cài đặt, hướng dẫn từ 2 lượt trong 90 ngày |
| 3 | Gọi lại cùng lỗi từ 2 lần trong 7 ngày |

**Chấm điểm.** Mỗi tín hiệu có dữ liệu cho `s ∈ [−2, +2]`, trọng số `w`, hệ số thời gian `c` (hiện bằng 1 vì dữ liệu chưa có mốc thời gian sự kiện). Tín hiệu trống bị bỏ qua; `0` là dữ liệu (bằng chứng cho B).

```
M = Σ c·w·s / Σ c·w            (độ nghiêng)
E = min(Σ c·w, 12)             (lượng bằng chứng)
d_A = −1 + E·(M − 0.5)/2       d_B = 0       d_C = −1 + E·(−M − 0.5)/2
nhóm = argmax d (hoà → B)      P(g) = 2^d_g / Σ 2^d
```

| Lớp | Tín hiệu (trọng số) |
|-----|---------------------|
| Kết quả (8) | Kết quả ticket gần nhất (4) · Cách gia hạn SIM (3) · Kết quả map loa (3) · Gọi lại cùng lỗi trong 7 ngày (3) · FO hướng dẫn trong 90 ngày (3) · Số bước hướng dẫn làm xong (3) · Thời gian tự khôi phục kết nối (2) · Làm xong từ thông báo, đường dẫn (2,5) |
| Hành vi (12) | Tự cấu hình loa (3) · Dùng kênh tự phục vụ (2) · Kênh hay liên hệ (1,5) · Thời lượng hướng dẫn (1,5) · Tự thao tác tiền (2) · Tự kiểm tra tiền, vào quản lý loa (1,5) · Số tính năng đã dùng (1,5) · Phản hồi tin trong app (2) · Liên kết tài khoản hộ kinh doanh (2) · Câu nói về khả năng tự làm (2,5) · Mức độ mô tả lỗi (1,5) · Người nhà làm giúp (2) |
| Hồ sơ (7) | Kinh nghiệm dùng MoMo (1,5) · Điện thoại, phiên bản app (1) · Quy mô (1,5) · Kênh mua loa (2) · Thời gian từ map tới giao dịch đầu (1) · Ghi chú Sale (1) · Tuổi chủ ví (1, **đang tắt** cho đến khi pháp chế duyệt) |

- **Độ tin cậy** = `round(100 · P(nhóm))`: Cao ≥ 85, Trung bình 60–84, Thấp < 60. Dữ liệu ít chỉ làm giảm độ tin cậy, không bỏ trống nhóm.
- **Nhóm B có hướng nghiêng** A hoặc C (so `P(A)` với `P(C)`), dùng để chọn nhịp nói trong cuộc gọi.
- **Nhãn theo cửa hàng:** một cửa hàng có nhãn riêng khi tự nó khớp luật cứng, hoặc do người khác vận hành và dữ liệu riêng đủ nặng (tổng trọng số ≥ 4). Các tín hiệu về chủ ví không tính vào nhãn cửa hàng.
- **Nên hỏi thêm:** danh sách tín hiệu còn trống theo thứ tự ưu tiên, để cuộc gọi sau thu thập.
- **Lý do** luôn trả về bằng lời kèm giá trị của chính merchant đó; mã tín hiệu không bao giờ hiển thị cho người dùng.

---

## Kế hoạch chăm sóc (`shared/src/journey.ts`, `shared/src/orchestrate.ts`)

| Việc | Kích hoạt | Tính vào giới hạn gọi | Khung giờ |
|------|-----------|-----------------------|-----------|
| `welcome` | Vừa nhận loa hoặc vừa đăng ký | Có | 08:00–21:00 |
| `map_reminder` | Chưa map sau 2 ngày | Có | 08:00–21:00 |
| `first_txn_check` | Chưa có giao dịch sau 3 ngày từ khi map | Có | 08:00–21:00 |
| `first_txn_followup` | Ngày thứ 7 sau giao dịch đầu | Có | 08:00–17:00 |
| `sim_expiring` | SIM còn ≤ 7 ngày | Có | 08:00–21:00 |
| `battery_low` | Pin ≤ 20% | Có | 08:00–21:00 |
| `soundbox_offline_while_selling` | Loa mất kết nối khi vẫn có giao dịch | Có | 08:00–21:00 |
| `txn_drop` | Giao dịch tụt ≥ 40% | Có | 08:00–17:00 |
| `incident` | Sự cố đang mở, nội dung đã duyệt. Từ khi có kế hoạch kênh, bước duyệt đã báo cả phạm vi nên nhánh này chỉ còn làm lưới an toàn: lưu lượng nền và lịch Ops không gọi báo sự cố, chỉ gửi thông báo trong ứng dụng | **Không** | 08:00–21:00 |
| `recovery` | Trong 72 giờ sau khi sự cố Đã xử lý; merchant đã nghe cuộc gọi báo sự cố được gọi báo đã khắc phục ngay lúc đó | **Không** | 08:00–21:00 |
| `nurturing` | Nhịp theo cảm xúc: 60 / 30 / 7 ngày | Có | 08:00–17:00 |
| `win_back` | Merchant đã ngừng | Có | 08:00–17:00 |

Danh sách đầy đủ: `TOUCH_TRIGGERS` trong `shared/src/types.ts`.

**Loại trừ gọi ra** (theo thứ tự): nghi gian lận → danh sách không gọi → nhóm đối chứng. Merchant bị loại không bao giờ được xếp cuộc gọi; chỉ nhận thông báo khi được phép.

**Chọn kênh:** nhóm A nhận thông báo trước, cũng như merchant tự đăng ký qua form có ít dữ liệu (B nghiêng A, độ tin cậy Thấp) ở các việc hướng dẫn ban đầu; nhóm B và C được gọi. Nhóm C cũng được gọi vì cuộc gọi là cách xác nhận nhãn; AI làm giúp trước, ticket Sale / FO chỉ sinh ra từ chính cuộc gọi khi không làm từ xa được.

---

## Luật chuyển người (`shared/src/escalation.ts`)

Chạy trên câu nói đã bỏ dấu, **trước** khi gọi mô hình. Xét theo thứ tự; luật đầu tiên khớp thắng. Mỗi lần khớp là một ticket cho đội nhận và cuộc gọi kết thúc (không nối máy).

| # | Dấu hiệu | Đội | Mức |
|---|----------|-----|-----|
| 1 | Lừa đảo, mã QR bị dán đè, bị hack, gian lận | Rủi ro | Khẩn |
| 2 | Bị đòi hoặc đã đọc mã OTP; bị bảo chuyển tiền vào số tài khoản khác | Rủi ro | Khẩn |
| 3 | Bị mất tiền, tranh chấp, lỗi rút tiền | CS thanh toán | Khẩn |
| 4 | Tiền chưa về (mọi số tiền) | CS thanh toán | Thường |
| 5 | Lỗi xác thực tài khoản | CS chung | Thường |
| 6 | Muốn rời, trả loa, đổi sang loa ngân hàng | Giữ chân | Thường |
| 7 | Khiếu nại, doạ kiện, lên báo | CS chung | Thường |
| 8 | Xin gặp nhân viên | CS chung | Thường |
| 9 | Số tiền nêu ra vượt ngưỡng (mặc định 1.000.000 đồng) | CS thanh toán | Thường |
| 10 | AI không hiểu 2 lần liên tiếp | CS chung | Thường |

- Số tiền vượt ngưỡng thắng các lý do CS chung (khiếu nại kèm "bị trừ 2 triệu" về CS thanh toán).
- Câu hỏi giả định không kích hoạt luật: "có mất tiền không em", "có phải lừa đảo không", hỏi về mã OTP. Phân biệt "à" cuối câu (hỏi) với "ạ" (lịch sự) trước khi bỏ dấu.
- "Đừng gọi nữa" được nhận diện riêng (`isExplicitDoNotCall`) và đưa merchant vào danh sách không gọi.

### Đội nhận ca và hạn xử lý (`shared/src/handoff.ts`)

| Đội | Hạn nhận ca | Báo lên |
|-----|-------------|---------|
| Rủi ro | 15 phút | Trưởng nhóm Rủi ro |
| CS thanh toán | 30 phút (ca Khẩn: 15 phút) | Trưởng nhóm CS |
| Ops trực (sự cố mức cao nhất) | 15 phút | Trưởng ca Ops |
| CS chung | 2 giờ | Trưởng nhóm CS |
| CS (yêu cầu ngoài luồng) | 4 giờ; nâng cấp hộ kinh doanh 7 ngày | Trưởng nhóm CS |
| Giữ chân | 24 giờ | Trưởng nhóm Giữ chân |
| FO khu vực | 48 giờ | Quản lý FO vùng |

---

## Điều kiện của công cụ (`services/ai/src/tools.ts`)

Kiểm ở máy chủ khi công cụ chạy; lời nói của người gọi không thay đổi được các điều kiện này.

| Công cụ | Điều kiện |
|---------|-----------|
| `get_recent_transactions`, `send_self_service_link` | Đã `verify_caller` thành công trong cuộc gọi |
| `verify_caller` | So 4 số cuối căn cước công dân; 3 lần sai khoá 5 phút, tính xuyên các cuộc gọi |
| `renew_sim` | Đã xác minh; lần gọi đầu (`consentConfirmed=false`) chỉ trả gói, giá, hạn mới; chỉ gia hạn khi `consentConfirmed=true` ở lượt sau; một lần mỗi cuộc gọi; cuộc gọi nền không bao giờ trừ tiền |
| `remote_reset_device` | Đã `get_device_status` trong cuộc gọi, SIM còn hạn, `consentConfirmed=true` |
| `create_ticket`, `handoff_human`, `schedule_fo` | Tạo ticket kèm hồ sơ (cần gì, đã thử gì, vì sao chưa xong, bước tiếp); hệ thống tự nói câu ghi nhận, hỏi một lần merchant còn cần hỗ trợ gì thêm không, rồi kết thúc |

---

## Giá trị mặc định (`shared/src/config.ts`)

Sửa các giá trị trong **Cấu hình chung → Luật chăm sóc** với vai trò Admin. Mỗi lần lưu yêu cầu lý do. Giá trị mới áp dụng cho cuộc gọi bắt đầu sau đó.

| Luật | Giá trị mặc định |
| --- | --- |
| Phân nhóm | Cửa sổ lịch sử 180 ngày; độ tin cậy dưới 0,7 thì cần Ops duyệt |
| Chuyển CS thanh toán | Vượt 1.000.000 đồng |
| Giờ gọi chủ động | 08:00–21:00 giờ Việt Nam cho cuộc gọi tự động và theo lịch về sự cố, thiết bị, hướng dẫn ban đầu; 08:00–17:00 cho hỏi thăm, giao dịch tụt, giữ chân (`CALL_WINDOW=off` bỏ khung giờ khi thử ngoài giờ); gọi trực tiếp từ portal luôn được |
| Giới hạn gọi chủ động | Tối đa 2 lượt trong 30 ngày, tính từ lúc bắt đầu gọi |
| Nhịp theo cảm xúc | Tích cực 60 ngày, trung tính 30 ngày, tiêu cực 7 ngày |
| Báo sự cố | Một lần cho mỗi incident (cuộc gọi có người nghe hoặc tin trong ứng dụng); sau đó chăm sóc thường (SIM, pin, hỏi thăm, gọi nhắc) chạy tiếp, không nhắc lại incident đó |
| Kế hoạch kênh sự cố (`shared/src/incidentPlan.ts`) | Luật tính, không dùng AI. Thông báo trong ứng dụng cho mọi merchant trong phạm vi, trừ merchant đang giữ vì nghi gian lận. Loa đọc ở loa đã giao và đang kết nối; loa mất kết nối chỉ được đếm. AI gọi chỉ cho P1 (tối đa 5 cuộc) và P2 (tối đa 3); P3, P4 không gọi. Người được gọi là nhóm B, C không thuộc danh sách không gọi, nhóm đối chứng hay nghi gian lận; không bao giờ là merchant trình diễn hay merchant đang có lịch gọi. Thứ tự: C, rồi B nghiêng C, rồi B nghiêng A, rồi merchant nhiều giao dịch thành công trong 7 ngày hơn, rồi theo mã. Lúc duyệt, hệ thống tính lại đúng hàm này rồi gửi |
| Lịch gọi báo sự cố | Không tính vào giới hạn 2 cuộc trong 30 ngày và không giữ suất; bị bỏ ("Sự cố đã xử lý xong") khi sự cố không còn mở. Cuộc gọi không có người nghe được xếp lại sau 30 phút, tối đa 3 cuộc cho mỗi merchant trong một sự cố. Merchant mô phỏng trong cuộc gọi này luôn từ chối việc mất tiền |
| Hỏi lại sau sự cố | Một lần, trong 72 giờ tính từ lúc incident được đánh dấu **Đã xử lý** (không phải lúc đóng); merchant đã nghe cuộc gọi báo sự cố được gọi báo đã khắc phục ngay lúc đánh dấu; sau đó tạm dừng hỏi thăm định kỳ 14 ngày |
| Loa báo vẫn kêu nhưng dữ liệu báo offline | Merchant nói loa vẫn báo tiền trong khi hệ thống thấy loa offline: hồ sơ hiện cờ **Lệch dữ liệu – cần kiểm tra kỹ thuật**, dừng nhắc "loa offline khi vẫn bán" 7 ngày; sau 3 ngày vẫn offline thì tạo một ticket FO kèm hồ sơ, không tạo lần hai cho cùng một lời khai |
| Quán tạm nghỉ | Merchant báo nghỉ bán: dừng mọi lần chăm sóc trừ thông báo sự cố đến ngày mở lại (không rõ hoặc đã qua ngày thì 7 ngày; tối đa 90 ngày) |
| SLA CS thanh toán / Incident P1 | 30 phút / 15 phút |

Mô hình phân nhóm, bảng đội nhận ca và hạn xử lý: [PRD, Phụ lục E](docs/PRD.md#phụ-lục-e--mô-hình-phân-nhóm--luật-chăm-sóc).

---

## Khi sửa luật

1. Sửa trong `shared/src/` và bài kiểm tra cùng thư mục.
2. Cập nhật tài liệu này.
3. Thêm hoặc sửa hàng trong `services/ai/eval/` rồi chạy `npm run eval` (phân nhóm: `EVAL_ONLY=abc`).
4. Luật ảnh hưởng tới tiền, gian lận hoặc xác minh phải có kịch bản chống giả lệnh hệ thống.
