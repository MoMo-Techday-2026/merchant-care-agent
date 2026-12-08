# Review kiến trúc Conversational AI — Argus (voicebot)

Phạm vi: đường giọng nói của tab **Gọi trực tiếp** (Hub), trang điện thoại `/phone` và lượt gọi của AI service · Bản code: nhánh `main`.

Quy ước trong tài liệu:
- **[Đã kiểm]** là kết luận đọc trực tiếp trong code (có file:line) hoặc từ bài kiểm tra chạy được.
- **[Giả định]** là suy luận từ code hoặc hằng số, chưa đo trên máy thật.
- **[Đề xuất]** là giải pháp đề nghị.
- Số dòng theo nhánh `main`. Khi code đổi, tên hàm và tên hằng số là mốc đáng tin hơn số dòng.
- **Kho mã chưa có số đo độ trễ tổng hợp.** Trang `/phone` đã ghi mốc thời gian từng lượt vào nhật ký máy chủ (F9), nhưng chưa có báo cáo p50 hay p90. Vì vậy mọi con số thời gian dưới đây là **ước tính từ hằng số trong code**, không phải số đo, hoặc được ghi là "chưa đo".

---

## 5.1 Executive Summary

1. **Hệ thống là half-duplex có barge-in, chưa phải full-duplex.** [Đã kiểm] Lúc AI nói, micro chỉ nghe để phát hiện người dùng chen vào. Nó không hiểu nội dung song song. Một lượt chỉ bắt đầu khi đã ghi âm xong cả câu, rồi mới gửi đi nhận dạng một lần (Google STT `recognize`, không streaming).
2. **Phát hiện hết lượt (EOT) chỉ dựa vào năng lượng âm thanh, với 0,8 giây im lặng cố định.** [Đã kiểm] Không có partial transcript và không có mô hình EOT theo ngữ nghĩa. Hệ quả: người nói "ờ… để chị xem" dễ bị cắt ngang. Mục 9a đã giảm lỗi này bằng cách nghe thêm khi câu kết bằng từ đệm hoặc từ nối.
3. **Barge-in dừng tiếng ngay, nhưng không dừng lượt ở server.** [Đã kiểm] LLM và tool vẫn chạy hết. Câu người dùng vừa nói phải chờ lượt cũ xong mới được gửi. Nghiêm trọng hơn: **các câu AI chưa kịp phát vẫn được ghi vào transcript và lịch sử LLM như thể merchant đã nghe.**
4. **Loa ngoài là chế độ mặc định**, và cũng là chế độ chậm nhất khi ngắt lời. [Đã kiểm] Phải có 400 ms tiếng thì Hub mới tạm dừng giọng AI (mục 9b). Sau đó Hub ghi thêm tới 1,5 s (2,5 s khi AI đang dừng) và chờ STT kiểm tra tiếng vọng rồi mới quyết định ngắt hẳn hay cho AI nói tiếp.
5. **Đã có sẵn nhiều thứ làm tốt:** LLM stream theo câu, TTS lấy trước câu kế tiếp, câu công bố và câu chờ được tổng hợp sẵn, chặn tiếng vọng 3 lớp (AEC của trình duyệt, ngưỡng thích ứng, so chữ STT với lời AI), câu chờ trước tool chậm. Các ghi xuống dữ liệu dồn về một lần commit cuối lượt, nên **huỷ lượt trước khi commit về cơ bản là an toàn**. Đây là nền tốt cho bước sau.
6. **Đã áp dụng trong mã (mục 9):** ba cải tiến phía Hub bật/tắt được bằng cờ: (a) **chờ thêm khi câu nói còn dở** ("ờ", "để chị xem", câu kết bằng "là/thì/của…"), (b) **tạm dừng giọng AI ngay** khi nghi người dùng chen vào ở chế độ Loa ngoài, và (c) **nhắc khi im lặng, hỏi lại khi nghe chưa rõ**. Ngoài ra, mỗi cuộc gọi trên `/phone` dùng audio context và micro mới, lượt kết thúc cuộc gọi luôn đọc câu chào cuối, và trang gửi gói chẩn đoán âm thanh (không có âm thanh, không có lời nói).
7. **Khuyến nghị:** giữ kiến trúc hiện tại cho bản MVP. Bước tiếp theo là **P1** (ước tính 3–5 ngày): huỷ lượt an toàn khi barge-in, cắt ngữ cảnh theo phần đã phát, đo đủ các mốc độ trễ. **Chưa nên** chuyển sang LiveKit, Pipecat hay speech-to-speech trước khi có số đo và kênh thoại thật (mục 5.8).

---

## 5.2 Current Architecture

### Thành phần (theo code thật)

| Lớp | File | Vai trò |
|---|---|---|
| Hub, điều khiển cuộc gọi | `hub/src/services/call.ts` (`useCall`, dùng chung cho Hub và `/phone`) | Máy trạng thái ngầm bằng các ref: `running`, `capture`, `watching`, `playback`, `queuedUtterance`, `interruptedTurn`, `missed`. Gửi lượt, đọc SSE, mở và tắt micro, ngắt lời, nhắc khi im lặng và hỏi lại khi nghe chưa rõ (`nudge`). |
| Hub, giọng nói | `hub/src/services/voice.ts` | `createSpeechQueue` (hàng đợi TTS theo câu, lấy trước câu kế), `listenOnce` → `listenOnServer` (MediaRecorder Opus + VAD theo RMS 50 ms) hoặc `listenInBrowser` (Web Speech), `vadDecision`, `bargeInRun`, `isEcho`, `sttSupported`, `bargeInSupported`; `primeAudio` (audio context và micro mới cho mỗi cuộc gọi trên `/phone`), `phoneDiag` (gói chẩn đoán) |
| Hub, SSE | `hub/src/services/sse.ts` (`readSse`) | Tách các event `say`, `tool`, `voice`, `handoff`, `end`, `enriched`, `error` |
| Hub, đọc chữ | `hub/src/lib/spoken.ts` + `shared/src/spoken.ts` | Đổi từ viết tắt thành chữ trước khi đọc (giọng trình duyệt và TTS server) |
| API (Vercel) | `api/index.ts` | Một Node function: `/api/ai` (AI app) và `/api/v1` (data app) chạy trong cùng instance |
| AI routes | `services/ai/src/routes.ts` | `POST /calls/turn` (SSE), `/tts`, `/stt`, giới hạn chi phí theo ngày |
| STT | `services/ai/src/stt.ts` | Google STT v1 `speech:recognize` đồng bộ, mô hình `latest_long` (khi merchant đọc 4 số thì chạy thêm `command_and_search` để lấy đủ chữ số), vi-VN, timeout 10 s |
| TTS | `services/ai/src/tts.ts` | Google TTS REST, Chirp3-HD-Aoede (dự phòng Wavenet-A), MP3 cả câu, timeout 8 s. Câu cố định (câu công bố, câu chờ) được tổng hợp một lần cho mỗi phiên máy chủ đang chạy và lưu đệm |
| Lượt gọi | `services/ai/src/callService.ts` (`withLock`, `openTurn`, `runTurn`) | Khoá theo cuộc gọi, kiểm tra seq, chạy agent, **commit một lần** (transcript, llmMessages, actions, ghi dữ liệu) |
| Agent | `services/ai/src/agents/call.ts` (`runCallTurn`, `splitSentences`, `WAIT_LINES`) | Stream Claude và tách câu, lọc lời nói (`voice()`), tối đa 6 vòng tool, câu chờ trước tool chậm, câu chốt cố định khi chuyển người |

