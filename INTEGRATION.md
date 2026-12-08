# Argus — Integration Guide

Tài liệu này dành cho **đội và dịch vụ bên ngoài** muốn gọi API của Argus. Hiện có hai nhóm API cho bên gọi: **data-service** (`/api/v1`) và **ai-service** (`/api/ai`). Bên gọi duy nhất ở bản MVP là Merchant Care Hub.

Kiểu dữ liệu đầy đủ của mọi phản hồi nằm ở `shared/src/api.ts`; lược đồ kiểm tra body và query nằm ngay trong file route. Khi tài liệu này lệch với mã, mã là chuẩn.

**Liên hệ:** đội phát triển Argus.

---

## Connectivity

| Môi trường | Host |
|------------|------|
| Bản dùng thử (MVP) | `https://merchant-care-hub.vercel.app` |
| Tại máy (Docker Compose) | `http://localhost:8080` |
| Tại máy (từng dịch vụ) | data `http://localhost:8081` · ai `http://localhost:8082` |
| DEV / PROD nội bộ | Chưa có |

| Dịch vụ | Tiền tố | Giao thức |
|---------|---------|-----------|
| data-service | `/api/v1` | REST / JSON |
| ai-service | `/api/ai` | REST / JSON; lượt gọi trả `text/event-stream` |
| data-service (nội bộ) | `/internal/v1` | Chỉ ai-service gọi; từ bên ngoài trả 404 |

**Xác thực.** Mọi yêu cầu tới `/api` phải có header `x-access-code`. Thiếu hoặc sai trả `401 {"error":"access_code"}`. Mã truy cập không phải danh tính: các thao tác ghi nhận tên người thực hiện qua trường `by` trong body.

**Giới hạn.** Yêu cầu ghi (không tính `GET` và `/tts`) bị giới hạn theo phút cho mỗi địa chỉ IP (`PER_MINUTE`); các route tốn tiền (lượt gọi, kết thúc cuộc gọi, chạy lịch, đọc, nghe, soạn nội dung) có thêm cửa sổ riêng (`COST_PER_MINUTE`). Vượt trả `429 {"error":"rate_limit"}`. Chạm trần ngày trả `429 {"error":"daily_cap"}`.

**Dữ liệu cá nhân.** Phản hồi của API công khai trả số điện thoại ở dạng che (`09xx xxx 802`) và không bao giờ chứa 4 số cuối căn cước công dân, kể cả trong lời thoại.

---

## data-service (`/api/v1`)

### Merchant

| Method | Đường dẫn | Mục đích | Tham số / body |
|--------|-----------|----------|----------------|
| GET | `/merchants` | Danh sách merchant kèm nhãn khả năng tự xử lý, lý do, điểm khẩn và nhóm mức khẩn (`urgency`), lượt chăm sóc kế tiếp | `group=A\|B\|C` lọc theo nhãn khả năng tự xử lý (A Tự làm được, B Cần hướng dẫn, C Cần làm giúp), không lọc theo mức khẩn; `q` (tên, mã), `review=1` (chỉ merchant cần duyệt khả năng tự xử lý) |
| POST | `/merchants` | Đăng ký merchant mới; hệ thống chấm khả năng tự xử lý tạm và điều phối | `NewMerchantBody` |
| GET | `/merchants/lookup` | Tìm nhanh theo mã, tên hoặc ba số cuối điện thoại | `q` |
| GET | `/merchants/:id` | Hồ sơ hợp nhất (`Merchant360`): hồ sơ, khả năng tự xử lý, điểm khẩn, quyết định chăm sóc, thiết bị, lần chạm | — |
| GET | `/merchants/:id/timeline` | Dòng thời gian chăm sóc | — |
| PATCH | `/merchants/:id/group` | Sửa nhãn khả năng tự xử lý (A Tự làm được, B Cần hướng dẫn, C Cần làm giúp), hoặc đưa về theo luật | `{ group: "A"\|"B"\|"C"\|null, reason, by }` (`null` = về theo luật) |
| PATCH | `/merchants/:id/dnc` | Đưa vào / gỡ khỏi danh sách không gọi | `{ doNotCall, reason, by }` |
| PATCH | `/merchants/:id/verify-lock` | Mở khoá xác minh sớm | `{ reason, by }` |
| GET | `/dnc` | Danh sách không gọi | — |
| GET | `/master-data` | Bảng dữ liệu merchant theo trang | `q`, `source`, `group` (nhãn khả năng tự xử lý), `page`, `size` (tối đa 50) |
| GET | `/master-data/catalog` | Danh mục nhóm dữ liệu và trường | — |

