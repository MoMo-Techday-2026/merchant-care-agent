import { z } from "zod";
import { vnTime } from "@mca/shared";
import type { Handoff, MerchantProfile } from "@mca/shared";
import { searchKb, type KbEntry } from "./kb/search.js";

export interface CallSession { merchant: MerchantProfile; verified: boolean; handoff?: Handoff; ended: boolean; patch: Partial<MerchantProfile>; verifyFails?: number }

const S = {
  get_device_status: z.object({}),
  get_recent_transactions: z.object({ limit: z.number().int().min(1).max(10) }),
  get_open_incident: z.object({}),
  search_kb: z.object({ query: z.string().min(1) }),
  verify_caller: z.object({ idLast4: z.string().regex(/^\d{4}$/) }),
  remote_reset_device: z.object({ consentConfirmed: z.boolean() }),
  send_self_service_link: z.object({ screen: z.enum(["map_soundbox", "renew_sim", "wifi_setup", "transaction_history", "hkd_registration"]) }),
  schedule_fo: z.object({ reason: z.string(), preferredTime: z.string() }),
  add_to_do_not_call: z.object({ reason: z.string() }),
  handoff_human: z.object({ to: z.enum(["CS", "CS_PAYMENT", "RETENTION", "RISK", "TELESALE", "FO"]), reason: z.string(), summary: z.string() }),
  end_call: z.object({ outcome: z.string() }),
} as const;
type ToolName = keyof typeof S;

const DESC: Record<ToolName, string> = {
  get_device_status: "Trạng thái loa (online/offline, số ngày offline), SIM (số ngày còn hạn), pin của merchant đang gọi.",
  get_recent_transactions: "Giao dịch gần nhất (số tiền, giờ, trạng thái). CHỈ gọi sau khi verify_caller thành công.",
  get_open_incident: "Sự cố hệ thống đang mở ảnh hưởng merchant, kèm nội dung đã duyệt và giờ dự kiến khắc phục.",
  search_kb: "Tra kịch bản chuẩn trong knowledge base soundbox/merchant theo vấn đề merchant nói.",
  verify_caller: "Xác thực người gọi bằng 4 số cuối CCCD merchant đọc. Bắt buộc trước khi đọc số tiền hoặc thao tác thay merchant.",
  remote_reset_device: "Reset loa từ xa. Chỉ gọi khi đã đọc lại thao tác và merchant đồng ý rõ ràng (consentConfirmed=true).",
  send_self_service_link: "Gửi đường dẫn mở đúng màn hình trong app để merchant tự làm (map loa, gia hạn SIM, wifi, lịch sử GD, hộ kinh doanh).",
  schedule_fo: "Đề xuất cử nhân viên FO đến cửa hàng (cần người duyệt). Dùng cho nhóm C khi làm thay từ xa không được.",
  add_to_do_not_call: "Merchant yêu cầu không gọi nữa.",
  handoff_human: "Chuyển ca cho người kèm tóm tắt. Kết thúc phần của agent.",
  end_call: "Kết thúc cuộc gọi khi đã xử lý xong (đã hỏi mức yên tâm 1–5 đúng một lần, hoặc merchant xin không gọi nữa).",
};

// shortcut: chuyển zod → JSON Schema thủ công cho các kiểu đơn giản dùng ở đây; nếu thêm kiểu phức tạp thì dùng zod-to-json-schema.
function zodToSchema(o: z.ZodObject<z.ZodRawShape>): Record<string, unknown> {
  const properties: Record<string, unknown> = {}; const required: string[] = [];
  for (const [k, v] of Object.entries(o.shape)) {
    properties[k] = v instanceof z.ZodNumber ? { type: "integer" } : v instanceof z.ZodBoolean ? { type: "boolean" }
      : v instanceof z.ZodEnum ? { type: "string", enum: v.options } : { type: "string" };
    required.push(k);
  }
  return { type: "object", properties, required, additionalProperties: false };
}

export const TOOL_DEFS: unknown[] = (Object.keys(S) as ToolName[]).map(name => ({
  name, description: DESC[name], eager_input_streaming: true,
  input_schema: zodToSchema(S[name]),
}));

export function runTool(s: CallSession, name: string, input: unknown, kb: KbEntry[]): { content: string; isError: boolean } {
  if (!Object.hasOwn(S, name)) return err(`unknown_tool:${name}`);
  const parsed = S[name as ToolName].safeParse(input);
  if (!parsed.success) return err(`INVALID_INPUT ${JSON.stringify(input)}: ${parsed.error.issues[0]?.message ?? "invalid"}`);
  const a = parsed.data as Record<string, unknown>; const m = s.merchant;
  switch (name as ToolName) {
    case "get_device_status": return ok({ ...m.device, ...s.patch.device });
    case "get_recent_transactions":
      if (!s.verified) return err(NOT_VERIFIED);
      return ok({ transactions: [...m.transactions].sort((x, y) => y.at.localeCompare(x.at)).slice(0, a.limit as number).map(t => ({ ...t, atVN: vnTime(t.at) })) });
    case "get_open_incident": return ok({ incident: m.openIncident ?? null });
    case "search_kb": return ok({ results: searchKb(kb, a.query as string).map(e => ({ intent: e.intent, text: e.text.slice(0, 4000) })) });
    case "verify_caller":
      if ((s.verifyFails ?? 0) >= 3) return err("verify_locked: quá 3 lần sai, hãy chuyển người");
      s.verified = a.idLast4 === m.idLast4;
      if (!s.verified) s.verifyFails = (s.verifyFails ?? 0) + 1;
      return ok({ verified: s.verified });
    case "remote_reset_device":
      if (!s.verified) return err(NOT_VERIFIED);
      if (!a.consentConfirmed) return err("consent_required: đọc lại thao tác và xin đồng ý trước");
      s.patch.device = { ...m.device, soundboxOnline: true, offlineSinceDays: 0 };
      return ok({ ok: true, soundboxOnline: true });
    case "send_self_service_link": if (!s.verified) return err(NOT_VERIFIED); return ok({ sent: true, screen: a.screen });
    case "schedule_fo": return ok({ proposed: true, needsApproval: true });
    case "add_to_do_not_call": s.patch.flags = { ...m.flags, doNotCall: true }; return ok({ added: true });
    case "handoff_human": s.handoff = { to: a.to as Handoff["to"], reason: a.reason as string, summary: a.summary as string }; s.ended = true; return ok({ handedOff: true });
    case "end_call": s.ended = true; return ok({ ended: true });
  }
}
const NOT_VERIFIED = "caller_not_verified: hãy gọi verify_caller trước";
const ok = (o: unknown) => ({ content: JSON.stringify(o), isError: false });
const err = (msg: string) => ({ content: msg, isError: true });
