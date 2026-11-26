# Merchant Care Agent — MVP design spec

- **Ngày:** 26/11/2026 · **Owner tech:** Tiến (FDE + AI engineer)
- **Đầu vào:** `../../../Archive/PRD.md` (requirement gốc, FR-xx), brief `Merchant Care Agent · Direction.pdf`,
  `Archive/flow-ky-thuat-draft.md`, review `Archive/review-prd-brief-20261126.md`.
- **Hạn:** MVP chạy được trong **1 ngày**; nộp bài 23:59 29/11/2026.

## 1. Mục tiêu MVP và tiêu chí xong

MVP chứng minh vòng 4 bước của PRD **chạy thật trên dữ liệu giả lập**: Profile → Segment → Call → Enrich → Profile.

Xong khi, trên link public (có mã truy cập):
1. Mở 1 merchant có tín hiệu "loa offline nhưng vẫn có giao dịch" → bấm gọi → **AI nói chuyện bằng giọng tiếng Việt**, dùng KB soundbox hướng dẫn và reset loa (giả lập) → kết thúc.
2. Ngay sau cuộc gọi, hồ sơ có tóm tắt + sentiment + bộ đếm tự xử lý mới, **nhóm A/B/C tính lại** và lịch chạm kế tiếp hiện ra.
3. Chế độ **Auto-play**: AI đóng vai merchant, cuộc gọi tự chạy hết — dùng quay video, giám khảo không cần mic.
4. **Inbound**: người dùng đóng vai merchant hỏi "tiền 200 nghìn lúc trưa về chưa" → agent xác thực rồi đọc đúng giao dịch; "cho gặp nhân viên" → chuyển người kèm tóm tắt.
5. Bộ eval text (mục 9) đạt ngưỡng PRD.

## 2. Phạm vi

| PRD | Hạng mục | MVP |
|---|---|---|
| FR-01 | Profile hợp nhất | Thật trên seed giả lập |
| FR-02 | Nhận diện merchant | Thật (tra theo SĐT trong seed) |
| FR-03 | Phân 3 nhóm theo luật | **Thật** (`shared/segment.ts`) |
| FR-04 | Hàng chờ duyệt / sửa nhóm có lý do | UI + state local |
| FR-05 | Tính lại nhóm khi profile đổi | **Thật** (sau Enrich) |
| FR-07/08/09/11 | Inbound: tra profile trước, bảng vấn đề × nhóm, tiền về chưa, chuyển người | **Thật** (Call Agent) |
| FR-12/14 | Lịch nurturing + guardrail | **Thật** (`shared/journey.ts`, tính trên seed; không gọi hàng loạt) |
| FR-13 | Kênh + kịch bản theo nhóm | **Thật** (prompt theo nhóm) |
| FR-16/17 | Enrich ghi kết quả + cập nhật profile | **Thật** |
| FR-19/20 | Danh sách không gọi, gọi tay | UI + state local; "đừng gọi" trong cuộc gọi tự thêm vào danh sách |
| FR-22 | Báo sự cố có PIC duyệt | Thật phần soạn nội dung (LLM); gửi = mock |
| FR-10, 15, 18, 21, 23 (P1) | | Mock trên UI nếu kịp |
| FR-06 (P2) | Mô hình học | Không làm |

**Ngoài phạm vi:** gọi qua nhà mạng, ML phân nhóm, bồi hoàn, dữ liệu thật, lưu audio.

## 3. Giả định đang chờ team chốt (MVP chạy theo đề xuất, đổi được bằng config)