### Cuộc gọi, thông báo, lịch gọi

| Method | Đường dẫn | Mục đích | Tham số / body |
|--------|-----------|----------|----------------|
| GET | `/calls` | Lịch sử cuộc gọi | `merchantId`, `limit` (1–500) |
| GET | `/calls/active` | Cuộc gọi đang diễn ra (gồm cuộc gọi phát lại) | — |
| GET | `/calls/:id` | Một cuộc gọi (`CallView`): `seq`, lời thoại, thao tác, kết quả | — |
| POST | `/calls/:id/review` | Người chấm lại chất lượng cuộc gọi | `{ by, outcome, rating, handling?, communication?, note }` |
| GET | `/notifications` | Thông báo đã gửi | `limit` (1–200) |
| GET | `/noti/log` | Nhật ký thông báo kèm thống kê | `days` (1–30, mặc định 14) |
| GET / PUT | `/noti/config` | Đọc / sửa mẫu thông báo | PUT: `{ waves[], reason, by }` |
| GET / PUT | `/noti/speaker` | Đọc / sửa loa thông báo: câu loa đọc và thứ tự ưu tiên phát | PUT (chỉ Admin): `{ messages: [{ key, selected }], reason, by }`, mảng theo thứ tự phát, báo nhận tiền luôn đứng đầu |
| GET | `/schedules` | Lịch gọi | — |
| POST | `/schedules` | Hẹn giờ gọi cho một nhóm merchant | `{ merchantIds[1..20], dueAt?, reason?, by }` |
| POST | `/schedules/:id/cancel` | Huỷ một lịch đang chờ | — |

### Chuyển người và sự cố

| Method | Đường dẫn | Mục đích | Tham số / body |
|--------|-----------|----------|----------------|
| GET | `/handoffs` | Hàng chờ ca chuyển người | `status=open\|all`, `team` (xem enum `HandoffTeam`) |
| POST | `/handoffs/:id/take` | Nhận ca | `{ by }` |
| POST | `/handoffs/:id/done` | Đóng ca, ghi kết quả về hồ sơ | `{ by, note, result }` (xem enum `HandoffResult`) |
| GET | `/incidents` | Danh sách sự cố | — |
| GET | `/incidents/catalog` | Danh mục hệ thống, phạm vi chọn được | — |
| GET | `/incidents/:id` | Một sự cố kèm phạm vi và nhật ký | — |
| POST | `/incidents` | Tạo sự cố chờ duyệt | Header `Idempotency-Key`; body `IncidentInput` (tiêu đề, mức, hệ thống, phạm vi, nội dung ba kênh) |
| POST | `/incidents/plan` | Kế hoạch kênh theo luật, không dùng AI: số merchant nhận thông báo, loa đọc, danh sách đề xuất cho AI gọi | `{ scope, severity, system? }` (trang tạo) hoặc `{ incidentId }` (trang duyệt); trả `IncidentPlan`, mã lạ thì `404` |
| POST | `/incidents/:id/approve` | Duyệt hoặc từ chối nội dung. Duyệt là gửi theo kế hoạch tính lại ngay lúc đó, trong một transaction: thông báo trong ứng dụng cho mọi merchant trong phạm vi (trừ merchant đang giữ vì nghi gian lận), loa cho loa đang kết nối, lịch gọi cho danh sách đề xuất, ca P1, một dòng nhật ký có các con số đã gửi | Người duyệt phải khác người tạo; `calls: false` thì chỉ gửi thông báo và loa, không xếp cuộc gọi |
| POST | `/incidents/:id/status` | Chuyển trạng thái | `{ status, expectedVersion, by }` |

