# Argus — Architecture

## Overview

Argus - Merchant Care Loop E2E là hệ thống **chăm sóc chủ động merchant dùng loa thanh toán**, thuộc miền Merchant (Growth / Care). Hệ thống đánh giá khả năng tự xử lý của từng merchant, chấm điểm khẩn để xếp merchant vào nhóm A / B / C theo mức khẩn, lên kế hoạch chăm sóc, thực hiện qua thông báo trong ứng dụng hoặc cuộc gọi AI, và ghi kết quả ngược về hồ sơ.

**Bộ luật trong `shared/`** là phần quyết định chính: 3 luật cứng và điểm 27 tín hiệu cho ra khả năng tự xử lý (Tự làm được / Cần hướng dẫn / Cần làm giúp); điểm khẩn 0–100 từ 11 tín hiệu cho ra nhóm A / B / C (mức khẩn); luật chăm sóc chọn kênh và thời điểm; luật chuyển người chạy trước mô hình. Mô hình ngôn ngữ chỉ làm phần cần hiểu lời nói.

Hệ thống gồm ba phần tách riêng: **Merchant Care Hub** (giao diện), **data-service** (hồ sơ, luật, lịch, ticket) và **ai-service** (hội thoại, công cụ, cập nhật hồ sơ). Bên ngoài, ai-service gọi **Claude** (hội thoại) và **Google Cloud Speech** (đọc, nghe).

- Yêu cầu sản phẩm: [`docs/PRD.md`](docs/PRD.md)
- Hợp đồng API: [`INTEGRATION.md`](INTEGRATION.md)
- Đi sâu vào luật: [`RULE_ENGINE.md`](RULE_ENGINE.md)
- Cách chạy và deploy: [`docs/runbook.md`](docs/runbook.md)

```text
Trình duyệt → Hub (React + nginx)
                 ├─ /api/v1 ─→ data-service → SQLite (chạy local) / Turso dùng chung (Vercel)
                 └─ /api/ai ─→ ai-service   → Claude / TTS
                                   └─ /internal/v1 ─→ data-service
```

Hub dùng HTTP và SSE. Data-service sở hữu cơ sở dữ liệu (SQLite, hoặc Turso khi `DB_DRIVER=libsql`), seed, lịch sử, rule engine và cấu hình. AI service đọc hồ sơ và ghi kết quả qua API nội bộ bằng `x-internal-token`. Gateway trả 404 cho `/internal/`.

