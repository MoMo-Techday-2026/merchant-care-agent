# Merchant Care Agent — MoMo Tech Day 2026

Agent chăm sóc merchant dùng loa MoMo chủ động trên toàn hành trình: Profile → Segment (A/B/C theo khả năng tự xử lý) → Call (AI gọi ra / nhận gọi, giọng tiếng Việt) → Enrich (ghi kết quả, đổi nhóm).

## Dùng thử
Link: <URL Cloud Run> · Mã truy cập: <mã> · Trình duyệt: Chrome (micro tuỳ chọn; có chế độ Auto-play không cần micro).

## Dữ liệu
- Merchant: **giả lập hoàn toàn** (`seed/generate.ts`, số điện thoại đầu 0999, CCCD 4 số giả). Không dùng dữ liệu merchant thật.
- Phân bố nhóm tình huống tham khảo dạng tổng hợp từ báo cáo churn nội bộ (không chứa dữ liệu cá nhân).
- Knowledge base: ground truth chatbot CS (intent soundbox/merchant), dùng làm kịch bản trả lời.
- Không lưu audio. Trạng thái demo (merchant, cuộc gọi, transcript, audit, hàng chờ) nằm trong SQLite của server (`DB_PATH`, mặc định `os.tmpdir()/mca.db`), chỉ dữ liệu giả lập.

## Trạng thái & DB
- Seed lúc khởi động khi DB trống hoặc đã seed vào ngày khác. Xoá dữ liệu thử bằng nút "Reset dữ liệu demo" (`POST /api/reset`).
- **Một DB dùng chung cho mọi người dùng thử**: một giám khảo bấm Reset hoặc tạo sự cố thì người khác cũng thấy.
- Cloud Run không có đĩa bền, `/tmp` nằm trong bộ nhớ. Trạng thái sống đúng bằng vòng đời instance; redeploy, restart hoặc scale về 0 thì seed lại.
- Giữ `--max-instances 1` (một DB, một bộ khoá trong tiến trình; bắt buộc) và `--min-instances 1` trong khung giờ demo.
- `node:sqlite` có sẵn trong Node 24, không thêm dependency.

## Chạy cục bộ
```
npm install && npm run seed && npm run kb
ACCESS_CODE=demo ANTHROPIC_API_KEY=... npx tsx server/src/index.ts
# chạy thử rẻ: thêm CLAUDE_MODEL=claude-haiku-5-5 (demo thật để mặc định = Opus)
npm run dev -w web
```

## Kiểm thử
`npm test` · `npm run eval` (gọi Claude API thật). Lặp nhanh: `CLAUDE_MODEL=claude-haiku-5-5 npm run eval` (chạy thử rẻ); lần nghiệm thu cuối chạy `npm run eval` với mặc định Opus (R30).

## Giả định chờ chốt
G1–G8 trong spec, cấu hình tại `shared/src/config.ts`.

## Runbook deploy

### Chuẩn bị kb.json (bắt buộc, trước `docker build`)
`services/ai/src/kb/kb.json` được sinh bởi `npm run kb` từ file xlsx nội bộ (không có trong repo) và bị gitignore. Build trên máy host trước, Dockerfile chỉ COPY nó vào image (`.dockerignore` không loại trừ). Thiếu file → `docker build` dừng ngay; thiếu lúc chạy → server không khởi động. Image chứa kb nội bộ nên **chỉ dùng cục bộ / đẩy vào project nội bộ**, không publish công khai.

### Chạy image cục bộ
```
npm run kb
docker build -t mca .
docker run --rm -p 8080:8080 -e ACCESS_CODE=demo -e TTS_DISABLED=1 --env-file ../.env mca   # .env có ANTHROPIC_API_KEY
```
Mở http://localhost:8080 → nhập mã `demo` → Auto-play: chữ hiện, có/không tiếng tuỳ máy (TTS_DISABLED=1 tắt Google TTS; giọng đọc dùng TTS của trình duyệt).
Image chạy TypeScript bằng `tsx` từ source nên `kb/kb.json` và `seed/personas.json` được tìm đúng đường dẫn tương đối của `routes.ts`.

