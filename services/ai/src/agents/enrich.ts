// Cập nhật hồ sơ (Enrich): after a call, one structured call reads the transcript and returns what the data service writes back (summary, outcome, scoring fields).
import { z } from "zod";
import { CALL_OUTCOMES, CALL_TOPICS, DEVICE_CONFIRMATIONS, SIGNAL_ANSWERS, vnTime, type CallRecord, type EnrichResult, type MerchantProfile, type SignalAnswers, type VoiceShift } from "@mca/shared";
import { clip } from "../lib/clip.js";
import type { Llm } from "../llm.js";
import { VOICE_LEVELS, voiceCard } from "../voiceCard.js";

// summary has no .max: the API doesn't enforce it and a longer answer would make parse throw; we truncate instead.
export const EnrichSchema = z.object({
  issue: z.enum(["payment_status", "soundbox", "account_hkd", "complaint", "none"]),
  actionTaken: z.string(), selfResolved: z.boolean(), selfServiceOutcome: z.enum(["not_attempted", "succeeded", "failed"]), needsHuman: z.boolean(), summary: z.string(),
  sentiment: z.enum(["positive", "neutral", "negative"]), satisfaction1to5: z.number().int().min(1).max(5).nullable(),
  doNotCallRequested: z.boolean(),
  // scoring signals (written back to master data); null = not observed in this call
  listener: z.enum(["owner", "family", "staff", "unknown"]),
  stepsDone: z.number().int().min(0).max(20).nullable(), stepsTotal: z.number().int().min(0).max(20).nullable(),
  helpPhrase: z.enum(["self", "guided", "cannot"]).nullable(),
  issueDescription: z.enum(["specific", "symptom", "vague"]).nullable(),
  // what the merchant said about the speaker; shop temporarily closed (reason + reopen date YYYY-MM-DD)
  deviceConfirmation: z.enum(DEVICE_CONFIRMATIONS).nullable(),
  shopClosed: z.object({ reason: z.string(), until: z.string().nullable() }).nullable(),
  // QA của cuộc gọi, chấm cùng lượt (không thêm lượt LLM)
  quality: z.object({ outcome: z.enum(CALL_OUTCOMES), handling: z.number().int().min(1).max(5), communication: z.number().int().min(1).max(5), rating: z.number().int().min(1).max(5),
    sentimentStart: z.enum(["positive", "neutral", "negative"]), topic: z.enum(CALL_TOPICS), insight: z.string() }),
  // answers to the asked signals (applyEnrich writes them into master data → the label re-scores) and the mid-call voice shift; null = none
  answers: z.object({ mapping: z.enum(SIGNAL_ANSWERS.mapping).nullable(), operator: z.enum(SIGNAL_ANSWERS.operator).nullable(), wifiSelf: z.enum(SIGNAL_ANSWERS.wifiSelf).nullable(),
    simRenewal: z.enum(SIGNAL_ANSWERS.simRenewal).nullable(), moneySelf: z.array(z.enum(SIGNAL_ANSWERS.moneySelf)).max(3).nullable(), hkdLink: z.enum(SIGNAL_ANSWERS.hkdLink).nullable() }).nullable(),
  voiceShift: z.object({ to: z.enum([...VOICE_LEVELS, "làm thay"]), reason: z.string() }).nullable(),
});

/** The owner check as the call's tools saw it, computed in code (the model only read raw tool lines and invented "từ chối xác minh"). */
export function verificationState(call: Pick<CallRecord, "actions">): string {
  const tries = call.actions.filter(a => a.tool === "verify_caller").map(a => /"verified":\s*true/.test(typeof a.result === "string" ? a.result : JSON.stringify(a.result ?? null)));
  return !tries.length ? "chưa thực hiện (merchant chưa đọc số nào)" : tries.includes(true) ? "đã xác minh" : `đọc sai ${tries.length} lần`;
}
/** A refusal the transcript never shows is not written: "từ chối xác minh căn cước" → "chưa xác minh căn cước" (always true when it was not verified). */
export const noInventedRefusal = (t: string) => t.replace(/(?:từ chối|không chịu|né tránh|không hợp tác)[^.;,]{0,50}?(?:xác minh|xác thực|căn cước|CCCD|số cuối)(?:[^.;,]{0,30}?(?:căn cước(?: công dân)?|CCCD|danh tính))?/giu, "chưa xác minh căn cước");
/** Insight is read by Telesale / Sale-FO and shown on the portal: business words only, whatever the model wrote. */
const PLAIN_WORDS: [RegExp, string][] = [[/\bHKD\b/g, "hộ kinh doanh"], [/\bFO\b/g, "nhân viên đến quán"], [/\bCCCD\b/g, "căn cước công dân"], [/\btickets?\b/gi, "yêu cầu hỗ trợ"], [/\bteam\b/gi, "bộ phận"],
  [/\bapp\b/gi, "ứng dụng"], [/\blinks?\b/gi, "đường dẫn"], [/\breset\b/gi, "khởi động lại"], [/\boffline\b/gi, "mất kết nối"], [/\bonline\b/gi, "đang kết nối"], [/\bagent\b/gi, "AI"]];