| Service | Cổng local | Biến môi trường |
| --- | --- | --- |
| Hub | 8080, Vite 5173 | `DATA_URL`, `AI_URL` cho nginx |
| Data | 8081 | `ACCESS_CODE`, `INTERNAL_TOKEN`, `DB_PATH` (mặc định `/tmp/mca-p3.db`, chỉ cho chạy local và Cloud Run), `DB_DRIVER`, `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `ADMIN_CODE`, `MERCHANT_VIEW_CODE`, `CALL_WINDOW`, `SIM_TRAFFIC`, `SIM_MAX_ACTIVE`, `SCHEDULE_MAX_ACTIVE`, `SIM_INTERVAL_SEC`, `REPLAY_ACTIVE` |
| AI | 8082 | `ACCESS_CODE`, `INTERNAL_TOKEN`, `DATA_URL`, `ANTHROPIC_API_KEY`, `CLAUDE_MODEL`, `AUTO_MODEL`, `SIM_MODEL`, `SCHEDULE_DAILY_CAP`, `GOOGLE_API_KEY`, `TTS_VOICE`, `TTS_DAILY_CHARS`, `TTS_DISABLED`, `STT_DAILY_SECONDS` |

Luồng một cuộc gọi: Hub bắt đầu cuộc gọi → dịch vụ dữ liệu trả hồ sơ và chặn cuộc gọi chồng → dịch vụ AI chạy luật cố định (lừa đảo, mất tiền, tiền chưa về, muốn rời, khiếu nại, xin gặp người) → mô hình hiểu câu nói và gọi công cụ qua API nội bộ → kết thúc thì cập nhật hồ sơ, chấm lại khả năng tự xử lý và điểm khẩn, chấm chất lượng. Sơ đồ đầy đủ: [user flow](docs/user-flow.md).

### Trạng thái triển khai

| Phần | Trạng thái |
| --- | --- |
| Hồ sơ merchant, khả năng tự xử lý và việc sửa nhãn này, điểm khẩn và nhóm A / B / C (mức khẩn), chấm lại sau cuộc gọi | Có trong bản này. |
| Đăng ký merchant mới và điều phối tự động | Có trong bản này. |
| Kế hoạch chăm sóc, rào chắn gọi chủ động, thông báo, gọi nhắc, lịch gọi | Có trong bản này. |
| Cuộc gọi AI bằng giọng nói, công cụ, xác minh, chuyển người kèm hồ sơ | Có trong bản này. |
| Báo sự cố có người duyệt, hỏi lại sau khi xử lý | Có trong bản này. |
| Chấm chất lượng cuộc gọi, Thống kê, Insight khách hàng | Có trong bản này; số so với nhóm đối chứng là kịch bản dựng sẵn, có nhãn **minh họa**. |
| Đăng nhập từng người, phân quyền ở máy chủ | Chưa có: một mã truy cập dùng chung; trang đăng nhập chỉ mở vai trò Admin và vai trò lưu ở trình duyệt. |
| Gọi qua nhà mạng thật, dữ liệu merchant thật | Chưa có: cuộc gọi chạy trên trình duyệt, dữ liệu là giả lập. |

---

## Architectural Principles

### Platform choices

Lựa chọn của bản MVP. Lựa chọn khi lên nền tảng nội bộ: mục [Triển khai trên nền tảng nội bộ MoMo](#triển-khai-trên-nền-tảng-nội-bộ-momo).

| Store / dịch vụ | Dùng cho | Không dùng cho |
|-----------------|----------|----------------|
| **SQLite** (`node:sqlite`) | Chạy tại máy, bài kiểm tra, mỗi tiến trình một file | Nhiều phiên máy chủ dùng chung dữ liệu |
| **Turso (libSQL)** | Cơ sở dữ liệu dùng chung của bản deploy: hồ sơ, cuộc gọi, ticket, trạng thái cuộc gọi, hạn mức ngày | Phân tích, truy vấn nặng |
| **Bộ nhớ tiến trình** | Khoá lượt gọi, cửa sổ giới hạn tần suất, bộ nhớ đệm âm thanh | Bất cứ thứ gì phải đúng trên nhiều phiên |
| **File JSON trong kho mã** | Dữ liệu mẫu, thư viện cuộc gọi phát lại | Dữ liệu thật, dữ liệu cá nhân |
| **Claude API** | Hội thoại, gọi công cụ, kết quả có cấu trúc | Quyết định việc nhạy cảm (tiền, gian lận), chấm khả năng tự xử lý hay điểm khẩn |
| **Google Cloud Speech** | Đọc (Text-to-Speech) và nghe (Speech-to-Text) tiếng Việt | Phát hiện hết lượt (làm ở trình duyệt) |

### Language split

| Ngôn ngữ / gói | Dùng cho | Lý do |
|----------------|----------|-------|
| **TypeScript `shared/`** | Kiểu dữ liệu, hợp đồng API, mô hình khả năng tự xử lý, điểm khẩn, luật chăm sóc, luật chuyển người | Một định nghĩa cho cả ba phần; hàm thuần, kiểm thử không cần hạ tầng |
| **TypeScript `services/http/`** | Tầng HTTP dùng chung: mã truy cập, giới hạn tần suất, token nội bộ | Hai dịch vụ cùng một lớp bảo vệ |
| **TypeScript `services/data/`** | Sở hữu cơ sở dữ liệu, migration, repository, API công khai và nội bộ | Chỉ một nơi ghi dữ liệu |
| **TypeScript `services/ai/`** | Agent, công cụ, giọng nói, bộ chấm thử | Tách khỏi dữ liệu để thay mô hình mà không đụng lưu trữ |
| **React + Vite `hub/`** | Giao diện | Chỉ hiển thị; không có luật hay dữ liệu |
| **SQL `services/data/migrations/`** | Lược đồ, đánh số tăng dần | Có phiên bản, chạy tự động khi khởi động |

### Design patterns

- **Contract-first trong `shared/`**: kiểu của API nằm ở `shared/src/api.ts`, Hub và hai dịch vụ cùng import. Đổi hợp đồng thì sửa ở đây trước.
- **Giao diện mỏng**: Hub là HTTP client; không chứa luật nghiệp vụ hay dữ liệu. Bài kiểm tra `hub/src/arch.test.ts` chặn vi phạm.
- **Một chủ sở hữu dữ liệu**: chỉ data-service mở cơ sở dữ liệu. ai-service đọc ghi qua một cổng (`services/ai/src/dataPort.ts`) gọi `/internal/v1` kèm `x-internal-token`.
- **Luật trước, mô hình sau**: luật chuyển người (`shared/src/escalation.ts`) chạy trước mỗi lượt; điều kiện của công cụ (đã xác minh, đã đồng ý) kiểm ở máy chủ, không dựa vào prompt.
- **Trạng thái cuộc gọi do ai-service định nghĩa, data-service lưu**: `calls.agent_state` là JSON không trong suốt với data-service, kèm số thứ tự lượt `seq` để chống ghi đè (409 `stale_seq`).
- **Kết quả có cấu trúc**: cập nhật hồ sơ và chấm độc lập trả về đối tượng kiểm bằng zod; phần mô hình không được tin (ví dụ trạng thái xác minh) tính lại bằng mã. Soạn sự cố là công cụ nộp `soan_noi_dung` có kiểm phía server: không lộ tên nội bộ hay mức độ, không hứa bồi hoàn, không bịa số, và số trong lời giải thích phải khớp kế hoạch của luật.
- **Repository theo miền**: `services/data/src/repos/` mỗi file một miền (merchants, calls, handoffs, incidents, schedules, noti, spend…).
- **Fake thay mock trong kiểm thử**: ai-service kiểm thử với cổng dữ liệu giả (`services/ai/src/data.testkit.ts`) và mô hình giả; data-service kiểm thử trên SQLite trong bộ nhớ.

### Adding new components

| Thành phần | Quy ước |
|------------|---------|
| **Công cụ cho cuộc gọi** | Khai báo trong `services/ai/src/tools.ts` (`TOOL_DEFS`, mô tả, điều kiện) → route nội bộ ở `services/data/src/routes/internal.ts` → tên nghiệp vụ hiển thị ở Hub → kịch bản trong `services/ai/eval/` |
| **Agent mới** | `services/ai/src/agents/` cố định bốn agent (Điều phối, Callbot, Cập nhật hồ sơ, Đánh giá), khoá bằng `services/ai/src/arch.test.ts`. Việc mới của AI là một việc của một trong bốn agent đó, không thêm file agent. Agent nhận `Llm` qua tham số để thay được mô hình giả. Phía merchant mô phỏng để ở `services/ai/src/sim/`, hàm tiện ích để ở `services/ai/src/lib/`. |
| **Luật hoặc ngưỡng** | `shared/src/config.ts` (giá trị mặc định) → hiển thị ở Cấu hình chung → cập nhật [`RULE_ENGINE.md`](RULE_ENGINE.md) |
| **Bảng hoặc cột** | File mới `services/data/migrations/NNN_<mô tả>.sql` (không sửa file cũ) → repository → kiểu trong `shared/src/api.ts` |
| **API công khai** | `services/data/src/routes/public.ts` với lược đồ zod cho body và query → kiểu trong `shared/src/api.ts` → cập nhật [`INTEGRATION.md`](INTEGRATION.md) |
| **Màn hình Hub** | `hub/src/pages/` → khai báo ở `hub/src/lib/nav.ts` và ma trận quyền `hub/src/lib/permissions.ts` |
| **Kiểm thử** | `*.test.ts` cạnh file nguồn; hành vi AI thêm hàng trong `services/ai/eval/` |

Cấu trúc thư mục:

```
├── hub/                 # Merchant Care Hub: React + Vite (pages/, components/, lib/, services/, m4b/ form đăng ký)
├── services/
│   ├── http/            # Tầng HTTP dùng chung: mã truy cập, giới hạn tần suất, token nội bộ
│   ├── data/            # Dịch vụ dữ liệu: routes/ (công khai, nội bộ), repos/, migrations/, seed/
│   └── ai/              # Dịch vụ AI: agents/ (4 agent: Điều phối · Callbot · Cập nhật hồ sơ · Đánh giá), sim/ (merchant mô phỏng), lib/, tools.ts, kb/, tts.ts, stt.ts, eval/
├── shared/              # Mã dùng chung: abc.ts (khả năng tự xử lý), urgency.ts (điểm khẩn, nhóm A / B / C), config.ts (luật), journey.ts (kế hoạch), escalation.ts (chuyển người), handoff.ts, master.ts
├── api/                 # Điểm vào của hàm Vercel: chạy cả hai dịch vụ trong một hàm
├── seed/                # Ghi dữ liệu mẫu
├── docs/                # Brief, PRD, user flow, runbook, rà soát giọng nói, hướng cải tiến
├── Dockerfile           # Ba đích: data, ai, hub
├── docker-compose.yml
└── vercel.json
```

### Build & deploy

- **npm workspaces**: năm gói `shared`, `services/http`, `services/data`, `services/ai`, `hub`; Node.js 24.
- **Docker**: một `Dockerfile` ba đích (`data`, `ai`, `hub`); `docker-compose.yml` cho chạy tại máy; Hub chạy sau nginx chuyển `/api/v1` và `/api/ai`.
- **Vercel**: Hub tĩnh + một hàm Node (`api/index.ts`) chạy cả hai dịch vụ; `vercel.json` định tuyến.
- **Trước khi commit**: `npm test`, `npm run build`; đổi hành vi AI thì `npm run eval`.

### Policies

- **Thay đổi luật** phải cập nhật [`RULE_ENGINE.md`](RULE_ENGINE.md) và các hàng chấm thử liên quan.
- **Thay đổi hợp đồng API** phải cập nhật [`INTEGRATION.md`](INTEGRATION.md).
- **PII**: không trả số điện thoại đầy đủ hay 4 số cuối căn cước công dân qua API công khai; không ghi các giá trị này ra log; dữ liệu trong kho mã phải là giả lập.
- **Tiền và gian lận**: không để mô hình tự quyết; luôn thành ticket cho người.
- **Kho kiến thức nội bộ** (`kb.json`) không vào kho mã và không vào gói deploy công khai.
- **Giao diện** không chứa nút hay chữ "mô phỏng"; số dựng sẵn gắn nhãn "minh họa".

---

## Integration

### Sync (APIs)

| Giao thức | Dịch vụ | Mục đích |
|-----------|---------|----------|
| REST / JSON | data-service `/api/v1` | Hồ sơ, khả năng tự xử lý, điểm khẩn, kế hoạch chăm sóc, ticket, sự cố, lịch gọi, cấu hình |
| REST + SSE | ai-service `/api/ai` | Lượt hội thoại (truyền từng đoạn), đọc, nghe, soạn nội dung |
| REST / JSON | data-service `/internal/v1` | Chỉ cho ai-service: ngữ cảnh agent, ghi lượt gọi, thao tác thiết bị, ticket |
| HTTPS | Claude API, Google Cloud Speech | Bên ngoài |

### Async

Bản MVP **chưa có kênh bất đồng bộ**: không có hàng đợi hay Kafka. Việc theo lịch được Hub kích mỗi 15 giây, và trên Vercel còn được lịch `care-tick` kích mỗi phút (xem Operational Notes). Kênh bất đồng bộ đề xuất khi tích hợp nội bộ: [`INTEGRATION.md`](INTEGRATION.md#tích-hợp-với-hệ-thống-nội-bộ-đề-xuất).

---

## Main Flow

```mermaid
flowchart TD
    USER(["Người dùng Hub<br/>Ops · CS · Sale / FO · Admin"])
    MER(["Merchant<br/>(form đăng ký · người thử đóng vai)"])

    subgraph Hub["Merchant Care Hub (React, tĩnh)"]
        UI["Màn hình + giọng nói trên trình duyệt<br/>(ghi âm, phát hiện tiếng nói, phát âm thanh)"]
    end

    subgraph Backend["Một hàm Node (MVP) · hai dịch vụ"]
        DATA["data-service<br/>/api/v1 · /internal/v1<br/>hồ sơ · luật · lịch · ticket · hạn mức"]
        AI["ai-service<br/>/api/ai<br/>4 agent: Điều phối · Callbot · Cập nhật hồ sơ · Đánh giá"]
        SHARED["shared/<br/>khả năng tự xử lý · điểm khẩn · luật chăm sóc · luật chuyển người"]
    end

    DB[("SQLite / Turso")]
    LLM["Claude API"]
    SPEECH["Google Cloud Speech<br/>(đọc · nghe)"]

    USER --> UI
    MER --> UI
    UI -->|"REST, x-access-code"| DATA
    UI -->|"REST + SSE, x-access-code"| AI
    AI -->|"/internal/v1, x-internal-token"| DATA
    DATA --> DB
    AI --> LLM
    AI --> SPEECH
    DATA -.-> SHARED
    AI -.-> SHARED
