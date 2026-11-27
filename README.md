# Merchant Care Agent — MoMo Tech Day 2026

Merchant Care Hub cho phép Ops xem hồ sơ merchant, duyệt nhóm A/B/C, gọi với Claude, nhận ca cần người xử lý và duyệt thông báo sự cố. Kết quả cuộc gọi được Enrich và lưu vào hồ sơ.

## Kiến trúc

```text
Trình duyệt → Hub (React + nginx)
                 ├─ /api/v1 ─→ data-service → SQLite
                 └─ /api/ai ─→ ai-service   → Claude / TTS
                                   └─ /internal/v1 ─→ data-service
```

Hub dùng HTTP và SSE. Data-service sở hữu SQLite, seed, lịch sử, rule engine và cấu hình. AI service đọc hồ sơ và ghi kết quả qua API nội bộ bằng `x-internal-token`. Gateway trả 404 cho `/internal/`.

| Service | Cổng local | Biến môi trường |
| --- | --- | --- |
| Hub | 8080, Vite 5173 | `DATA_URL`, `AI_URL` cho nginx |
| Data | 8081 | `ACCESS_CODE`, `INTERNAL_TOKEN`, `DB_PATH` (mặc định `/tmp/mca-p3.db`) |
| AI | 8082 | `ACCESS_CODE`, `INTERNAL_TOKEN`, `DATA_URL`, `ANTHROPIC_API_KEY`, `CLAUDE_MODEL`, `TTS_DISABLED` |

## Dữ liệu demo

- SQLite seed 29 merchant từ Hub của Lộc và 3 hero `M-H00001`–`M-H00003`. Tên, điện thoại, CCCD và giao dịch dùng dữ liệu giả lập. Seed 40 merchant dùng ở các hàng eval luật. Eval cuộc gọi sử dụng các hero từ data-service.
- Dữ liệu dùng chung giữa các phiên. Nút **Reset dữ liệu demo** của Admin đưa merchant, incident, cuộc gọi và hàng chờ về seed, giữ cấu hình. Chạy Reset trước buổi tập, khi các cuộc gọi đã kết thúc.
- Thẻ churn so với holdout trên Dashboard là kịch bản dựng sẵn và có nhãn **minh họa**. Chỉ số phát loa và mở in-app hiện trống và có cùng nhãn. Phủ chăm sóc, nhóm và hàng chờ đọc từ DB. Audio được phát trong phiên, transcript và kết quả được lưu.
- Các vai trò Hub và danh tính PIC là danh tính demo. Mã truy cập dùng chung bảo vệ API công khai. Bản thử nội bộ có thể chuyển sang đăng nhập theo vai trò và IAM giữa các service khi dùng dữ liệu thật.

## Chạy cục bộ

Cần Node.js 24. Chạy `npm ci`. AI service cần `services/ai/src/kb/kb.json` do `npm run kb` sinh từ file Ground truth soundbox được chia sẻ nội bộ. File KB nằm trong gitignore. Image AI chứa KB và chỉ dùng trong môi trường nội bộ. Với preview bên ngoài, đặt `KB_MODE=mock` khi chạy AI service để dùng bộ kịch bản giả lập. Chế độ này dùng được khi máy không có `kb.json`. Giữ `kb.json` nội bộ ngoài gói deploy. Build image preview không chứa KB bằng `docker build --build-arg KB_MODE=mock …` (hoặc `KB_MODE=mock docker compose up --build`): bước build xóa `kb.json` và không copy vào image.

Với Docker Compose v2:

```bash
export ACCESS_CODE=demo
export INTERNAL_TOKEN="$(openssl rand -hex 24)"
docker compose --env-file ../.env up --build
```

Mở `http://localhost:8080` và nhập `demo`. Compose dùng Haiku và tắt Google TTS mặc định. Chế độ CHAT và Auto-play dùng được khi máy thiếu micro hoặc giọng đọc tiếng Việt.

Để sửa code với Vite, nạp `ANTHROPIC_API_KEY` và export cùng `ACCESS_CODE` và `INTERNAL_TOKEN` trong các terminal. Chạy từng service:

```bash
DB_PATH=:memory: npm run dev -w @mca/data
CLAUDE_MODEL=claude-haiku-5-5 TTS_DISABLED=1 npm run dev -w @mca/ai
npm run dev -w @mca/hub
```

Mở `http://localhost:5173`. Đường dẫn API qua Vite giống qua nginx. Đồng hồ data-service bắt đầu ở 12:00 giờ Việt Nam khi service khởi động rồi chạy theo thời gian thực, nên cuộc gọi chủ động luôn nằm trong khung 08:00–21:00 dù rehearsal lúc nào, và handoff vẫn quá SLA được. Eval cố định đồng hồ ở 12:00 để dùng cùng một bộ ca kiểm thử.

## Luật chăm sóc

Sửa các giá trị trong **Cấu hình chung → Luật chăm sóc** với vai trò Admin. Mỗi lần lưu yêu cầu lý do. Giá trị mới áp dụng cho cuộc gọi bắt đầu sau đó.

