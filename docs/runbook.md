# Argus — Runbook

> Tổng quan hệ thống: [`../ARCHITECTURE.md`](../ARCHITECTURE.md). Hợp đồng API: [`../INTEGRATION.md`](../INTEGRATION.md).

## Quick Start

Cần Git, Node.js 24 và npm. Có hai cách chạy: Docker Compose (nhanh nhất) hoặc từng dịch vụ với Vite (khi sửa mã). Cả hai cần `ANTHROPIC_API_KEY`; bài kiểm tra tự động thì không cần.

### 1. Chuẩn bị

```bash
npm ci
cp .env.example ../.env   # điền ANTHROPIC_API_KEY và ACCESS_CODE; không commit file này
```

### 2. Chạy

Cần Node.js 24. Chạy `npm ci`. AI service cần `services/ai/src/kb/kb.json` do `npm run kb` sinh từ file Ground truth soundbox được chia sẻ nội bộ. File KB nằm trong gitignore. Image AI chứa KB và chỉ dùng trong môi trường nội bộ. Với preview bên ngoài, đặt `KB_MODE=mock` khi chạy AI service để dùng bộ kịch bản giả lập. Chế độ này dùng được khi máy không có `kb.json`. Giữ `kb.json` nội bộ ngoài gói deploy. Build image preview không chứa KB bằng `docker build --build-arg KB_MODE=mock …` (hoặc `KB_MODE=mock docker compose up --build`): bước build xóa `kb.json` và không copy vào image.

Với Docker Compose v2:

```bash
export ACCESS_CODE=demo
export INTERNAL_TOKEN="$(openssl rand -hex 24)"
docker compose --env-file ../.env up --build
```

Mở `http://localhost:8080` và nhập `demo`. Compose dùng Haiku và tắt Google TTS mặc định. Chế độ CHAT dùng được khi máy thiếu micro hoặc giọng đọc tiếng Việt.

Để sửa code với Vite, nạp `ANTHROPIC_API_KEY` và export cùng `ACCESS_CODE` và `INTERNAL_TOKEN` trong các terminal. Chạy từng service:

```bash
DB_PATH=:memory: npm run dev -w @mca/data
CLAUDE_MODEL=claude-haiku-5-5 TTS_DISABLED=1 npm run dev -w @mca/ai
npm run dev -w @mca/hub
```

Mở `http://localhost:5173`. Đường dẫn API qua Vite giống qua nginx. Data-service chạy theo giờ thật: cuộc gọi tự động và theo lịch chỉ chạy trong 08:00–21:00 giờ Việt Nam; gọi trực tiếp từ portal luôn chạy, kể cả ngoài khung giờ. Đặt `CALL_WINDOW=off` cho data-service để bỏ khung giờ của cuộc gọi tự động và theo lịch khi cần thử ngoài giờ. Bộ chấm thử và bài kiểm tra cố định đồng hồ ở 12:00 để luôn dùng cùng một bộ ca kiểm thử.

### 3. Dùng thử trong 5 phút