### Deploy Cloud Run (chưa chạy — chờ GCP project của Tiến)
```
export PROJECT_ID=<PROJECT_ID> REGION=<REGION>   # vd asia-southeast1
set -a; . ../.env; set +a                        # nạp ANTHROPIC_API_KEY, không echo
export ACCESS_CODE=$(openssl rand -base64 18 | tr -d '/+=')   # mã dài ngẫu nhiên; `demo` chỉ dùng cục bộ. Ghi lại để gửi người dùng thử
gcloud config set project "$PROJECT_ID"
gcloud services enable run.googleapis.com texttospeech.googleapis.com secretmanager.googleapis.com cloudbuild.googleapis.com
printf %s "$ANTHROPIC_API_KEY" | gcloud secrets create anthropic-api-key --data-file=-
printf %s "$ACCESS_CODE" | gcloud secrets create mca-access-code --data-file=-
gcloud run deploy merchant-care-agent --source . --region "$REGION" --allow-unauthenticated \
  --max-instances 1 --min-instances 1 --memory 1Gi --timeout 300 \
  --set-secrets ANTHROPIC_API_KEY=anthropic-api-key:latest,ACCESS_CODE=mca-access-code:latest \
  --set-env-vars TTS_VOICE=vi-VN-Wavenet-A,DAILY_CAP=1500,PER_MINUTE=120,DB_PATH=/tmp/mca.db
```
`--source .` upload thư mục hiện tại: `services/ai/src/kb/kb.json` phải có sẵn (xem trên); `.gcloudignore` (`#!include:.gitignore` + `!services/ai/src/kb/kb.json`) đảm bảo file gitignore này vẫn được upload. Cloud Build lưu một bản image (kèm KB nội bộ) trong Artifact Registry của project, nên GCP project phải là project nội bộ. Giữ `DAILY_CAP` như trên để chặn chi phí API. Cấp quyền gọi TTS cho service account của Cloud Run (`roles/cloudtts.user` nếu project yêu cầu). Cloud Run secret cũng cần `roles/secretmanager.secretAccessor` cho service account đó.

Lưu ý:
- `CLAUDE_MODEL` phải để trống (mặc định Opus) cho demo.
- `PER_MINUTE=120` (lệch có chủ ý so với spec §8 "30 lượt/phút/IP", ruling R26): venue demo dùng chung một IP NAT; `/tts` không tính vào per-minute lẫn daily cap, `DAILY_CAP` vẫn là chốt chặn chi phí.
- `--min-instances 1` chỉ cần trong khung giờ demo (tránh cold start tsx); tắt lại sau đó.
- `trust proxy` = 1 (app.ts): giả định đúng **một** hop proxy (Cloud Run). Thêm CDN/LB phía trước thì rate-limit theo IP sẽ sai; chỉnh lại.
- `--max-instances 1`: rate-limit và daily cap nằm trong bộ nhớ, nhiều instance sẽ nhân đôi hạn mức.

### Trước khi trình diễn
- Sau deploy, kiểm tra TTS thật: `curl -s -o /dev/null -w '%{http_code} %{content_type}\n' -X POST $URL/api/tts -H "x-access-code: $ACCESS_CODE" -H 'content-type: application/json' -d '{"text":"Dạ em chào chị"}'` → phải ra `200 audio/mpeg`.
- Chạy Auto-play hero 1 một lần trên đúng laptop demo (trình duyệt có thể không có giọng `vi` để fallback).

### Thứ tự demo
- Bấm **Reset** trước buổi tập và trước buổi demo (xoá cuộc gọi thử, hàng chờ chuyển người, đưa hero 1 về trạng thái ban đầu).
- Chạy theo thứ tự: hero 1, hero 2, rồi sự cố. Sự cố đang mở sẽ thay cuộc gọi đề xuất của hero 1 ("Sự cố đang mở" thay vì "Loa offline"); muốn chạy lại hero 1 thì Reset trước.
- Không bấm Reset khi đang có cuộc gọi mở (cuộc gọi sẽ báo lỗi 404 ở lượt kế).