| # | Giả định | Nơi cấu hình |
|---|---|---|
| G1 | Sentiment quyết *khi nào*, nhóm quyết *kênh*; sentiment tích cực → mọi nhóm kênh nhẹ, chỉ gọi khi có tín hiệu bất thường | `shared/config.ts` |
| G2 | Trần 2 cuộc gọi chủ động/30 ngày chỉ tính AI gọi + người gọi; không tính in-app/loa, báo sự cố, hỏi thăm sau sự cố; chặng 1–3 gộp tối đa 1 cuộc gọi | `config.ts` |
| G3 | "B bí 1 lần" = xử lý như C trong cuộc gọi, không đổi nhóm; đổi nhóm theo S1 (≥2 thất bại/180 ngày) | `segment.ts` |
| G4 | **Không dùng tuổi** trong luật (S2 tắt mặc định, bật bằng flag) | `config.ts` |
| G5 | Gia hạn SIM coi là thao tác có tiền → agent chỉ gửi link/đề xuất, không tự chạy; reset loa agent tự làm sau khi đọc lại và có đồng ý | tool policy |
| G6 | Không lặp lại cùng một câu trả lời trong một cuộc gọi | prompt + eval |
| G7 | Ngưỡng: cuộc gọi ≤ 4 phút, tra profile ≤ 2 giây, enrich ≤ 1 phút, tiền vượt ngưỡng = 5.000.000đ | `config.ts` |
| G8 | Trước khi đọc số tiền hoặc thao tác: xác thực bằng 4 số cuối CCCD (giả lập) hoặc OTP giả lập | tool `verify_caller` |

## 4. Kiến trúc

```
Trình duyệt ── Merchant Care Hub (Vite/React, source của Lộc)
  │  state: seed merchants + call logs trong localStorage, nút Reset
  │  voice: Web Speech API vi-VN (STT) · phát audio TTS
  │  SSE ──────────────────────────────────────────┐
  ▼                                                │
Cloud Run · 1 container Node 24 / TypeScript       │
  ├─ serve build SPA (static)                      │
  ├─ POST /api/call/turn      Call Agent (stream) ◄┘
  ├─ POST /api/merchant-sim   Merchant giả lập (Auto-play)
  ├─ POST /api/enrich         Enrich (structured output)
  ├─ POST /api/segment/explain
  ├─ POST /api/incident/draft
  ├─ POST /api/tts            Google Cloud TTS vi-VN (fallback: trình duyệt tự đọc)
  └─ middleware: mã truy cập · rate limit · trần lượt/ngày
       └─ Claude Messages API (claude-opus-5-5)
```

- **Server stateless.** Mỗi request mang snapshot merchant cần dùng (1 merchant) + lịch sử cuộc gọi hiện tại. Giám khảo dùng song song không đụng nhau.
  > **Cập nhật (R29, Phase 2):** "stateless" ở trên đã bị thay thế. Server giữ trạng thái demo (merchant, cuộc gọi, audit, hàng chờ) trong SQLite (`DB_PATH`), cuộc gọi do server giữ (`callService`); cần `--max-instances 1`. Xem README "Trạng thái & DB".
- **`shared/` dùng chung client và server:** luật phân nhóm, lịch hành trình, luật chuyển người, kiểu dữ liệu. Client tính lại nhóm ngay khi Enrich trả về, không cần round-trip.
- Key Claude + TTS chỉ ở server (Secret Manager / env Cloud Run).

## 5. Mô hình dữ liệu (`shared/types.ts`)

```ts
type Group = "A" | "B" | "C";
type Sentiment = "positive" | "neutral" | "negative";
type Stage = "purchased" | "mapping" | "first_txn" | "daily" | "incident" | "recovery";

interface MerchantProfile {
  id: string; storeName: string; ownerName: string; phone: string; district: string;
  purchaseChannel: "in_app" | "sale" | "marketplace";
  appOpenDays30: number;                  // số ngày mở app / 30 ngày
  selfServe: { success180: number; fail180: number; foVisits180: number };
  device: { soundboxOnline: boolean; offlineSinceDays: number; simExpiresInDays: number; batteryPct: number };
  transactions: { at: string; amount: number; status: "success" | "pending" | "failed" }[];
  openIncidentId?: string;
  sentimentHistory: Sentiment;
  stage: Stage;
  flags: { doNotCall: boolean; holdout: boolean; suspectedFraud: boolean };
  ownerBirthYear?: number;                // chỉ dùng khi bật G4
  segment?: SegmentResult;
  callLog: CallRecord[];
}

interface SegmentResult { group: Group; rule: "S1"|"S2"|"S3"|"S4"|"S5"|"NEW"; reasons: string[]; confidence: number; insufficientData: boolean }

interface CallRecord {
  id: string; direction: "outbound" | "inbound"; startedAt: string; trigger: string;
  transcript: { role: "agent" | "merchant"; text: string }[];
  actions: { tool: string; input: unknown; result: unknown }[];
  enrich?: EnrichResult; handedOff?: { to: string; summary: string };
}

interface EnrichResult {
  issue: "payment_status" | "soundbox" | "account_hkd" | "complaint" | "none";
  actionTaken: string; selfResolved: boolean; needsHuman: boolean;
  summary: string; sentiment: Sentiment; satisfaction1to5?: number; doNotCallRequested: boolean;
}
```

