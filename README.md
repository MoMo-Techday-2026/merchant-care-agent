# Merchant Care Agent — MoMo Tech Day 2026

Merchant Care Hub cho phép Ops xem hồ sơ merchant, duyệt nhóm A/B/C, gọi với Claude, nhận ca cần người xử lý và duyệt thông báo sự cố. Kết quả cuộc gọi được Enrich và lưu vào hồ sơ.

## Kiến trúc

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
| Data | 8081 | `ACCESS_CODE`, `INTERNAL_TOKEN`, `DB_PATH` (mặc định `/tmp/mca-p3.db`, chỉ cho chạy local và Cloud Run), `DB_DRIVER`, `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `ADMIN_CODE`, `CALL_WINDOW`, `SIM_TRAFFIC`, `SIM_MAX_ACTIVE`, `SIM_INTERVAL_SEC`, `REPLAY_ACTIVE` |
| AI | 8082 | `ACCESS_CODE`, `INTERNAL_TOKEN`, `DATA_URL`, `ANTHROPIC_API_KEY`, `CLAUDE_MODEL`, `AUTO_MODEL`, `SIM_MODEL`, `SCHEDULE_DAILY_CAP`, `GOOGLE_API_KEY`, `TTS_VOICE`, `TTS_DAILY_CHARS`, `TTS_DISABLED`, `STT_DAILY_SECONDS` |

## Dữ liệu mẫu

- Seed 62 merchant: 29 từ Hub của Lộc, 3 hero `M-H00001`–`M-H00003` và 30 merchant theo bộ dữ liệu v13. Tên, điện thoại, CCCD và giao dịch dùng dữ liệu giả lập. Seed 40 merchant dùng ở các hàng eval luật. Eval cuộc gọi sử dụng các hero từ data-service.
- Dữ liệu dùng chung giữa các phiên. Nút **Đặt lại dữ liệu** (vai trò Admin) đưa merchant, incident, cuộc gọi và hàng chờ về seed, giữ cấu hình. Nút chỉ hiện khi Hub được build với `VITE_ADMIN_RESET` và server có `ADMIN_CODE`; **Production không bật**, nên chỉ dùng khi chạy local, lúc không còn cuộc gọi nào đang chạy.
- Thẻ churn so với holdout trên Dashboard là kịch bản dựng sẵn và có nhãn **minh họa**. Số merchant đã nghe loa và đã mở tin trong ứng dụng của mỗi incident đọc từ nhật ký chăm sóc. Phủ chăm sóc, nhóm và hàng chờ đọc từ DB. Audio được phát trong phiên, transcript và kết quả được lưu.
- Hub chưa đăng nhập theo từng người: mọi người dùng chung một mã truy cập (bảo vệ toàn bộ API công khai); ô **Đang xem với vai trò** mở đúng màn hình của Ops, CS, Sale/FO, Admin. Khi chạy dữ liệu thật sẽ đăng nhập SSO, phân quyền theo vai trò và dùng IAM giữa các service.

## AI làm được gì

Mọi mục dưới đây chạy thật trong bản này (Claude qua `services/ai`, dữ liệu qua `services/data`):

- **Gọi điện bằng giọng nói tiếng Việt**: gọi ra theo kế hoạch chăm sóc hoặc lịch hẹn, nhận cuộc gọi đến, nghe merchant (Google Speech-to-Text), đọc câu trả lời (Google Text-to-Speech), cho merchant nói chen để ngắt lời. Cách xưng hô và giọng theo vùng của merchant.
- **Thao tác hệ thống ngay trong cuộc gọi**: kiểm tra loa, phát âm thanh thử ra loa, khởi động lại loa từ xa, gia hạn SIM (một lần mỗi cuộc gọi), xem giao dịch gần đây, kiểm tra sự cố đang mở, tra cứu hướng dẫn, gửi link tự xử lý, tạo ticket, đặt lịch Sale/FO đến quán, ghi nhận merchant không muốn được gọi. Hub hiện từng thao tác đã thực hiện.
- **Xác minh chủ cửa hàng** bằng 4 số cuối căn cước công dân trước khi đọc giao dịch, gia hạn SIM, khởi động lại loa hoặc gửi link; sai 3 lần thì chuyển người.
- **Chuyển người đúng lúc**: luật cố định chạy trước model (nghi lừa đảo → Rủi ro; mất tiền, tranh chấp, số tiền lớn → CS thanh toán; muốn rời → Giữ chân; khiếu nại, xin gặp người → CS). Mỗi ca có hạn xử lý, quá hạn tự báo trưởng nhóm.
- **Ghi kết quả sau cuộc gọi**: tóm tắt, vấn đề, cảm xúc, mức hài lòng, merchant đã tự làm được hay chưa; cập nhật hồ sơ và chấm lại nhóm tự xử lý. Ca chuyển Sale/FO kèm hồ sơ: vấn đề, AI đã thử gì, vì sao chưa xong, bước tiếp theo.
- **Phân nhóm tự xử lý A/B/C** theo mô hình 29 tín hiệu và 3 luật cứng, kèm lý do; giải thích nhóm bằng lời cho Ops.
- **Lên kế hoạch chăm sóc**: chọn kênh (tin trong ứng dụng hoặc AI gọi), lý do, nhịp theo cảm xúc, khung giờ gọi, tối đa 2 cuộc gọi chủ động trong 30 ngày, tôn trọng danh sách không gọi và nhóm đối chứng; kiểm tra merchant đã làm xong sau khi nhận tin, chưa xong thì gọi nhắc.
- **Điều phối merchant mới đăng ký**: chấm nhóm tạm, chọn lượt chăm sóc đầu tiên và ghi chú cho Ops.
- **Soạn thông báo sự cố**: kịch bản AI gọi, câu loa đọc và tin trong ứng dụng; PIC duyệt trước khi gửi, rồi AI báo từng merchant theo nhóm.

## Chạy cục bộ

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

Mở `http://localhost:5173`. Đường dẫn API qua Vite giống qua nginx. Data-service chạy theo giờ thật: cuộc gọi tự động và theo lịch chỉ chạy trong 08:00–21:00 giờ Việt Nam; gọi trực tiếp từ portal luôn chạy, kể cả ngoài khung giờ (Tiến chốt 28/11). Đặt `CALL_WINDOW=off` cho data-service để bỏ khung giờ của cuộc gọi tự động và theo lịch khi demo ngoài giờ; Eval và test cố định đồng hồ ở 12:00 để dùng cùng một bộ ca kiểm thử.