Mở Hub, nhập mã truy cập, bấm **Đăng nhập Admin**, rồi đi theo [Thứ tự trình diễn](#thứ-tự-trình-diễn).

## Biến môi trường

[`.env.example`](../.env.example) liệt kê các biến theo dạng **`TÊN_BIẾN=` không có giá trị** kèm ý nghĩa. Một vài biến có trong mã nhưng không có trong file mẫu, ví dụ `JUDGE_MODEL` và `CARE_TICK`. Bảng dưới gom theo nhóm; giá trị mặc định và ghi chú chi tiết từng biến nằm ở bảng trong mục [Deploy lên Vercel](#deploy-lên-vercel).

| Nhóm | Biến | Ghi chú |
| --- | --- | --- |
| Bắt buộc | `ANTHROPIC_API_KEY`, `ACCESS_CODE` | Khoá mô hình; mã truy cập mọi người dùng Hub nhập, gửi kèm mọi yêu cầu `/api` trong header `x-access-code` |
| Bảo mật | `ADMIN_CODE`, `MERCHANT_VIEW_CODE`, `INTERNAL_TOKEN`, `TRUST_PROXY_HOPS` | Mã quản trị cho đặt lại dữ liệu (không đặt = tắt); mã sáu chữ số mở màn điện thoại của merchant `/phone` (không đặt = tắt màn này); token giữa hai dịch vụ; số lớp proxy tin cậy |
| Hạn mức | `DAILY_CAP`, `SCHEDULE_DAILY_CAP`, `TTS_DAILY_CHARS`, `STT_DAILY_SECONDS`, `PER_MINUTE`, `COST_PER_MINUTE` | Trần ngày cho mô hình, đọc, nghe; giới hạn tần suất theo địa chỉ |
| Mô hình và giọng | `CLAUDE_MODEL`, `AUTO_MODEL`, `SIM_MODEL`, `JUDGE_MODEL`, `GOOGLE_API_KEY`, `TTS_VOICE`, `TTS_DISABLED`, `FAST_OPENING`, `KB_MODE` | Mô hình cho cuộc gọi người bấm, cuộc gọi tự động, merchant mô phỏng, chấm độc lập; giọng nói; `KB_MODE=mock` dùng bộ kịch bản giả lập |
| Cơ sở dữ liệu | `DB_PATH`, `DB_DRIVER`, `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` | SQLite theo file, hoặc `DB_DRIVER=libsql` để dùng Turso chung |
| Luật gọi và cuộc gọi nền | `CALL_WINDOW`, `SIM_TRAFFIC`, `SIM_MAX_ACTIVE`, `SCHEDULE_MAX_ACTIVE`, `SIM_INTERVAL_SEC`, `SIM_PACE`, `REPLAY_ACTIVE` | `CALL_WINDOW=off` bỏ khung giờ cho cuộc gọi tự động khi thử ngoài giờ; `SCHEDULE_MAX_ACTIVE` giới hạn số cuộc gọi mô phỏng mở cùng lúc |
| Chạy tách dịch vụ | `DATA_URL`, `AI_URL`, `PORT` | Địa chỉ hai dịch vụ nhìn thấy nhau |
| Build Hub | `VITE_ADMIN_RESET` | `1` hiện nút Đặt lại dữ liệu cho Admin |

Không đưa khoá bí mật vào giao diện: Hub chỉ biết mã truy cập người dùng nhập.

## Thử nhanh API

Sau khi chạy tại máy (Docker Compose, cổng 8080), mọi yêu cầu `/api` cần header `x-access-code`:

```bash
BASE=http://localhost:8080; CODE=demo
curl -s -H "x-access-code: $CODE" "$BASE/api/v1/merchants?group=C"            # merchant có nhãn Cần làm giúp (group lọc theo khả năng tự xử lý, không theo mức khẩn)
curl -s -H "x-access-code: $CODE" "$BASE/api/v1/merchants/lookup?q=802"       # tìm theo ba số cuối điện thoại
curl -s -H "x-access-code: $CODE" "$BASE/api/v1/merchants/M-H00001"           # một hồ sơ: khả năng tự xử lý, lý do, độ tin cậy, điểm khẩn
curl -s -H "x-access-code: $CODE" "$BASE/api/v1/handoffs?status=open"         # ca đang chờ người nhận
curl -s -o /dev/null -w "%{http_code}\n" "$BASE/api/v1/merchants"            # thiếu mã → 401
curl -s -o /dev/null -w "%{http_code}\n" "$BASE/internal/v1/agent-context/M-H00001"  # API nội bộ → 404
```

Kỳ vọng: số điện thoại trong phản hồi ở dạng che, không có 4 số cuối căn cước công dân. Đường dẫn chính: `/api/v1` (dịch vụ dữ liệu: `merchants`, `master-data`, `views/*`, `calls`, `handoffs`, `incidents`, `schedules`, `notifications`, `dnc`, `settings`) và `/api/ai` (dịch vụ AI: `calls/turn`, `calls/:id/end`, `tts`, `stt`, `incidents/draft`; `orchestrate` là route nội bộ).

## Dữ liệu mẫu

- Seed 67 merchant: 29 từ bộ dữ liệu Hub mẫu, 5 hero `M-H00001`–`M-H00005`, 30 merchant theo bộ dữ liệu v13 và 3 merchant cho câu chuyện ngưỡng duyệt khả năng tự xử lý (`services/data/seed/calibration.ts`). Hero `M-H00005` là merchant của màn điện thoại `/phone`; seed để merchant này ở trạng thái bình thường (nhóm C theo mức khẩn, lần chăm sóc gần nhất là hỏi thăm định kỳ), chỉ khi có sự cố đang mở thì mới lên nhóm A. Tên, điện thoại, CCCD và giao dịch dùng dữ liệu giả lập. Seed 40 merchant dùng ở các hàng eval luật. Eval cuộc gọi sử dụng các hero từ data-service.
- Dữ liệu dùng chung giữa các phiên. Nút **Đặt lại dữ liệu** (vai trò Admin) đưa merchant, incident, cuộc gọi và hàng chờ về seed, giữ cấu hình. Nút chỉ hiện khi Hub được build với `VITE_ADMIN_RESET` và server có `ADMIN_CODE`; **Production không bật**, nên chỉ dùng khi chạy local, lúc không còn cuộc gọi nào đang chạy.
- Thẻ churn so với holdout trên Dashboard là kịch bản dựng sẵn và có nhãn **minh họa**. Số merchant đã nghe loa và đã mở tin trong ứng dụng của mỗi incident đọc từ nhật ký chăm sóc. Phủ chăm sóc, nhóm và hàng chờ đọc từ DB. Audio được phát trong phiên, transcript và kết quả được lưu.
- Hub chưa đăng nhập theo từng người: mọi người dùng chung một mã truy cập (bảo vệ toàn bộ API công khai); trang đăng nhập hiện chỉ mở vai trò Admin, còn quyền của Ops, CS, Sale/FO đã có trong mã nhưng chưa mở (máy chủ chưa kiểm quyền theo vai trò). Khi chạy dữ liệu thật sẽ đăng nhập SSO, phân quyền theo vai trò và dùng IAM giữa các service.

## Kiểm thử

```bash
npm test
npm run build
CLAUDE_MODEL=claude-haiku-5-5 npm run eval
CLAUDE_MODEL=claude-opus-5-5 npm run eval
```

Eval gọi Claude API thật trên dữ liệu demo. Dùng Haiku khi lặp, Opus cho lượt nghiệm thu.

Chạy riêng một nhóm kịch bản bằng `EVAL_ONLY` (`abc`, `greet`, `flow`, `qc`, `f6`). Bảng các nhóm kịch bản và ngưỡng: [PRD, Phụ lục D.3](PRD.md#d3-bộ-chấm-thử).

### Xử lý lỗi thường gặp

| Hiện tượng | Cách kiểm tra / xử lý |
| --- | --- |
| Hub báo sai mã, API trả 401 `access_code` | `ACCESS_CODE` của dịch vụ khác mã đang nhập; export cùng một giá trị cho cả data và AI rồi khởi động lại. |
| 429 `rate_limit` | Quá số yêu cầu ghi mỗi phút từ một địa chỉ (`PER_MINUTE`, `COST_PER_MINUTE`); chờ một phút. |
| 429 `daily_cap`, lịch gọi giữ trạng thái chờ | Hết trần ngày (`DAILY_CAP` hoặc `SCHEDULE_DAILY_CAP`); tăng trần hoặc chờ sang ngày theo giờ Việt Nam. |
| AI im lặng hoặc đọc bằng giọng khác | Thiếu `GOOGLE_API_KEY`, còn `TTS_DISABLED=1`, hoặc hết `TTS_DAILY_CHARS`: Hub đọc bằng giọng trình duyệt. |
| Không nhận giọng nói, Hub nhắc gõ chữ | `stt_budget` (hết `STT_DAILY_SECONDS`); chờ sang ngày hoặc tăng trần. |
| AI lặp lại "Dạ em chưa nghe rõ…" | Lượt nhận dạng không ra chữ: thiếu `GOOGLE_API_KEY` (503 `stt_unavailable`), yêu cầu quá 15 giây, hoặc micro không thu được tiếng. Kiểm quyền micro, dùng Chrome. Ba lần liên tiếp thì AI kết thúc cuộc gọi. |
| AI nghe lại tiếng của chính nó, tự ngắt lời | Đeo tai nghe, hoặc tắt **Cho phép ngắt lời bằng giọng**. |
| Bấm gọi báo merchant đang bận (409 `merchant_busy`) | Merchant đang có cuộc gọi khác (kể cả cuộc gọi nền); chờ cuộc đó kết thúc hoặc chọn merchant khác. |
| "Hệ thống vừa đồng bộ lại nên cuộc gọi này không còn…" | Máy chủ không tìm thấy cuộc gọi: thường do chạy không có Turso và lượt rơi vào phiên máy chủ khác; bấm **Cuộc gọi mới**. |
| Cuộc gọi theo lịch không chạy | Ngoài khung 08:00–21:00 giờ Việt Nam; đặt `CALL_WINDOW=off` khi thử ngoài giờ. Khi chạy tại máy, lịch chỉ được kiểm khi có Hub đang mở; trên Vercel, lịch `care-tick` của máy chủ kiểm thêm mỗi phút. |
| Dịch vụ AI không khởi động vì thiếu `kb.json` | Chạy `KB_MODE=mock`, hoặc sinh kho kiến thức bằng `npm run kb` từ file nội bộ. |
| Hàm trên Vercel báo lỗi khi khởi động | `DB_DRIVER=libsql` nhưng thiếu `TURSO_DATABASE_URL`. |
| `/healthz` trên Vercel trả trang Hub | Bản Vercel không có `/healthz`; kiểm tra bằng `/api/v1/...` kèm mã truy cập. |
| Hai người thấy dữ liệu khác nhau | Đang chạy không có Turso: mỗi phiên máy chủ một SQLite riêng. |

## Deploy Cloud Run

Build và đẩy từng target vào Artifact Registry nội bộ. Chuẩn bị `AR` dưới dạng `REGION-docker.pkg.dev/PROJECT/REPO`, `REGION` và phiên bản `TAG`. Khai báo các secret `mca-access-code`, `mca-internal-token`, `anthropic-api-key` trong Secret Manager, rồi cấp quyền truy cập từng secret cho service account cần dùng.

```bash
for target in data ai hub; do
  docker build --target "$target" -t "$AR/mca-$target:$TAG" .
  docker push "$AR/mca-$target:$TAG"
done

gcloud run deploy mca-data --image "$AR/mca-data:$TAG" --region "$REGION" \
  --port 8081 --allow-unauthenticated --max-instances 1 --min-instances 1 \
  --set-env-vars DB_PATH=/tmp/mca-p3.db \
  --set-secrets ACCESS_CODE=mca-access-code:latest,INTERNAL_TOKEN=mca-internal-token:latest
DATA_URL="$(gcloud run services describe mca-data --region "$REGION" --format='value(status.url)')"

gcloud run deploy mca-ai --image "$AR/mca-ai:$TAG" --region "$REGION" \
  --port 8082 --allow-unauthenticated --max-instances 1 --min-instances 1 --timeout 300 \
  --set-env-vars "DATA_URL=$DATA_URL,DAILY_CAP=1500,PER_MINUTE=120" \
  --set-secrets ACCESS_CODE=mca-access-code:latest,INTERNAL_TOKEN=mca-internal-token:latest,ANTHROPIC_API_KEY=anthropic-api-key:latest
AI_URL="$(gcloud run services describe mca-ai --region "$REGION" --format='value(status.url)')"

gcloud run deploy mca-hub --image "$AR/mca-hub:$TAG" --region "$REGION" \
  --port 8080 --allow-unauthenticated --timeout 300 \
  --set-env-vars "DATA_URL=$DATA_URL,AI_URL=$AI_URL"
```

- SQLite trên `/tmp` giữ trạng thái đến khi instance khởi động lại. Giữ data và AI mỗi service một instance trong lúc dùng thử để SQLite, khóa lượt gọi và hạn mức có hiệu lực xuyên suốt.
- nginx chuyển tiếp `X-Forwarded-For` của load balancer. Kiểm tra IP ứng dụng nhìn thấy qua gateway và khi gọi thẳng service với cấu hình proxy thực tế. Data/AI hỗ trợ `TRUST_PROXY_HOPS=2` cho tuyến có hai hop đáng tin cậy. Mặc định là một hop.
- Google TTS và STT chỉ dùng `GOOGLE_API_KEY` (khóa giới hạn cho Cloud Text-to-Speech API và Cloud Speech-to-Text API, cả hai API phải được bật trong project của khóa; nạp từ Secret Manager vào mca-ai). Không có khóa thì `/tts` trả 204 và Hub đọc bằng giọng trình duyệt, `/stt` trả 503 nên AI hỏi lại "em chưa nghe rõ", khi đó hãy dùng chế độ CHAT để gõ câu trả lời; service không dùng credentials của service account hay gcloud. Kiểm tra `POST /api/ai/tts` trả `200 audio/mpeg`, rồi thử **Lắng nghe** một cuộc gọi trên laptop trình diễn.

## Deploy lên Vercel

Bản dùng thử chạy toàn bộ trên một project Vercel: Hub là trang tĩnh (`hub/dist`), còn data-service và ai-service chạy chung **một** Node.js function (`api/index.ts`, Node 24). `vercel.json` chuyển `/api/*` và `/internal/*` vào function đó và trả `index.html` cho các đường dẫn còn lại. Trong function, data app mở cơ sở dữ liệu (Production dùng Turso dùng chung cho mọi instance với `DB_DRIVER=libsql`; không đặt thì mỗi instance tự có SQLite ở `/tmp/mca.db`), chạy migration và seed khi DB trống, rồi nghe trên một cổng localhost ngẫu nhiên để ai app gọi `/internal/v1` ngay trong instance. `/internal/*` trả 404 từ bên ngoài. Bản Vercel không có `/healthz`: đường dẫn này rơi vào `index.html` nên trả trang Hub (mã 200), đừng dùng làm kiểm tra sức khỏe; kiểm tra bằng `/api/v1/...` kèm mã truy cập. (`/healthz` chỉ có khi chạy `services/data` hoặc `services/ai` riêng.) Bản này chạy `KB_MODE=mock`: `.vercelignore` loại `kb.json` khỏi gói upload và function không tham chiếu tới nó.

Biến môi trường (Production và Preview):

| Biến | Bắt buộc | Giá trị |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | có | Khóa Claude API |
| `ACCESS_CODE` | có | Mã truy cập phát cho người dùng thử, mọi request `/api` đều cần |
| `MERCHANT_VIEW_CODE` | không | Mã sáu chữ số mở màn điện thoại của merchant `/phone`. Không đặt hoặc không đủ sáu chữ số thì màn này tắt |
| `KB_MODE` | có | `mock` |
| `CLAUDE_MODEL` | không | Mặc định của ai-service. Đặt `claude-haiku-5-5` nếu muốn rẻ và nhanh |
| `DB_DRIVER` | Production | `libsql` để dùng một cơ sở Turso chung cho mọi instance. Thiếu `TURSO_DATABASE_URL` thì function báo lỗi khi khởi động |
| `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` | Production | Địa chỉ và token của cơ sở Turso |
| `ADMIN_CODE` | không | Mã quản trị cho Reset. Không đặt thì Reset bị tắt ở server (**Production không đặt**) |
| `VITE_ADMIN_RESET` | không | Đặt `1` lúc build để Hub hiện nút **Đặt lại dữ liệu** (vai trò Admin). Nút hỏi `ADMIN_CODE`. Production không đặt |
| `INTERNAL_TOKEN` | không | Token cho `/internal/v1` trong instance. Không đặt thì mỗi instance tự sinh |
| `DAILY_CAP` | không | Mặc định 1000 lượt gọi Claude/ngày theo giờ Việt Nam, dùng chung mọi instance (lưu trong cơ sở dữ liệu), cho cuộc gọi trực tiếp và các nút AI. Lịch tự động không tính vào đây |
| `SCHEDULE_DAILY_CAP` | không | Mặc định 300 lượt gọi Claude/ngày, dùng chung mọi instance, riêng cho cuộc gọi theo lịch và luồng cuộc gọi nền (mỗi cuộc khoảng 15–40 lượt, tính cả lượt agent và lượt merchant; 300 lượt ≈ 10 cuộc). Hết hạn mức thì lịch giữ `pending` kèm lý do “Hết hạn mức gọi tự động hôm nay” và không phát sinh cuộc gọi nền mới |
| `SIM_TRAFFIC` | không | `off` tắt luồng cuộc gọi nền trên tab **Đang diễn ra**. Mặc định bật |
| `CARE_TICK` | không | `off` tắt lịch `care-tick` phía máy chủ (cần deploy lại); tắt ngay không cần deploy thì chạy `vercel schedules disable care-tick` (production). Mặc định bật |
| `SIM_MAX_ACTIVE` | không | Mặc định 1: chỉ phát sinh cuộc gọi nền khi số cuộc gọi đang mở (kể cả cuộc gọi trực tiếp do người bấm) ít hơn mức này |
| `SCHEDULE_MAX_ACTIVE` | không | Mặc định 3: số cuộc gọi mô phỏng (theo lịch hoặc cuộc gọi nền, cả gọi đến lẫn gọi ra) được mở cùng lúc. Giới hạn được kiểm trong cùng giao dịch nhận lịch; merchant của màn `/phone` không bị tính và không phải chờ |
| `SIM_INTERVAL_SEC` | không | Mặc định 120 giây, tính từ lúc cuộc gọi nền trước kết thúc. Cuộc gọi nền và cuộc gọi theo lịch chạy theo tốc độ nói (merchant trả lời sau thời gian đọc các câu của AI), khoảng 1,5–2 phút mỗi cuộc |
| `AUTO_MODEL` | không | Model của AI trong cuộc gọi tự động (cuộc gọi theo lịch + cuộc gọi nền), mặc định `claude-haiku-5-5`. Cuộc gọi do người bấm gọi dùng `CLAUDE_MODEL` |
| `SIM_MODEL` | không | Model đóng vai merchant, mặc định `claude-haiku-5-5` |
| `REPLAY_ACTIVE` | không | Mặc định 8: số cuộc gọi phát lại cùng lúc trên tab **Đang diễn ra** (thư viện transcript có sẵn, không gọi LLM). `0` tắt |
| `CALL_WINDOW` | không | `off` bỏ khung giờ gọi cho cuộc gọi tự động và theo lịch để thử được bất kỳ lúc nào (gọi trực tiếp không bị khung giờ chặn). Không đặt thì luật khung giờ giữ nguyên |
| `PER_MINUTE` | không | Mặc định 60 request ghi/phút **mỗi IP** (GET không tính) |
| `GOOGLE_API_KEY` | có (Production) | Khóa server chỉ có quyền Cloud Text-to-Speech API và Cloud Speech-to-Text API (bật cả hai API trong project của khóa). Thiếu khóa thì Hub đọc bằng giọng trình duyệt và không nhận giọng nói |
| `TTS_VOICE` | không | Mặc định `vi-VN-Chirp3-HD-Aoede`, thử lại với `vi-VN-Wavenet-A` nếu Google từ chối cấu hình giọng |
| `TTS_DAILY_CHARS` | không | Mặc định 200000 ký tự/ngày, dùng chung mọi instance. Vượt thì `/tts` trả 204 và Hub đọc bằng giọng trình duyệt |
| `TTS_DISABLED` | không | **Không đặt ở Production.** `1` tắt Google TTS |
| `FAST_OPENING` | không | Mặc định bật: vừa nhấc máy hệ thống nói ngay "Dạ em là Mai, trợ lý tổng đài tự động của MoMo," (âm thanh tổng hợp sẵn khi instance khởi động), câu của model nối tiếp; âm thanh TTS được cache trong bộ nhớ instance. `off`: câu công bố chờ câu đầu của mô hình và không dùng cache âm thanh |
| `STT_DAILY_SECONDS` | không | Mặc định 3600 giây audio/ngày, dùng chung mọi instance, cho Google Speech-to-Text (`/stt`). Vượt thì `/stt` trả 429 `stt_budget` và Hub nhắc nhập câu trả lời |
| `DB_PATH` | không | Mặc định `/tmp/mca.db`; bị bỏ qua khi `DB_DRIVER=libsql` có URL |

Lệnh cho chủ project (chạy ở thư mục gốc repo, đã `vercel login`):

```bash
vercel link
for k in ANTHROPIC_API_KEY ACCESS_CODE ADMIN_CODE GOOGLE_API_KEY; do vercel env add "$k" production; vercel env add "$k" preview; done
printf mock | vercel env add KB_MODE production; printf mock | vercel env add KB_MODE preview
printf 1 | vercel env add VITE_ADMIN_RESET production   # chỉ khi muốn hiện nút Đặt lại dữ liệu (Production hiện không bật)
vercel deploy  # preview: thử voice, lịch gọi và nhật ký
vercel deploy --prod  # khi preview ổn
```

- **Voice ở Production**: Production phải có `GOOGLE_API_KEY` và không có `TTS_DISABLED` (xóa biến cũ bằng `vercel env rm TTS_DISABLED production`). Thiếu khóa thì AI im lặng trên máy không có giọng đọc tiếng Việt.

- **Deployment Protection**: URL preview mặc định yêu cầu đăng nhập Vercel. Người dùng thử dùng URL production, hoặc tắt Vercel Authentication cho preview trong Settings → Deployment Protection. Mã `ACCESS_CODE` vẫn chặn mọi request `/api`.
- **Giới hạn đã biết**: dữ liệu merchant, incident, DNC, ticket nằm trong Turso nên mọi instance thấy như nhau. Trạng thái cuộc gọi và hạn mức ngày (`DAILY_CAP`, `SCHEDULE_DAILY_CAP`, TTS, STT) cũng nằm trong cơ sở dữ liệu; khóa lượt gọi và giới hạn tần suất theo phút vẫn nằm trong từng instance. Khi Turso đóng luồng kết nối đang rảnh, data-service mở kết nối mới và gửi lại câu lệnh một lần nếu máy chủ chưa chạy câu đó hoặc đó là câu đọc; trong một giao dịch, cả giao dịch được chạy lại một lần nếu luồng mất trước khi lệnh COMMIT tới máy chủ. Nếu chạy không có Turso (`DB_DRIVER` không đặt) thì dữ liệu nằm trong SQLite của từng instance, khởi động lại từ seed và hai người dùng có thể thấy dữ liệu khác nhau. Nếu máy chủ không tìm thấy cuộc gọi (chạy không có Turso và lượt rơi vào instance khác), Hub báo "Hệ thống vừa đồng bộ lại nên cuộc gọi này không còn…" và người dùng bấm "Cuộc gọi mới" để gọi lại. Mỗi request tối đa 300 giây (`maxDuration`).
- AI dùng bộ kịch bản giả lập (`KB_MODE=mock`), không phải KB nội bộ. Câu trả lời ít bám tài liệu hơn bản nội bộ.
- Lịch dùng giờ Việt Nam và chỉ chạy trong khung giờ cho phép (trừ khi `CALL_WINDOW=off`); riêng lịch có mức khẩn của merchant màn `/phone` vẫn chạy ngoài khung giờ. Hub đang mở kiểm lịch mỗi 15 giây, và lịch `care-tick` của Vercel kiểm mỗi phút cho các việc đến hạn (không phát sinh cuộc gọi nền). Mỗi lần hẹn tối đa 20 merchant. Từng cuộc gọi theo lịch chạy mô phỏng với hạn mức riêng `SCHEDULE_DAILY_CAP`, kết quả và transcript xuất hiện trong **Nhật ký cuộc gọi**. Mỗi lúc chỉ có tối đa `SCHEDULE_MAX_ACTIVE` (mặc định 3) cuộc gọi mô phỏng đang mở; lịch đến hạn khi đã đủ số này thì chờ lượt kiểm sau, riêng lịch của merchant màn `/phone` vẫn chạy ngay.
- Luồng cuộc gọi nền (tab **Đang diễn ra**) cũng chạy theo nhịp 15 giây đó khi không có lịch đến hạn. Server tự phát sinh cuộc gọi, lần lượt gọi đến rồi gọi ra, chọn merchant ít được gọi gần đây nhất, không gọi các merchant dành cho trình diễn (5 hero, 3 merchant của câu chuyện SIM và 3 merchant của câu chuyện ngưỡng duyệt); thông báo trong ứng dụng và hỏi lại "làm xong chưa" vẫn tới họ như mọi merchant. Gọi ra phải có kế hoạch AI gọi và qua đủ rào chắn; gọi đến thì merchant mô phỏng (LLM, `SIM_MODEL`) nêu vấn đề đúng với dữ liệu của chính họ (sự cố, loa offline, SIM sắp hết hạn, khoản tiền vừa nhận, hoặc hỏi hộ kinh doanh). Agent trả lời theo đường gọi thường (tool, xác thực, chuyển người, Enrich), nên dữ liệu merchant thường thay đổi theo cuộc gọi; trên bản local, Đặt lại dữ liệu đưa về seed. Cuộc gọi nằm trong instance đang chạy nó: người nghe ở instance khác thấy “Đang đồng bộ cuộc gọi…”.
- Tab **Đang diễn ra** chia hai cột **Cuộc gọi đến** | **Cuộc gọi ra**, mỗi cột có bộ đếm. Ngoài cuộc gọi thật (trực tiếp, theo lịch, cuộc gọi nền), bảng phát lại khoảng `REPLAY_ACTIVE` cuộc gọi từ thư viện `services/data/seed/transcripts.json` (63 cuộc, khoảng 40% gọi đến, viết một lần bằng `services/data/seed/gen-transcripts.ts` với Haiku theo dữ liệu từng merchant). Lịch phát lại là hàm thuần của giờ hệ thống nên mọi instance hiện cùng một bảng, không có tiến trình nền. Không phát lại các merchant dành cho trình diễn nói trên; mỗi merchant chỉ một cuộc một lúc; merchant đang có cuộc gọi thật thì chỉ hiện cuộc thật; gọi ra phát lại bỏ merchant DNC, holdout, nghi gian lận và theo khung giờ gọi. **Lắng nghe** dùng chung cách nghe. Khi cuộc gọi phát lại kết thúc, nó vào **Nhật ký cuộc gọi** một lần (chỉ dòng cuộc gọi, lời thoại và tóm tắt, không đổi dữ liệu merchant), chỉ từ lúc seed và giữ tối đa 1 ngày.

## Thứ tự trình diễn

1. Mở **Thống kê**. Kiểm tra tổng 67 merchant và thẻ churn minh họa.
2. Mở **Cơm Tấm Cô Ba** trong Merchant 360. Xem khả năng tự xử lý (Cần hướng dẫn), điểm khẩn, tình trạng loa và lý do AI gọi. Thử sửa nhãn khả năng tự xử lý, xem nhật ký rồi đưa về theo luật.
3. Mở **AI Call Center → Đang diễn ra**. Đợi thẻ cuộc gọi xuất hiện (tối đa khoảng 15 giây sau khi mở Hub), bấm **Lắng nghe**: nghe giọng AI, lời merchant hiện dạng chữ sau dấu đang gõ; có thể tắt tiếng hoặc **Dừng nghe**, kết quả Enrich hiện khi cuộc gọi kết thúc. Sau đó mở **Lịch gọi** trong giờ làm việc. Xem lịch mẫu chuyển trạng thái và mở transcript cuộc gọi mô phỏng từ nhật ký.
4. Trong **Gọi trực tiếp**, chọn **VOICE**, tìm hero 2 theo 3 số cuối `802` và bấm **Bắt đầu cuộc gọi**. Cấp quyền micro và nói khi thấy **Đang nghe** (Hub ghi âm và nhận dạng bằng Google Speech-to-Text ở server; trình duyệt không ghi được Opus, như Safari bản cũ, thì dùng nhận dạng của trình duyệt). Ngừng nói khoảng 0,8 giây thì Hub hiện **Đang nhận dạng…** rồi gửi câu. Muốn ngắt lời thì cứ nói chen khi AI đang nói (**Cho phép ngắt lời bằng giọng**, bật sẵn; nên đeo tai nghe), hoặc bấm **Ngắt lời**. Hỏi khoản 200.000 đồng, đọc 4 số cuối căn cước công dân khi được yêu cầu (hero 2 Tạp Hóa Minh Anh: `1074`; hero 1 Cơm Tấm Cô Ba: `1037`; hero 3 Trà Sữa Mây: `1111`; merchant tạo qua form: 4 số đã nhập ở ô **4 số cuối căn cước công dân**). Hỏi khoản 2 triệu để chuyển CS thanh toán và nhận ca. Trước khi kết thúc, AI nói đội nào sẽ liên hệ rồi hỏi một lần "còn cần em hỗ trợ gì thêm không ạ?"; trả lời "không" thì AI chào và kết thúc.
5. Tạo incident cho hero 1. Chọn PIC khác người tạo, duyệt nội dung; xem **Nhật ký sự cố** có dòng "Gửi theo kế hoạch đã duyệt" và mở **Lịch gọi** (merchant trình diễn không bao giờ nằm trong danh sách gọi tự động) rồi đánh dấu đã xử lý.