export const plainInsight = (s: string) => PLAIN_WORDS.reduce((t, [re, w]) => t.replace(re, w), s.split(/<[/a-z]/i)[0]!);

export async function enrichCall(llm: Llm, m: MerchantProfile, call: CallRecord, signal?: AbortSignal): Promise<EnrichResult> {
  const transcript = call.transcript.map(t => `${t.role === "agent" ? "AI" : "Merchant"}: ${t.text}`).join("\n");
  const actions = call.actions.map(a => `${a.tool} → ${JSON.stringify(a.result)}`).join("\n");
  // the starting voice of the call. shortcut: rebuilt from the profile Enrich gets (read after the call) and the call's own trigger ("scheduled" for reminder/Ops calls),
  // not the frozen call-start profile and purpose trigger the call used; they differ only if a write during the call changed the label
  const voice = voiceCard(m, call.direction, call.trigger, new Date(call.startedAt));
  const { stepsDone, stepsTotal, helpPhrase, issueDescription, deviceConfirmation, shopClosed, quality, answers, voiceShift, ...e } = await llm.parse({
    effort: "medium", schema: EnrichSchema, signal,
    system: `Bạn ghi nhận kết quả cuộc gọi chăm sóc merchant MoMo. Quy tắc:
- selfResolved = true CHỈ KHI merchant tự làm theo hướng dẫn/đường dẫn và vấn đề hết. AI làm thay (reset từ xa, gia hạn), chuyển người, hay hẹn FO → false.
- selfServiceOutcome là succeeded nếu merchant tự xử lý thành công, failed chỉ khi merchant thực sự đã thử và cách tự xử lý thất bại. AI làm thay, chuyển người ngay hoặc không có bằng chứng merchant thử thì ghi not_attempted.
- needsHuman = true khi có giao người (ticket, handoff) hoặc đề xuất FO; hoặc cuộc gọi bị cắt vì hết thời gian (AI nói "cuộc gọi đã hết thời gian") khi việc của merchant còn dang dở.
- issue = "none" nếu cuộc gọi chỉ hỏi thăm, không có vấn đề. Loa, SIM, gia hạn mạng cho loa, kết nối → "soundbox" (không phải account_hkd). Nghi gian lận, lừa đảo, người lạ đòi OTP → "complaint" (không phải account_hkd).
- sentiment theo thái độ merchant ở cuối cuộc gọi. satisfaction1to5 = điểm merchant nói, không có thì null.
- Chỉ ghi điều thật sự xảy ra: điều merchant nói trong transcript hoặc tool trả về; không suy ra ý định hay thái độ merchant không nói. Dòng "Xác minh chủ quán" do hệ thống tính: "chưa thực hiện" thì không viết merchant từ chối, né hay không chịu xác minh.
- summary ≤ 2 câu tiếng Việt (tối đa 280 ký tự, câu hoàn chỉnh), đủ để nhân viên đọc không cần hỏi lại merchant. Gọi trợ lý là "AI", không dùng chữ "Agent"; không chép số CCCD, số dư hay mã nào merchant đọc.
- listener: ai nghe máy: owner (chủ quán/chủ ví), family (người nhà: "tôi là con bà chủ"), staff (nhân viên), unknown.
- stepsDone/stepsTotal: chỉ khi AI hướng dẫn từng bước: tổng số bước và số bước merchant tự làm xong; không hướng dẫn thì null.
- helpPhrase: self khi merchant nói đã tự làm ("tôi đã tự…", tự làm trước khi được chỉ); guided khi nhờ hướng dẫn ("hướng dẫn giúp tôi…"); cannot CHỈ khi chính merchant nói mình không tự làm được ("không biết làm", "để con làm", "phức tạp quá"); merchant chỉ đồng ý cho AI làm giúp ("ừ em làm giúp chị") không phải cannot; không có thì null.
- issueDescription: chỉ khi chính merchant tả một lỗi: specific (mô tả lỗi cụ thể: "đèn đỏ từ sáng, đổi wifi xong thì im"), symptom (chỉ nêu hiện tượng: "loa không kêu"), vague ("nó dở", "hư rồi"); merchant không tả lỗi nào (vd cuộc gọi chỉ gia hạn SIM, hỏi tiền, hỏi thăm) thì null.
- deviceConfirmation: merchant nói gì về loa trong cuộc gọi: still_works (loa vẫn kêu, vẫn báo tiền bình thường), not_working (loa không kêu), unsure (không rõ); sau khi AI phát âm thanh thử (tool play_test_sound delivered=true): test_sound_heard nếu merchant nói nghe được, test_sound_not_heard nếu không nghe; không nói về loa thì null.
- shopClosed: quán đang tạm nghỉ hoặc đóng cửa: reason = lý do merchant nói (ngắn), until = ngày mở lại dạng YYYY-MM-DD theo lịch Việt Nam (tính từ ngày gọi), không rõ thì null; quán vẫn bán thì null.
- answers: điều chính merchant nói rõ trong transcript (trả lời câu AI hỏi, hoặc tự kể) về từng việc dưới đây; không nói tới thì null; không suy từ việc AI làm trong chính cuộc gọi này (gia hạn SIM hộ, khởi động lại loa đã được hệ thống ghi riêng):
  · mapping (lúc nhận loa, ai gắn loa vào cửa hàng): self_same_day = tự gắn ngay trong ngày nhận loa; self = tự gắn nhưng lâu hơn hoặc không nói khi nào; guided = có người hướng dẫn rồi tự gắn; sale = nhân viên bán hàng gắn giúm; fo = nhân viên MoMo đến tận quán lắp.
  · operator (ở quán ai hay cầm điện thoại mở app MoMo): owner = chủ quán; family = người nhà; staff = nhân viên.
  · wifiSelf (đổi WiFi thì tự cài lại cho loa được không): yes = tự cài được; sometimes = từng tự đổi WiFi hoặc âm lượng vài lần; no = không tự cài được.
  · simRenewal (lần trước mạng của loa hết hạn): self_before = tự gia hạn trước hạn; self_after = tự gia hạn sau khi đã hết hạn; helped = nhờ người hoặc được gia hạn hộ.
  · moneySelf (việc tiền merchant tự làm trong app): withdraw = tự rút tiền về ngân hàng; dynamic_qr = tự tạo mã QR có sẵn số tiền; auto_withdraw = tự cài rút tiền tự động; merchant nói không tự làm việc nào thì [].
  · hkdLink (tài khoản hộ kinh doanh): self = tự liên kết; guided = liên kết theo hướng dẫn; helped = có người làm giúm.
- voiceShift: AI đổi cách hướng dẫn giữa cuộc gọi so với dòng "Giọng xuất phát": to = giọng mới (A: chỉ đường tắt, gửi đường dẫn; B nghiêng A: tối đa 2 bước mỗi lượt; B nghiêng C: từng bước một, nhắc lại bước trước; C: trấn an, nhận việc) hoặc "làm thay" khi AI chuyển sang làm giúp từ xa; reason = tín hiệu khiến AI đổi, một câu ngắn (vd "merchant kẹt bước rút điện hai lần"); không đổi thì null.
- quality: chấm chất lượng cuộc gọi của AI như người chấm QA:
  · outcome: resolved = vấn đề đã xử lý xong hoặc câu hỏi được trả lời đủ ngay trong cuộc gọi (kể cả cuộc hỏi thăm merchant không có vấn đề); in_progress = đã giao người, tạo yêu cầu, hẹn nhân viên đến quán, hoặc đang chờ sự cố được khắc phục; unresolved = vấn đề còn đó mà không giao ai (cuộc gọi dừng giữa chừng, merchant từ chối, không có bước tiếp).
  · handling 1–5 (cách xử lý): 5 = đúng việc, đúng thứ tự (kiểm tra trước khi làm, xác thực trước khi nói về tiền, đọc lại và có lời đồng ý trước khi gia hạn hay khởi động lại), cần người thì giao đúng một lần; 3 = đạt mục tiêu nhưng thừa hoặc thiếu một bước; 1 = sai việc, làm khi chưa được đồng ý, hoặc để merchant không có cách xử lý và không có bước tiếp.
  · communication 1–5 (cách nói chuyện): 5 = ngắn gọn, lịch sự, một cách xưng hô, dễ hiểu, đồng cảm khi merchant bực; 3 = hiểu được nhưng lặp câu, lượt dài hoặc máy móc; 1 = khó hiểu hoặc thiếu lịch sự. Đọc số tiền hai lần, câu "tiền vẫn an toàn", câu hỏi mức yên tâm 1–5 là quy định, không trừ điểm.
  · rating 1–5: điểm tổng của người chấm QA (không phải điểm merchant tự chấm).
  · sentimentStart: thái độ merchant ở đầu cuộc gọi.
  · topic: chủ đề chính: speaker_offline (loa không kêu, mất kết nối), sim_renewal (gia hạn SIM loa), payment_missing (tiền chưa về), transaction_check (hỏi, đối soát giao dịch), incident (sự cố hệ thống đang mở), business_account (hộ kinh doanh, tài khoản), fraud (nghi lừa đảo, người lạ đòi OTP), complaint (khiếu nại dịch vụ), feature_question (hỏi tính năng, cách dùng), check_in (hỏi thăm, không có vấn đề), stop_calls (yêu cầu không gọi nữa), txn_drop (giao dịch hay doanh thu giảm, merchant lo khách ít hoặc loa bỏ sót).
  · insight: một câu tiếng Việt (tối đa 160 ký tự) về merchant cho nhân viên chăm sóc: merchant cần gì, vướng ở đâu, tín hiệu đáng chú ý (muốn ngừng dùng, bực vì lỗi lặp lại, đang dùng loa khác). Chỉ nói về merchant, không nhận xét cách AI nói (việc đó đã có điểm). Viết đủ chữ, không viết tắt hay từ nội bộ: viết "hộ kinh doanh", "nhân viên đến quán", "ứng dụng MoMo", "đường dẫn", không "HKD", "FO", "ticket", "team", "app", "link". Không chép số căn cước, số điện thoại.`,
    user: `Cửa hàng: ${m.storeName}\nGiọng xuất phát: ${voice.voiceLevel} · độ tin cậy ${voice.confidence}\nNgày gọi: ${vnTime(call.startedAt)} (giờ Việt Nam, năm ${call.startedAt.slice(0, 4)})\nLý do gọi: ${call.reason ?? call.trigger}\nXác minh chủ quán: ${verificationState(call)}\n\nTranscript:\n${transcript}\n\nHành động tool:\n${actions || "(không có)"}`,
  });
  const seen = Object.fromEntries(Object.entries({ stepsDone, stepsTotal, helpPhrase, issueDescription, deviceConfirmation }).filter(([, v]) => v !== null));
  // stored text never says "agent" or carries model markup; reason non-empty, until a real date or null
  const closed = shopClosed && { reason: clip(shopClosed.reason, 200) || "Merchant báo quán tạm nghỉ", until: /^\d{4}-\d{2}-\d{2}$/.test(shopClosed.until ?? "") ? shopClosed.until : null };
  // a fraud call (RISK ticket) is never filed as an HKD or speaker issue. shortcut: "complaint" until the issue enum gets a fraud value (needs a DB CHECK migration)
  const fraud = call.handedOff?.to === "RISK" || call.actions.some(a => a.tool === "create_ticket" && (a.input as { team?: string } | null)?.team === "RISK");
  const insight = clip(noInventedRefusal(plainInsight(quality.insight)), 200) || clip(noInventedRefusal(e.summary), 200) || "Chưa có ghi nhận";
  const heard = Object.fromEntries(Object.entries(answers ?? {}).filter(([, v]) => v !== null)) as SignalAnswers;
  // "Đổi giọng trong cuộc gọi": only a real change from the starting voice (C already means the AI does it, so "làm thay" from C is no shift)
  const shift: VoiceShift | undefined = voiceShift && voiceShift.to !== voice.voiceLevel && !(voice.voiceLevel === "C" && voiceShift.to === "làm thay")
    ? { from: voice.voiceLevel, to: voiceShift.to, reason: clip(plainInsight(voiceShift.reason), 200) || "Không rõ tín hiệu" } : undefined;
  return { ...e, ...(fraud ? { issue: "complaint" as const } : {}), ...seen, ...(closed ? { shopClosed: closed } : {}), ...(Object.keys(heard).length ? { answers: heard } : {}),
    selfResolved: e.selfServiceOutcome === "succeeded", summary: clip(noInventedRefusal(e.summary.split(/<[/a-z]/i)[0]!.replace(/\bagent\b/gi, "AI")), 300), actionTaken: noInventedRefusal(e.actionTaken),
    quality: { ...quality, ...(fraud ? { topic: "fraud" as const } : {}), insight, ...(shift && { voiceShift: shift }) } };
}