## Luật chăm sóc

Sửa các giá trị trong **Cấu hình chung → Luật chăm sóc** với vai trò Admin. Mỗi lần lưu yêu cầu lý do. Giá trị mới áp dụng cho cuộc gọi bắt đầu sau đó.

| Luật | Giá trị mặc định |
| --- | --- |
| S2 | Bật. Từ 65 tuổi và mở app tối đa 1 ngày trong 30 ngày |
| S4 | Mở app từ 14 ngày trong 30 ngày, cùng các điều kiện S4 khác |
| Chuyển CS thanh toán | Vượt 1.000.000 đồng |
| Giờ gọi chủ động | 08:00–21:00 giờ Việt Nam cho cuộc gọi tự động và theo lịch (`CALL_WINDOW=off` bỏ khung giờ khi thử ngoài giờ); gọi trực tiếp từ portal luôn được |
| Giới hạn gọi chủ động | Tối đa 2 lượt trong 30 ngày (FR-14), tính từ lúc bắt đầu gọi |
| Nhịp theo cảm xúc | Tích cực 60 ngày, trung tính 30 ngày, tiêu cực 7 ngày |
| Báo sự cố | Một lần cho mỗi incident (cuộc gọi có người nghe hoặc tin trong ứng dụng); sau đó chăm sóc thường (SIM, pin, hỏi thăm, gọi nhắc) chạy tiếp, không nhắc lại incident đó |
| Hỏi lại sau sự cố | Một lần, trong 24–72 giờ tính từ lúc incident được đánh dấu **Đã xử lý** (không phải lúc đóng); sau đó tạm dừng hỏi thăm định kỳ 14 ngày |
| Loa báo vẫn kêu nhưng dữ liệu báo offline | Merchant nói loa vẫn báo tiền trong khi hệ thống thấy loa offline: hồ sơ hiện cờ **Lệch dữ liệu – cần kiểm tra kỹ thuật**, dừng nhắc "loa offline khi vẫn bán" 7 ngày; sau 3 ngày vẫn offline thì tạo một ticket FO kèm hồ sơ, không tạo lần hai cho cùng một lời khai |
| Quán tạm nghỉ | Merchant báo nghỉ bán: dừng mọi lần chăm sóc trừ thông báo sự cố đến ngày mở lại (không rõ hoặc đã qua ngày thì 7 ngày; tối đa 90 ngày) |
| SLA CS thanh toán / Incident P1 | 30 phút / 15 phút |

