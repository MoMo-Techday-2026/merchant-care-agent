// Simulated merchant side for automated calls (schedules, background traffic) and the eval runner. Not a product agent: the four agents live in agents/.
import { vnTime, type CallRecord, type MerchantProfile } from "@mca/shared";
import type { Llm } from "../llm.js";

export class EmptyUtteranceError extends Error { constructor() { super("empty_utterance"); } }

export interface Persona { style: string; facts: string[]; goal: string }

export interface InboundIssue { kind: "incident" | "soundbox" | "sim" | "payment" | "hkd" | "info"; fact: string; goal: string }
/** No problem in the data: rotate among plain questions so background calls don't all become HKD (TELESALE) tickets. */
const NO_ISSUE: InboundIssue[] = [
  { kind: "hkd", fact: "Bạn đang tính làm giấy phép kinh doanh cho quán và muốn biết lên tài khoản hộ kinh doanh trên MoMo cần gì", goal: "Gọi lên hỏi thủ tục nâng cấp tài khoản hộ kinh doanh." },
  { kind: "info", fact: "Bạn không rõ dùng loa có mất phí hằng tháng không", goal: "Gọi lên hỏi loa có phí duy trì không." },
  { kind: "info", fact: "Bạn muốn xem lại các khoản khách đã chuyển trong tuần", goal: "Gọi lên hỏi cách xem lịch sử giao dịch trên app." },
  { kind: "info", fact: "Bạn muốn biết loa có đổi được giọng đọc thông báo không", goal: "Gọi lên hỏi loa có đổi giọng đọc được không." }, // no QR/fraud words: those open a RISK ticket
  // more everyday questions so "hộ kinh doanh" is 1 call in 8, not 1 in 4 (no QR, OTP, account-number or "chưa về" words: those open a ticket before the AI)
  { kind: "info", fact: "Loa của bạn hay hết pin vào buổi tối", goal: "Gọi lên hỏi loa sạc bao lâu thì đầy và dùng được mấy tiếng." },
  { kind: "info", fact: "Bạn sắp nghỉ bán vài hôm để về quê", goal: "Gọi lên hỏi nghỉ bán mấy ngày thì có cần tắt loa không." },
  { kind: "info", fact: "Bạn muốn người nhà ở quán cũng xem được khách đã trả tiền chưa", goal: "Gọi lên hỏi cách cho người nhà cùng xem giao dịch trên điện thoại khác." },
  { kind: "info", fact: "Bạn hay rút tiền bán hàng về ngân hàng vào cuối ngày", goal: "Gọi lên hỏi rút tiền về ngân hàng thường mất bao lâu." },
];
/** Background traffic and approved incident calls (not other scheduled or hero calls): the simulated merchant never pays, so none of these calls charges a wallet. */
export const DECLINE_PAID = "Bạn không muốn trả tiền hay bị trừ ví cho việc gì trong cuộc gọi này (như gia hạn SIM): nếu được hỏi thì từ chối, nói để tự làm sau";
export const backgroundPersona = (p: Persona, issue?: InboundIssue): Persona =>
  ({ ...p, facts: [...p.facts, ...(issue ? [issue.fact] : []), DECLINE_PAID], goal: issue?.goal ?? p.goal });
const DAY = 86_400_000;
/** Why a simulated merchant calls the hotline, read from their own data (the LLM only phrases it). `seed` rotates among the issues that apply. */
export function inboundIssue(m: MerchantProfile, now: Date, seed: number): InboundIssue {
  const issues: InboundIssue[] = [];
  if (m.openIncident) issues.push({ kind: "incident", fact: `Cửa hàng đang bị ảnh hưởng bởi sự cố: ${m.openIncident.title}`, goal: "Gọi lên hỏi bao giờ hệ thống ổn lại và cửa hàng cần làm gì." });
  if (!m.device.soundboxOnline) issues.push({ kind: "soundbox", fact: m.device.offlineSinceDays > 0 ? `Loa không báo tiền ${m.device.offlineSinceDays} ngày nay` : "Loa không báo tiền từ sáng", goal: "Gọi lên nhờ làm cho loa kêu lại." });
  if (m.device.simExpiresInDays <= 7) issues.push({ kind: "sim", fact: `Loa báo SIM sắp hết hạn (còn ${Math.max(0, m.device.simExpiresInDays)} ngày)`, goal: "Gọi lên hỏi cách gia hạn SIM cho loa." });
  const paid = m.transactions.filter(t => t.status === "success" && now.getTime() - Date.parse(t.at) <= 2 * DAY).at(-1);
  if (paid) issues.push({ kind: "payment", fact: `Khách chuyển ${String(paid.amount).replace(/\B(?=(\d{3})+$)/g, ".")} đồng lúc ${vnTime(paid.at)} mà bạn chưa chắc tiền đã về`, goal: "Gọi lên hỏi khoản tiền đó đã về tài khoản chưa." });
  const pool = issues.length ? issues : NO_ISSUE;
  return pool[Math.abs(Math.trunc(seed)) % pool.length]!;
}

export async function merchantReply(llm: Llm, p: Persona, call: CallRecord, signal?: AbortSignal): Promise<string> {
  const transcript = call.transcript.map(t => `${t.role === "agent" ? "Nhân viên MoMo" : "Bạn"}: ${t.text}`).join("\n");
  const out = await llm.text({
    effort: "low", maxTokens: 2000, signal, // thinking counts toward max_tokens
    system: `Bạn đóng vai chủ cửa hàng Việt Nam ${call.direction === "inbound" ? "đang gọi lên tổng đài MoMo" : "đang nghe điện thoại từ MoMo"}. Tính cách: ${p.style}
Sự thật về cửa hàng: ${p.facts.join("; ")}. Mong muốn: ${p.goal}
Trả lời đúng MỘT câu nói tự nhiên, ngắn, văn nói, không giải thích, không ngoặc kép. Khi được hỏi 4 số cuối CCCD thì đọc 4 số trong hồ sơ được cung cấp. Đồng ý khi được xin phép làm thay nếu điều đó giúp được bạn. Khi được hỏi còn cần hỗ trợ gì thêm không: mong muốn đã xong thì nói không, cảm ơn. Khi được hỏi mức yên tâm trên 5 thì trả lời bằng một con số.`,
    user: `${transcript}\n\nCâu tiếp theo của bạn:`,
  });
  const utterance = out.replace(/^["“”']+|["“”']+$/g, "").split("\n")[0].trim();
  if (!utterance) throw new EmptyUtteranceError(); // an empty turn would 400 downstream
  return utterance;
}