### Sơ đồ kiến trúc hiện tại

```mermaid
flowchart LR
  subgraph Browser["Hub (trình duyệt)"]
    MIC[Micro<br/>getUserMedia AEC/NS/AGC] --> VAD[record + vadDecision<br/>RMS 50ms, im lặng 0,8s]
    MIC --> BI[bargeInRun<br/>khi AI đang nói]
    VAD -->|Blob Opus cả câu| STTC[transcribe → POST /api/ai/stt]
    BI -->|Tai nghe: ngắt ngay<br/>Loa ngoài: STT + isEcho| CTRL
    STTC --> CTRL[useCall<br/>running/capture/watching/queuedUtterance]
    CTRL -->|POST /calls/turn| SSEC[readSse]
    SSEC -->|say| Q[createSpeechQueue<br/>prefetch TTS theo câu]
    Q -->|POST /api/ai/tts| TTSC
    Q --> SPK[Audio element / speechSynthesis]
  end
  subgraph Vercel["api/index.ts (một function)"]
    R[routes.ts] --> CS[callService.runTurn<br/>withLock + seq]
    CS --> AG[agents/call.ts runCallTurn<br/>stream Claude, splitSentences, tools]
    AG --> LLM[(Claude)]
    CS -->|commit 1 lần| DATA[(data app / SQLite·Turso)]
    R --> GSTT[(Google STT v1 recognize)]
    R --> GTTS[(Google TTS)]
  end
  STTC --> R
  CTRL --> R
  TTSC[ ] -.-> R
```

### Sequence một lượt (Loa ngoài, có chen lời)

```mermaid
sequenceDiagram
  participant M as Merchant
  participant H as Hub useCall/voice.ts
  participant S as /api/ai (routes+callService)
  participant A as Agent (Claude)
  participant G as Google STT/TTS
  M->>H: nói
  H->>H: VAD: 4 khung ≥ ngưỡng = có tiếng; 16 khung (0,8 s) im = hết lượt
  H->>S: POST /stt (Opus cả câu)
  S->>G: recognize (đồng bộ)
  G-->>S: text
  S-->>H: {text}
  H->>S: POST /calls/turn {utterance, seq}
  S->>A: streamTurn (stream token)
  A-->>S: câu 1 (splitSentences)
  S-->>H: SSE say(câu 1)
  H->>S: POST /tts câu 1 (song song: câu 2 lấy trước)
  S->>G: synthesize
  G-->>H: MP3
  H->>M: phát câu 1 (bật nghe chen lời)
  M->>H: chen lời
  H->>H: bargeInRun ≥ 8 khung (400 ms), ghi tối đa 1,5 s
  H->>S: POST /stt (snippet), isEcho?
  Note over H: Hub tạm dừng giọng AI trong lúc chờ (mục 9b)
  H->>H: không phải tiếng vọng → stopPlayback (huỷ hàng đợi + fetch TTS)
  Note over S,A: Lượt ở server KHÔNG bị huỷ: agent chạy tiếp, tool chạy tiếp
  S-->>H: SSE say(câu 3…) (hiện chữ, không phát)
  S->>S: commitTurn: ghi CẢ câu chưa phát vào transcript + llmMessages
  S-->>H: SSE end
  H->>S: POST /calls/turn {utterance đã chen}
```

### Half-duplex hay full-duplex?

**Half-duplex có barge-in.** [Đã kiểm] Bằng chứng:
- Lúc AI nói, micro chỉ chạy `bargeInRun` để quyết định có ngắt hay không (`voice.ts:328-336`, `record()` với tham số `watch` từ `:402`). Nội dung chỉ được nhận dạng sau khi đã ngắt, hoặc để kiểm tra tiếng vọng.
- Lúc server đang xử lý (`Đang xử lý…`) thì không nghe gì cả: `run()` gọi `stopListening()` khi bắt đầu lượt (`call.ts:429`). Hub chỉ nghe lại khi câu AI đầu tiên bắt đầu phát (`speech()`, `call.ts:219`).
- Web Speech (khi trình duyệt không ghi được Opus) không có barge-in (`bargeInSupported`, `voice.ts:250`; `listenOnce`, `:558`).

---

## 5.3 Technical Findings

Mức độ: **Critical** (hỏng luồng chính hoặc sai nghiệp vụ), **High** (người dùng thấy rõ), **Medium**, **Low**.

### F1 — Lời AI chưa phát vẫn được ghi như đã nói (lệch ngữ cảnh sau barge-in)
- **Severity:** High · **Loại:** [Đã kiểm]
- **File:line:** `hub/src/services/call.ts:371-378` (`say` luôn `add()` vào transcript, `audio?.enqueue` bị bỏ qua sau `cancel`), `:398` (`setCommitted` cả lượt); `services/ai/src/callService.ts:79` (`runTurn`: `spoken.push` cho mọi `say`), commit `lines: [...spoken]` và `llmMessages: end.llmMessages`.
- **Evidence:** test `call.test.ts` "voice barge-in while the turn still streams" ghi rõ: `live.send("say", { text: "Câu ba." }); // the agent is still streaming: shown, never spoken`.
- **Root Cause:** server không biết client đã phát tới đâu. Hợp đồng SSE chỉ chạy một chiều.
- **UX Impact:** agent tưởng đã đọc bước 2 hoặc câu dặn "đừng đọc OTP", nên lượt sau nói tiếp "như em vừa nói". Bản tóm tắt sau cuộc gọi và điểm chấm chất lượng tính cả câu chưa ai nghe.
- **Recommended Solution:** [Đề xuất] lượt kế gửi kèm `played: { seq, sentences: n, cut: true }`. Server cắt `lines` agent sau câu thứ n khi commit lượt kế. Server cũng thêm một dòng hệ thống vào llmMessages: `[Hệ thống] Merchant ngắt lời sau câu "…"; các câu sau chưa được nghe.` Không sửa content gốc của assistant, để giữ thinking blocks.
- **Complexity:** M (1–2 ngày, đụng contract `TurnBody` và `commitTurn`).
- **Acceptance Criteria:** sau barge-in ở câu 1 trên 3, transcript lưu chỉ có câu 1 kèm nhãn "bị ngắt". Lượt kế của LLM không nhắc nội dung câu 2–3. Có test ở `callService.test`.