## Kiểm thử

```bash
npm test
npm run build
CLAUDE_MODEL=claude-haiku-5-5 npm run eval
CLAUDE_MODEL=claude-opus-5-5 npm run eval
```

Eval gọi Claude API thật trên dữ liệu demo. Dùng Haiku khi lặp, Opus cho lượt nghiệm thu.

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

- SQLite trên `/tmp` giữ trạng thái đến khi instance khởi động lại. Giữ data và AI mỗi service một instance trong giờ demo để SQLite, khóa lượt gọi và hạn mức có hiệu lực xuyên suốt.
- nginx chuyển tiếp `X-Forwarded-For` của load balancer. Kiểm tra IP ứng dụng nhìn thấy qua gateway và khi gọi thẳng service với cấu hình proxy thực tế. Data/AI hỗ trợ `TRUST_PROXY_HOPS=2` cho tuyến có hai hop đáng tin cậy. Mặc định là một hop.
- Google TTS và STT chỉ dùng `GOOGLE_API_KEY` (khóa giới hạn cho Cloud Text-to-Speech API và Cloud Speech-to-Text API, cả hai API phải được bật trong project của khóa; nạp từ Secret Manager vào mca-ai). Không có khóa thì `/tts` trả 204 và Hub đọc bằng giọng trình duyệt, `/stt` trả 503 và giám khảo nhập câu trả lời; service không dùng credentials của service account hay gcloud. Kiểm tra `POST /api/ai/tts` trả `200 audio/mpeg`, rồi thử **Lắng nghe** một cuộc gọi trên laptop trình diễn.
- Bản demo trước khi tích hợp Hub nằm tại tag Git `p2/final`.

## Deploy lên Vercel

Bản cho ban giám khảo chạy toàn bộ trên một project Vercel: Hub là trang tĩnh (`hub/dist`), còn data-service và ai-service chạy chung **một** Node.js function (`api/index.ts`, Node 24). `vercel.json` chuyển `/api/*` và `/internal/*` vào function đó và trả `index.html` cho các đường dẫn còn lại. Trong function, data app mở cơ sở dữ liệu (Production dùng Turso dùng chung cho mọi instance với `DB_DRIVER=libsql`; không đặt thì mỗi instance tự có SQLite ở `/tmp/mca.db`), chạy migration và seed khi DB trống, rồi nghe trên một cổng localhost ngẫu nhiên để ai app gọi `/internal/v1` ngay trong instance. `/internal/*` trả 404 từ bên ngoài. Bản Vercel không có `/healthz`: đường dẫn này rơi vào `index.html` nên trả trang Hub (mã 200), đừng dùng làm kiểm tra sức khỏe; kiểm tra bằng `/api/v1/...` kèm mã truy cập. (`/healthz` chỉ có khi chạy `services/data` hoặc `services/ai` riêng.) Bản này chạy `KB_MODE=mock`: `.vercelignore` loại `kb.json` khỏi gói upload và function không tham chiếu tới nó.

