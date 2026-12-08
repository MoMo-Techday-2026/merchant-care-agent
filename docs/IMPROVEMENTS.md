# Argus — Improvements & Tech Debt

> Ghi những việc **nên làm** để đưa MVP vào vận hành, không phải danh sách lỗi. Ánh xạ từng phần sang nền tảng nội bộ: [`../ARCHITECTURE.md`](../ARCHITECTURE.md#triển-khai-trên-nền-tảng-nội-bộ-momo).

Đây là bản MVP: mục tiêu là chạy trọn một vòng chăm sóc với mô hình thật trên dữ liệu giả lập, chưa phải hệ thống sẵn sàng vận hành. Mỗi mảng dưới đây ghi **hiện trạng trong mã**, **giới hạn** và **hướng kỹ thuật**. Giới hạn về sản phẩm: [PRD, mục 6.2 và mục 9](PRD.md#62-hệ-thống-không-làm-được-nói-thẳng-với-người-dùng).

## 1. Serving và hạ tầng

| | |
| --- | --- |
| **Hiện trạng** | Một hàm Node serverless (`api/index.ts`, `maxDuration` 300 giây) chứa cả data app và AI app; AI gọi data qua `localhost` cổng ngẫu nhiên trên `/internal/v1` kèm `x-internal-token`. Hub là trang tĩnh. Mỗi lượt hội thoại là một request HTTP trả về SSE (`text/event-stream`). Trạng thái cuộc gọi (`llmMessages`, cờ xác minh, bộ đếm) lưu ở `calls.agent_state` kèm số thứ tự lượt `seq` (optimistic concurrency, lệch thì 409 `stale_seq`), nên phiên nào cũng đọc tiếp được. Hạn mức ngày lưu ở bảng `spend`, dùng chung mọi phiên. |
| **Giới hạn** | Khoá lượt gọi là một `Set` trong tiến trình (`services/ai/src/callService.ts`, trả 409 `call_busy`) và cửa sổ giới hạn tần suất theo IP là `Map` trong bộ nhớ (`services/http/src/guard.ts`): cả hai chỉ đúng trong một phiên. Lượt đang truyền dở mà phiên chết thì không chạy tiếp; Hub đồng bộ lại theo `seq`. Không có worker hay cron: lịch gọi và cuộc gọi nền chỉ chạy khi có Hub đang mở, Hub gọi `POST /api/ai/schedules/run-due` mỗi 15 giây. Khi đã có `SCHEDULE_MAX_ACTIVE` (mặc định 3) cuộc gọi đang mở, không tính merchant của trang `/phone`, lịch đến hạn chờ lượt sau và không phát sinh cuộc gọi nền; điều kiện này được kiểm trong cùng giao dịch nhận lịch nên không vượt mức, còn lịch của merchant trang `/phone` vẫn chạy. Việc sau phản hồi (chấm độc lập) dựa vào `waitUntil`. Trình điều khiển libSQL dùng ở chế độ đồng bộ: mỗi câu lệnh là một vòng mạng chặn luồng. Bộ nhớ đệm âm thanh là `Map` theo từng phiên ấm. Bản serverless không có `/healthz`. Chưa thử tải, chưa có CI, chưa có tracing. |
| **Hướng kỹ thuật** | Tách hai đơn vị triển khai: dịch vụ AI chạy container giữ kết nối dài (cần cho streaming hai chiều), dịch vụ dữ liệu là API không trạng thái. Thay khoá trong tiến trình bằng khoá phân tán (lease theo hàng trong cơ sở dữ liệu hoặc Redis) và giới hạn tần suất dùng kho chung. Hàng đợi + worker cho lịch gọi, gọi nhắc, cập nhật hồ sơ, chấm độc lập, có thử lại và khoá chống chạy lặp. Trình điều khiển cơ sở dữ liệu bất đồng bộ có pool kết nối. Probe sức khoẻ và sẵn sàng, môi trường staging, CI chạy `npm test` và bộ chấm thử làm cổng chặn. Tracing theo chặng (OpenTelemetry), thử tải để có số cuộc gọi đồng thời và đặt SLO. |

## 2. Dữ liệu và cơ sở dữ liệu

| | |
| --- | --- |
| **Hiện trạng** | SQLite qua `node:sqlite` khi chạy tại máy, Turso (libSQL) khi deploy; 22 file migration SQL, 31 bảng; dữ liệu mẫu nạp từ JSON khi cơ sở dữ liệu trống. Khi Turso đóng một luồng kết nối, `services/data/src/db.ts` thử lại một lần trên kết nối mới: câu lệnh lẻ chỉ được gửi lại khi máy chủ chưa chạy gì hoặc khi đó là câu đọc, còn giao dịch thì chạy lại cả hàm nếu luồng chết trước khi lệnh COMMIT tới máy chủ; COMMIT bị ngắt giữa chừng thì báo lỗi chứ không chạy hai lần. Hồ sơ 79 trường khai báo ở `shared/src/master.ts`. Dịch vụ AI chỉ đọc ghi qua một cổng (`services/ai/src/dataPort.ts`), không chạm cơ sở dữ liệu. |
| **Giới hạn** | Toàn bộ là dữ liệu giả lập. 27 tín hiệu khả năng tự xử lý đọc thẳng từ các trường nhập sẵn, chưa tính từ sự kiện; dữ liệu không có mốc thời gian sự kiện nên hệ số thời gian trong `shared/src/abc.ts` cố định bằng 1 (chưa giảm trọng số theo độ cũ). Trạng thái loa, SIM, giao dịch là hàng tĩnh, không có luồng cập nhật. Lời thoại lưu dạng văn bản thường ở `call_lines`; dữ liệu cá nhân chỉ được che ở tầng API bằng biểu thức chính quy (`services/data/src/pii.ts`), chưa mã hoá ở tầng lưu trữ. Chưa có chính sách thời gian lưu. |
| **Hướng kỹ thuật** | Viết adapter sau cổng dữ liệu hiện có để nối nguồn thật (thiết bị, SIM, giao dịch, ticket) mà không sửa agent. Luồng sự kiện cho trạng thái loa và giao dịch; pipeline theo lô trên kho dữ liệu để tính 27 tín hiệu khả năng tự xử lý kèm mốc thời gian, bật hệ số giảm theo độ cũ. Cơ sở dữ liệu vận hành có sao lưu, phân quyền theo hàng và cột, mã hoá trường nhạy cảm, nhật ký truy cập. Hợp đồng dữ liệu có phiên bản; TTL và quy trình xoá cho lời thoại, ghi âm. |

## 3. Xác thực và bảo mật

| | |
| --- | --- |
| **Hiện trạng** | Một bí mật dùng chung so khớp header `x-access-code`; token tĩnh giữa hai dịch vụ; giới hạn tần suất và trần chi tiêu theo ngày. |
| **Giới hạn** | Không có danh tính người dùng. Ma trận quyền nằm ở trình duyệt (`hub/src/lib/permissions.ts`): chỉ quyết định màn hình hiển thị, máy chủ không kiểm vai trò. Nhật ký thao tác không gắn được với một người cụ thể. |
| **Hướng kỹ thuật** | Đăng nhập một lần qua OIDC; token có claim vai trò, kiểm ở middleware của tầng HTTP; chuyển ma trận quyền về máy chủ. Định danh giữa dịch vụ bằng IAM hoặc mTLS thay token tĩnh. Khoá bí mật lấy từ kho quản lý có xoay vòng. Nhật ký thao tác theo người dùng. |

## 4. Voicebot

| | |
| --- | --- |
| **Hiện trạng** | Kiến trúc xếp tầng, theo lượt: trình duyệt ghi âm bằng `MediaRecorder` (Opus, `echoCancellation` bật) và tự phát hiện tiếng nói bằng mức RMS trên khung 50 ms (ngưỡng bằng 3 lần nền ồn, kẹp trong 0,015–0,05; hết lượt sau 800 ms im lặng; tối đa 15 giây một câu) → `POST /api/ai/stt` → Google Speech-to-Text v1 `speech:recognize` (đồng bộ, `latest_long`, `vi-VN`) → lượt hội thoại qua SSE, tách câu ngay khi mô hình đang sinh → `POST /api/ai/tts` từng câu → Google Text-to-Speech v1 (`vi-VN-Chirp3-HD-Aoede`, MP3, tốc độ đọc theo nhóm) → phát bằng thẻ audio. Câu công bố mở đầu và các câu chờ được tổng hợp sẵn. Khi merchant im lặng hoặc STT lỗi, trả rỗng hay quá 15 giây, AI nhắc hoặc hỏi lại bằng câu dựng sẵn; ba lần liên tiếp không nghe được thì AI chào và kết thúc cuộc gọi. Trên trang `/phone`, mỗi cuộc gọi dùng audio context và micro mới. |
| **Giới hạn** | Half-duplex. Nhận dạng theo cả đoạn ghi âm, không có kết quả tạm, nên không biết hết lượt theo ngữ nghĩa (chỉ có chờ thêm khi câu kết bằng từ đệm). Câu dài quá 15 giây bị cắt. Khi bị chen lời, lượt đang chạy ở máy chủ không bị huỷ, và phần lời AI chưa phát vẫn được ghi vào lịch sử hội thoại như đã nói. Ở chế độ loa ngoài, phân biệt tiếng vọng với lời merchant bằng mức âm lượng và so chữ (một từ lệnh như "thôi", "dừng" là đủ để ngắt), nhưng chưa được đo trên loa thật. Chưa có số đo độ trễ tổng hợp: chỉ trang `/phone` gửi mốc thời gian từng lượt vào nhật ký máy chủ (`POST /api/v1/phone/diag`, chỉ có mức âm, trạng thái và thời gian, không có âm thanh hay lời nói); chưa đo phản ứng khi bị ngắt. Chỉ chạy trên trình duyệt: chưa có tổng đài, chưa thử âm thanh băng hẹp 8 kHz, giọng địa phương, quán ồn. |
| **Hướng kỹ thuật** | Trước hết gắn đo 6 mốc độ trễ (p50, p90). Thêm vị trí đã phát vào hợp đồng lượt gọi để cắt ngữ cảnh đúng phần merchant đã nghe; huỷ lượt đang chạy bằng `AbortSignal` khi bị chen lời. Nhận dạng streaming qua WebSocket hoặc gRPC có kết quả tạm và gợi ý từ vựng nghiệp vụ; mô hình phát hiện hết lượt theo ngữ nghĩa; đọc streaming. Cổng SIP để nối tổng đài (codec 8 kHz, DTMF, ghi âm). Bộ thử có tiếng ồn và giọng vùng miền, đo tỷ lệ lỗi từ trên từ vựng nghiệp vụ. Chỉ cân nhắc khung full-duplex hoặc mô hình speech-to-speech sau khi có số đo và qua đủ bộ chấm an toàn. Thứ tự ưu tiên: [rà soát kiến trúc giọng nói](CONVERSATIONAL_AI_ARCHITECTURE_REVIEW.md). |

## 5. Agentic

| | |
| --- | --- |
| **Hiện trạng** | Bốn agent theo vai trò: Điều phối (merchant mới, soạn nội dung sự cố, lý do ngưỡng), Callbot (cuộc gọi), Cập nhật hồ sơ (ghi kết quả sau cuộc gọi) và Đánh giá (chấm độc lập). Mỗi cuộc gọi vẫn do một Callbot xử lý, vòng gọi công cụ tối đa 6 vòng mỗi lượt (`MAX_TOOL_ROUNDS` ở `services/ai/src/agents/call.ts`), `effort: "low"`, `max_tokens` 4000, timeout 60 giây, thử lại 1 lần. System prompt tĩnh kèm kho kiến thức được prompt caching (`cache_control: ephemeral`). Luật chuyển người chạy trước mô hình bằng biểu thức chính quy trên tiếng Việt đã bỏ dấu (`shared/src/escalation.ts`). Cập nhật hồ sơ, chấm độc lập, soạn sự cố dùng structured output kiểm bằng zod. Điều phối có công cụ nhưng tuyến chăm sóc do hàm `routeFor()` tính và dịch vụ dữ liệu thực thi. |
| **Giới hạn** | Chưa có lập kế hoạch nhiều bước, chưa có agent chuyên trách theo nhóm việc (mỗi cuộc gọi vẫn là một Callbot cho mọi vấn đề), chưa có bước tự kiểm tra kết quả. Trí nhớ giữa các cuộc gọi chỉ là các trường hồ sơ và vài lần chạm gần nhất, không có tóm tắt hội thoại dài hạn hay truy hồi. Toàn bộ `llmMessages` của cuộc gọi được gửi lại mỗi lượt, chưa nén ngữ cảnh. Luật chuyển người theo từ khoá dễ sót cách nói khác. Chuyển người là tạo ticket rồi kết thúc, không nối máy. Bảng `spend` đếm số lượt gọi, ký tự, giây; chưa tính token và chi phí theo từng cuộc gọi. |
| **Hướng kỹ thuật** | Bộ định tuyến + agent chuyên trách theo nhóm việc (nhận loa, thiết bị, thanh toán, hộ kinh doanh, giữ chân), mỗi agent một bộ công cụ và prompt riêng. Kế hoạch chăm sóc nhiều ngày chạy như workflow bền (lập kế hoạch → thực hiện → kiểm tra, có điểm lưu). Trí nhớ dài hạn theo merchant (tóm tắt + truy hồi), nén ngữ cảnh cho cuộc gọi dài. Bộ phân loại ý định bằng mô hình nhỏ đặt sau luật từ khoá, giữ luật làm sàn an toàn, đo recall. Định tuyến mô hình theo độ khó; ghi token và chi phí từng cuộc gọi. Chuyển máy trực tiếp kèm tóm tắt. Dùng merchant mô phỏng có sẵn (`sim/merchantSim.ts`) làm bộ chạy lại hàng loạt để kiểm hồi quy. |

## 6. Công cụ (tool call)

| | |
| --- | --- |
| **Hiện trạng** | 14 công cụ khai báo ở `services/ai/src/tools.ts` (`TOOL_DEFS`), chạy qua `runTool` → API nội bộ của dịch vụ dữ liệu. Điều kiện kiểm ở máy chủ, không dựa vào prompt: đã xác minh, `consentConfirmed`, cấm trừ tiền ở cuộc gọi nền, gia hạn SIM một lần mỗi cuộc gọi. |
| **Giới hạn** | Thao tác thiết bị và SIM là giả lập (gói và giá mẫu, trừ ví giả lập, âm thanh thử giả lập). Danh sách công cụ gắn cứng trong mã, thêm tình huống phải sửa agent. Chưa có khoá chống chạy lặp và bước hoàn tác cho thao tác đụng tiền; chưa có timeout, thử lại, ngắt mạch riêng cho từng công cụ. Chưa bao phủ đổi loa, bảo hành, đối soát, cập nhật thông tin cửa hàng. |
| **Hướng kỹ thuật** | Adapter tới hệ thống thật: quản lý thiết bị, nhà mạng SIM, đối soát thanh toán, hệ thống ticket. Sổ đăng ký công cụ (JSON Schema, mức rủi ro, mức xác thực cần có); mức rủi ro cao phải có người duyệt. Khoá idempotency và bước bù (saga) cho thao tác trừ tiền. Timeout, thử lại, ngắt mạch và nhật ký cho từng lần gọi công cụ. Chuẩn hoá khai báo công cụ qua MCP để đội khác thêm tình huống mà không sửa agent. Công cụ mới: map loa, bảo hành và đổi loa, gỡ và gắn lại thiết bị, đối soát, trạng thái chi trả, hộ kinh doanh và thuế. |

## 7. Kho kiến thức

| | |
| --- | --- |
| **Hiện trạng** | `searchKb` đếm số từ trùng sau khi bỏ dấu, lấy 3 mục cao nhất. Kho chia hai tầng: tầng đưa thẳng vào system prompt và tầng chỉ tra cứu; các chủ đề tín dụng bị loại. Bản công khai chạy `KB_MODE=mock`. |
| **Giới hạn** | Không có truy hồi theo ngữ nghĩa, không trích nguồn, không đo câu trả lời có bám tài liệu hay không. Kho sinh một lần từ file bằng `npm run kb`, cập nhật bằng tay, không có phiên bản. |
| **Hướng kỹ thuật** | Truy hồi lai (từ khoá + embedding) có xếp hạng lại; câu trả lời kèm mã mục nguồn; chấm độ bám tài liệu trong bộ chấm thử; pipeline dựng kho có phiên bản và kiểm tra khi tài liệu hỗ trợ thay đổi. |

## 8. Mô hình khả năng tự xử lý

| | |
| --- | --- |
| **Hiện trạng** | Hàm thuần ở `shared/src/abc.ts`: 3 luật cứng, 27 tín hiệu với trọng số đặt tay, trần bằng chứng 12, xác suất của từng nhãn (Tự làm được / Cần hướng dẫn / Cần làm giúp) suy từ điểm. Nhãn này chỉ chọn kênh chăm sóc và đặt hệ số k của điểm khẩn; nhóm A / B / C là mức khẩn, tính riêng ở `shared/src/urgency.ts`. |
| **Giới hạn** | Trọng số chưa được học từ dữ liệu; xác suất chưa được hiệu chuẩn với kết quả thật; tín hiệu tuổi tắt; chưa theo dõi độ lệch. |
| **Hướng kỹ thuật** | Học trọng số từ nhãn kết quả tự xử lý (mô hình tuyến tính hoặc cây tăng cường có ràng buộc đơn điệu để vẫn giải thích được); hiệu chuẩn xác suất; đo uplift bằng nhóm đối chứng; theo dõi drift và kiểm tra công bằng theo nhóm tuổi, vùng. |

## 9. Đánh giá và quan sát

| | |
| --- | --- |
| **Hiện trạng** | `services/ai/eval/run.ts`: mỗi hàng kịch bản chạy nhiều lần với mô hình thật, có ngưỡng riêng, thoát mã khác 0 khi dưới ngưỡng. Mỗi cuộc gọi được một mô hình khác chấm độc lập. 125 file kiểm tra Vitest (1410 bài kiểm tra) chạy với mô hình giả. |
| **Giới hạn** | Kịch bản do đội tự viết, chưa có tập vàng từ cuộc gọi thật. Bộ chấm thử chạy tay, chưa là cổng chặn. Không có số liệu vận hành, không có cảnh báo. |
| **Hướng kỹ thuật** | Tập vàng lấy mẫu từ cuộc gọi thật có người gán nhãn; đo độ đồng thuận giữa mô hình chấm và người chấm. Bộ chấm thử thành cổng chặn trong CI. Bảng theo dõi độ trễ, lỗi, chi phí mỗi ca chăm sóc; cảnh báo khi tỷ lệ chuyển người hoặc xin ngừng gọi tăng. |

## Thứ tự đề xuất

| Giai đoạn | Việc | Điều kiện đi tiếp |
| --- | --- | --- |
| 1 | Đăng nhập từng người và kiểm quyền ở máy chủ; adapter chỉ đọc tới dữ liệu thật; CI | Không còn bí mật dùng chung; bài kiểm tra chạy tự động |
| 2 | Tách hai dịch vụ, khoá phân tán, hàng đợi + worker, tracing và đo độ trễ | Lịch gọi chạy không cần Hub mở; có số p50, p90 |
| 3 | Voicebot: cắt ngữ cảnh theo phần đã phát, huỷ lượt khi bị chen lời, nhận dạng streaming | Độ trễ và tỷ lệ ngắt nhầm đạt mục tiêu trên bộ thử có tiếng ồn |
| 4 | Công cụ nối hệ thống thật, sổ đăng ký công cụ, agent chuyên trách | Thao tác đụng tiền có idempotency và hoàn tác |
| 5 | Chạy thử một khu vực có nhóm đối chứng; học lại trọng số khả năng tự xử lý | Pháp chế duyệt; số giữ chân so với nhóm đối chứng |