| Luật | Giá trị demo |
| --- | --- |
| S2 | Bật. Từ 65 tuổi và mở app tối đa 1 ngày trong 30 ngày |
| S4 | Mở app từ 14 ngày trong 30 ngày, cùng các điều kiện S4 khác |
| Chuyển CS thanh toán | Vượt 1.000.000 đồng |
| Giờ gọi chủ động | 08:00–21:00 giờ Việt Nam |
| Giới hạn gọi chủ động | Tối đa 2 lượt trong 30 ngày (FR-14), tính từ lúc bắt đầu gọi |
| Nhịp theo cảm xúc | Tích cực 60 ngày, trung tính 30 ngày, tiêu cực 7 ngày |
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
- Nếu dùng Google TTS, cấp quyền Text-to-Speech cho service account AI và kiểm tra `POST /api/ai/tts` trả `200 audio/mpeg`. Thử Auto-play trên laptop trình diễn.
- Bản demo trước khi tích hợp Hub nằm tại tag Git `p2/final`.

## Deploy lên Vercel

Bản cho ban giám khảo chạy toàn bộ trên một project Vercel: Hub là trang tĩnh (`hub/dist`), còn data-service và ai-service chạy chung **một** Node.js function (`api/index.ts`, Node 24). `vercel.json` chuyển `/api/*` vào function đó và trả `index.html` cho các đường dẫn còn lại. Trong function, data app mở SQLite ở `/tmp/mca.db`, chạy migration và seed khi DB trống, rồi nghe trên một cổng localhost ngẫu nhiên để ai app gọi `/internal/v1` ngay trong instance. `/internal/*` và `/healthz` trả 404 từ bên ngoài. Bản này chạy `KB_MODE=mock`: `.vercelignore` loại `kb.json` khỏi gói upload và function không tham chiếu tới nó.

Biến môi trường (Production và Preview):

| Biến | Bắt buộc | Giá trị |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | có | Khóa Claude API |
| `ACCESS_CODE` | có | Mã truy cập phát cho ban giám khảo, mọi request `/api` đều cần |
| `KB_MODE` | có | `mock` |
| `CLAUDE_MODEL` | không | Mặc định của ai-service. Đặt `claude-haiku-5-5` nếu muốn rẻ và nhanh |
| `ADMIN_CODE` | không | Mã quản trị cho Reset. Không đặt thì Reset bị tắt ở server |
| `VITE_ADMIN_RESET` | không | Đặt `1` lúc build để Hub hiện nút Reset (vai trò Admin). Nút hỏi `ADMIN_CODE` |
| `INTERNAL_TOKEN` | không | Token cho `/internal/v1` trong instance. Không đặt thì mỗi instance tự sinh |
| `DAILY_CAP` | không | Mặc định 1000 request Claude/ngày **mỗi instance** (~10 giám khảo × 10 cuộc gọi × 10 lượt) |
| `PER_MINUTE` | không | Mặc định 60 request ghi/phút **mỗi IP** (GET không tính) |
| `TTS_DISABLED` | không | `1` để tắt Google TTS (Vercel không có service account Google) |
| `DB_PATH` | không | Mặc định `/tmp/mca.db` |

Lệnh cho chủ project (chạy ở thư mục gốc repo, đã `vercel login`):

```bash
vercel link
for k in ANTHROPIC_API_KEY ACCESS_CODE ADMIN_CODE; do vercel env add "$k" production; vercel env add "$k" preview; done
printf mock | vercel env add KB_MODE production; printf mock | vercel env add KB_MODE preview
printf 1 | vercel env add TTS_DISABLED production; printf 1 | vercel env add TTS_DISABLED preview
printf 1 | vercel env add VITE_ADMIN_RESET production   # chỉ khi muốn hiện nút Reset
vercel deploy            # preview: thử Hub, một cuộc gọi Auto-play, Reset
vercel deploy --prod     # khi preview ổn
```

- **Deployment Protection**: URL preview mặc định yêu cầu đăng nhập Vercel. Giám khảo dùng URL production, hoặc tắt Vercel Authentication cho preview trong Settings → Deployment Protection. Mã `ACCESS_CODE` vẫn chặn mọi request `/api`.
- **Giới hạn đã biết**: trạng thái (SQLite, khóa lượt gọi, hạn mức) nằm trong từng instance. Instance mới khởi động lại từ seed, nên incident, DNC, handoff hay Reset có thể biến mất sau một lúc không dùng, và hai giám khảo có thể thấy dữ liệu khác nhau nếu rơi vào hai instance. Nếu một lượt gọi rơi vào instance khác, Hub báo "Máy chủ demo vừa khởi động lại hoặc chuyển phiên…" và giám khảo bấm "Cuộc gọi mới" để gọi lại. Mỗi request tối đa 300 giây (`maxDuration`).
- AI dùng bộ kịch bản giả lập (`KB_MODE=mock`), không phải KB nội bộ. Câu trả lời ít bám tài liệu hơn bản nội bộ.

## Thứ tự trình diễn

1. Reset dữ liệu và mở **Thống kê**. Kiểm tra tổng 32 merchant và thẻ churn minh họa.
2. Mở **Cơm Tấm Cô Ba** trong Merchant 360. Xem nhóm B, tình trạng loa và lý do AI gọi. Thử đổi nhóm, xem nhật ký rồi đưa về theo luật.
3. Trong **AI Call Center**, cho Claude gọi ra hero 1 với Auto-play. Kiểm tra Enrich và nhật ký cuộc gọi.
4. Gọi đến với hero 2 bằng cách tìm `802`. Hỏi khoản 200.000 đồng, đọc 4 số cuối CCCD giả lập khi được yêu cầu. Hỏi khoản 2 triệu để chuyển CS thanh toán và nhận ca.
5. Tạo incident cho hero 1. Chọn PIC khác người tạo, duyệt nội dung, gọi ra theo kế hoạch incident rồi đánh dấu đã xử lý.
