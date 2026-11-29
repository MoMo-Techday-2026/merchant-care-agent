import { routeFor, routeText, scoreFor, segment, type SegmentResult } from "@mca/shared";
import type { AgentContext } from "../dataPort.js";
import type { Llm, TurnMsg } from "../llm.js";

/** Flow v2 "AI 2 · Center Agent": for a just-registered merchant, call the engine (AI 1), read the route it implies, write a staff note. The data service runs the route. */
const TOOLS = [
  { name: "phan_loai", description: "Phân nhóm tự xử lý khả năng tự xử lý: chạy engine chấm điểm của team trên hồ sơ merchant, trả nhóm A/B/C, nghiêng (lean, chỉ nhóm B), độ tin cậy và lý do. Nhãn duy nhất được dùng.", input_schema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "dieu_phoi", description: "Điều phối theo nhóm: trả hành động chăm sóc đầu tiên và kênh theo quy tắc (A thông báo hướng dẫn; B cuộc gọi AI, chưa xử lý được mới chuyển Sale/FO; C chuyển CS gọi, AI không gọi chủ động). Gọi sau phan_loai.", input_schema: { type: "object", properties: {}, additionalProperties: false } },
];
const SYSTEM = `Bạn là trợ lý lên kế hoạch chăm sóc merchant MoMo. Merchant vừa đăng ký. Bắt buộc gọi phan_loai rồi dieu_phoi, KHÔNG tự đặt nhãn hay tự chọn hành động.
Sau đó viết ghi chú cho nhân viên Care: văn bản thuần tiếng Việt, đúng 2 câu, không markdown. Câu 1: nhãn đúng như phan_loai trả về (A, C, hoặc với nhóm B thì "B nghiêng A" / "B nghiêng C" theo lean), kèm độ tin cậy (Cao, Trung bình, Thấp) và lý do, đọc từ signals (mỗi dòng là tên tín hiệu: giá trị thật của merchant, điểm cộng hay điểm trừ; nói đúng giá trị đó, vd "mua loa qua Sale, Sale đăng ký hộ"; hasSpeaker false thì nói merchant chưa có loa). Câu 2: lượt chăm sóc đầu tiên và kênh đúng như dieu_phoi trả về, không thêm khung giờ hay bước sau.
Không nêu mã merchant, mã tín hiệu, quận, tỉnh hay khu vực. Không dùng cách gọi cũ "B+", "B−", "tạm tính", "chưa phân nhóm".
Ghi chú cho nhân viên chỉ dùng tên nghiệp vụ (phân nhóm tự xử lý, lên kế hoạch chăm sóc, cuộc gọi AI, chuyển Sale/FO); KHÔNG nhắc tên kỹ thuật như "Agent Voice", "Agent Action", "Agent Insight", "AI 1", "AI 2".`;
const MAX_ROUNDS = 4;
const textOf = (content: unknown[]) => content.flatMap(b => (b as { type: string; text?: string }).type === "text" ? [(b as { text: string }).text] : []).join("").trim();

export class OrchestratorError extends Error {}

export async function orchestrate(llm: Llm, ctx: AgentContext, signal?: AbortSignal): Promise<string> {
  const m = ctx.profile, now = new Date(ctx.now), seg = segment(m, now, ctx.rules), route = routeFor(m, seg);
  const run: Record<string, () => unknown> = { phan_loai: () => ({ ...scoreFor(m, now, ctx.rules), signals: signals(seg), hasSpeaker: !!m.lifecycle.deliveredAt }), dieu_phoi: () => ({ route, action: routeText(route, m, seg, ctx.rules) }) };
  const called = new Set<string>();
  // QC TC-127 / D32: no id or area in the input, so none can reach the note
  const messages: TurnMsg[] = [{ role: "user", content: JSON.stringify({ registeredAt: m.lifecycle.purchasedAt, hasSpeaker: !!m.lifecycle.deliveredAt }) }];
  for (let i = 0; i < MAX_ROUNDS; i++) {
    const r = await llm.streamTurn({ system: [{ type: "text", text: SYSTEM }], tools: TOOLS, messages, effort: "low", signal }, () => {});
    if (!r.toolUses.length) {
      const flat = textOf(r.content).replace(/\*+|^#+\s*|^\s*[-•]\s+/gm, "").replace(/\s*\n+\s*/g, " ").replace(/\s*\([^)]*\b(M4B|M)-[A-Z0-9-]+[^)]*\)|\b(M4B|M)-[A-Z0-9]{5,}\b/g, "").trim();
      const note = flat.match(/.+?[.!?…]+(?=\s|$)/g)?.slice(0, 2).join("").trim() || flat; // at most 2 sentences (TC-127)
      if (!called.has("phan_loai") || !called.has("dieu_phoi")) throw new OrchestratorError("skipped_tools");
      // the engine is the only labeller: a note naming another group or lean, or the v1 words (B+ / B− / tạm tính), is not shown
      const named = [...note.matchAll(/nhóm\s+([ABC])([+\-−])?(?:\s+nghiêng\s+([AC]))?(?![\p{L}\d])/giu)];
      if (/Agent (Voice|Action|Insight)|\bAI [12]\b/i.test(note) || /tạm tính|chưa phân nhóm/i.test(note)) throw new OrchestratorError("bad_note");
      if (!note || named.some(([, g, v1, lean]) => g!.toUpperCase() !== seg.group || !!v1 || (!!lean && lean.toUpperCase() !== seg.lean))) throw new OrchestratorError("bad_note");
      return note;
    }
    messages.push({ role: "assistant", content: r.content });
    messages.push({ role: "user", content: r.toolUses.map(u => {
      const fn = Object.hasOwn(run, u.name) ? run[u.name] : undefined; if (fn) called.add(u.name);
      return { type: "tool_result", tool_use_id: u.id, content: JSON.stringify(fn ? fn() : { error: "unknown_tool" }), is_error: !fn };
    }) });
  }
  throw new OrchestratorError("too_many_rounds");
}

/** The engine's reasons (model v2: already plain lines with the merchant's own value) tagged plus / minus for the top signals, so the note reads the signal right (TC-127). */
function signals(seg: SegmentResult): string[] {
  return seg.reasons.map(r => { const t = seg.top.find(x => x.text === r); return t ? `${r} (${t.s >= 0 ? "điểm cộng" : "điểm trừ"})` : r; });
}
