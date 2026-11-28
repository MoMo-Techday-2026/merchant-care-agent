import { z } from "zod";
import { DEVICE_CONFIRMATIONS, vnTime, type CallRecord, type EnrichResult, type MerchantProfile } from "@mca/shared";
import { clip } from "./clip.js";
import type { Llm } from "../llm.js";

// summary has no .max: the API doesn't enforce it and a longer answer would make parse throw; we truncate instead.
export const EnrichSchema = z.object({
  issue: z.enum(["payment_status", "soundbox", "account_hkd", "complaint", "none"]),
  actionTaken: z.string(), selfResolved: z.boolean(), selfServiceOutcome: z.enum(["not_attempted", "succeeded", "failed"]), needsHuman: z.boolean(), summary: z.string(),
  sentiment: z.enum(["positive", "neutral", "negative"]), satisfaction1to5: z.number().int().min(1).max(5).nullable(),
  doNotCallRequested: z.boolean(),
  // P4 §13 scoring signals (D2b writes them back); null = not observed in this call
  listener: z.enum(["owner", "family", "staff", "unknown"]),
  stepsDone: z.number().int().min(0).max(20).nullable(), stepsTotal: z.number().int().min(0).max(20).nullable(),
  helpPhrase: z.enum(["self", "guided", "cannot"]).nullable(),
  issueDescription: z.enum(["specific", "symptom", "vague"]).nullable(),
  // qcfix-contract.md §1: what the merchant said about the speaker; shop temporarily closed (reason + reopen date YYYY-MM-DD)
  deviceConfirmation: z.enum(DEVICE_CONFIRMATIONS).nullable(),
  shopClosed: z.object({ reason: z.string(), until: z.string().nullable() }).nullable(),
});

export async function enrichCall(llm: Llm, m: MerchantProfile, call: CallRecord, signal?: AbortSignal): Promise<EnrichResult> {
  const transcript = call.transcript.map(t => `${t.role === "agent" ? "AI" : "Merchant"}: ${t.text}`).join("\n");
  const actions = call.actions.map(a => `${a.tool} → ${JSON.stringify(a.result)}`).join("\n");
  const s = m.segment;
  const { stepsDone, stepsTotal, helpPhrase, issueDescription, deviceConfirmation, shopClosed, ...e } = await llm.parse({
    effort: "medium", schema: EnrichSchema, signal,
    system: `Bạn ghi nhận kết quả cuộc gọi chăm sóc merchant MoMo. Quy tắc:
- selfResolved = true CHỈ KHI merchant tự làm theo hướng dẫn/đường dẫn và vấn đề hết. AI làm thay (reset từ xa, gia hạn), chuyển người, hay hẹn FO → false.
- selfServiceOutcome là succeeded nếu merchant tự xử lý thành công, failed chỉ khi merchant thực sự đã thử và cách tự xử lý thất bại. AI làm thay, chuyển người ngay hoặc không có bằng chứng merchant thử thì ghi not_attempted.
- needsHuman = true khi có giao người (ticket, handoff) hoặc đề xuất FO.
- issue = "none" nếu cuộc gọi chỉ hỏi thăm, không có vấn đề. Loa, SIM, gia hạn mạng cho loa, kết nối → "soundbox" (không phải account_hkd). Nghi gian lận, lừa đảo, người lạ đòi OTP → "complaint" (không phải account_hkd).
- sentiment theo thái độ merchant ở cuối cuộc gọi. satisfaction1to5 = điểm merchant nói, không có thì null.
- summary ≤ 2 câu tiếng Việt (tối đa 280 ký tự, câu hoàn chỉnh), đủ để nhân viên đọc không cần hỏi lại merchant. Gọi trợ lý là "AI", không dùng chữ "Agent"; không chép số CCCD, số dư hay mã nào merchant đọc.
- listener: ai nghe máy: owner (chủ quán/chủ ví), family (người nhà: "tôi là con bà chủ"), staff (nhân viên), unknown.
- stepsDone/stepsTotal: chỉ khi AI hướng dẫn từng bước: tổng số bước và số bước merchant tự làm xong; không hướng dẫn thì null.
- helpPhrase: self khi merchant nói đã tự làm ("tôi đã tự…", tự làm trước khi được chỉ); guided khi nhờ hướng dẫn ("hướng dẫn giúp tôi…"); cannot CHỈ khi chính merchant nói mình không tự làm được ("không biết làm", "để con làm", "phức tạp quá"); merchant chỉ đồng ý cho AI làm giúp ("ừ em làm giúp chị") không phải cannot; không có thì null.
- issueDescription: chỉ khi chính merchant tả một lỗi: specific (mô tả lỗi cụ thể: "đèn đỏ từ sáng, đổi wifi xong thì im"), symptom (chỉ nêu hiện tượng: "loa không kêu"), vague ("nó dở", "hư rồi"); merchant không tả lỗi nào (vd cuộc gọi chỉ gia hạn SIM, hỏi tiền, hỏi thăm) thì null.
- deviceConfirmation: merchant nói gì về loa trong cuộc gọi: still_works (loa vẫn kêu, vẫn báo tiền bình thường), not_working (loa không kêu), unsure (không rõ); sau khi AI phát âm thanh thử (tool play_test_sound delivered=true): test_sound_heard nếu merchant nói nghe được, test_sound_not_heard nếu không nghe; không nói về loa thì null.
- shopClosed: quán đang tạm nghỉ hoặc đóng cửa: reason = lý do merchant nói (ngắn), until = ngày mở lại dạng YYYY-MM-DD theo lịch Việt Nam (tính từ ngày gọi), không rõ thì null; quán vẫn bán thì null.`,
    user: `Cửa hàng: ${m.storeName} · mức ${s?.band ?? s?.group ?? "chưa có"}${s?.provisional ? " (tạm tính)" : ""}\nNgày gọi: ${vnTime(call.startedAt)} (giờ Việt Nam, năm ${call.startedAt.slice(0, 4)})\nLý do gọi: ${call.reason ?? call.trigger}\n\nTranscript:\n${transcript}\n\nHành động tool:\n${actions || "(không có)"}`,
  });
  const seen = Object.fromEntries(Object.entries({ stepsDone, stepsTotal, helpPhrase, issueDescription, deviceConfirmation }).filter(([, v]) => v !== null));
  // QC B8 / B-04: stored text never says "agent" or carries model markup; contract §1: reason non-empty, until a real date or null
  const closed = shopClosed && { reason: clip(shopClosed.reason, 200) || "Merchant báo quán tạm nghỉ", until: /^\d{4}-\d{2}-\d{2}$/.test(shopClosed.until ?? "") ? shopClosed.until : null };
  // QC retest: a fraud call (RISK ticket) is never filed as an HKD or speaker issue. shortcut: "complaint" until the issue enum gets a fraud value (needs a DB CHECK migration)
  const fraud = call.handedOff?.to === "RISK" || call.actions.some(a => a.tool === "create_ticket" && (a.input as { team?: string } | null)?.team === "RISK");
  return { ...e, ...(fraud ? { issue: "complaint" as const } : {}), ...seen, ...(closed ? { shopClosed: closed } : {}), selfResolved: e.selfServiceOutcome === "succeeded", summary: clip(e.summary.split(/<[/a-z]/i)[0]!.replace(/\bagent\b/gi, "AI"), 300) };
}
