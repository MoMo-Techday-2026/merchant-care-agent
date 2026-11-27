import { z } from "zod";
import type { CallRecord, EnrichResult, MerchantProfile } from "@mca/shared";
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
});

export async function enrichCall(llm: Llm, m: MerchantProfile, call: CallRecord, signal?: AbortSignal): Promise<EnrichResult> {
  const transcript = call.transcript.map(t => `${t.role === "agent" ? "Agent" : "Merchant"}: ${t.text}`).join("\n");
  const actions = call.actions.map(a => `${a.tool} → ${JSON.stringify(a.result)}`).join("\n");
  const s = m.segment;
  const { stepsDone, stepsTotal, helpPhrase, issueDescription, ...e } = await llm.parse({
    effort: "medium", schema: EnrichSchema, signal,
    system: `Bạn ghi nhận kết quả cuộc gọi chăm sóc merchant MoMo. Quy tắc:
- selfResolved = true CHỈ KHI merchant tự làm theo hướng dẫn/đường dẫn và vấn đề hết. Agent làm thay (reset từ xa), chuyển người, hay hẹn FO → false.
- selfServiceOutcome là succeeded nếu merchant tự xử lý thành công, failed chỉ khi merchant thực sự đã thử và cách tự xử lý thất bại. Agent làm thay, chuyển người ngay hoặc không có bằng chứng merchant thử thì ghi not_attempted.
- needsHuman = true khi có giao người (ticket, handoff) hoặc đề xuất FO.
- issue = "none" nếu cuộc gọi chỉ hỏi thăm, không có vấn đề.
- sentiment theo thái độ merchant ở cuối cuộc gọi. satisfaction1to5 = điểm merchant nói, không có thì null.
- summary ≤ 2 câu tiếng Việt (tối đa 280 ký tự, câu hoàn chỉnh), đủ để nhân viên đọc không cần hỏi lại merchant.
- listener: ai nghe máy: owner (chủ quán/chủ ví), family (người nhà: "tôi là con bà chủ"), staff (nhân viên), unknown.
- stepsDone/stepsTotal: chỉ khi agent hướng dẫn từng bước: tổng số bước và số bước merchant tự làm xong; không hướng dẫn thì null.
- helpPhrase: self khi merchant nói đã tự làm ("tôi đã tự…", tự làm trước khi được chỉ); guided khi nhờ hướng dẫn ("hướng dẫn giúp tôi…"); cannot khi "không biết làm", "để con làm", "phức tạp quá"; không có thì null.
- issueDescription: specific (mô tả lỗi cụ thể: "đèn đỏ từ sáng, đổi wifi xong thì im"), symptom (chỉ nêu hiện tượng: "loa không kêu"), vague ("nó dở", "hư rồi"); không có vấn đề thì null.`,
    user: `Cửa hàng: ${m.storeName} · mức ${s?.band ?? s?.group ?? "chưa có"}${s?.provisional ? " (tạm tính)" : ""}\nLý do gọi: ${call.reason ?? call.trigger}\n\nTranscript:\n${transcript}\n\nHành động tool:\n${actions || "(không có)"}`,
  });
  const seen = Object.fromEntries(Object.entries({ stepsDone, stepsTotal, helpPhrase, issueDescription }).filter(([, v]) => v !== null));
  return { ...e, ...seen, selfResolved: e.selfServiceOutcome === "succeeded", summary: clip(e.summary, 300) };
}
