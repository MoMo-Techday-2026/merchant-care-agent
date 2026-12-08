Argus - Merchant Care Loop E2E
=========================
Trợ lý AI chăm sóc chủ động merchant dùng loa thanh toán MoMo

Argus giúp MoMo chăm sóc chủ quán trước khi họ phải gọi lên tổng đài. Hệ thống làm bốn việc nối tiếp nhau:

1. Argus đánh giá khả năng tự xử lý của mỗi merchant theo ba mức: Tự làm được, Cần hướng dẫn (làm được khi có người hướng dẫn) và Cần làm giúp. Song song, Argus chấm điểm khẩn từ 0 đến 100 và xếp merchant vào nhóm A / B / C theo mức khẩn: nhóm A từ 60 điểm, nhóm B từ 30 đến 59 điểm, nhóm C dưới 30 điểm.
2. Dựa vào khả năng tự xử lý, Argus chọn cách chăm sóc phù hợp: gửi thông báo trong ứng dụng, hoặc gọi điện bằng giọng nói tiếng Việt.
3. Trong cuộc gọi, Argus có thể thao tác trực tiếp trên hệ thống thay cho merchant, ví dụ kiểm tra loa hoặc gia hạn SIM, sau khi merchant đã đồng ý.
4. Sau mỗi lần chăm sóc, Argus ghi kết quả vào hồ sơ để lần sau chăm sóc đúng hơn.

Bên trong có bốn agent: Điều phối là cổng nhận mọi tín hiệu chăm sóc (đường luật không tốn token, đường agent dùng mô hình qua công cụ) và giải thích, Callbot gọi điện, Cập nhật hồ sơ ghi kết quả sau cuộc gọi, Đánh giá chấm cuộc gọi độc lập. Khả năng tự xử lý, điểm khẩn, kênh và danh sách gọi do bộ luật quyết định, không do mô hình.

Nhân viên MoMo theo dõi, duyệt và nhận các ca nhạy cảm (tiền, gian lận, khiếu nại) trên trang quản trị **Merchant Care Hub**.

Đây là bản MVP của đội tại MoMo Tech Day 2026, thuộc đề tài trợ Merchant SME 2027. Bản này chạy với mô hình AI thật, nhưng toàn bộ dữ liệu merchant là dữ liệu giả lập.

## Bắt đầu từ đâu