### Tổng hợp và cấu hình

| Method | Đường dẫn | Mục đích |
|--------|-----------|----------|
| GET | `/views/dashboard` | Số liệu trang Thống kê |
| GET | `/views/care`, `/views/care/list` | Điều phối chăm sóc: tổng hợp và danh sách |
| GET | `/views/insights` | Insight theo chủ đề cuộc gọi (`period=today\|7\|30`, `group` theo nhãn khả năng tự xử lý, `province`) |
| GET | `/views/merchant-insights`, `/views/merchant-insights/list` | Merchant cần chú ý |
| GET / PUT | `/settings` | Đọc / sửa luật chăm sóc. PUT: `{ rules, reason, by }` |
| GET | `/users` | Người dùng mẫu theo vai trò |
| POST | `/reset` | Đưa dữ liệu về mẫu; cần mã quản trị, mặc định tắt |

### Màn điện thoại của merchant (`/phone`)

Màn `/phone` đóng vai điện thoại của một merchant mẫu. Màn này không dùng mã truy cập của Hub: người dùng nhập mã sáu chữ số (`MERCHANT_VIEW_CODE`, không đặt thì màn tắt và trả `403 phone_off`), nhận một phiên và gửi kèm header `x-phone-session` ở các yêu cầu sau. Phiên mới thay mọi phiên cũ; phiên chỉ gọi được các route dưới đây, route khác trả `403 phone_scope`.

| Method | Đường dẫn | Ai gọi | Mục đích |
|--------|-----------|--------|----------|
| POST | `/phone/unlock` | Màn `/phone` | Nhập mã, nhận phiên; sai mã trả `401`, sai quá nhiều lần trả `429 phone_locked_out` |
| GET | `/phone/state` | Màn `/phone`, Hub | Trạng thái chuông và cuộc gọi; lượt hỏi của màn `/phone` cũng chạy lịch đến hạn của merchant này |
| POST | `/phone/invites/:id/answer`, `/phone/invites/:id/decline` | Màn `/phone` | Nghe hoặc từ chối cuộc gọi MoMo gọi ra |
| POST | `/phone/call` | Màn `/phone` | Merchant gọi lên tổng đài |
| POST | `/phone/diag` | Màn `/phone` | Ghi một dòng log chẩn đoán âm thanh: mức âm, trạng thái và thời gian của lượt; không chứa âm thanh hay lời nói. Body tối đa 20 trường, trả `204` |
| POST | `/phone/ring` | Hub | Đổ chuông màn `/phone` cho một cuộc gọi ra |
| POST | `/phone/reset` | Hub | Đưa merchant của màn `/phone` về dữ liệu mẫu; cần mã quản trị như `POST /reset` |

---

## ai-service (`/api/ai`)

