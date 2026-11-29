---
type: Reference
title: Merchant Care Agent
description: "Trang bắt đầu của Merchant Care Agent, hệ thống AI chăm sóc chủ động merchant dùng loa thanh toán, kèm đường dẫn tới tài liệu theo từng việc."
---
Merchant Care Agent
===================
Chăm sóc chủ động merchant dùng loa thanh toán (Merchant domain · Growth / Care)

Merchant Care Agent phân nhóm merchant theo khả năng tự xử lý (A / B / C), lên kế hoạch chăm sóc theo nhóm, cho AI gọi bằng giọng nói tiếng Việt và thao tác hệ thống ngay trong cuộc gọi, rồi ghi kết quả về hồ sơ. Con người duyệt và nhận ca nhạy cảm trên **Merchant Care Hub**. Bản hiện tại là MVP của MoMo Tech Day 2026 (đề tài trợ Merchant SME 2027), chạy với mô hình thật trên dữ liệu giả lập.

## Start here

| Tôi muốn... | Đọc |
|-------------|-----|
| **Hiểu bài toán và phạm vi** | [`docs/brief.md`](docs/brief.md) → [`docs/PRD.md`](docs/PRD.md) |
| **Hiểu hệ thống** | [`ARCHITECTURE.md`](ARCHITECTURE.md) → [`docs/user-flow.md`](docs/user-flow.md) |
| **Chạy tại máy hoặc deploy** | [`docs/runbook.md`](docs/runbook.md) |
| **Gọi API hoặc tích hợp** | [`INTEGRATION.md`](INTEGRATION.md) → `shared/src/api.ts` |
| **Sửa luật phân nhóm, luật chăm sóc, luật chuyển người** | [`RULE_ENGINE.md`](RULE_ENGINE.md) → `shared/src/` → bộ chấm thử `services/ai/eval/` |
| **Sửa hành vi cuộc gọi AI** | [`ARCHITECTURE.md`](ARCHITECTURE.md#ai-làm-được-gì) → `services/ai/src/agents/` → [`docs/CONVERSATIONAL_AI_ARCHITECTURE_REVIEW.md`](docs/CONVERSATIONAL_AI_ARCHITECTURE_REVIEW.md) |
| **Biết phần còn thiếu và việc làm tiếp** | [`docs/IMPROVEMENTS.md`](docs/IMPROVEMENTS.md) |
| **Trình diễn sản phẩm** | [`docs/runbook.md`](docs/runbook.md#thứ-tự-trình-diễn) |

## Documentation

| Tài liệu | Mục đích |
|----------|----------|
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | Tổng quan hệ thống: dịch vụ, luồng dữ liệu, lựa chọn nền tảng, hướng đưa lên nền tảng nội bộ, ghi chú vận hành |
| [`INTEGRATION.md`](INTEGRATION.md) | Hợp đồng API cho bên gọi: API dữ liệu `/api/v1`, API AI `/api/ai`, sự kiện SSE của một lượt gọi, mã lỗi, enum |
| [`RULE_ENGINE.md`](RULE_ENGINE.md) | Đi sâu vào luật: mô hình phân nhóm A / B / C, kế hoạch chăm sóc, rào chắn, luật chuyển người, giá trị mặc định |
| [`docs/brief.md`](docs/brief.md) | Vấn đề, người dùng, giải pháp, giả định |
| [`docs/PRD.md`](docs/PRD.md) | Yêu cầu sản phẩm: 9 mục + Phụ lục A–G, user story kèm tiêu chí nghiệm thu |
| [`docs/user-flow.md`](docs/user-flow.md) | Luồng người dùng, nhánh lỗi, quyết định đã chốt |
| [`docs/runbook.md`](docs/runbook.md) | Chạy tại máy, biến môi trường, kiểm thử, xử lý lỗi, deploy, thứ tự trình diễn |
| [`docs/IMPROVEMENTS.md`](docs/IMPROVEMENTS.md) | Giới hạn kỹ thuật của MVP và việc nên làm để đưa vào vận hành |
| [`docs/CONVERSATIONAL_AI_ARCHITECTURE_REVIEW.md`](docs/CONVERSATIONAL_AI_ARCHITECTURE_REVIEW.md) | Rà soát kiến trúc giọng nói và lộ trình cải tiến |
| [`.env.example`](.env.example) | Tên và ý nghĩa biến môi trường |

## Usage

| Môi trường | Host | Ghi chú |
|------------|------|---------|
| Bản dùng thử (MVP) | https://merchant-care-hub.vercel.app | Hub tĩnh + một hàm serverless; dữ liệu giả lập; cần mã truy cập |
| Tại máy | `http://localhost:8080` (Docker Compose) · `http://localhost:5173` (Vite) | Xem [`docs/runbook.md`](docs/runbook.md) |
| DEV / PROD nội bộ | Chưa có | Hướng triển khai: [`ARCHITECTURE.md`](ARCHITECTURE.md#triển-khai-trên-nền-tảng-nội-bộ-momo) |

## Account

- **Mã truy cập Hub:** một mã dùng chung, gửi kèm mọi yêu cầu `/api` trong header `x-access-code`; phát riêng, không nằm trong kho mã.
- **Service account:** chưa có. Bản MVP dùng khoá API của nhà cung cấp mô hình và giọng nói qua biến môi trường; khi triển khai nội bộ sẽ dùng service account theo từng môi trường (xem [`docs/IMPROVEMENTS.md`](docs/IMPROVEMENTS.md)).

## Tài sản có sẵn

Khai báo theo Thể lệ (Điều 12 khoản 5). Mã nguồn trong kho này được viết mới cho cuộc thi; các tài nguyên có sẵn dùng làm nền tảng gồm:

| Tài sản có sẵn | Dùng cho | Ghi chú |
|----------------|----------|---------|
| Thư viện mã nguồn mở: React, Vite, React Router, TanStack Query / Table, Radix UI, react-hook-form, zustand, recharts, date-fns, lucide-react, sonner, Express, zod, libsql, xlsx, Vitest, supertest, tsx, TypeScript | Giao diện, tầng HTTP, kiểm tra dữ liệu, cơ sở dữ liệu, kiểm thử | Danh sách và phiên bản: các file `package.json` và `package-lock.json` |
| SDK và dịch vụ bên ngoài: Anthropic SDK + Claude API, Google Cloud Text-to-Speech và Speech-to-Text, Turso (libSQL), Vercel (`@vercel/functions`) | Mô hình ngôn ngữ, đọc và nghe tiếng Việt, cơ sở dữ liệu dùng chung, nơi chạy bản dùng thử | Dùng qua API bằng khoá của đội; không có mã của các dịch vụ này trong kho |
| Tài liệu kiến thức hỗ trợ loa thanh toán của MoMo (tài liệu nội bộ có sẵn) | Nguồn để sinh kho kiến thức `kb.json` cho cuộc gọi AI khi chạy nội bộ | Không nằm trong kho mã và không có trong bản dùng thử công khai (bản này chạy `KB_MODE=mock` với bộ kịch bản đội tự soạn) |
| Quy ước kiến trúc và tài liệu của các dự án nội bộ cùng miền Merchant | Tham khảo cách trình bày tài liệu và hướng triển khai nội bộ | Chỉ tham khảo quy ước; không sao chép mã |

Không dùng lại mã nguồn, mô hình đã huấn luyện hay dữ liệu của sản phẩm nào đang vận hành.

## Dữ liệu: nguồn, phạm vi và căn cứ sử dụng

Khai báo theo Thể lệ (Điều 12 khoản 4).

| Dữ liệu | Nguồn | Phạm vi sử dụng | Căn cứ |
|---------|-------|-----------------|--------|
| Hồ sơ merchant, cửa hàng, số điện thoại, 4 số cuối căn cước công dân, giao dịch, trạng thái loa và SIM, ticket (62 merchant) | **Giả lập**: đội tự soạn và sinh bằng mã (`seed/`, `services/data/seed/`) theo cấu trúc trường của dữ liệu vận hành | Dữ liệu mẫu của bản dùng thử và bài kiểm tra | Không phải dữ liệu cá nhân của người thật; không lấy từ hệ thống đang vận hành |
| Thư viện lời thoại phát lại (63 cuộc gọi), kịch bản chấm thử | **Giả lập**: sinh bằng mô hình ngôn ngữ từ dữ liệu mẫu ở trên, đội rà lại | Bảng cuộc gọi đang diễn ra, bộ chấm thử | Như trên |
| Kho kiến thức hỗ trợ loa thanh toán | **Dữ liệu doanh nghiệp**: tài liệu nội bộ của MoMo | Chỉ khi chạy nội bộ; không đưa vào kho mã, không đưa lên bản dùng thử công khai | Tài liệu nội bộ, do nhân viên MoMo dùng trong phạm vi cuộc thi nội bộ; không chia sẻ ra ngoài công ty |
| Bối cảnh và quy mô merchant trong tài liệu | Đề bài của cuộc thi | Phần bối cảnh của brief, PRD | Thông tin do ban tổ chức công bố cho các đội |
| Lời nói và câu gõ của người dùng thử, lời thoại và ticket phát sinh khi dùng thử | Người dùng thử tự nhập trên Hub | Lưu trong cơ sở dữ liệu của bản dùng thử; âm thanh và câu chữ được gửi tới Google Cloud Speech và Claude API để xử lý | Người dùng thử chủ động nhập; hướng dẫn dùng thử ghi rõ mọi dữ liệu merchant là minh họa và cung cấp sẵn số xác minh giả để thử |

Bản dùng thử **không chứa dữ liệu cá nhân của khách hàng thật**. API công khai che số điện thoại và không trả 4 số cuối căn cước công dân, kể cả với dữ liệu giả lập.

## Quick start

```bash
npm ci
export ACCESS_CODE=demo INTERNAL_TOKEN="$(openssl rand -hex 24)"
docker compose --env-file ../.env up --build      # ../.env chứa ANTHROPIC_API_KEY; mở http://localhost:8080, nhập "demo"
npm test                                          # không cần khoá API
```

Chi tiết, chạy từng dịch vụ, biến môi trường và deploy: [`docs/runbook.md`](docs/runbook.md).

## Git workflow

Kho mã MVP đang theo nhánh ngắn:

- Tạo nhánh từ `main`, mỗi nhánh một việc; không đẩy thẳng lên `main`.
- Commit theo `type: mô tả` (`feat`, `fix`, `docs`, `chore`, `test`, `refactor`).
- Trước khi mở review: `npm test`, `npm run build`; đổi prompt, công cụ hoặc luật cuộc gọi thì chạy thêm `CLAUDE_MODEL=claude-haiku-5-5 npm run eval`.
- Thay đổi luật phải cập nhật [`RULE_ENGINE.md`](RULE_ENGINE.md); thay đổi hành vi AI phải kèm kịch bản trong `services/ai/eval/`.
- Không commit `.env`, khoá bí mật, `kb.json` hay dữ liệu cá nhân thật.

Khi chuyển vào monorepo nội bộ (trunk-based, review qua Gerrit), theo quy ước chung của monorepo:

- **Một commit cho một review.** Không đẩy chồng commit; có nhiều commit thì squash trước khi đẩy.
- **Amend, không thêm commit mới** khi đang review; giữ nguyên `Change-Id`.
- **Luôn rebase `origin/master` trước khi đẩy review**; xung đột khi rebase do người đẩy tự xử lý.

```bash
git fetch origin && git rebase origin/master
git commit --amend
git push origin HEAD:refs/for/master
```

## Related Codebases

| Codebase | Mục đích |
|----------|----------|
| **pasion** (namespace trong monorepo) | Nền tảng miền Merchant (Risk và Growth): hồ sơ merchant, rule engine, mô hình điểm, nhắm mục tiêu loa. Là mẫu về kiến trúc và quy ước mà tài liệu này bám theo; nguồn hồ sơ và điểm merchant khi nối dữ liệu thật. |
| **M4B** (Merchant for Business) | Hệ thống quản lý merchant: nguồn sự kiện và hồ sơ merchant khi tích hợp. |

## Team

| Vai trò | Phụ trách |
|---------|-----------|
| Sản phẩm và nghiệp vụ | Khung giải pháp, mô hình phân nhóm, luật chăm sóc, kịch bản |
| Giao diện | Thiết kế và giao diện Merchant Care Hub |
| Dịch vụ và AI | Dịch vụ dữ liệu, dịch vụ AI, giọng nói, bộ chấm thử, deploy |

## Contact point

Liên hệ đội phát triển Merchant Care Agent (MoMo Tech Day 2026) nếu cần hỗ trợ. Mã nguồn nội bộ, chưa gắn giấy phép mã nguồn mở.