| Nếu bạn muốn... | Hãy đọc |
|-----------------|---------|
| **Hiểu bài toán và phạm vi sản phẩm** | [`docs/brief.md`](docs/brief.md), sau đó [`docs/PRD.md`](docs/PRD.md) |
| **Hiểu hệ thống được xây như thế nào** | [`ARCHITECTURE.md`](ARCHITECTURE.md), sau đó [`docs/user-flow.md`](docs/user-flow.md) |
| **Chạy sản phẩm trên máy hoặc triển khai** | [`docs/runbook.md`](docs/runbook.md) |
| **Gọi API hoặc tích hợp với Argus** | [`INTEGRATION.md`](INTEGRATION.md), kèm file `shared/src/api.ts` |
| **Sửa luật khả năng tự xử lý, điểm khẩn, luật chăm sóc hoặc luật chuyển người** | [`RULE_ENGINE.md`](RULE_ENGINE.md), thư mục `shared/src/` và bộ chấm thử `services/ai/eval/` |
| **Sửa cách AI nói chuyện trong cuộc gọi** | [`ARCHITECTURE.md`](ARCHITECTURE.md#ai-làm-được-gì), thư mục `services/ai/src/agents/` (đúng bốn agent) và [`docs/CONVERSATIONAL_AI_ARCHITECTURE_REVIEW.md`](docs/CONVERSATIONAL_AI_ARCHITECTURE_REVIEW.md) |
| **Biết bản MVP còn thiếu gì và nên làm gì tiếp** | [`docs/IMPROVEMENTS.md`](docs/IMPROVEMENTS.md) |
| **Trình diễn sản phẩm** | [`docs/runbook.md`](docs/runbook.md#thứ-tự-trình-diễn) |

## Danh sách tài liệu

| Tài liệu | Nội dung |
|----------|----------|
| [`docs/brief.md`](docs/brief.md) | Vấn đề cần giải quyết, người dùng, giải pháp và các giả định |
| [`docs/PRD.md`](docs/PRD.md) | Yêu cầu sản phẩm đầy đủ, gồm 9 mục và 7 phụ lục, có tiêu chí nghiệm thu cho từng tính năng |
| [`docs/user-flow.md`](docs/user-flow.md) | Các bước người dùng đi qua, các trường hợp lỗi và những quyết định đã chốt |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | Tổng quan hệ thống: các dịch vụ, dữ liệu đi qua đâu, vì sao chọn công nghệ này, và hướng đưa lên nền tảng nội bộ của MoMo |
| [`INTEGRATION.md`](INTEGRATION.md) | Danh sách API, định dạng dữ liệu gửi và nhận, các mã lỗi |
| [`RULE_ENGINE.md`](RULE_ENGINE.md) | Giải thích chi tiết các luật: cách chấm khả năng tự xử lý và điểm khẩn (nhóm A / B / C theo mức khẩn), cách chọn kênh chăm sóc, khi nào chuyển cho nhân viên |
| [`docs/runbook.md`](docs/runbook.md) | Hướng dẫn chạy trên máy, biến môi trường, kiểm thử, xử lý lỗi thường gặp, triển khai và thứ tự trình diễn |
| [`docs/IMPROVEMENTS.md`](docs/IMPROVEMENTS.md) | Các giới hạn kỹ thuật của bản MVP và những việc cần làm để đưa vào vận hành thật |
| [`docs/CONVERSATIONAL_AI_ARCHITECTURE_REVIEW.md`](docs/CONVERSATIONAL_AI_ARCHITECTURE_REVIEW.md) | Bản rà soát phần giọng nói và lộ trình cải tiến |
| [`.env.example`](.env.example) | Tên và ý nghĩa của từng biến môi trường |

## Địa chỉ sử dụng

| Môi trường | Địa chỉ | Ghi chú |
|------------|---------|---------|
| Bản dùng thử | https://merchant-care-hub.vercel.app | Cần mã truy cập. Dữ liệu trong bản này là dữ liệu giả lập |
| Chạy trên máy | `http://localhost:8080` khi chạy bằng Docker Compose, hoặc `http://localhost:5173` khi chạy bằng Vite | Xem hướng dẫn ở [`docs/runbook.md`](docs/runbook.md) |
| Môi trường nội bộ của MoMo | Chưa có | Hướng triển khai được mô tả ở [`ARCHITECTURE.md`](ARCHITECTURE.md#triển-khai-trên-nền-tảng-nội-bộ-momo) |

## Tài khoản

- **Mã truy cập:** mọi người dùng chung một mã để vào Merchant Care Hub. Mã này được gửi riêng và không nằm trong kho mã. Sau khi nhập mã, người dùng bấm **Đăng nhập Admin** và có toàn quyền trên Hub. Quyền theo từng vai trò Ops team, CS, Sale / FO và Admin đã có trong mã (`hub/src/lib/permissions.ts`), nhưng trang đăng nhập hiện chỉ mở vai trò Admin. Màn điện thoại của merchant mẫu ở đường dẫn `/phone` dùng một mã sáu chữ số riêng (biến `MERCHANT_VIEW_CODE`), cũng được gửi riêng.
- **Tài khoản dịch vụ:** bản MVP chưa có. Hiện tại hệ thống gọi mô hình AI và dịch vụ giọng nói bằng khoá API của đội, khai báo qua biến môi trường.

## Tài sản có sẵn

Phần này khai báo theo Điều 12 khoản 5 của Thể lệ. Toàn bộ mã nguồn trong kho này được đội viết mới cho cuộc thi. Bảng dưới đây liệt kê những tài nguyên đã có từ trước mà đội dùng làm nền tảng.

| Tài sản có sẵn | Đội dùng để làm gì | Ghi chú |
|----------------|--------------------|---------|
| Các thư viện mã nguồn mở: React, Vite, React Router, TanStack Query / Table, Radix UI, react-hook-form, zustand, recharts, date-fns, lucide-react, sonner, Express, zod, libsql, xlsx, Vitest, supertest, tsx, TypeScript | Xây giao diện, xử lý yêu cầu HTTP, kiểm tra dữ liệu, kết nối cơ sở dữ liệu và kiểm thử | Danh sách đầy đủ và phiên bản nằm trong các file `package.json` và `package-lock.json` |
| Các dịch vụ bên ngoài: Claude API (qua Anthropic SDK), Google Cloud Text-to-Speech và Speech-to-Text, Turso, Vercel | Mô hình ngôn ngữ, đọc và nghe tiếng Việt, cơ sở dữ liệu dùng chung, nơi chạy bản dùng thử | Đội gọi các dịch vụ này qua API bằng khoá của đội. Kho mã không chứa mã nguồn của các dịch vụ này |
| Tài liệu hướng dẫn hỗ trợ loa thanh toán của MoMo (tài liệu nội bộ, có từ trước) | Làm nguồn kiến thức để AI trả lời merchant khi chạy trong nội bộ | Tài liệu này không nằm trong kho mã và không có trong bản dùng thử công khai. Bản công khai dùng một bộ câu trả lời mẫu do đội tự soạn |
| Cách tổ chức tài liệu và quy ước kiến trúc của các dự án nội bộ cùng mảng Merchant | Tham khảo cách trình bày tài liệu và hướng triển khai nội bộ | Đội chỉ tham khảo quy ước, không sao chép mã |

Đội không dùng lại mã nguồn, mô hình đã huấn luyện hay dữ liệu của bất kỳ sản phẩm nào đang vận hành.

## Dữ liệu: nguồn, phạm vi và căn cứ sử dụng

Phần này khai báo theo Điều 12 khoản 4 của Thể lệ.

| Dữ liệu | Nguồn | Dùng ở đâu | Vì sao được phép dùng |
|---------|-------|------------|-----------------------|
| Hồ sơ của 67 merchant: cửa hàng, số điện thoại, 4 số cuối căn cước công dân, giao dịch, trạng thái loa và SIM, ticket | **Dữ liệu giả lập.** Đội tự soạn và tạo ra bằng mã (thư mục `seed/` và `services/data/seed/`), dựa theo cấu trúc của dữ liệu vận hành | Làm dữ liệu mẫu cho bản dùng thử và cho các bài kiểm tra | Đây không phải dữ liệu cá nhân của người thật và không lấy từ hệ thống đang vận hành |
| 63 cuộc gọi mẫu để phát lại, và các kịch bản chấm thử | **Dữ liệu giả lập.** Đội dùng mô hình ngôn ngữ để tạo ra từ dữ liệu mẫu ở trên, sau đó rà lại | Hiển thị ở bảng cuộc gọi đang diễn ra, và dùng trong bộ chấm thử | Lý do giống dòng trên |
| Tài liệu hướng dẫn hỗ trợ loa thanh toán | **Dữ liệu của doanh nghiệp.** Đây là tài liệu nội bộ của MoMo | Chỉ dùng khi chạy trong nội bộ. Đội không đưa tài liệu này vào kho mã và không đưa lên bản dùng thử công khai | Đây là tài liệu nội bộ, được nhân viên MoMo dùng trong phạm vi cuộc thi nội bộ và không chia sẻ ra ngoài công ty |
| Thông tin về bối cảnh và quy mô merchant | Đề bài của cuộc thi | Phần bối cảnh trong brief và PRD | Ban tổ chức đã công bố thông tin này cho các đội |
| Lời nói, câu gõ của người dùng thử, và các cuộc gọi, ticket sinh ra khi dùng thử | Người dùng thử tự nhập trên Merchant Care Hub | Được lưu trong cơ sở dữ liệu của bản dùng thử. Âm thanh và câu chữ được gửi tới Google Cloud Speech và Claude API để xử lý | Người dùng thử chủ động nhập. Tài liệu hướng dẫn dùng thử nói rõ mọi dữ liệu merchant là dữ liệu minh họa và cung cấp sẵn số xác minh giả để thử |

Bản dùng thử **không chứa dữ liệu cá nhân của khách hàng thật**. Ngoài ra, API luôn che số điện thoại và không trả về 4 số cuối căn cước công dân, kể cả khi đó là dữ liệu giả lập.

## Chạy nhanh

```bash
npm ci
export ACCESS_CODE=demo INTERNAL_TOKEN="$(openssl rand -hex 24)"
docker compose --env-file ../.env up --build      # file ../.env chứa ANTHROPIC_API_KEY
npm test                                          # chạy bài kiểm tra, không cần khoá API
```

Sau khi chạy lệnh thứ ba, hãy mở `http://localhost:8080` và nhập mã `demo`. Hướng dẫn chi tiết hơn, gồm cách chạy từng dịch vụ, danh sách biến môi trường và cách triển khai, nằm ở [`docs/runbook.md`](docs/runbook.md).

## Quy trình làm việc với Git

Hiện tại kho mã của bản MVP làm việc theo các nhánh ngắn:

- Mỗi việc được làm trên một nhánh riêng tách từ `main`. Không ai đẩy thẳng lên `main`.
- Tên commit viết theo dạng `loại: mô tả`, trong đó loại là một trong các từ `feat`, `fix`, `docs`, `chore`, `test`, `refactor`.
- Trước khi gửi duyệt, hãy chạy `npm test` và `npm run build`. Nếu thay đổi có đụng tới prompt, công cụ của AI hoặc luật của cuộc gọi, hãy chạy thêm `CLAUDE_MODEL=claude-haiku-5-5 npm run eval`.
- Khi sửa luật, hãy cập nhật [`RULE_ENGINE.md`](RULE_ENGINE.md). Khi sửa cách AI hành xử, hãy thêm hoặc sửa kịch bản trong `services/ai/eval/`.
- Không đưa lên kho mã các file `.env`, khoá bí mật, file `kb.json` hay dữ liệu cá nhân thật.

Khi kho mã được chuyển vào monorepo nội bộ (nơi mọi thay đổi được duyệt qua Gerrit), đội sẽ theo quy ước chung của monorepo:

- **Mỗi lần gửi duyệt chỉ có một commit.** Nếu nhánh có nhiều commit thì gộp lại trước khi đẩy.
- **Khi đang được duyệt, hãy sửa vào chính commit đó** (amend) thay vì thêm commit mới, và giữ nguyên dòng `Change-Id`.
- **Luôn cập nhật theo `origin/master` trước khi gửi duyệt.** Nếu có xung đột, người gửi tự xử lý.

```bash
git fetch origin && git rebase origin/master
git commit --amend
git push origin HEAD:refs/for/master
```

## Kho mã liên quan

| Kho mã | Liên quan thế nào |
|--------|-------------------|
| **pasion** (một namespace trong monorepo nội bộ) | Đây là nền tảng của mảng Merchant, gồm hồ sơ merchant, bộ luật quyết định và các mô hình chấm điểm. Tài liệu của Argus được trình bày theo quy ước của dự án này. Khi Argus nối dữ liệu thật, đây là một nguồn hồ sơ và điểm của merchant |
| **M4B** (Merchant for Business) | Đây là hệ thống quản lý merchant. Khi tích hợp, Argus sẽ nhận sự kiện và hồ sơ merchant từ hệ thống này |

## Đội phát triển

| Vai trò | Phụ trách |
|---------|-----------|
| Sản phẩm và nghiệp vụ | Khung giải pháp, cách đánh giá khả năng tự xử lý và mức khẩn của merchant, luật chăm sóc và kịch bản |
| Giao diện | Thiết kế và xây giao diện Merchant Care Hub |
| Dịch vụ và AI | Dịch vụ dữ liệu, dịch vụ AI, giọng nói, bộ chấm thử và triển khai |

## Liên hệ

Nếu cần hỗ trợ, hãy liên hệ đội phát triển Argus (MoMo Tech Day 2026). Đây là mã nguồn nội bộ và chưa được gắn giấy phép mã nguồn mở.