| Method | Đường dẫn | Mục đích | Body | Phản hồi |
|--------|-----------|----------|------|----------|
| POST | `/calls/turn` | Một lượt hội thoại | `TurnBody` | `text/event-stream` |
| POST | `/calls/:id/end` | Kết thúc cuộc gọi, cập nhật hồ sơ | — | Kết quả sau cuộc gọi |
| POST | `/tts` | Đọc một câu | `{ text (≤ 600 ký tự), rate? (0,8–1,1) }` | `200 audio/mpeg`; `204` khi không có khoá hoặc hết hạn mức |
| POST | `/stt` | Nhận dạng một đoạn ghi âm | Âm thanh thô, `Content-Type` theo định dạng ghi | `{ text }`; `503 stt_unavailable`; `429 stt_budget` |
| POST | `/orchestrate` | Route nội bộ (`/internal/v1`, kèm `x-internal-token`), không mở ra ngoài. Điều phối nhận ba loại tín hiệu ở đây: `merchant_registered` (soạn ghi chú), `threshold_proposal` (viết lý do ngưỡng) và `urgency_changed` (giải thích vì sao điểm khẩn đổi, `mode: "urgency"`) | `{ merchantId }`, `{ mode: "threshold", input }` hoặc `{ mode: "urgency", ref, change }` | `{ status, note }` hoặc `{ status, value, rationale }` |
| POST | `/internal/v1/calls/:id/regroup-note` (dịch vụ dữ liệu, nội bộ) | Điều phối, tín hiệu `call_regrouped`: lưu lời giải thích sau cuộc gọi; lần ghi đầu tiên thắng và thêm một dòng `regroup_note` vào nhật ký merchant | `{ note, by: "agent" \| "system", before, after }` | `{ saved }` |
| POST | `/incidents/draft` | Điều phối nhận tín hiệu `incident_created` và soạn nội dung báo sự cố (không ghi gì; kế hoạch kênh do luật tính ở `POST /api/v1/incidents/plan`, dịch vụ AI đọc qua route nội bộ `POST /internal/v1/incidents/plan`) | `{ incident: { title, description, etaText }, affectedCount }`, thêm tuỳ chọn `incidentId` (trang duyệt) hoặc `scope` + `severity` + `system` (trang tạo); body cũ vẫn hợp lệ | `{ speakerText, inAppTitle, inAppBody, callScript, note, plan, by }`; `note` là hai câu giải thích kế hoạch cho người duyệt, `null` khi không có kế hoạch; `incidentId` lạ thì `404`; lỗi model `502 agent_failed`, hết hạn mức `429 daily_cap` |
| POST | `/schedules/run-due` | Chạy một việc đến hạn (Hub gọi mỗi 15 giây); không có việc thì một bước lưu lượng nền | — | Việc đã chạy hoặc lý do giữ chờ |
| POST | `/internal/v1/schedules/tick` (nội bộ, chỉ lịch `care-tick` của Vercel gọi qua `api/schedule-tick.ts`) | Chỉ chạy một việc đến hạn, không bao giờ lưu lượng nền; lặp `executionId` hoặc trễ quá 2 phút thì bỏ qua; tắt bằng biến `CARE_TICK=off` hoặc `vercel schedules disable care-tick` | `{ executionId, scheduledAt }` | `{ ran }` hoặc `{ skipped: "duplicate" \| "late" }` |

### `POST /calls/turn`

```json
{
  "callId": "uuid do bên gọi sinh",
  "merchantId": "M-H00001",
  "direction": "outbound",
  "utterance": "loa không kêu em ơi",
  "seq": 3
}
```

| Trường | Ghi chú |
|--------|---------|
| `callId` | UUID. Lượt đầu tiên với `seq: 0` tạo cuộc gọi |
| `direction` | `outbound` \| `inbound` |
| `utterance` | Lời merchant, tối đa 1.000 ký tự; `null` khi lượt không có lời merchant (AI mở lời) |
| `seq` | Số thứ tự lượt bên gọi đang thấy. Lệch với máy chủ trả `409 stale_seq`; bên gọi đọc lại `GET /api/v1/calls/:id` rồi gửi tiếp |

Phản hồi là luồng sự kiện, mỗi sự kiện có trường `type`:

| `type` | Nội dung |
|--------|----------|
| `voice` | `rate`: tốc độ đọc theo khả năng tự xử lý và hồ sơ của merchant, dùng cho `/tts` |
| `say` | `text`: một câu AI nói; phát ngay khi nhận |
| `tool` | `name`, `input`, `result`, `isError`: một thao tác hệ thống vừa chạy |
| `handoff` | `handoff`: ca chuyển người (đội, lý do, mức khẩn, hạn) |
| `error` | `code`: `busy` \| `api` \| `refusal` \| `daily_cap` |
| `end` | `seq` mới và `ended` (cuộc gọi đã kết thúc hay chưa) |
| `enriched` | Sau khi cuộc gọi kết thúc: kết quả cập nhật hồ sơ, nhãn khả năng tự xử lý trước và sau |