Biến môi trường (Production và Preview):

| Biến | Bắt buộc | Giá trị |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | có | Khóa Claude API |
| `ACCESS_CODE` | có | Mã truy cập phát cho ban giám khảo, mọi request `/api` đều cần |
| `KB_MODE` | có | `mock` |
| `CLAUDE_MODEL` | không | Mặc định của ai-service. Đặt `claude-haiku-5-5` nếu muốn rẻ và nhanh |
| `DB_DRIVER` | Production | `libsql` để dùng một cơ sở Turso chung cho mọi instance. Thiếu `TURSO_DATABASE_URL` thì function báo lỗi khi khởi động |
| `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` | Production | Địa chỉ và token của cơ sở Turso |
| `ADMIN_CODE` | không | Mã quản trị cho Reset. Không đặt thì Reset bị tắt ở server (**Production không đặt**) |
| `VITE_ADMIN_RESET` | không | Đặt `1` lúc build để Hub hiện nút **Đặt lại dữ liệu** (vai trò Admin). Nút hỏi `ADMIN_CODE`. Production không đặt |
| `INTERNAL_TOKEN` | không | Token cho `/internal/v1` trong instance. Không đặt thì mỗi instance tự sinh |
| `DAILY_CAP` | không | Mặc định 1000 lượt gọi Claude/ngày theo giờ Việt Nam, mỗi instance, cho cuộc gọi trực tiếp và các nút AI. Lịch tự động không tính vào đây |
| `SCHEDULE_DAILY_CAP` | không | Mặc định 300 lượt gọi Claude/ngày, mỗi instance, riêng cho cuộc gọi theo lịch và luồng cuộc gọi nền (mỗi cuộc khoảng 15–40 lượt, tính cả lượt agent và lượt merchant; 300 lượt ≈ 10 cuộc). Hết hạn mức thì lịch giữ `pending` kèm lý do “Hết hạn mức gọi tự động hôm nay” và không phát sinh cuộc gọi nền mới |
| `SIM_TRAFFIC` | không | `off` tắt luồng cuộc gọi nền trên tab **Đang diễn ra**. Mặc định bật |
| `SIM_MAX_ACTIVE` | không | Mặc định 1: chỉ phát sinh cuộc gọi nền khi số cuộc gọi đang mở (kể cả cuộc gọi trực tiếp của giám khảo) ít hơn mức này |
| `SIM_INTERVAL_SEC` | không | Mặc định 120 giây, tính từ lúc cuộc gọi nền trước kết thúc. Cuộc gọi nền và cuộc gọi theo lịch chạy theo tốc độ nói (merchant trả lời sau thời gian đọc các câu của AI), khoảng 1,5–2 phút mỗi cuộc |
| `AUTO_MODEL` | không | Model của AI trong cuộc gọi tự động (cuộc gọi theo lịch + cuộc gọi nền), mặc định `claude-haiku-5-5`. Cuộc gọi do người bấm gọi dùng `CLAUDE_MODEL` |
| `SIM_MODEL` | không | Model đóng vai merchant, mặc định `claude-haiku-5-5` |
| `REPLAY_ACTIVE` | không | Mặc định 8: số cuộc gọi phát lại cùng lúc trên tab **Đang diễn ra** (thư viện transcript có sẵn, không gọi LLM). `0` tắt |
| `CALL_WINDOW` | không | `off` bỏ khung 08–21 giờ Việt Nam cho cuộc gọi tự động và theo lịch để giám khảo thử bất kỳ lúc nào (gọi trực tiếp không bị khung giờ chặn). Mặc định bật |
| `PER_MINUTE` | không | Mặc định 60 request ghi/phút **mỗi IP** (GET không tính) |
| `GOOGLE_API_KEY` | có (Production) | Khóa server chỉ có quyền Cloud Text-to-Speech API và Cloud Speech-to-Text API (bật cả hai API trong project của khóa). Thiếu khóa thì Hub đọc bằng giọng trình duyệt và không nhận giọng nói |
| `TTS_VOICE` | không | Mặc định `vi-VN-Chirp3-HD-Aoede`, thử lại với `vi-VN-Wavenet-A` nếu Google từ chối cấu hình giọng |
| `TTS_DAILY_CHARS` | không | Mặc định 200000 ký tự/ngày, mỗi instance. Vượt thì `/tts` trả 204 và Hub đọc bằng giọng trình duyệt |
| `TTS_DISABLED` | không | **Không đặt ở Production.** `1` tắt Google TTS |
| `FAST_OPENING` | không | Mặc định bật: vừa nhấc máy hệ thống nói ngay "Dạ em là Mai, trợ lý tổng đài tự động của MoMo," (âm thanh tổng hợp sẵn khi instance khởi động), câu của model nối tiếp; âm thanh TTS được cache trong bộ nhớ instance. `off` trả về như cũ |
| `STT_DAILY_SECONDS` | không | Mặc định 3600 giây audio/ngày, mỗi instance, cho Google Speech-to-Text (`/stt`). Vượt thì `/stt` trả 429 `stt_budget` và Hub nhắc nhập câu trả lời |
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

