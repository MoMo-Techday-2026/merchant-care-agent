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
});

export async function enrichCall(llm: Llm, m: MerchantProfile, call: CallRecord, signal?: AbortSignal): Promise<EnrichResult> {
  const transcript = call.transcript.map(t => `${t.role === "agent" ? "Agent" : "Merchant"}: ${t.text}`).join("\n");
  const actions = call.actions.map(a => `${a.tool} → ${JSON.stringify(a.result)}`).join("\n");
  const e = await llm.parse({
    effort: "medium", schema: EnrichSchema, signal,
    system: `Bạn ghi nhận kết quả cuộc gọi chăm sóc merchant MoMo. Quy tắc:
- selfResolved = true CHỈ KHI merchant tự làm theo hướng dẫn/đường dẫn và vấn đề hết. Agent làm thay (reset từ xa), chuyển người, hay hẹn FO → false.
- selfServiceOutcome là succeeded nếu merchant tự xử lý thành công, failed chỉ khi merchant thực sự đã thử và cách tự xử lý thất bại. Agent làm thay, chuyển người ngay hoặc không có bằng chứng merchant thử thì ghi not_attempted.
- needsHuman = true khi có chuyển người hoặc đề xuất FO.
- issue = "none" nếu cuộc gọi chỉ hỏi thăm, không có vấn đề.
- sentiment theo thái độ merchant ở cuối cuộc gọi. satisfaction1to5 = điểm merchant nói, không có thì null.
- summary ≤ 2 câu tiếng Việt (tối đa 280 ký tự, câu hoàn chỉnh), đủ để nhân viên đọc không cần hỏi lại merchant.`,
    user: `Cửa hàng: ${m.storeName} · nhóm ${m.segment?.group}\nLý do gọi: ${call.reason ?? call.trigger}\n\nTranscript:\n${transcript}\n\nHành động tool:\n${actions || "(không có)"}`,
  });
  return { ...e, selfResolved: e.selfServiceOutcome === "succeeded", summary: clip(e.summary, 300) };
}