```

Luồng người dùng đầy đủ và sơ đồ tuần tự của một cuộc gọi: [`docs/user-flow.md`](docs/user-flow.md).

---

## AI làm được gì

Mọi mục dưới đây chạy thật trong bản này (Claude qua `services/ai`, dữ liệu qua `services/data`):

- **Gọi điện bằng giọng nói tiếng Việt**: gọi ra theo kế hoạch chăm sóc hoặc lịch hẹn, nhận cuộc gọi đến, nghe merchant (Google Speech-to-Text), đọc câu trả lời (Google Text-to-Speech), cho merchant nói chen để ngắt lời. Cách xưng hô và giọng theo vùng của merchant.
- **Thao tác hệ thống ngay trong cuộc gọi**: kiểm tra loa, phát âm thanh thử ra loa, khởi động lại loa từ xa, gia hạn SIM (một lần mỗi cuộc gọi), xem giao dịch gần đây, kiểm tra sự cố đang mở, tra cứu hướng dẫn, gửi link tự xử lý, tạo ticket, đặt lịch Sale/FO đến quán, ghi nhận merchant không muốn được gọi. Hub hiện từng thao tác đã thực hiện.
- **Xác minh chủ cửa hàng** bằng 4 số cuối căn cước công dân trước khi đọc giao dịch, gia hạn SIM, khởi động lại loa hoặc gửi link; sai 3 lần thì chuyển người.
- **Chuyển người đúng lúc**: luật cố định chạy trước model (nghi lừa đảo → Rủi ro; mất tiền, tranh chấp, số tiền lớn → CS thanh toán; muốn rời → Giữ chân; khiếu nại, xin gặp người → CS). Mỗi ca có hạn xử lý, quá hạn tự báo trưởng nhóm.
- **Ghi kết quả sau cuộc gọi**: tóm tắt, vấn đề, cảm xúc, mức hài lòng, merchant đã tự làm được hay chưa; cập nhật hồ sơ và chấm lại khả năng tự xử lý (luật chấm ngay khi ghi, trong cùng một transaction). Khi nhãn khả năng tự xử lý, dải tin cậy, hàng chờ duyệt hoặc kênh chăm sóc đổi, Điều phối nhận tín hiệu `call_regrouped` và viết một câu giải thích vào Nhật ký thay đổi của merchant (làn tự động; còn 10 lượt thì dùng câu mẫu). Ca chuyển Sale/FO kèm hồ sơ: vấn đề, AI đã thử gì, vì sao chưa xong, bước tiếp theo.
- **Khả năng tự xử lý** (Tự làm được / Cần hướng dẫn / Cần làm giúp) theo mô hình 27 tín hiệu và 3 luật cứng (`shared/src/abc.ts`), kèm độ tin cậy và lý do. Nhãn này không còn được gọi là nhóm: nó chỉ chọn kênh chăm sóc, nhịp nói trong cuộc gọi và hệ số k của điểm khẩn.
- **Điểm khẩn và nhóm A / B / C theo mức khẩn** (`shared/src/urgency.ts`): điểm 0–100 từ 11 tín hiệu, gồm hai điểm dự đoán minh họa (tính bằng công thức trên dữ liệu mẫu) và chín luật trên thiết bị, giao dịch, ticket và sự cố. Nhóm A từ 60 điểm, nhóm B từ 30 đến 59 điểm, nhóm C dưới 30 điểm.
- **Lên kế hoạch chăm sóc**: chọn kênh (tin trong ứng dụng hoặc AI gọi), lý do, nhịp theo cảm xúc, khung giờ gọi, tối đa 2 cuộc gọi chủ động trong 30 ngày, tôn trọng danh sách không gọi và nhóm đối chứng; kiểm tra merchant đã làm xong sau khi nhận tin, chưa xong thì gọi nhắc.
- **Điều phối = cổng nhận tín hiệu: đường luật (0 token) + đường agent (LLM qua tool).** Mọi tín hiệu chăm sóc đi qua một cổng: `pathOf()` (`shared/src/signals.ts`) chọn đường, `dispatchSignal()` (`services/data/src/signals.ts`) chạy đường đó. Đường luật chạy đúng mã luật có sẵn (thông báo trong ứng dụng, lịch gọi, cuộc gọi nền) và không đánh thức mô hình; đường agent chuyển sang `handleSignal` của dịch vụ AI, mỗi loại tín hiệu một việc với bộ công cụ riêng. `merchant_registered`: bộ chấm cho nhãn khả năng tự xử lý và chọn lượt chăm sóc đầu tiên, Điều phối viết ghi chú cho Ops. `incident_created`: luật lập kế hoạch kênh (thông báo trong ứng dụng và loa cho mọi merchant trong phạm vi, tối đa 5 cuộc AI gọi cho P1 hoặc 3 cho P2, ưu tiên merchant Cần làm giúp); Điều phối đọc kế hoạch qua hai công cụ (`pham_vi_su_co`, `ke_hoach_kenh`, chỉ thấy số, không thấy mã merchant), soạn kịch bản AI gọi, câu loa đọc, tin trong ứng dụng và hai câu giải thích kế hoạch cho người duyệt; người phụ trách sửa và duyệt, duyệt xong thì hệ thống tính lại kế hoạch và gửi theo đó. `threshold_proposal`: hệ thống tính giá trị ngưỡng đề xuất, Điều phối viết lý do cho Admin. `call_regrouped`: sau cuộc gọi, luật đã chấm lại; chỉ khi có thay đổi đáng kể Điều phối mới viết lời giải thích, nhãn và độ tin cậy vẫn 100% do luật. `urgency_changed`: điểm khẩn của merchant đổi (chấm lại, cuộc gọi kết thúc, ticket đóng); luật đã tính điểm, Điều phối viết hai câu giải thích vì sao điểm đổi.
- **Tín hiệu hành trình** (12 loại: sự cố, hỏi lại sau sự cố, loa mất kết nối khi vẫn bán, SIM sắp hết hạn, pin yếu, giao dịch tụt, chào mừng, nhắc gắn loa, kiểm tra giao dịch đầu, hỏi thăm sau giao dịch đầu, giữ chân, hỏi thăm định kỳ) đi đường luật của cổng: `planTouch` trong `shared/src/journey.ts` chọn, dịch vụ dữ liệu thực thi, 0 token. `planTouch` không phải công cụ của mô hình (kiểm thử `services/ai/src/arch.test.ts` khoá điều này).

---

## Triển khai trên nền tảng nội bộ MoMo

Bản MVP chạy ngoài hạ tầng nội bộ. Bảng dưới là **đề xuất** ánh xạ từng phần sang nền tảng nội bộ, dựa trên các lựa chọn nền tảng và quy ước của namespace `pasion` (cùng miền Merchant). Chưa có mục nào được chủ nền tảng xác nhận.

| Phần | MVP hiện tại | Trên nền tảng nội bộ (đề xuất) |
|------|--------------|--------------------------------|
| Runtime | Một hàm serverless trên Vercel | Service container trên cụm nội bộ; Helm chart theo môi trường (`dev`, `staging`, `uat`, `prod`) |
| Hợp đồng dịch vụ | Kiểu TypeScript trong `shared/src/api.ts`, REST / JSON | **Proto-first**: hợp đồng trong `proto/`, gRPC giữa các dịch vụ qua service mesh nội bộ; giữ SSE / WebSocket ở cổng vào cho Hub |
| Ngôn ngữ | TypeScript / Node.js | Nền tảng nội bộ dùng Kotlin cho dịch vụ gRPC độ trễ thấp và Python cho job ML. **Cần quyết định:** chuyển phần luật (`shared/`) và data-service sang Kotlin, hay xin ngoại lệ runtime cho dịch vụ AI và giọng nói |
| Build | npm workspaces | Target Bazel trong monorepo; format trước khi commit |
| Review | Nhánh + pull request | Gerrit: một commit một review, amend, rebase `origin/master` |
| Trạng thái merchant bền | Bảng `merchants`, `merchant_flags`, `group_overrides` | **HBase** cho hồ sơ chăm sóc; nhãn khả năng tự xử lý và điểm khẩn lưu như điểm mô hình theo merchant |
| Tìm kiếm merchant | `LIKE` trên SQLite | **Elasticsearch** |
| Log vận hành, tính tín hiệu | Bảng `calls`, `call_lines`, `care_events`, `audit` | **BigQuery / Lakehouse**: log phân vùng theo ngày; SQL tính 27 tín hiệu khả năng tự xử lý, có phiên bản |
| Nguồn dữ liệu merchant | File JSON mẫu | **M4B**: sự kiện qua Kafka, hồ sơ qua Merchant Profile API |
| Việc theo lịch | Hub kích mỗi 15 giây | **Airflow DAG** (chấm khả năng tự xử lý và điểm khẩn hằng ngày, lập kế hoạch chăm sóc) + consumer Kafka cho sự kiện thời gian thực |
| Nhóm đối chứng | Cờ `holdout` trong cơ sở dữ liệu | Cơ chế thử nghiệm dùng chung của nền tảng (gating theo experiment), mặc định darklaunch sau cờ |
| PII | Che bằng biểu thức chính quy ở tầng API | Mã hoá trường PII bằng Vault Transit; không log điện thoại, căn cước, họ tên dạng rõ; SQL trả PII phải che hoặc gộp |
| Mô hình ngôn ngữ | Gọi thẳng Claude API bằng khoá riêng | Theo chính sách dữ liệu nội bộ; đánh giá dịch vụ LLM dùng chung của công ty cho dữ liệu thật |
| Xác thực | Mã truy cập dùng chung | Google SSO cho Hub; service account theo môi trường giữa các dịch vụ |
| Quan sát | Bảng trong cơ sở dữ liệu, thẻ trên Hub | Metrics và log trên hệ thống giám sát chung (dashboard Grafana); lane log đã làm sạch PII |
| Kiểm thử | Vitest cạnh file nguồn | Thư mục `*tests/` song song, fake thay mock, chạy trong CI của Gerrit |

Các bước và điều kiện đi tiếp: [`docs/IMPROVEMENTS.md`](docs/IMPROVEMENTS.md).

---

## Operational Notes

Các chi tiết về thời điểm và lịch chạy không nhìn thấy được từ cấu trúc mã:

- **Hai nhịp chạy việc.** Hub đang mở gọi `POST /api/ai/schedules/run-due` mỗi 15 giây; mỗi nhịp nhận tối đa một việc đến hạn (nhận việc và giữ chỗ cuộc gọi trong một transaction), hết việc thì chạy một bước lưu lượng nền. Trên Vercel (gói Pro) còn có lịch `care-tick` chạy mỗi phút ở phía máy chủ (`api/schedule-tick.ts`, hàm riêng tư chỉ Vercel Schedules gọi được): nó chỉ chạy việc đến hạn (lịch Ops, cuộc gọi sự cố đã duyệt) qua đúng đường nhận việc đó, không bao giờ khởi động lưu lượng nền, bỏ qua lần giao lặp cùng `executionId` và lần giao trễ quá 2 phút. Lưu lượng nền vẫn chỉ chạy khi có Hub đang hiện.
- **Khung giờ gọi** tính theo giờ Việt Nam: 08:00–21:00 cho sự cố, thiết bị, hướng dẫn ban đầu; 08:00–17:00 cho hỏi thăm, giao dịch tụt, giữ chân. `CALL_WINDOW=off` bỏ khung giờ cho cuộc gọi tự động; gọi trực tiếp từ Hub không bị khung giờ chặn.
- **Hạn mức ngày** (`live`, `auto`, `tts`, `stt`) lưu ở bảng `spend`, dùng chung mọi phiên, reset theo ngày lịch Việt Nam. Cuộc gọi tự động và việc chấm sau cuộc gọi dùng hạn mức `auto`, không ăn vào hạn mức cuộc gọi trực tiếp.
- **Mô hình theo loại cuộc gọi:** cuộc gọi người bấm dùng `CLAUDE_MODEL`; cuộc gọi theo lịch, cuộc gọi nền và bước cập nhật hồ sơ dùng `AUTO_MODEL`; merchant mô phỏng dùng `SIM_MODEL`; chấm độc lập dùng `JUDGE_MODEL`.
- **Luật đóng băng lúc bắt đầu cuộc gọi:** hồ sơ và cấu hình luật được chụp vào `agent_state` ở lượt đầu; sửa Cấu hình chung chỉ có hiệu lực với cuộc gọi bắt đầu sau đó.
- **Cuộc gọi nền** chọn merchant ít được gọi gần đây nhất, không bao giờ trừ ví (merchant mô phỏng luôn từ chối trả tiền), và bỏ qua nhóm merchant dành cho trình diễn.
- **Giới hạn cuộc gọi mô phỏng:** cùng lúc chỉ có tối đa `SCHEDULE_MAX_ACTIVE` (mặc định 3) cuộc gọi mô phỏng đang mở, tính cả cuộc gọi theo lịch và cuộc gọi nền. Giới hạn được kiểm ngay trong transaction nhận việc, nên hai nhịp chạy song song không vượt được; lịch của merchant màn `/phone` không bị tính và không phải chờ.
- **Cuộc gọi phát lại** trên tab Đang diễn ra là hàm thuần của giờ hệ thống trên thư viện lời thoại có sẵn: mọi phiên hiện cùng một bảng, không gọi mô hình, không đổi dữ liệu merchant.
- **Báo sự cố** mỗi merchant một lần cho mỗi sự cố, ngay lúc duyệt và theo kế hoạch kênh do luật tính (`shared/src/incidentPlan.ts`); lưu lượng nền và lịch Ops không gọi báo sự cố. Cuộc gọi báo sự cố không có người nghe được xếp lại sau 30 phút, tối đa 3 cuộc cho mỗi merchant trong một sự cố. Lúc sự cố được đánh dấu **Đã xử lý**, merchant đã nghe cuộc gọi báo sự cố được gọi báo đã khắc phục ngay; việc hỏi lại diễn ra một lần trong 72 giờ tính từ lúc **Đã xử lý** (không phải lúc đóng), rồi tạm dừng hỏi thăm 14 ngày.
- **Khoá xác minh** đếm số lần sai theo merchant xuyên các cuộc gọi: 3 lần liên tiếp khoá 5 phút.
- **Giọng nói trong cuộc gọi:** khi lượt nhận dạng lỗi, không ra chữ hoặc quá 15 giây không có kết quả, AI nói "Dạ em chưa nghe rõ…" và nghe lại; ba lần liên tiếp thì AI chào và kết thúc cuộc gọi. Lượt kết thúc cuộc gọi luôn đọc hết câu chào kết, kể cả khi merchant vừa nói chen. Màn `/phone` mở ngữ cảnh âm thanh và micro mới cho mỗi cuộc gọi, và gửi `POST /api/v1/phone/diag` để ghi log chẩn đoán gồm mức âm, trạng thái và thời gian của từng lượt; log này không chứa âm thanh hay lời nói.
- **Câu công bố mở đầu** được tổng hợp sẵn khi phiên khởi động (`FAST_OPENING`), nên AI nói ngay khi nhấc máy; bộ nhớ đệm âm thanh nằm trong từng phiên.
- **Bản serverless không có `/healthz`**: đường dẫn này trả trang Hub (mã 200); kiểm tra bằng `/api/v1/...` kèm mã truy cập.
- **Turso đóng luồng kết nối đang rảnh:** data-service mở kết nối mới và gửi lại câu lệnh một lần nếu máy chủ chưa chạy câu đó hoặc đó là câu đọc; một transaction mất luồng trước khi COMMIT tới máy chủ thì được chạy lại cả transaction một lần (`services/data/src/db.ts`).
- **Cơ sở dữ liệu trống khi khởi động** thì tự chạy migration và nạp dữ liệu mẫu; nút Đặt lại dữ liệu chỉ có khi cấu hình `ADMIN_CODE` và build với `VITE_ADMIN_RESET`.