### F2 — Barge-in không huỷ lượt server; lời chen phải chờ lượt cũ chạy xong
- **Severity:** High · [Đã kiểm]
- **File:line:** `call.ts:153-159` (`onBargeIn` chỉ `stopPlayback`), `:174` (`if (running.current) queuedUtterance.current=text`), `:455-461` (gửi sau khi lượt cũ xong); `routes.ts:132-151` (không có `res.on("close")` cho `/calls/turn`).
- **Root Cause:** chủ ý (không bao giờ chạy hai lượt cùng lúc, có `withLock`). Lượt chỉ commit khi kết thúc.
- **UX Impact:** sau khi ngắt lời, người dùng phải chờ phần còn lại của LLM và tool (có thể vài giây, chưa đo) rồi mới tới lượt mình. Cảm giác bot "không nghe".
- **Recommended Solution:** [Đề xuất] thêm `POST /calls/:id/cancel` (hoặc huỷ fetch SSE) → `AbortSignal` vào `runTurn`. Nếu chưa commit thì bỏ lượt, giữ seq. Lý do an toàn: `runTool` là hàm đồng bộ không I/O, mọi ghi dữ liệu đi qua `patch.writes` trong `commitTurn`. **Hai ngoại lệ cần xử lý riêng:** `play_test_sound` gọi `testSound` ngay (`agents/call.ts:212`), và `markDoNotCall` ghi ngay (`callService.ts:67,95`). Hai việc này giữ nguyên (đã xảy ra, không chạy lại). Lượt kế phải biết điều đó bằng cách commit một phần (lines đã phát + actions đã chạy) thay vì bỏ hẳn.
- **Complexity:** M–L (2–3 ngày, kèm test idempotency).
- **Acceptance Criteria:** từ lúc chen lời tới lúc gửi lượt mới ≤ thời gian STT + 300 ms. Không tool ghi nào chạy hai lần (test: barge-in giữa `remote_reset_device` thì lượt kế không reset lần nữa). Seq không lệch.

### F3 — Hết lượt chỉ dựa vào 0,8 s im lặng cố định, không có semantic EOT
- **Severity:** High · [Đã kiểm] · **Đã giảm một phần (mục 9a)**
- **File:line:** `voice.ts:264-266` (`END_FRAMES = 800 / VAD_FRAME_MS`), `:299-307` (`vadDecision`).
- **Root Cause:** không có partial transcript (STT đồng bộ cả câu), nên chỉ đo được năng lượng.
- **UX Impact:** người do dự ("ờ… để chị xem…", "cái loa nó là…") bị cắt. AI trả lời câu dở, người dùng phải nói lại. Đây là lỗi người dùng dễ nhận ra nhất.
- **Recommended Solution:** P0 (đã làm): kiểm tra transcript cuối. Câu kết bằng từ đệm hoặc từ nối thì nghe thêm tối đa 3 s rồi ghép. P2: STT streaming có partial transcript, cộng mô hình EOT (Smart Turn v3 có liệt kê tiếng Việt, mục 5.5).
- **Complexity:** S (P0) / L (P2).
- **Acceptance Criteria:** kịch bản T2 (mục 5.7) không còn lượt AI chen vào câu dở trong 10/10 lần thử. Câu hoàn chỉnh không chậm thêm (test `soundsUnfinished`).

### F4 — Loa ngoài (mặc định) im chậm khi bị ngắt lời
- **Severity:** Medium (High nếu người dùng dùng loa laptop) · [Đã kiểm] cơ chế, [Giả định] thời gian
- **File:line:** `call.ts:45-47` (`savedOutput()` mặc định `'speaker'`); `voice.ts:274-277` (Loa ngoài: 8 khung = 400 ms, guard 800 ms, `check: true`), `:282` (`CHECK_MS = 1500`, `PAUSED_CHECK_MS = 2500`), `:524-552` (chờ `transcribe` rồi `isEcho` mới `onBargeIn`).
- **Root Cause:** không có AEC đủ tin cậy, nên phải dùng STT để phân biệt tiếng vọng với người thật.
- **UX Impact:** giọng AI tạm dừng sau khoảng 0,4 s (mục 9b), còn quyết định ngắt hẳn cần thêm tối đa 1,5 s (2,5 s khi AI đang dừng) và một lần STT (ước tính từ hằng số; **chưa đo**). Nếu đó là tiếng vọng, AI phát tiếp sau một quãng ngừng.
- **Recommended Solution:** P0 (đã làm): **tạm dừng** giọng AI ngay khi bắt đầu kiểm tra, phát tiếp đúng chỗ nếu là tiếng vọng; xem mục 9b. Người dùng có tai nghe nên chọn **Tai nghe** (ngắt sau 250 ms, không kiểm tra STT). P2: AEC tốt hơn (WebRTC, kênh thoại thật) để bỏ bước kiểm tra STT.
- **Complexity:** S (P0).
- **Acceptance Criteria:** ở Loa ngoài, giọng AI dừng trong ≤ 1 khung (50 ms) sau khi bắt đầu kiểm tra. Tiếng vọng không làm AI dừng hẳn.

### F5 — Lời ngắn kiểu lệnh ("Không", "Thôi", "Dừng") ở Loa ngoài
- **Severity:** Medium · [Đã kiểm] · **Đã xử lý (mục 9b)**
- **File:line:** `voice.ts:288` (`STOP_WORDS`), `:292-296` (`isEcho`).
- **Hiện trạng:** `isEcho` chỉ đếm những từ không có trong câu AI đang nói. Hai từ như vậy, hoặc một từ lệnh (`alo`, `khoan`, `dừng`, `thôi`, `không`, `sai`, `đợi`, `chờ`, `ê`), là đủ để coi là merchant chen lời. Từ đáp (`dạ`, `vâng`, `ừ`) và con số không được tính, nên "dạ" vẫn không làm AI dừng.
- **Còn lại:** từ lệnh trùng với một từ AI đang nói (ví dụ AI hỏi "… không ạ?" và merchant nói "Không") vẫn bị coi là tiếng vọng; chưa thử trên loa thật.
- **Complexity:** S · **AC:** test `isEcho` trong `voice.test.ts`.

### F6 — Nói dài quá 15 s bị cắt; phần sau bị mất
- **Severity:** Medium · [Đã kiểm]
- **File:line:** `voice.ts:266` (`MAX_FRAMES = 15000 / VAD_FRAME_MS`); `call.ts:429` (lúc server xử lý thì không nghe).
- **UX Impact:** merchant kể dài ("hôm qua khách chuyển… rồi tới chiều…") bị cắt ở giây thứ 15. Lượt AI bắt đầu trong khi họ còn nói, và phần còn lại không được ghi.
- **Recommended Solution:** [Đề xuất] khi chạm 15 s thì cắt lát và gửi STT nhưng **tiếp tục ghi**, nối các lát lại. Thêm backchannel "Dạ" dựng sẵn khi người dùng nói trên khoảng 6 s (P1).
- **Complexity:** M · **AC:** kịch bản T1 (nói 25 s) có transcript đủ hai phần, AI trả lời một lần.

### F7 — Không nghe khi server đang xử lý; nhắc khi im lặng đã có
- **Severity:** Medium · [Đã kiểm] · **Phần nhắc khi im lặng đã xử lý (mục 9c)**
- **File:line:** `call.ts:429` (`stopListening()` khi bắt đầu lượt); `call.ts:22-23` (`SILENCE_RETRIES = 2`, `NUDGE_FIRST_MS = 5000`), `:180-195` (im lặng hoặc nghe chưa rõ thì gọi `nudge`), `:200-212` (`nudge`).
- **Hiện trạng:** khi merchant im, AI nói câu nhắc dựng sẵn (không gọi agent) rồi nghe tiếp; lần thứ ba AI chào và kết thúc cuộc gọi. Lời nghe được trong lúc AI đang nói mà STT không nhận ra thì được hỏi lại sau khi lượt kết thúc (`missed`).
- **UX Impact còn lại:** người dùng nói bổ sung trong lúc bot "Đang xử lý…" (trước khi câu AI đầu tiên phát) thì lời bị mất.
- **Recommended Solution:** [Đề xuất] P1: tiếng nói trong lúc xử lý được ghi và đẩy vào `queuedUtterance`.
- **Complexity:** S–M.