- **Deployment Protection**: URL preview mặc định yêu cầu đăng nhập Vercel. Giám khảo dùng URL production, hoặc tắt Vercel Authentication cho preview trong Settings → Deployment Protection. Mã `ACCESS_CODE` vẫn chặn mọi request `/api`.
- **Giới hạn đã biết**: dữ liệu merchant, incident, DNC, ticket nằm trong Turso nên mọi instance thấy như nhau. Khóa lượt gọi và hạn mức (`DAILY_CAP`, `SCHEDULE_DAILY_CAP`, TTS, STT) vẫn nằm trong từng instance. Nếu chạy không có Turso (`DB_DRIVER` không đặt) thì dữ liệu nằm trong SQLite của từng instance, khởi động lại từ seed và hai giám khảo có thể thấy dữ liệu khác nhau. Nếu một lượt gọi rơi vào instance khác, Hub báo "Hệ thống vừa đồng bộ lại nên cuộc gọi này không còn…" và giám khảo bấm "Cuộc gọi mới" để gọi lại. Mỗi request tối đa 300 giây (`maxDuration`).
- AI dùng bộ kịch bản giả lập (`KB_MODE=mock`), không phải KB nội bộ. Câu trả lời ít bám tài liệu hơn bản nội bộ.
- Lịch dùng giờ Việt Nam và chỉ chạy trong khung giờ cho phép (trừ khi `CALL_WINDOW=off`) khi Hub đang mở. Hub kiểm lịch mỗi 15 giây. Mỗi lần hẹn tối đa 20 merchant. Từng cuộc gọi theo lịch chạy mô phỏng với hạn mức riêng `SCHEDULE_DAILY_CAP`, kết quả và transcript xuất hiện trong **Nhật ký cuộc gọi**.
- Luồng cuộc gọi nền (tab **Đang diễn ra**) cũng chạy theo nhịp 15 giây đó khi không có lịch đến hạn. Server tự phát sinh cuộc gọi, lần lượt gọi đến rồi gọi ra, chọn merchant ít được gọi gần đây nhất, không gọi 3 hero và 3 merchant quay video (Trà sữa Nhà Mình, Bánh mì Bình Minh, Cà phê Trạm Sáng); thông báo trong ứng dụng và hỏi lại "làm xong chưa" vẫn tới họ như mọi merchant. Gọi ra phải có kế hoạch AI gọi và qua đủ rào chắn; gọi đến thì merchant mô phỏng (LLM, `SIM_MODEL`) nêu vấn đề đúng với dữ liệu của chính họ (sự cố, loa offline, SIM sắp hết hạn, khoản tiền vừa nhận, hoặc hỏi hộ kinh doanh). Agent trả lời theo đường gọi thường (tool, xác thực, chuyển người, Enrich), nên dữ liệu merchant thường thay đổi theo cuộc gọi; trên bản local, Đặt lại dữ liệu đưa về seed. Cuộc gọi nằm trong instance đang chạy nó: người nghe ở instance khác thấy “Đang đồng bộ cuộc gọi…”.
- Tab **Đang diễn ra** chia hai cột **Cuộc gọi đến** | **Cuộc gọi ra**, mỗi cột có bộ đếm. Ngoài cuộc gọi thật (trực tiếp, theo lịch, cuộc gọi nền), bảng phát lại khoảng `REPLAY_ACTIVE` cuộc gọi từ thư viện `services/data/seed/transcripts.json` (63 cuộc, khoảng 40% gọi đến, viết một lần bằng `services/data/seed/gen-transcripts.ts` với Haiku theo dữ liệu từng merchant). Lịch phát lại là hàm thuần của giờ hệ thống nên mọi instance hiện cùng một bảng, không có tiến trình nền. Không phát lại 3 hero và 3 merchant quay video; mỗi merchant chỉ một cuộc một lúc; merchant đang có cuộc gọi thật thì chỉ hiện cuộc thật; gọi ra phát lại bỏ merchant DNC, holdout, nghi gian lận và theo khung giờ gọi. **Lắng nghe** dùng chung cách nghe. Khi cuộc gọi phát lại kết thúc, nó vào **Nhật ký cuộc gọi** một lần (chỉ dòng cuộc gọi, lời thoại và tóm tắt, không đổi dữ liệu merchant), chỉ từ lúc seed và giữ tối đa 1 ngày.