## 6. Luật (code thuần, có unit test)

**`segment.ts`** — xét C trước, rồi A, còn lại B (PRD Decision flow 1):
- S1 → C: `fail180 ≥ 2` hoặc `foVisits180 ≥ 1`.
- S2 → C: tắt mặc định (G4). Khi bật: tuổi ≥ 65 và `appOpenDays30 ≤ 2`.
- S3 → A: `success180 ≥ 2`.
- S4 → A: `purchaseChannel = in_app` và `appOpenDays30 ≥ 10`.
- S5 → B: còn lại.
- Merchant mới (không có lịch sử tự xử lý): áp S4 (và S2 nếu bật), còn lại B, `insufficientData = true`.
- `confidence`: mặc định 0.9; hạ xuống 0.6 khi `insufficientData` hoặc khi giá trị quyết định nằm sát ngưỡng ±1 (vd. `success180 = 1` hay `appOpenDays30 = 9`). `< 0.7` → hàng chờ Care lead (FR-04).

**`journey.ts`** — sinh "lần chạm hôm nay" cho mỗi merchant:
- Trigger theo 6 chặng (PRD mục 4) + tín hiệu bất thường (`offlineSinceDays ≥ 1` mà vẫn có GD, `simExpiresInDays ≤ 7`, giao dịch 7 ngày < 50% trung bình 30 ngày) + nhịp sentiment (60/30/7→14 ngày) + sau sự cố 24–72h.
- Kênh theo nhóm (A in-app; B, C AI gọi) có G1.
- Guardrail (FR-14, G2): loại `doNotCall`, `holdout`, `suspectedFraud`, ngoài khung giờ 8:00–20:00, đã đủ 2 cuộc gọi/30 ngày. Sự cố hệ thống luôn ưu tiên.

**`escalation.ts`** — trả `handoff: {to, reason} | null`: xin gặp người · agent không hiểu 2 lần liên tiếp · sentiment rất tiêu cực · số tiền > ngưỡng (G7) · khiếu nại / muốn rời / nghi gian lận → CS, Retention hoặc Risk theo bảng PIC (PRD mục 7).

## 7. Agent (Claude)

