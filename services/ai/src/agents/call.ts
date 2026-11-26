import Anthropic from "@anthropic-ai/sdk";
import { checkEscalation, slaFor, slaText, type Handoff, type MerchantProfile, type RuleConfig } from "@mca/shared";
import type { Llm, TurnMsg } from "../llm.js";
import { TOOL_DEFS, runTool, type CallSession } from "../tools.js";
import { staticSystem, dynamicSystem } from "../prompts.js";
import { kbAsPromptText, type KbEntry } from "../kb/search.js";

export interface CallTurnRequest { merchant: MerchantProfile; direction: "outbound" | "inbound"; trigger: string; llmMessages: TurnMsg[]; merchantUtterance: string | null; verified: boolean; misunderstandCount: number; verifyFails?: number; now?: Date;
  /** R31: profile frozen at call start; the system prompt is built only from it (constant within a call). Tools read `merchant` (live). */
  profile?: MerchantProfile;
  /** R31: rule values frozen at call start; passed to the prompt and to checkEscalation. */
  rules?: RuleConfig }
export type CallEvent =
  | { type: "say"; text: string }
  | { type: "tool"; name: string; input: unknown; result: string; isError: boolean }
  | { type: "handoff"; handoff: Handoff }
  | { type: "end"; llmMessages: TurnMsg[]; verified: boolean; verifyFails: number; misunderstandCount: number; patch: Partial<MerchantProfile>; ended: boolean }
  | { type: "error"; code: "busy" | "api" | "refusal"; retry?: string };

const MAX_TOOL_ROUNDS = 6;
const META = /câu em nói|danh sách không gọi|mình đã|tôi đã|\n/i; // farewell must be one plain sentence, not narration
const LABEL: Record<Handoff["to"], string> = {
  CS: "nhân viên hỗ trợ", CS_PAYMENT: "bộ phận hỗ trợ thanh toán", RETENTION: "bộ phận chăm sóc khách hàng",
  RISK: "bộ phận kiểm soát giao dịch", FO: "nhân viên kỹ thuật", TELESALE: "nhân viên tư vấn",
};
export const handoffLine = (to: Handoff["to"]) => `Dạ em xin lỗi, em chuyển anh chị sang ${LABEL[to]}, ${slaText(slaFor(to).minutes)} sẽ có người gọi lại ạ.`;

// Chỉ cắt khi dấu câu đi kèm khoảng trắng, để "200.000" không bị cắt giữa số; phần còn lại flush khi hết lượt.
export function splitSentences(buf: string): { done: string[]; rest: string } {
  const done: string[] = []; const re = /(?:[^.!?…]|[.!?…](?=\S))*[.!?…]+\s+/y; let last = 0; let m: RegExpExecArray | null; // sticky, and a dot before a non-space is content: else text before "200.000" was dropped
  while ((m = re.exec(buf))) { done.push(m[0].trim()); last = re.lastIndex; }
  return { done, rest: buf.slice(last) };
}

