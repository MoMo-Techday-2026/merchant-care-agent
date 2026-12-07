import { checkThresholdRationale, cutPct, fmtThreshold, routeFor, routeText, scoreFor, segment, type RationaleProblem, type SegmentResult, type ThresholdAgentInput } from "@mca/shared";
import type { AgentContext } from "../dataPort.js";
import type { Llm, TurnMsg } from "../llm.js";

/** "AI 2 · Center Agent": for a just-registered merchant, call the engine (AI 1), read the route it implies, write a staff note. The data service runs the route. */
const TOOLS = [
  { name: "phan_loai", description: "Phân nhóm tự xử lý khả năng tự xử lý: chạy engine chấm điểm của team trên hồ sơ merchant, trả nhóm A/B/C, nghiêng (lean, chỉ nhóm B), độ tin cậy và lý do. Nhãn duy nhất được dùng.", input_schema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "dieu_phoi", description: "Điều phối theo nhóm: trả hành động chăm sóc đầu tiên và kênh theo quy tắc (A thông báo hướng dẫn; B, C cuộc gọi AI, nhóm C hỗ trợ từ xa; chưa xử lý được mới chuyển CS hoặc Sale/FO). Gọi sau phan_loai.", input_schema: { type: "object", properties: {}, additionalProperties: false } },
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
  // no id or area in the input, so none can reach the note
  const messages: TurnMsg[] = [{ role: "user", content: JSON.stringify({ registeredAt: m.lifecycle.purchasedAt, hasSpeaker: !!m.lifecycle.deliveredAt }) }];
  for (let i = 0; i < MAX_ROUNDS; i++) {
    const r = await llm.streamTurn({ system: [{ type: "text", text: SYSTEM }], tools: TOOLS, messages, effort: "low", signal }, () => {});
    if (!r.toolUses.length) {
      const flat = textOf(r.content).replace(/\*+|^#+\s*|^\s*[-•]\s+/gm, "").replace(/\s*\n+\s*/g, " ").replace(/\s*\([^)]*\b(M4B|M)-[A-Z0-9-]+[^)]*\)|\b(M4B|M)-[A-Z0-9]{5,}\b/g, "").trim();
      const note = flat.match(/.+?[.!?…]+(?=\s|$)/g)?.slice(0, 2).join("").trim() || flat; // at most 2 sentences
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

/** Threshold mode: the system already computed the proposal (shared `calibrate`); the agent reads the numbers through thong_ke_nhan and writes the Admin-facing rationale through de_xuat_nguong. It never picks the value. */
const THRESHOLD_TOOLS = [
  { name: "thong_ke_nhan", description: "Thống kê lượt Ops duyệt nhóm theo dải độ tin cậy, kèm ngưỡng hiện tại và giá trị hệ thống đề xuất. Gọi đầu tiên.", input_schema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "de_xuat_nguong", description: "Gửi đề xuất ngưỡng duyệt nhóm cho Admin: giá trị đúng gia_tri_de_xuat và lý do đúng 2 câu. Gọi ở lượt sau thong_ke_nhan.",
    input_schema: { type: "object", properties: { value: { type: "number", description: "Ngưỡng đề xuất tính theo phần trăm, đúng gia_tri_de_xuat (vd 65)." }, rationale: { type: "string", description: "Lý do cho Admin: tiếng Việt, đúng 2 câu, văn bản thuần." } }, required: ["value", "rationale"], additionalProperties: false } },
];
const SYSTEM_THRESHOLD = `Bạn là AI điều phối của đội Chăm sóc Merchant MoMo. Hệ thống vừa tính lại thống kê lượt Ops duyệt nhóm và đã có giá trị ngưỡng duyệt đề xuất. Việc của bạn chỉ là viết lý do ngắn để Admin quyết định; bạn không chọn giá trị.
Bước 1: gọi thong_ke_nhan. Bước 2, ở lượt sau: gọi de_xuat_nguong với đúng gia_tri_de_xuat và lý do đúng 2 câu, văn bản thuần, không markdown.
Câu 1: dải độ tin cậy quyết định, số lượt Ops giữ nhóm AI trên tổng số lượt duyệt (dạng số lượt giữ/số lượt duyệt, ví dụ 49/51) kèm tỉ lệ, và cận dưới 95% (khi hạ) hoặc mức giữ nhóm AI (khi nâng). Câu 2: hạ hoặc nâng ngưỡng từ ngưỡng hiện tại xuống/lên giá trị đề xuất, và merchant ở dải nào sẽ không còn hoặc sẽ phải qua bước Ops duyệt nhóm.
Bắt buộc có đủ các chuỗi trong bat_buoc_co. Nói hướng chỉ bằng từ trong huong, không dùng "tăng" hay "giảm". Chỉ dùng số của dai_quyet_dinh, cua_so_ngay, muc_ha, muc_nang và hai giá trị ngưỡng; cac_dai chỉ để tham khảo, không trích số của dải khác. Ngưỡng viết theo phần trăm đúng như trong thống kê (ví dụ 70%), không viết số thập phân.
Không nói "hồ sơ", nói "lượt duyệt" hoặc "merchant". Không nhắc mã merchant, tên công cụ, tên biến hay tên hệ thống nội bộ; không hứa chắc chắn.`;
const HINT: Record<RationaleProblem, string> = {
  length: "Lý do phải dài 40–400 ký tự.", sentences: "Lý do tối đa 2 câu.", leak: "Không nhắc mã merchant, tên công cụ, tên biến hay từ \"hồ sơ\".", missing: "Lý do thiếu chuỗi bắt buộc.",
  direction: "Từ chỉ hướng sai.", decimal: "Không viết số thập phân; ngưỡng viết theo phần trăm như trong thống kê.", number: "Có số không nằm trong dải quyết định hay mức chuẩn.",
};

/** What thong_ke_nhan returns: built from the numbers-only input, so no id, name or Ops reason can reach the model. */
export function thresholdStats(i: ThresholdAgentInput) {
  const d = i.deciding, word = i.direction === "lower" ? "hạ" : "nâng", range = (b: { from: number; to: number }) => `${b.from}–${b.to}%`;
  return {
    nguong_hien_tai: fmtThreshold(i.current), gia_tri_de_xuat: fmtThreshold(i.proposed), huong: word,
    dai_quyet_dinh: { do_tin_cay: range(d), so_luot_duyet: d.n, giu_nhom_AI: d.kept, ti_le: `${d.ratePct}%`, can_duoi_95: `${d.lowPct}%` },
    muc_ha: `cận dưới 95% từ ${i.lowerLowPct}%`, muc_nang: `giữ nhóm AI dưới ${i.raiseTargetPct}%`, cua_so_ngay: i.windowDays, toi_thieu_luot: i.minLabels,
    cac_dai: i.bands.map(b => ({ do_tin_cay: range(b), so_luot_duyet: b.n, giu_nhom_AI: b.kept })),
    bat_buoc_co: [`${d.kept}/${d.n}`, fmtThreshold(i.current), fmtThreshold(i.proposed), word],
  };
}

export async function orchestrateThreshold(llm: Llm, input: ThresholdAgentInput, signal?: AbortSignal): Promise<{ value: number; rationale: string }> {
  const stats = thresholdStats(input), [ratio, from, to, word] = stats.bat_buoc_co;
  const rule = `Lý do phải có ${ratio}, ${from} và ${to}, dùng từ "${word}", tối đa 2 câu, chỉ dùng số trong thống kê.`;
  const messages: TurnMsg[] = [{ role: "user", content: "Hệ thống vừa có đề xuất mới về ngưỡng duyệt nhóm. Hãy viết lý do cho Admin." }];
  let read = false, last: string | undefined;
  for (let i = 0; i < MAX_ROUNDS; i++) {
    const r = await llm.streamTurn({ system: [{ type: "text", text: SYSTEM_THRESHOLD }], tools: THRESHOLD_TOOLS, messages, effort: "low", signal }, () => {});
    if (!r.toolUses.length) throw new OrchestratorError(last ?? "skipped_tools");
    const readBefore = read; // the proposal must come in a later round than the stats, so the agent has seen the numbers it cites
    let done: { value: number; rationale: string } | undefined;
    const results = r.toolUses.map(u => {
      const reply = (content: string, is_error = false) => ({ type: "tool_result", tool_use_id: u.id, content, is_error });
      if (u.name === "thong_ke_nhan") { read = true; return reply(JSON.stringify(stats)); }
      if (u.name !== "de_xuat_nguong") return reply(JSON.stringify({ error: "unknown_tool" }), true);
      const a = (u.input ?? {}) as { value?: unknown; rationale?: unknown };
      // the threshold is shown in percent; a model that answers the stored 0–1 form (0.65) means the same value
      const raw = Number(String(a.value).replace(",", ".").replace("%", "")), value = raw > 0 && raw <= 1 ? cutPct(raw) : raw, text = typeof a.rationale === "string" ? a.rationale.normalize("NFC").replace(/\*+/g, "").replace(/\s*\n+\s*/g, " ").trim() : "";
      if (!readBefore) { last = "skipped_tools"; return reply("Hãy gọi thong_ke_nhan trước, đọc kết quả rồi mới gọi de_xuat_nguong ở lượt sau.", true); }
      if (!Number.isFinite(value) || value !== cutPct(input.proposed)) { last = "value_mismatch"; return reply(`Giá trị phải đúng ${to} (value = ${cutPct(input.proposed)}).`, true); }
      const problem = checkThresholdRationale(text, input);
      if (problem) { last = "bad_note"; return reply(`${HINT[problem]} ${rule}`, true); }
      done ??= { value: value / 100, rationale: text }; // the stored 0–1 form, re-checked by the data service
      return reply("Đã gửi đề xuất cho Admin.");
    });
    if (done) return done;
    messages.push({ role: "assistant", content: r.content });
    messages.push({ role: "user", content: results });
  }
  throw new OrchestratorError(last ?? "too_many_rounds");
}

/** The engine's reasons (model v2: already plain lines with the merchant's own value) tagged plus / minus for the top signals, so the note reads the signal right. */
function signals(seg: SegmentResult): string[] {
  return seg.reasons.map(r => { const t = seg.top.find(x => x.text === r); return t ? `${r} (${t.s >= 0 ? "điểm cộng" : "điểm trừ"})` : r; });
}
