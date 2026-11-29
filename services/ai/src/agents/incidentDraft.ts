import { z } from "zod";
import { clip, clipWords } from "./clip.js";
import type { Llm } from "../llm.js";

// No .max here: the API doesn't enforce lengths (they become a description) and an overlong answer would make parse throw.
export const IncidentDraftSchema = z.object({
  speakerText: z.string(), inAppTitle: z.string(), inAppBody: z.string(), callScript: z.string(),
});
export type IncidentDraft = z.infer<typeof IncidentDraftSchema>;

// Real limits, applied by truncation in draftIncident.
export const IncidentDraftLimits = z.object({
  speakerText: z.string().max(120), // một câu ngắn như thông báo trong ứng dụng: ≤ 25 từ (clipWords enforces words)
  inAppTitle: z.string().max(30),
  inAppBody: z.string().max(120),
  callScript: z.string().max(800),
});

export async function draftIncident(llm: Llm, inc: { title: string; description: string; etaText: string }, affectedCount: number): Promise<IncidentDraft> {
  const d = await llm.parse({
    effort: "medium", schema: IncidentDraftSchema,
    system: "Soạn nội dung báo sự cố cho merchant MoMo trên 3 kênh: loa (một câu thông báo ngắn như thông báo in-app, tối đa 20 từ và 110 ký tự, đọc được thành tiếng), thông báo in-app (tiêu đề tối đa 28 ký tự, nội dung tối đa 110 ký tự), kịch bản AI gọi (đúng 3 câu, tối đa 700 ký tự). Mỗi trường phải là câu hoàn chỉnh trong giới hạn. Trấn an, nói việc merchant cần làm tạm thời, giờ dự kiến khắc phục. Không hứa bồi hoàn. Đây là bản nháp chờ PIC duyệt.",
    user: JSON.stringify({ ...inc, affectedCount }),
  });
  return { speakerText: clipWords(d.speakerText, 25, 120), inAppTitle: clip(d.inAppTitle, 30), inAppBody: clip(d.inAppBody, 120), callScript: clip(d.callScript, 800) };
}
