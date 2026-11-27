import type { CallRecord } from "@mca/shared";
import type { Llm } from "../llm.js";

export class EmptyUtteranceError extends Error { constructor() { super("empty_utterance"); } }

export interface Persona { style: string; facts: string[]; goal: string }

export async function merchantReply(llm: Llm, p: Persona, call: CallRecord, signal?: AbortSignal): Promise<string> {
  const transcript = call.transcript.map(t => `${t.role === "agent" ? "Nhân viên MoMo" : "Bạn"}: ${t.text}`).join("\n");
  const out = await llm.text({
    effort: "low", maxTokens: 2000, signal, // thinking counts toward max_tokens
    system: `Bạn đóng vai chủ cửa hàng Việt Nam đang nghe điện thoại từ MoMo. Tính cách: ${p.style}
Sự thật về cửa hàng: ${p.facts.join("; ")}. Mong muốn: ${p.goal}
Trả lời đúng MỘT câu nói tự nhiên, ngắn, văn nói, không giải thích, không ngoặc kép. Khi được hỏi 4 số cuối CCCD thì đọc 4 số trong hồ sơ được cung cấp. Đồng ý khi được xin phép làm thay nếu điều đó giúp được bạn. Khi được hỏi mức yên tâm trên 5 thì trả lời bằng một con số.`,
    user: `${transcript}\n\nCâu tiếp theo của bạn:`,
  });
  const utterance = out.replace(/^["“”']+|["“”']+$/g, "").split("\n")[0].trim();
  if (!utterance) throw new EmptyUtteranceError(); // an empty turn would 400 downstream
  return utterance;
}