export async function runCallTurn(llm: Llm, kb: KbEntry[], req: CallTurnRequest, emit: (e: CallEvent) => void): Promise<void> {
  const s: CallSession = { merchant: req.merchant, verified: req.verified, verifyFails: req.verifyFails ?? 0, ended: false, patch: {} };
  const messages: TurnMsg[] = [...req.llmMessages];
  // "Không hiểu": the agent searched the KB for what the merchant said and found nothing. Consecutive count; any other merchant turn resets it.
  let noKbHit = false;
  const finish = () => emit({ type: "end", llmMessages: messages, verified: s.verified, verifyFails: s.verifyFails ?? 0, misunderstandCount: req.merchantUtterance ? (noKbHit ? req.misunderstandCount + 1 : 0) : req.misunderstandCount, patch: s.patch, ended: s.ended });
  const handoff = (h: Handoff) => { s.handoff = h; s.ended = true; emit({ type: "say", text: handoffLine(h.to) }); emit({ type: "handoff", handoff: h }); };

  if (req.merchantUtterance) {
    const esc = checkEscalation({ text: req.merchantUtterance, misunderstandCount: req.misunderstandCount }, req.rules);
    if (esc) { handoff({ ...esc, summary: `Merchant nói: "${req.merchantUtterance}"` }); return finish(); }
  }
  // Verified before the first model turn (eval shortcut / resumed call): tell the model in the appended message; the system prompt must stay constant within a call (preserved thinking).
  const verifiedNote = req.verified && req.llmMessages.length === 0 ? "[Hệ thống] Người gọi ĐÃ được xác thực (verify_caller thành công): không hỏi lại 4 số cuối CCCD, làm ngay việc merchant nhờ.\n" : "";
  messages.push({ role: "user", content: verifiedNote + (req.merchantUtterance ?? "[Hệ thống] Cuộc gọi đã kết nối. Hãy mở đầu.") });

  const system = [
    { type: "text", text: staticSystem(kbAsPromptText(kb), req.rules), cache_control: { type: "ephemeral" } },
    { type: "text", text: dynamicSystem(req.profile ?? req.merchant, req.direction, req.trigger, req.now) },
  ];
  let settled = false;
  try {
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      let buf = "";
      const r = await llm.streamTurn({ system, tools: TOOL_DEFS, messages, effort: "low" }, t => {
        const { done, rest } = splitSentences(buf + t); buf = rest; done.forEach(text => emit({ type: "say", text }));
      });
      if (r.stopReason === "refusal") { handoff({ to: "CS", reason: "Model từ chối" }); emit({ type: "error", code: "refusal" }); settled = true; break; }
      if (buf.trim()) emit({ type: "say", text: buf.trim() });
      messages.push({ role: "assistant", content: r.content }); // content đã lọc bởi streamTurn
      if (r.stopReason !== "tool_use" || r.toolUses.length === 0) { settled = true; break; }
      const results = r.toolUses.map(u => {
        const out = runTool(s, u.name, u.input, kb);
        if (u.name === "search_kb" && !out.isError && JSON.parse(out.content).results.length === 0) noKbHit = true;
        emit({ type: "tool", name: u.name, input: u.input, result: out.content, isError: out.isError });
        if (u.name === "handoff_human" && s.handoff) emit({ type: "handoff", handoff: s.handoff });
        return { type: "tool_result", tool_use_id: u.id, content: out.content, is_error: out.isError };
      });
      messages.push({ role: "user", content: results }); // mọi tool_result trong 1 message
      if (s.handoff) { // model tự chuyển người: nói rõ ai gọi lại, khi nào (không để model tự do)
        const line = handoffLine(s.handoff.to); emit({ type: "say", text: line });
        messages.push({ role: "assistant", content: [{ type: "text", text: line }] }); settled = true; break;
      }
      if (s.ended) { // end_call: cho model nói câu chào cuối 1 lần rồi dừng
        const bye = await llm.streamTurn({ system, tools: TOOL_DEFS, messages, effort: "low" }, () => {});
        const raw = bye.content.filter((b): b is { type: "text"; text: string } => (b as { type: string }).type === "text").map(b => b.text).join(" ").trim();
        // shortcut: marker list catches narration seen in evals; upgrade to a structured farewell if new leaks appear
        const text = META.test(raw) ? "Dạ em xin lỗi đã làm phiền, em chào anh chị ạ." : raw;
        if (text) emit({ type: "say", text });
        messages.push({ role: "assistant", content: bye.content });
        settled = true; break;
      }
    }
    if (!settled) handoff({ to: "CS", reason: "Quá số vòng tool" });
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) emit({ type: "error", code: "busy", retry: "resend previous llmMessages" }) // client must NOT adopt end.llmMessages;
    else {
      if (!(e instanceof Anthropic.APIError)) console.error(e);
      if (!s.ended) handoff({ to: "CS", reason: "Lỗi hệ thống" });
      emit({ type: "error", code: "api" });
    }
  }
  finish();
}