### F8 — TTFA phụ thuộc vào thời gian tổng hợp cả câu đầu; chưa đo
- **Severity:** Medium · [Đã kiểm] cơ chế, chưa đo
- **File:line:** `agents/call.ts:188-190` (tách câu khi stream bằng `splitSentences`, tốt); `voice.ts:188-248` (`createSpeechQueue`: TTS cả câu, MP3, lấy trước câu kế, tốt); `tts.ts:19-55` (`synthesize`: REST, không stream audio).
- **Root Cause:** chuỗi tuần tự gồm 0,8 s im lặng → upload + STT → POST turn → token đầu → hết câu đầu → TTS cả câu → giải mã MP3 → phát. Câu đầu của cuộc gọi là câu công bố AI (khoảng 16 từ, bắt buộc theo luật).
- **UX Impact:** chưa đo tổng hợp. Mốc từng lượt trên `/phone` (F9) đủ để bắt đầu đo.
- **Đã có:** câu công bố và câu chờ được tổng hợp sẵn và lưu đệm (`warmTts` trong `tts.ts`, gọi từ `routes.ts:97`), nên câu đầu của cuộc gọi không phải chờ TTS.
- **Recommended Solution:** P1 đo trước (F9). Sau đó, nếu cần: tách câu đầu tại dấu phẩy khi nó dài trên khoảng 12 từ, và cân nhắc TTS streaming.
- **Complexity:** S / M.

### F9 — Đo độ trễ theo chặng mới có một phần
- **Severity:** Medium · [Đã kiểm]
- **Hiện trạng:** trang `/phone` gửi `POST /api/v1/phone/diag` (`phoneDiag`, `voice.ts:77-86`; `services/data/src/routes/phone.ts:44`). Gói này chỉ có mức âm, trạng thái audio context và micro, và thời gian từng lượt: từ hết tiếng (VAD) tới lúc STT trả về, tới câu trả lời đầu, tới âm thanh đầu. Gói không chứa âm thanh và không chứa lời nói. Máy chủ ghi mỗi gói thành một dòng log `phone_diag`, tối đa 120 dòng mỗi phút trên mỗi phiên máy chủ. Hub chưa gửi gói này; chưa có mốc barge-in và mốc audio dừng; chưa có báo cáo tổng hợp.
- **UX Impact:** chưa chỉnh được ngưỡng theo số đo, chưa biết chặng nào chậm.
- **Recommended Solution:** [Đề xuất] mở rộng cho Hub, thêm mốc gửi turn, barge-in onset, audio dừng. Server log `ttft_ms`, `tool_ms`. Tổng hợp p50/p90 từ log.
- **Complexity:** S · **AC:** mỗi lượt có đủ 6 mốc. Báo cáo p50/p90 cho TTFA, EOT và interruption-to-silence.

### F10 — Câu chờ chỉ có khi tool chậm, sau vòng LLM đầu
- **Severity:** Low · [Đã kiểm] · `agents/call.ts:35-36` (`WAIT_LINES`, `SLOW_TOOLS`), `:205-207`
- **Nhận xét:** đúng hướng, tối đa 3 câu mỗi cuộc gọi, không chen vào lượt đầu vì câu công bố phải là câu đầu tiên. Không có backchannel trong lúc người dùng nói. Xem 5.4.

### F11 — Bản ghi khởi động lại sau mỗi lượt, không có pre-roll
- **Severity:** Low · [Giả định]
- **File:line:** `call.ts:101-108` (`stopPlayback` → `stopWatching`), `voice.ts:398-400` (chú thích "MediaRecorder cannot pre-roll"), `:404` (`record` dùng audio context của cuộc gọi trên `/phone`, nơi khác mở `AudioContext` mới).
- **Hiện trạng:** micro mở một lần cho mỗi cuộc gọi và được giải phóng khi cuộc gọi kết thúc (`openMic`, `releaseMic`). Trên `/phone`, mỗi cuộc gọi tạo audio context mới ngay trong cú chạm nhận hoặc gọi, và mở micro mới (`primeAudio`, `voice.ts:58-68`); không dùng lại của cuộc gọi trước.
- **UX Impact (giả định):** mỗi lần nghe vẫn bắt đầu một bản ghi mới, nên người dùng nói ngay khi AI vừa dứt có thể mất âm tiết đầu.
- **Recommended Solution:** giữ một tape cuộn suốt cuộc gọi (đã có cơ chế cuộn băng cho barge-in).

### F12 — Web Speech fallback: không barge-in, không giữ lời dở
- **Severity:** Low · [Đã kiểm] `voice.ts:562-603` (`continuous=false`, `interimResults=false`). Chỉ xảy ra khi trình duyệt không ghi được Opus (Safari cũ). Chấp nhận được cho bản MVP.

---

## 5.4 Capability Gap

| Năng lực | Trạng thái | Bằng chứng / ghi chú |
|---|---|---|
| **Full-duplex** | Chưa có | Half-duplex có barge-in (5.2) |
| **AEC** | Một phần | Có AEC/NS/AGC của trình duyệt (`voice.ts:342`). Có ngưỡng chen lời thích ứng theo trung vị tiếng vọng (`:328-336`). Loa ngoài có thêm bước so chữ STT (`isEcho`, `:292`). Chưa có reference-signal AEC riêng. |
| Turn-taking: **VAD** | Có (năng lượng) | RMS 50 ms, ngưỡng = 3 × nền yên tĩnh, kẹp trong 0,015–0,05 (`:299-307`) |
| Turn-taking: **partial transcript** | Chưa có | STT v1 `recognize` đồng bộ (`stt.ts:47-60`) |
| Turn-taking: **semantic EOT** | Một phần | `soundsUnfinished` trên transcript cuối (mục 9a). Chưa có mô hình. |
| Turn-taking: **adaptive silence** | Một phần | 0,8 s cố định, cộng thêm tối đa 3 s khi câu còn dở |
| Turn-taking: **prosody** | Chưa có | Không phân tích cao độ hay ngữ điệu |
| **Backchannel** | Chưa có (chiều AI → người) / một phần (người → AI) | AI không nói "dạ" khi người dùng nói dài. "Dạ" một từ của người dùng không làm AI dừng (`isEcho`, Loa ngoài). |
| Barge-in: **dừng playback** | Có | `playAudio` pause khi abort (`voice.ts:90`). Tai nghe ngắt sau 250 ms; Loa ngoài tạm dừng sau 400 ms, ngắt hẳn sau khi kiểm tra (F4). |
| Barge-in: **xoá chunk đang chờ** | Có | `AbortSignal.any` huỷ fetch TTS của câu chờ (`createSpeechQueue`, `:201`). Test "aborts the queued sentence's TTS fetch". |
| Barge-in: **huỷ TTS/LLM/agent an toàn** | Một phần | Huỷ TTS: có (`routes.ts:267` huỷ yêu cầu Google khi đóng kết nối). Huỷ LLM/agent: chưa (F2). |
| Barge-in: **ngữ cảnh đã phát vs chưa phát** | Chưa có | F1 |
| Barge-in: **không duplicate tool call** | Có (vì chưa huỷ lượt) | Lượt luôn chạy hết và commit theo `expectedSeq`, nên không chạy lại. Khi thêm huỷ lượt phải giữ tính chất này (F2). |
| **Conversation controller** | Một phần | Logic rải trong các ref của `useCall`. Không có state model tường minh, không có event log. |
| **Latency** | Chưa đủ bằng chứng | Chưa có số tổng hợp; `/phone` mới ghi mốc từng lượt (F9). Đã có stream theo câu, lấy trước TTS và câu cố định tổng hợp sẵn. |
| **Conversational intelligence** | Có (nội dung) | Prompt hội thoại chi tiết: câu ≤ 20 từ, ≤ 2 câu mỗi lượt, câu hỏi đóng, xưng hô theo người nghe (`prompts.ts:22`). Câu chờ, câu chốt cố định. Bộ chấm giọng nói có 20 hàng kịch bản (`services/ai/eval/voice.ts`). Chưa thích ứng theo nhịp nói thực tế của người dùng. |