Một cuộc gọi chỉ chạy một lượt tại một thời điểm (`409 call_busy`); một merchant chỉ có một cuộc gọi mở (`409 merchant_busy`).

---

## Mã lỗi

| HTTP | `error` | Ý nghĩa |
|------|---------|---------|
| 400 | `bad_request` | Body hoặc query không qua lược đồ |
| 401 | `access_code`, `phone_session`, `phone_replaced` | Thiếu hoặc sai mã truy cập; phiên màn `/phone` không hợp lệ hoặc đã bị phiên mới thay |
| 403 | `forbidden`, `admin_code`, `reset_disabled`, `self_approval`, `phone_off`, `phone_scope`, `phone_only` | Không được phép; sai mã quản trị; đặt lại dữ liệu đang tắt; người tạo tự duyệt sự cố; màn `/phone` đang tắt, gọi route ngoài phạm vi của phiên, hoặc route chỉ dành cho màn `/phone` |
| 404 | `not_found` | Không có tài nguyên; mọi đường dẫn `/internal` gọi từ bên ngoài |
| 409 | `stale_seq`, `call_busy`, `merchant_busy`, `call_ended` | Lệch số thứ tự lượt; cuộc gọi đang chạy một lượt; merchant đang có cuộc gọi khác; cuộc gọi đã kết thúc |
| 409 | `version_conflict`, `bad_transition`, `not_pending`, `duplicate`, `exists` | Sự cố đã bị người khác sửa; chuyển trạng thái không hợp lệ; không còn ở trạng thái chờ; trùng yêu cầu |
| 409 | `already_taken`, `not_taken`, `not_claimer` | Ca đã có người nhận; ca chưa được nhận; không phải người nhận ca |
| 409 | `do_not_call`, `no_call_planned`, `not_locked`, `no_sim` | Merchant trong danh sách không gọi; không có cuộc gọi trong kế hoạch; xác minh không bị khoá; loa không có SIM |
| 429 | `rate_limit`, `daily_cap`, `stt_budget` | Quá tần suất; hết trần ngày của mô hình; hết trần giây nhận dạng |
| 503 | `busy`, `stt_unavailable` | Nhà cung cấp mô hình đang quá tải (thử lại được); chưa cấu hình nhận dạng giọng nói |

Mã HTTP của một vài lỗi 409 và 403 trên đây được gom theo nhóm; giá trị `error` là phần ổn định để bên gọi xử lý.

---

## Key Enums

### `Group`

| Giá trị | Ý nghĩa |
|---------|---------|
| `A` | Tự làm được |
| `B` | Cần hướng dẫn |
| `C` | Cần làm giúp |

### `Role`

`OPS_TEAM` (Ops team) · `TELESALE` (CS) · `FIELD_SALE` (Sale / FO) · `ADMIN`

### `HandoffTeam`

| Giá trị | Đội | Hạn nhận ca mặc định |
|---------|-----|----------------------|
| `RISK` | Rủi ro | 15 phút |
| `CS_PAYMENT` | CS thanh toán | 30 phút |
| `INCIDENT_P1` | Ops trực | 15 phút |
| `CS` | CS chung | 2 giờ |
| `TELESALE` | CS | 4 giờ |
| `RETENTION` | Giữ chân | 24 giờ |
| `FO` | FO khu vực | 48 giờ |

Mức ưu tiên: `urgent` (nghi gian lận, mất tiền; hạn 15 phút) · `normal`.

### `HandoffResult`

`fixed_on_site` (đã xử lý tại quán) · `done_for_merchant` (làm thay) · `merchant_guided` (merchant tự làm khi được hướng dẫn) · `not_done` (chưa xong)

### `IncidentStatus`

`PENDING_APPROVAL` → `NOTIFYING` → `MITIGATED` → `RESOLVED` → `FOLLOWING_UP` → `CLOSED`; `REJECTED` khi người duyệt từ chối.

### `IncidentSeverity` · `IncidentSystem`

`P1` · `P2` · `P3` · `P4` — `SOUNDBOX_NOTIFY` · `QR_PAYMENT` · `TELCO_SIM` · `APP` · `FIRMWARE`