## Thứ tự trình diễn

1. Mở **Thống kê**. Kiểm tra tổng 62 merchant và thẻ churn minh họa.
2. Mở **Cơm Tấm Cô Ba** trong Merchant 360. Xem nhóm B, tình trạng loa và lý do AI gọi. Thử đổi nhóm, xem nhật ký rồi đưa về theo luật.
3. Mở **AI Call Center → Đang diễn ra**. Đợi thẻ cuộc gọi xuất hiện (tối đa khoảng 15 giây sau khi mở Hub), bấm **Lắng nghe**: nghe giọng AI, lời merchant hiện dạng chữ sau dấu đang gõ; có thể tắt tiếng hoặc **Dừng nghe**, kết quả Enrich hiện khi cuộc gọi kết thúc. Sau đó mở **Lịch gọi** trong giờ làm việc. Xem lịch mẫu chuyển trạng thái và mở transcript cuộc gọi mô phỏng từ nhật ký.
4. Trong **Gọi trực tiếp**, chọn **VOICE**, tìm hero 2 theo 3 số cuối `802` và bấm **Bắt đầu cuộc gọi**. Cấp quyền micro và nói khi thấy **Đang nghe** (Hub ghi âm và nhận dạng bằng Google Speech-to-Text ở server; trình duyệt không ghi được Opus, như Safari bản cũ, thì dùng nhận dạng của trình duyệt). Ngừng nói khoảng 0,8 giây thì Hub hiện **Đang nhận dạng…** rồi gửi câu. Muốn ngắt lời thì cứ nói chen khi AI đang nói (**Cho phép ngắt lời bằng giọng**, bật sẵn; nên đeo tai nghe), hoặc bấm **Ngắt lời**. Hỏi khoản 200.000 đồng, đọc 4 số cuối căn cước công dân khi được yêu cầu (hero 2 Tạp Hóa Minh Anh: `1074`; hero 1 Cơm Tấm Cô Ba: `1037`; hero 3 Trà Sữa Mây: `1111`; merchant tạo qua form: 4 số đã nhập ở ô **4 số cuối căn cước công dân**). Hỏi khoản 2 triệu để chuyển CS thanh toán và nhận ca.
5. Tạo incident cho hero 1. Chọn PIC khác người tạo, duyệt nội dung, gọi ra theo kế hoạch incident rồi đánh dấu đã xử lý.