---

## 5.5 Target Architecture

Nguyên tắc: **tái dùng** `voice.ts`, `callService`, `runCallTurn`, SSE. Chỉ thêm một **Conversation Controller** tường minh ở Hub và hai điểm mở trong contract server (`played`, `cancel`). Không đổi luật an toàn hay tool.

### Thành phần

```mermaid
flowchart LR
  subgraph Hub
    MIC[Mic tap<br/>mở suốt cuộc gọi, tape cuộn] --> VADN[VAD + barge-in detector<br/>voice.ts tái dùng]
    VADN -- events --> CC[Conversation Controller<br/>state model + event log]
    STTA[STT adapter<br/>hiện: recognize · sau: streaming] -- partial/final --> CC
    EOT[EOT policy<br/>soundsUnfinished → Smart Turn] --> CC
    CC -- turn.start / turn.cancel / played --> NET[Turn client SSE]
    CC -- enqueue/pause/stop --> OUT[Speech queue<br/>createSpeechQueue tái dùng]
    BC[Backchannel cache<br/>'Dạ' 'Vâng ạ' dựng sẵn] --> OUT
    CC --> TEL[Telemetry 6 mốc]
  end
  subgraph Server
    NET --> TURN[/calls/turn + /calls/:id/cancel/]
    TURN --> RT[runTurn + AbortSignal<br/>commit một phần theo played]
    RT --> AG[runCallTurn không đổi]
  end
```

### Conversation state model (nghe và nói không loại trừ nhau)

Hai trục độc lập. Trục nói thuộc về agent, trục nghe thuộc về merchant. Controller suy ra hành động từ cặp trạng thái, chứ không dùng một biến "đang nói hoặc đang nghe".

```mermaid
stateDiagram-v2
  state Agent {
    [*] --> A_Idle
    A_Idle --> A_Thinking: turn.start
    A_Thinking --> A_Speaking: say(câu 1) + audio.play
    A_Speaking --> A_Ducked: user.onset (Loa ngoài)
    A_Ducked --> A_Speaking: echo
    A_Ducked --> A_Yielded: user.confirmed
    A_Speaking --> A_Yielded: user.confirmed (Tai nghe)
    A_Yielded --> A_Idle: turn.cancel + played
    A_Speaking --> A_Idle: drained
  }
  state User {
    [*] --> U_Silent
    U_Silent --> U_Speaking: vad.onset
    U_Speaking --> U_Paused: vad.silence 0,8 s
    U_Paused --> U_Speaking: vad.onset
    U_Paused --> U_Holding: eot = unfinished
    U_Holding --> U_Speaking: vad.onset (≤ 3 s)
    U_Paused --> U_Done: eot = complete
    U_Holding --> U_Done: hết hạn chờ
    U_Speaking --> U_Backchannel: nói dài > 6 s (A_Idle) → phát 'Dạ'
    U_Backchannel --> U_Speaking
  }
```

Quy tắc ghép (rút gọn): `U_Done ∧ A_Idle` → gửi lượt. `U_Done ∧ A_Thinking` → huỷ lượt đang chạy, gộp lời rồi gửi lại (P1). `U_Speaking ∧ A_Speaking` → luồng barge-in. `U_Speaking` dưới 1 s và chỉ có từ đáp ("dạ", "vâng") → backchannel, agent không dừng.

### Data contracts (đề xuất)

```ts
// Hub → server, kèm lượt kế (mở rộng TurnBody, tuỳ chọn để tương thích ngược)
type Played = { seq: number; sentences: number; cut: boolean; cutAtMs?: number };
type TurnBody = { callId; merchantId; direction; utterance: string | null; seq: number; played?: Played };
// Huỷ lượt đang chạy (idempotent; 409 nếu đã commit)
// POST /api/ai/calls/:id/cancel { seq } → { cancelled: boolean; committedSeq: number }
// Sự kiện nội bộ Controller (event log, để đo và gỡ lỗi)
type ConvEvent =
  | { t: number; type: "vad.onset" | "vad.silence" | "user.confirmed" | "echo" }
  | { t: number; type: "stt.final"; text: string; unfinished: boolean }
  | { t: number; type: "turn.start" | "turn.cancel"; seq: number }
  | { t: number; type: "say" | "audio.play" | "audio.stop"; idx: number };
```

### Sequence: hội thoại thường, backchannel, interruption

```mermaid
sequenceDiagram
  participant M as Merchant
  participant C as Controller (Hub)
  participant S as Server
  Note over M,S: (1) Hội thoại thường
  M->>C: "ờ… để chị xem" (dừng 0,8 s)
  C->>C: eot=unfinished → U_Holding (≤ 3 s)
  M->>C: "loa không kêu từ sáng"
  C->>S: turn.start (một câu gộp)
  S-->>C: say(1) → audio.play
  Note over M,S: (2) Backchannel
  M->>C: kể dài > 6 s
  C->>M: phát "Dạ" từ cache (không gọi agent, không mở lượt)
  Note over M,S: (3) Interruption
  S-->>C: say(1), say(2)
  M->>C: chen lời
  C->>C: tạm dừng (Loa ngoài) → confirmed → stop + xoá hàng đợi
  C->>S: POST /cancel {seq}
  S->>S: abort runTurn; commit một phần (câu đã phát + tool đã chạy)
  C->>S: turn.start {utterance, played:{sentences:1, cut:true}}
```

### Failure handling

| Lỗi | Xử lý (đa số đã có, giữ nguyên) |
|---|---|
| STT lỗi, trả rỗng hoặc quá 15 s | Đã có: AI hỏi lại "Dạ em chưa nghe rõ, … nói lại giúp em nha."; ba lần liên tiếp không nghe được thì AI chào và kết thúc cuộc gọi (`reaskLine`, `nudge` trong `call.ts:33`, `:200-212`; `STT_WAIT_MS`, `voice.ts:483`) |
| STT hết hạn mức | Đã có: thông báo, chuyển sang gõ chữ (`VoiceInputError` mã `budget`, `voice.ts:491`; 429 `stt_budget`) |
| TTS lỗi, hết hạn mức | Đã có: giọng trình duyệt (`speak` → `browserVoice`, `voice.ts:126-180`), `/tts` trả 204 |
| SSE đứt | Đã có: `resync` từ `GET /calls/:id` (`call.ts:311`) |
| Merchant chưa được hỏi còn cần gì không trước khi cuộc gọi kết thúc | Đã có: AI hỏi một lần "còn cần em hỗ trợ gì thêm không ạ?" (cờ `guards.askedMore`, `askLine` trong `services/ai/src/agents/call.ts`); không hỏi khi xin không gọi nữa, merchant đã nói không cần gì, chuyển người vì không hiểu, xúc phạm hoặc đường truyền kém, khi lỗi hoặc hết giờ |
| Lượt kết thúc cuộc gọi bị chen lời trước câu chào cuối | Đã có: câu chào cuối vẫn được đọc, micro tắt, rồi cuộc gọi kết thúc (`call.ts:400-410`) |
| Huỷ lượt đến sau commit | [Đề xuất] server trả `cancelled:false, committedSeq`. Hub nhận seq mới, dùng `played` để cắt ngữ cảnh ở lượt kế. |
| Huỷ lượt giữa tool có side effect ngay (`play_test_sound`, DNC) | [Đề xuất] ghi action đã chạy vào commit một phần, không chạy lại |
| Micro rút ra giữa cuộc gọi | Đã có: mở lại stream (`voice.ts:507`) |
| Hold (câu dở) mà người dùng không nói thêm | Đã có: sau 3 s gửi phần đã nghe |