### `ScheduleStatus`

`pending` · `running` · `done` · `failed` · `skipped` · `cancelled`

### `CallOutcome` · `Sentiment`

`resolved` · `in_progress` · `unresolved` — `positive` · `neutral` · `negative`

### `CallTopic`

`speaker_offline` · `sim_renewal` · `payment_missing` · `transaction_check` · `incident` · `business_account` · `fraud` · `complaint` · `feature_question` · `check_in` · `stop_calls` · `txn_drop`

### `TouchTrigger` (việc chăm sóc)

`welcome` · `map_reminder` · `first_txn_check` · `first_txn_followup` · `sim_expiring` · `battery_low` · `soundbox_offline_while_selling` · `txn_drop` · `incident` · `recovery` · `nurturing` · `win_back`. Danh sách đầy đủ và điều kiện kích hoạt: [`RULE_ENGINE.md`](RULE_ENGINE.md#kế-hoạch-chăm-sóc-sharedsrcjourneyts-sharedsrcorchestratets).

### `MerchantFlag`

`INCIDENT_AFFECTED` · `CHURN_INTENT` · `OPEN_COMPLAINT` · `DO_NOT_CALL` · `HIGH_VALUE` · `HOLDOUT` · `REPEATED_ISSUE` · `SUSPENDED`

### Chặng vòng đời (`Stage`)

`REGISTERED` · `UNMAPPED` · `MAPPED_NO_TXN` · `ACTIVATED` · `ACTIVE` · `AT_RISK` · `DORMANT` · `CHURNED`

---

## Tích hợp với hệ thống nội bộ (đề xuất)

Bản MVP không nối hệ thống nào của MoMo: dữ liệu merchant là file mẫu, thao tác thiết bị là giả lập. Bảng dưới là các điểm tích hợp **đề xuất** khi triển khai nội bộ, theo cách các dịch vụ miền Merchant đang tích hợp với nhau. Tên topic, RPC và bảng cụ thể phải do đội sở hữu hệ thống xác nhận.

### Async (Kafka)

| Chiều | Sự kiện | Dùng cho |
|-------|---------|----------|
| M4B → Argus | Merchant mới, đổi trạng thái map loa, đổi thông tin cửa hàng | Thay `POST /api/v1/merchants`; kích hoạt các việc `welcome`, `map_reminder` |
| Hệ thống thiết bị → Argus | Loa mất kết nối, pin, hạn SIM | Thay trạng thái thiết bị tĩnh; kích hoạt `soundbox_offline_while_selling`, `sim_expiring`, `battery_low` |
| Giao dịch → Argus | Giao dịch của merchant | Trả lời "tiền về chưa"; phát hiện `txn_drop` |
| Argus → kênh thông báo | Tin trong ứng dụng, câu loa đọc | Thay thông báo giả lập trong Hub |
| Argus → hệ thống ticket | Ca chuyển người kèm hồ sơ | Thay hàng chờ trong Hub cho CS, Rủi ro, Giữ chân, FO |

### Sync (APIs)

| Giao thức | Hệ thống | Dùng cho |
|-----------|----------|----------|
| REST | M4B Merchant Profile API | Hồ sơ merchant khi cần đọc tức thời |
| gRPC | Dịch vụ điểm và hồ sơ miền Merchant | Đọc và ghi nhãn khả năng tự xử lý và điểm khẩn như điểm mô hình theo merchant |
| gRPC | Quản lý thiết bị, SIM | Các công cụ `get_device_status`, `remote_reset_device`, `renew_sim`, `play_test_sound` |
| gRPC | Đối soát thanh toán | Công cụ `get_recent_transactions` |

Hợp đồng của chính Argus khi đó nên chuyển sang **proto-first** (các kiểu trong `shared/src/api.ts` là điểm xuất phát), xem [`ARCHITECTURE.md`](ARCHITECTURE.md#triển-khai-trên-nền-tảng-nội-bộ-momo).
