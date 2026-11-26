import type { MerchantProfile } from "@mca/shared";
import type { Llm } from "../llm.js";

export async function explainSegment(llm: Llm, m: MerchantProfile): Promise<string> {
  const out = await llm.text({
    effort: "low", maxTokens: 2000, // thinking counts toward max_tokens; length is set by the prompt
    system: "Giải thích cho Care lead vì sao merchant thuộc nhóm này, dựa đúng luật và tín hiệu được cung cấp, không thêm dữ kiện. Định dạng: văn bản thuần tiếng Việt, MỘT đoạn, đúng 2–3 câu, không markdown (không **, #, gạch đầu dòng), không ghi chú hay \"Lưu ý\". Câu cuối nêu 1 dấu hiệu sẽ làm merchant đổi nhóm.",
    user: JSON.stringify({ storeName: m.storeName, segment: m.segment, selfServe: m.selfServe, purchaseChannel: m.purchaseChannel, appOpenDays30: m.appOpenDays30 }),
  });
  // defensive: UI renders plain text
  return out.replace(/\*+|^#+\s*|^\s*[-•]\s+/gm, "").replace(/\s*\n+\s*/g, " ").trim();
}