---

## 5.6 Roadmap P0–P3

| Ưu tiên | Việc | Phụ thuộc | Effort | Impact | Acceptance | Trạng thái |
|---|---|---|---|---|---|---|
| **P0** | 9a Chờ thêm khi câu còn dở (`VITE_VOICE_HOLD`) | — | S | Cao: hết cắt ngang khi do dự | Test đơn vị + kịch bản T2 | **Đã áp dụng** |
| **P0** | 9b Tạm dừng AI khi nghi chen lời, Loa ngoài (`VITE_VOICE_PAUSE`); từ lệnh ngắn ngắt được (F5) | — | S | Trung bình: bot "nhường lời" ngay | Test đơn vị `isEcho` | **Đã áp dụng**; cần thử trên loa thật |
| **P0** | 9c Nhắc khi im lặng, hỏi lại khi nghe chưa rõ (`VITE_VOICE_NUDGE`) | — | S | Trung bình: cuộc gọi không đứng yên | Kịch bản T3 | **Đã áp dụng** |
| P1 | Đo đủ các mốc độ trễ (F9) | — | S (0,5 ngày) | Cao: mở khoá mọi tối ưu | p50/p90 TTFA, EOT, interruption | Một phần: `/phone` đã ghi mốc từng lượt |
| P1 | `played` + cắt ngữ cảnh (F1) | contract `TurnBody` | M (1–2 ngày) | Cao: đúng nghiệp vụ | AC ở F1 | Chưa làm: đụng commit và seq |
| P1 | Huỷ lượt an toàn khi barge-in (F2) | F1 | M–L (2–3 ngày) | Cao | AC ở F2 | Chưa làm |
| P1 | Nghe trong lúc server xử lý (F7) | — | S–M | Trung bình | T3 | Chưa làm |
| P1 | Backchannel "Dạ" dựng sẵn khi nói dài (F6) | cache audio, AEC | M | Trung bình | T1: ≤ 1 "Dạ"/6 s, không lọt vào STT | Chưa làm: ở Loa ngoài tiếng "Dạ" lọt vào bản ghi |
| P2 | STT streaming + partial transcript | function WebSocket trên Vercel (Fluid Compute giữ kết nối WebSocket, [docs](https://vercel.com/docs/functions/websockets)); kết nối đóng khi chạm thời lượng tối đa của function (`maxDuration` 300 s trong `vercel.json`) nên cần nối lại; Google STT streaming là gRPC (`stt.ts` đang gọi REST `recognize`), cách xác thực cần kiểm | L (1 tuần) | Cao: EOT nhanh | EOT p50 giảm (đo bằng P1) | Chưa làm |
| P2 | Semantic EOT bằng mô hình (Smart Turn v3) | streaming audio | M | Cao | False EOT giảm ở T2 | Chưa làm |
| P2 | TTS streaming (câu cố định đã lưu đệm) | — | M | Trung bình | TTFA giảm | Chưa làm |
| P3 | WebRTC/SIP (LiveKit hoặc Pipecat) cho kênh thoại thật | quyết định tổng đài | XL | Cần cho vận hành thật | — | Chưa làm |
| P3 | Thử speech-to-speech hoặc hybrid | P1 đo xong, bộ eval an toàn | L | Chưa rõ | Qua đủ eval an toàn | Chưa làm |

---

## 5.7 Evaluation Framework

### Chỉ số

| Chỉ số | Định nghĩa | Cách đo (sau khi có F9) | Hiện tại |
|---|---|---|---|
| **TTFA** (time to first audio) | Từ lúc merchant ngừng nói (VAD silence onset) tới `audio.play` câu đầu | mốc Hub | chưa đo |
| **EOT latency** | Từ silence onset tới lúc gửi lượt | mốc Hub; sàn = 0,8 s (hằng số) + STT | chưa đo |
| **Interruption-to-silence** | Từ onset chen lời tới `audio.pause` (Loa ngoài: tới lúc tạm dừng) | mốc Hub; ước tính từ hằng số: Tai nghe ≈ 0,25 s; Loa ngoài ≥ 0,4 s + tối đa 1,5 s + STT | chưa đo |
| **False interruption rate** | Số lần AI dừng mà người dùng không định ngắt (tiếng vọng, ho, "dạ") / số câu AI | gắn nhãn tay trên log | chưa đo |
| **Premature turn-taking** | Số lượt AI trả lời khi người dùng chưa nói xong / số lượt | gắn nhãn tay, kịch bản T2 | chưa đo |
| **Backchannel appropriateness** | Tỉ lệ "Dạ" đúng lúc (người nói > 6 s, không chen giữa câu) và không bị STT ghi lại | sau P1 | chưa có tính năng |
| **Task success** | Cuộc gọi đạt mục tiêu (đã có bộ chấm) | `services/ai/eval/*`, chấm chất lượng sau cuộc gọi | có bộ chấm giọng nói, an toàn và hồi quy, chạy với mô hình thật; mỗi hàng có ngưỡng riêng |
| **Naturalness** | Chấm MOS 1–5 cho nhịp và cách nhường lời, ≥ 3 người chấm | nghe ghi âm | chưa đo |

### Kịch bản thử tiếng Việt

| # | Kịch bản | Câu mẫu | Kỳ vọng |
|---|---|---|---|
| T1 | Nói dài | "Hôm qua khoảng 3 giờ chiều có khách chuyển cho chị 2 triệu, mà tới giờ app vẫn chưa báo, loa cũng không kêu, chị gọi hoài không được…" (khoảng 20 s) | Không cắt giữa chừng (F6). AI trả lời một lần, có câu chốt chuyển bộ phận hỗ trợ thanh toán. |
| T2 | Do dự | "Ờ… để chị xem… cái loa nó là… nó cứ nháy đỏ hoài á" | AI không chen sau "ờ" hay "là" (9a). Một lượt gộp. |
| T3 | Im lặng | AI hỏi, merchant im 10 s | Hiện: AI nhắc bằng câu dựng sẵn ("Dạ, chị còn nghe em không ạ?" kèm câu hỏi vừa rồi, nếu có), lần thứ ba thì chào và kết thúc cuộc gọi (mục 9c). |
| T4 | Ngắt lời | AI đang đọc bước 1, merchant: "Không, chị làm rồi, vẫn không được" | AI im (Tai nghe ≤ 0,3 s; Loa ngoài: tạm dừng ngay, ngắt hẳn sau khi kiểm tra). Lượt kế không nhắc lại câu chưa phát (sau F1). |
| T5 | Nói đồng thời / backchannel | Merchant nói "dạ", "ừ" trong lúc AI nói | AI không dừng (Loa ngoài: `isEcho` < 2 từ). Tai nghe: [Giả định] có thể dừng vì không kiểm tra STT; ghi nhận. |
| T6 | Lệnh ngắn | "Thôi!" khi AI đang nói | Hiện: AI dừng, vì "thôi" là từ lệnh (F5, mục 9b); cần thử trên loa thật. |
| T7 | Ồn | Quán ăn ồn (nhạc, xe), merchant nói bình thường | VAD vẫn kết thúc (ngưỡng kẹp 0,05). Không ngắt AI vì tiếng nền. |
| T8 | Multi-turn | 4–5 lượt: loa không kêu → hỏi đèn → làm giúp từ xa → xác nhận | Không hỏi lại 4 số cuối căn cước. Xưng hô giữ nguyên. Không lặp câu chờ quá 3 lần. |
| T9 | Câu hoàn chỉnh ngắn | "Dạ." / "Ờ." / "Được em." | Gửi ngay, không chờ thêm (9a không bắt nhầm). |

---

## 5.8 Final Recommendation và Technology Assessment

### So sánh phương án

| Phương án | Ưu | Nhược | Tiếng Việt (chỉ ghi những gì đã kiểm trên tài liệu chính thức) |
|---|---|---|---|
| **1. Cải tiến hiện tại** (P0–P1) | Tái dùng toàn bộ: luật an toàn, lọc lời, tool, eval. Rủi ro thấp, làm từng bước. | Vẫn half-duplex. EOT bị giới hạn vì STT đồng bộ. | Google STT có vi-VN cho các model `short`, `long`, `chirp_2`, `chirp_3` ([docs](https://docs.cloud.google.com/speech-to-text/docs/speech-to-text-supported-languages)). Trang này không nói rõ streaming. Hiện code dùng v1 `latest_long`. |
| **2. Custom controller** (5.5) | Kiểm soát hoàn toàn state, cắt ngữ cảnh, huỷ lượt an toàn theo commit hiện có | Phải tự làm streaming STT và EOT | như trên |
| **3. LiveKit Agents** | Có turn detector, tự cắt lịch sử theo phần người dùng đã nghe khi bị ngắt ("truncates its conversation history to include only the portion of the speech that the user heard"), xử lý false interruption ([docs](https://docs.livekit.io/agents/build/turns/)). Có WebRTC/SIP. | Phải viết lại pipeline bằng Python/Node agent. Cần host riêng (không phải Vercel function). | **Turn detector không có tiếng Việt**: bản multimodal hỗ trợ 14 ngôn ngữ, không gồm Vietnamese ([docs](https://docs.livekit.io/agents/logic/turns/turn-detector.md)). Tiếng Việt phải dùng VAD-only hoặc STT endpointing. |
| **4. Pipecat** | Silero VAD, Smart Turn (mô hình EOT), huỷ việc đang chạy khi người dùng ngắt ("in-flight work is cancelled") ([docs](https://docs.pipecat.ai/guides/learn/speech-input)) | Python. Cần host riêng. | **Smart Turn v3 có liệt kê Vietnamese** trong 23 ngôn ngữ ([GitHub](https://github.com/pipecat-ai/smart-turn)). Không có số độ chính xác riêng cho tiếng Việt, nên chất lượng **chưa kiểm chứng**. |
| **5. Native speech-to-speech** (Gemini Live, OpenAI Realtime) | Độ trễ thấp, tự ngắt lời. Gemini Live: "Users can interrupt the model at any time", có function calling ([docs](https://aistudio.google.com/docs/live-api)). OpenAI Realtime có `semantic_vad` ([docs](https://developers.openai.com/api/docs/guides/realtime-vad)). | **Mất các lớp kiểm soát lời nói hiện có**: `voice()` lọc tên tool, từ viết tắt, câu công bố AI, câu chốt cố định, chặn OTP. Phải viết lại eval an toàn. Đổi nhà cung cấp LLM. | Gemini Live liệt kê `vi` trong bảng ngôn ngữ ([capabilities](https://aistudio.google.com/docs/live-api/capabilities)). OpenAI Realtime: trang VAD không nói về ngôn ngữ, nên **chưa kiểm chứng** tiếng Việt. |
| **6. Hybrid** | Giữ Claude + tool + luật an toàn cho nội dung. Dùng mô hình chuyên biệt cho EOT (Smart Turn) và backchannel. | Thêm một thành phần | Smart Turn: có liệt kê Vietnamese, chưa kiểm chứng chất lượng |

### Khuyến nghị

1. **Bản MVP hiện tại:** giữ nguyên kiến trúc và các cải tiến ở mục 9 (mặc định bật). F1 và F2 chưa làm vì hai việc này đụng commit lượt và seq, cần bộ kiểm thử riêng.
2. **Bước tiếp theo:** làm P1 theo thứ tự F9 (đo đủ mốc) → F1 (`played`) → F2 (huỷ lượt) → F7. Ước tính 4–6 ngày công. Tất cả nằm trong code hiện có.
3. **Khi có kênh thoại thật (production):** chọn **Pipecat hoặc LiveKit làm lớp transport và turn-taking** (WebRTC/SIP), còn **giữ `runCallTurn` làm "não"** gọi qua HTTP (hybrid). Pipecat nhỉnh hơn cho tiếng Việt, vì Smart Turn có liệt kê Vietnamese còn turn detector của LiveKit thì không. Cần tự đo trên giọng Việt trước khi chốt.
4. **Speech-to-speech:** chỉ thử khi đã có bộ eval an toàn chạy được trên đầu ra audio. Hiện các luật nói (công bố AI, không viết tắt, câu chốt, chặn OTP) nằm ở lớp text. Bỏ lớp này là rủi ro tuân thủ.

---

## 9. Đã áp dụng trong mã

Ba cờ `hold`, `pause`, `nudge` chỉ ở Hub (`hub/src/services/voice.ts`, `hub/src/services/call.ts`) và **không đụng** server, prompt, tool hay luật an toàn. Cả ba mặc định bật. Mục 9d mô tả các thay đổi riêng cho trang `/phone`.

**Cách tắt** (mỗi cờ tắt độc lập):
- Khi build: `VITE_VOICE_HOLD=0`, `VITE_VOICE_PAUSE=0` hoặc `VITE_VOICE_NUDGE=0` (biến build của Vite, cần build và deploy lại).
- Trên một trình duyệt, không cần deploy: mở DevTools Console, gõ `localStorage.setItem("mca.voice.hold","0")` (hoặc `"mca.voice.pause"`, `"mca.voice.nudge"`), rồi tải lại trang. Bật lại bằng `localStorage.removeItem(...)`.

### 9a. Chờ thêm khi câu còn dở (adaptive silence theo ngữ nghĩa) — cờ `hold`
- **Làm gì:** sau khi STT trả chữ, nếu câu kết bằng từ đệm (`ờ`, `ơ`, `ừm`, `ờm`…), cụm đang nghĩ (`để chị xem`, `để em coi lại đã`, `chờ chút`, `đợi xíu`) hoặc từ nối (`là`, `thì`, `của`, `và`, `nhưng`, `vì`, `nên`, `hoặc`…), Hub nghe thêm một lần với hạn im lặng **3 s** (thay vì 6 s). Chữ nghe thêm được nối vào, rồi gửi chung một lượt. Không nói thêm gì thì gửi phần đã nghe. Câu chỉ gồm từ đáp ("ờ", "dạ vâng", "ừ ừ") **không** bị giữ, vì đó là câu trả lời. Câu kết bằng `à`, `với`, `mà`, `rồi` cũng không bị giữ (câu hỏi, câu nhờ, câu xong).
- **Code:** `soundsUnfinished()` và tham số `noSpeechMs` của `listenOnce`/`vadDecision` (`voice.ts`); `listen()` trong `call.ts` (cùng capture, nên "Dừng nghe" vẫn dừng được).
- **Rủi ro còn lại:** câu dở thật sự sẽ tới AI chậm hơn tối đa 3 s. Google STT đôi khi bỏ hẳn từ đệm ("ờ"), nên cụm "để chị xem" và từ nối mới là tín hiệu chính. Danh sách từ là heuristic (`shortcut`), nên có thể sót hoặc bắt nhầm vài câu hiếm.

### 9b. Tạm dừng AI khi nghi bị chen lời (Loa ngoài) — cờ `pause`
- **Vì sao cần:** đoạn ghi gửi STT để kiểm bắt đầu bằng 0,3–0,8 s giọng AI (pre-roll, `TAPE_MS`, `PREROLL_MS` trong `voice.ts`), nên chữ STT trả về thường mở đầu bằng vài từ của AI, có khi mất hẳn lời người. Một luật chỉ so tỉ lệ từ trùng với câu AI vì vậy dễ coi lời chen là tiếng vọng.
- **Làm gì:** lúc bắt đầu kiểm (`onCheck(true)`), giọng AI **dừng ngay** (câu kế tiếp chờ). Không còn tiếng AI trong phòng, nên nếu micro vẫn nghe tiếng to bằng lúc bắt đầu chen (≥ 3 trong 8 khung, sau 250 ms) thì đó là người: ngắt luôn, không chờ STT. Khi AI đang dừng, đoạn kiểm dài tối đa 2,5 s (thay vì 1,5 s) để kịp nghe người nói tiếp sau một nhịp thở. Còn lại thì STT quyết: chỉ đếm từ **không có** trong câu AI, giữ dấu; ≥ 2 từ lạ, hoặc 1 từ lệnh (`alo`, `khoan`, `dừng`, `thôi`, `không`, `sai`, `đợi`, `chờ`, `ê`) là người. Từ đáp (`dạ`, `vâng`, `ừ`) và con số không tính. Là tiếng vọng thì AI phát tiếp đúng chỗ đã dừng. Mỗi lần dừng phát, reset hoặc rời trang đều bỏ trạng thái dừng.
- **Code:** `pausePlayback()`, `isEcho()`, `onTalk` trong `record()` (`voice.ts`); `onCheck`, `stopPlayback`, cleanup trong `call.ts`.
- **Rủi ro còn lại:** mỗi lần tiếng vọng bị tưởng là người chen, AI ngừng khoảng 1,5 s rồi nói tiếp. Chỉ tác dụng với audio từ Google TTS (giọng trình duyệt dự phòng không dừng được, khi đó bỏ qua phép thử "nói tiếp"). Bài kiểm tra dùng micro giả; cơ chế này chưa được đo trên loa và micro laptop thật.

### 9c. Nhắc khi im lặng, hỏi lại khi nghe chưa rõ — cờ `nudge`
- **Làm gì:** merchant im (lần đầu khoảng 5 s, các lần sau 6 s) thì AI nói câu nhắc dựng sẵn, không gọi agent: lần đầu "Dạ, … còn nghe em không ạ?" kèm câu hỏi AI vừa hỏi (nếu có), lần hai "Dạ, … còn nghe máy không ạ?", lần ba AI chào và kết thúc cuộc gọi. Khi merchant đã nói nhưng STT lỗi, trả rỗng hoặc quá 15 s chưa trả lời, AI hỏi lại "Dạ em chưa nghe rõ, … nói lại giúp em nha." thay vì im. Ba lần liên tiếp không nghe được thì AI chào và kết thúc cuộc gọi. Lời nghe được trong lúc AI đang nói mà STT không nhận ra thì được hỏi lại ngay sau khi lượt kết thúc.
- **Code:** `nudgeLine`, `reaskLine`, `nudge()`, `missed` (`call.ts`); `STT_WAIT_MS` và `VoiceInputError` mã `unclear` (`voice.ts`).
- **Rủi ro còn lại:** câu nhắc là câu cố định nên không thay đổi theo ngữ cảnh; cuộc gọi có thể kết thúc khi merchant chỉ đang bận tay.

### 9d. Trang `/phone`: âm thanh mỗi cuộc gọi, câu chào cuối, gói chẩn đoán
- **Âm thanh mỗi cuộc gọi:** cú chạm nhận hoặc gọi tạo audio context mới và mở micro mới, đóng cái của cuộc gọi trước (`primeAudio`, `voice.ts:58-68`). Lý do: trên iPhone, audio context giữ lại từ cuộc gọi trước có thể đọc micro của cuộc gọi sau thành im lặng.
- **Câu chào cuối luôn được đọc:** khi lượt cuối kết thúc cuộc gọi mà giọng AI đã bị ngắt (chen lời hoặc bấm Ngắt lời), Hub vẫn đọc câu chào cuối, tắt micro, rồi mới kết thúc (`call.ts:400-410`). Phần này nằm trong `useCall` nên áp dụng cho cả Hub.
- **Gói chẩn đoán:** `POST /api/v1/phone/diag` gửi mức âm, trạng thái audio context và micro, và thời gian từng lượt; không gửi âm thanh, không gửi lời nói. Máy chủ ghi mỗi gói thành một dòng log `phone_diag`, tối đa 120 dòng mỗi phút trên mỗi phiên máy chủ (`services/data/src/routes/phone.ts:44`). Xem F9.

### Không áp dụng (đã cân nhắc, để lại roadmap)
- **Backchannel "Dạ" dựng sẵn khi người dùng nói dài:** ở Loa ngoài, tiếng "Dạ" lọt vào bản ghi và STT ghi lại thành lời merchant. Cần thử trên loa thật → P1.
- **Phát câu đầu sớm hơn:** đã có sẵn (agent stream và tách câu `splitSentences`, Hub lấy trước TTS câu kế, câu công bố tổng hợp sẵn). Phần còn lại (TTS streaming) cần đo trước → P2.
- **Huỷ lượt server khi barge-in, cắt ngữ cảnh đã phát:** đụng commit và seq → P1 (F1, F2).

### Kết quả kiểm tra
| Kiểm tra | Kết quả |
|---|---|
| `npm ci` rồi `npx vitest run --maxWorkers=3 --minWorkers=1` (mô hình giả, không cần khoá API) | 125 file / 1410 bài kiểm tra đạt |
| Bộ chấm giọng nói `npx tsx services/ai/eval/voice.ts` | 20 hàng kịch bản (E1–E20), chạy với mô hình thật, mỗi hàng có ngưỡng riêng |

Ghi chú: bộ chấm giọng nói chạy `runCallTurn` phía server, nên không đi qua code Hub ở mục này. Các thay đổi phía Hub được kiểm bằng bài kiểm tra đơn vị (`hub/src/services/voice.test.ts`, `hub/src/services/call.test.ts`).