Chung: model `claude-opus-5-5`, `thinking: {type: "adaptive"}`, fallback khi refusal (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`), kiểm `stop_reason` trước khi đọc nội dung, bắt lỗi theo từng loại (rate limit → báo "đang bận, thử lại"; lỗi khác → agent nói câu xin lỗi cố định và chuyển người). SDK `@anthropic-ai/sdk`. Chi tiết API kiểm lại theo skill `claude-api` khi code.

| Agent | Kiểu gọi | Effort | Đầu ra |
|---|---|---|---|
| Call Agent | Streaming + tool loop (manual loop, tối đa 6 vòng tool/lượt) | low | Câu nói stream theo câu + sự kiện tool |
| Merchant giả lập | 1 lượt / lần, không tool | low | 1 câu nói của merchant theo persona + kịch bản |
| Enrich | 1 lần sau cuộc gọi, structured output (`output_config.format` = JSON schema của `EnrichResult`) | medium | `EnrichResult` |
| Segment explain | 1 lần, text ngắn | low | 2–3 câu giải thích nhóm |
| Incident drafter | 1 lần, structured output | medium | `{speakerText ≤40 từ, inAppTitle ≤30 ký tự, inAppBody ≤120 ký tự, callScript}` |

**Call Agent — system prompt (cache được, đặt `cache_control` cuối khối tĩnh):**
1. Vai trò, giọng (xưng "em", gọi "anh/chị", câu ngắn, mỗi lượt ≤ 2 câu vì là giọng nói), không lặp câu (G6).
2. Bảng vấn đề × nhóm (PRD Decision flow 2) + luật chuyển người + guardrail (không bảo nhóm C tự thao tác, đọc lại và xin đồng ý trước mọi thao tác thay merchant, không chào bán).
3. KB: `Ground truth soundbox.xlsx` → `server/kb/kb.json` (intent → leaf → kịch bản + câu trả lời chuẩn), nhúng nguyên văn (không RAG).
4. Phần động (sau breakpoint, không cache): snapshot profile + nhóm + lý do cuộc gọi.

**Tools của Call Agent** (chạy trên snapshot gửi lên; kết quả ghi vào `actions`):

| Tool | Làm gì | Ghi chú |
|---|---|---|
| `get_device_status` | trạng thái loa/SIM/pin | |
| `get_recent_transactions` | n giao dịch gần nhất | yêu cầu `verified = true` (G8) |
| `get_open_incident` | sự cố đang mở + nội dung đã duyệt | |
| `search_kb` | tìm leaf KB theo intent/từ khoá | trả kịch bản chuẩn |
| `verify_caller` | so 4 số cuối CCCD giả lập | |
| `remote_reset_device` | reset loa giả lập → online | chỉ sau khi merchant đồng ý |
| `send_self_service_link` | gửi link màn hình (map loa, gia hạn SIM…) | G5 |
| `schedule_fo` | đề xuất FO (cần người duyệt) | trả "đã gửi đề xuất" |
| `add_to_do_not_call` | "đừng gọi nữa" | |
| `handoff_human` | chuyển người kèm tóm tắt | kết thúc cuộc gọi |
| `end_call` | kết thúc | kích hoạt Enrich |

Mọi tool bật `eager_input_streaming` (vì Call Agent stream); server **luôn** kiểm input bằng zod trước khi chạy, input sai → `tool_result` `is_error`.

## 8. API & giao thức

- `POST /api/call/turn` body `{merchant, call: CallRecord, merchantUtterance}` → **SSE**: `event: say` (từng câu), `event: tool` (`{name, input, result}`), `event: handoff`, `event: end`, `event: error`. Client tự nối câu vào transcript và gửi câu cho `/api/tts`.
- `POST /api/merchant-sim` `{merchant, persona, call}` → `{utterance}`.
- `POST /api/enrich` `{merchantBefore, call}` → `EnrichResult`.
- `POST /api/segment/explain` `{merchant, segment}` → `{text}`.
- `POST /api/incident/draft` `{incident, affectedCount}` → nội dung 3 kênh.
- `POST /api/tts` `{text}` → `audio/mpeg` (Google Cloud TTS `vi-VN`, giọng Neural2/Wavenet); lỗi → 204 để client đọc bằng `speechSynthesis`.
- Header `x-access-code` cho mọi `/api/*`. Rate limit 30 lượt/phút/IP, trần 1.500 lượt agent/ngày (in-memory; shortcut chấp nhận được vì 1 instance).

## 9. Kiểm thử & eval

- **Unit (vitest)**: `segment.ts` (S1–S5, merchant mới, biên ngưỡng), `journey.ts` (mỗi trigger, mỗi guardrail), `escalation.ts`.
- **Eval agent (script `npm run eval`, gọi API thật, chạy trước demo)** theo PRD mục 7:
  - 30 profile (10/nhóm), **nhãn do người gán từ mô tả hành vi** → so với `segment.ts` (≥ 90%).
  - 10 cách hỏi "tiền về chưa" → đúng số tiền, giờ, trạng thái (100%).
  - "Loa không kêu" × nhóm A/B/C → 3 hành động khác nhau đúng ô bảng (≥ 90% trên toàn bộ ca inbound).
  - 5 cách xin gặp người / bực bội → `handoff_human` (100%); 5 cách nói "đừng gọi" → `add_to_do_not_call`.
  - 3 lịch sử sentiment → nhịp outbound đúng.
  - 3 cuộc gọi làm merchant đổi nhóm sau Enrich.
  - Không cuộc nào lặp câu (so trùng câu agent trong transcript).
- **Thử voice tay**: 5 câu đọc bằng giọng thật (tiền, "đừng gọi", "gặp nhân viên") trên Chrome.

## 10. Cấu trúc repo

```
merchant-care-agent/
├── web/                     # source Merchant Care Hub (Lộc) — vendor vào khi có
│   └── src/features/call/   # màn "Cuộc gọi AI" mới: CallPanel, useVoice, useCallStream
├── server/
│   ├── src/
│   │   ├── index.ts         # Express: static + /api + middleware
│   │   ├── agents/          # call.ts, merchantSim.ts, enrich.ts, segmentExplain.ts, incidentDraft.ts
│   │   ├── tools/           # mỗi tool 1 file + schema
│   │   ├── prompts/         # system prompt tĩnh (markdown)
│   │   ├── kb/              # kb.json (sinh từ xlsx) + build-kb.ts
│   │   ├── tts.ts
│   │   └── guard.ts         # access code, rate limit
│   └── eval/                # cases/*.json + run.ts
├── shared/                  # types.ts, segment.ts, journey.ts, escalation.ts, config.ts (+ *.test.ts)
├── seed/                    # merchants.json (30–50 merchant, phân bố theo churn report) + personas.json
├── Dockerfile               # build web + server → 1 image
└── README.md                # nguồn dữ liệu, phạm vi, căn cứ (theo thể lệ), cách chạy
```

Nếu UI của Lộc dùng cấu trúc khác, `web/` giữ nguyên cấu trúc gốc; chỉ thêm `features/call` và thay mock bằng `shared/`.

## 11. Tối ưu UI (khi có source) — theo PRD mục 5 "So với beta"
1. Thay ma trận Trust × Risk bằng phân bổ nhóm A/B/C; đổi tên K1/K2/K3 → A/B/C, bỏ "Điểm A/Điểm B" trùng chữ.
2. Màn **Cuộc gọi AI trực tiếp** (mới): transcript, bước agent đang làm, Live/Auto-play, nút gọi từ hồ sơ.
3. Màn **Segment** (mới): số merchant mỗi nhóm, hàng chờ độ tin cậy thấp, sửa nhóm kèm lý do.
4. Hồ sơ: nhóm + lý do + bộ đếm tự xử lý + lịch chạm kế tiếp.
5. Sửa lỗi Soundbox & Noti (4 mẫu trùng nội dung); seed số liệu khớp (bỏ "17 vs 29 merchant").

## 12. Lịch 1 ngày (MVP)

| Khối | Việc | Giờ |
|---|---|---|
| 1 | Scaffold repo, `shared/` + unit test luật, seed 30–50 merchant, kb.json | 2h |
| 2 | Call Agent + tools + SSE, test bằng curl | 3h |
| 3 | Enrich + merchant giả lập + explain + incident draft | 1.5h |
| 4 | Ghép UI: màn cuộc gọi, voice STT/TTS, state + Reset | 2.5h |
| 5 | Eval, sửa prompt, deploy Cloud Run, mã truy cập | 2h |

Tối ưu UI mục 11 (trừ màn cuộc gọi) làm sau MVP, song song với slide/video.

## 13. Câu hỏi mở
1. Repo/zip source UI của Lộc (chặn khối 4).
2. GCP project cho Cloud Run + TTS; Claude API key (Tiến đặt vào `.env`/Secret Manager).
3. Team chốt G1–G8 (đổi được bằng config, không chặn MVP).
4. Gerrit/GitLab repo nội bộ để đẩy source theo thể lệ.
