import { segment, type MerchantProfile } from "@mca/shared";
import type { Llm } from "../llm.js";

export async function explainSegment(llm: Llm, m: MerchantProfile): Promise<string> {
  const { group, lean, confidence, probs, M, E, rule, reasons, askNext } = m.segment ?? segment(m);
  const out = await llm.text({
    effort: "low", maxTokens: 2000, // thinking counts toward max_tokens; length is set by the prompt
    system: "Giải thích cho Care lead vì sao merchant thuộc nhóm này, dựa đúng mô hình chấm điểm 27 tín hiệu và luật cứng C1–C3 cùng các tín hiệu được cung cấp, không thêm dữ kiện. Nhóm B thì nói \"B nghiêng A\" hay \"B nghiêng C\" theo lean; không dùng cách gọi cũ \"B+\", \"B−\", \"tạm tính\". Định dạng: văn bản thuần tiếng Việt, MỘT đoạn, đúng 2–3 câu, không markdown (không **, #, gạch đầu dòng), không ghi chú hay \"Lưu ý\". Câu cuối nêu 1 dấu hiệu sẽ làm merchant đổi nhóm.",
    user: JSON.stringify({ storeName: m.storeName, segment: { group, lean, confidence, probs, M, E, rule, reasons, askNext: askNext.map(a => a.question) } }),
  });
  // defensive: UI renders plain text
  return out.replace(/\*+|^#+\s*|^\s*[-•]\s+/gm, "").replace(/\s*\n+\s*/g, " ").trim();
}
