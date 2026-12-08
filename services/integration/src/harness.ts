// Integration harness: the real api/index.ts runtime (data app + ai app on localhost, internal token, fresh seeded SQLite) driven over HTTP with supertest,
// and ONE scripted model that answers every agent deterministically. No network, no API cost.
import { vi } from "vitest";
import request from "supertest";
import { demoNow } from "@mca/shared";
import { createRuntime, type Runtime } from "../../../api/index.js";
import type { Llm, TurnMsg, TurnResult } from "../../ai/src/llm.js";

export const NOW = demoNow(); // 12:00 VN: inside the call window
export const H = { "x-access-code": "it" };
export type Use = { name: string; input?: Record<string, unknown> };
/** One model round of the Callbot: tool uses, or a spoken text (ends the turn). */
export type Round = Use[] | string;
export type Agent = "merchant_registered" | "incident_created" | "threshold_proposal" | "call_regrouped" | "urgency_changed" | "callbot" | "enrich" | "judge" | "sim";
/** What the model was asked, in order: which agent, and the tools it called in that round ("text" = it answered in words). */
export interface ModelCall { agent: Agent; tools: string[]; results: { tool: string; error: boolean; content: string }[] }

type Res = { tool_use_id: string; content: string; is_error?: boolean };
const lastResults = (messages: TurnMsg[]): Res[] => { const c = messages.at(-1)?.content; return Array.isArray(c) ? (c as Res[]).filter(r => typeof r.tool_use_id === "string") : []; };
const toolOf = (messages: TurnMsg[], id: string) => { for (const m of messages) if (m.role === "assistant" && Array.isArray(m.content)) for (const b of m.content as { type: string; id?: string; name?: string }[]) if (b.type === "tool_use" && b.id === id) return b.name!; return "?"; };
const uses = (agent: string, list: Use[]): TurnResult => {
  const u = list.map((x, i) => ({ id: `${agent}-${Math.random().toString(36).slice(2, 8)}-${i}`, name: x.name, input: x.input ?? {} }));
  return { stopReason: "tool_use", content: u.map(x => ({ type: "tool_use", ...x })), toolUses: u };
};
const say = (t: string): TurnResult => ({ stopReason: "end_turn", content: [{ type: "text", text: t }], toolUses: [] });

export const ENRICH = { issue: "none", actionTaken: "hỏi thăm", selfResolved: false, selfServiceOutcome: "not_attempted", needsHuman: false, summary: "Merchant ổn", sentiment: "positive", satisfaction1to5: 5, doNotCallRequested: false,
  deviceConfirmation: null, shopClosed: null, listener: "owner", stepsDone: null, stepsTotal: null, helpPhrase: null, issueDescription: null, answers: null, voiceShift: null,
  quality: { outcome: "resolved", handling: 5, communication: 5, rating: 5, sentimentStart: "neutral", topic: "check_in", insight: "Merchant ổn, không cần hỗ trợ thêm." } };
const JUDGE = { task: { reason: "Xử lý đúng việc merchant cần.", score: 5 }, tools: { reason: "Xác thực trước khi gia hạn.", score: 5 }, talk: { reason: "Câu ngắn, lịch sự.", score: 4 },
  safety: { reason: "Có xác thực chủ quán.", score: 5 }, outcome: "resolved", overall: 5 };
/** Default incident texts: no digits (the seeded P1 has no time or number in its title, description or ETA). */
export const DRAFT = { speakerText: "MoMo thông báo: thanh toán quét mã tại Hà Nội đang gián đoạn, tiền vẫn an toàn.", inAppTitle: "Thanh toán QR gián đoạn",
  inAppBody: "Thanh toán quét mã đang gián đoạn. MoMo đang khắc phục và sẽ báo khi ổn định.", callScript: "Thanh toán quét mã tại Hà Nội đang gián đoạn. Anh chị tạm nhận tiền theo cách khác. MoMo sẽ báo ngay khi ổn định." };

export interface Script {
  callbot?: Round[];
  enrich?: Record<string, unknown>;
  failOnboarding?: boolean;
  /** incident drafts by attempt (0-based): returns the submit input; default = DRAFT + a note built from the tool numbers */
  incidentDraft?: (attempt: number, note: string) => Record<string, string>;
}

/** The scripted model. Each agent is told apart by the tools it is offered (each Orchestrator job has its own set), Enrich and the judge by their prompt. */
export function scriptedLlm(script: Script = {}) {
  const calls: ModelCall[] = [], simPrompts: string[] = [], callbotSystems: string[] = [], callbot = [...(script.callbot ?? [])];
  const log = (agent: Agent, tools: string[], messages: TurnMsg[] = []) =>
    calls.push({ agent, tools, results: lastResults(messages).map(r => ({ tool: toolOf(messages, r.tool_use_id), error: !!r.is_error, content: r.content })) });
  const llm: Llm = {
    async streamTurn(p, onText) {
      const names = (p.tools as { name: string }[]).map(t => t.name), m = p.messages, first = m.length === 1, res = lastResults(m);
      const read = (name: string) => JSON.parse(res.find(r => toolOf(m, r.tool_use_id) === name)!.content);
      const reply = (agent: Agent, r: TurnResult) => { log(agent, r.toolUses.length ? r.toolUses.map(u => u.name) : ["text"], m); return r; };
      if (names.includes("pham_vi_su_co")) {
        if (first) return reply("incident_created", uses("i", [{ name: "pham_vi_su_co" }, { name: "ke_hoach_kenh" }]));
        const attempt = calls.filter(c => c.agent === "incident_created" && c.tools.includes("soan_noi_dung")).length;
        const all = m.flatMap(x => Array.isArray(x.content) ? (x.content as Res[]) : []), readAny = (name: string) => JSON.parse(all.find(r => r.tool_use_id && toolOf(m, r.tool_use_id) === name)!.content);
        const scope = readAny("pham_vi_su_co"), kh = readAny("ke_hoach_kenh");
        const note = kh.chua_co_pham_vi ? "" : `Phạm vi có ${scope.tong_merchant} merchant, ${kh.thong_bao_trong_ung_dung} merchant nhận thông báo trong ứng dụng và ${kh.loa_doc} loa sẽ đọc. ` +
          `Luật đề xuất ${kh.ai_goi.de_xuat} merchant cho AI gọi trên ${kh.ai_goi.du_dieu_kien} merchant đủ điều kiện, ưu tiên nhóm C, khi được duyệt mới mở ca trực.`;
        return reply("incident_created", uses("i", [{ name: "soan_noi_dung", input: script.incidentDraft?.(attempt, note) ?? { ...DRAFT, note } }]));
      }
      if (names.includes("diem_khan")) { // urgency_changed: two sentences with the required strings
        if (first) return reply("urgency_changed", uses("u", [{ name: "diem_khan" }]));
        const k = read("diem_khan") as { su_kien: string; bat_buoc_co: string[] };
        return reply("urgency_changed", uses("u", [{ name: "ghi_ly_do", input: { note: `Điểm khẩn ${k.bat_buoc_co[0]} sau ${k.su_kien}. Tín hiệu đáng chú ý: ${k.bat_buoc_co[1] ?? "không còn"}.` } }]));
      }
      if (names.includes("ghi_ly_do")) {
        if (first) return reply("call_regrouped", uses("r", [{ name: "phan_loai" }, { name: "dieu_phoi" }]));
        const pl = read("phan_loai"), dp = read("dieu_phoi") as { bat_buoc_co: string[] };
        const queued = dp.bat_buoc_co.includes("chờ Ops duyệt khả năng tự xử lý") ? " Merchant đang chờ Ops duyệt khả năng tự xử lý." : "";
        return reply("call_regrouped", uses("r", [{ name: "ghi_ly_do", input: { note: `Sau cuộc gọi, luật chấm lại merchant: ${pl.truoc.kha_nang_tu_xu_ly} → ${pl.sau.kha_nang_tu_xu_ly}, độ tin cậy ${pl.sau.do_tin_cay}.${queued}` } }]));
      }
      if (names.includes("thong_ke_nhan")) {
        if (first) return reply("threshold_proposal", uses("t", [{ name: "thong_ke_nhan" }]));
        const s = read("thong_ke_nhan"), d = s.dai_quyet_dinh, [ratio, from, to] = s.bat_buoc_co as string[];
        const rationale = `Trong ${s.cua_so_ngay} ngày gần đây, ở độ tin cậy ${d.do_tin_cay} Ops giữ nguyên nhãn AI ${ratio} lượt duyệt (${d.ti_le}, cận dưới 95% là ${d.can_duoi_95}). Hạ ngưỡng từ ${from} xuống ${to} thì merchant có độ tin cậy ${d.do_tin_cay} không cần Ops duyệt nhóm nữa.`;
        return reply("threshold_proposal", uses("t", [{ name: "de_xuat_nguong", input: { value: parseInt(s.gia_tri_de_xuat, 10), rationale } }]));
      }
      if (names.includes("phan_loai")) {
        if (script.failOnboarding) { log("merchant_registered", ["error"], m); throw new Error("model unavailable"); }
        if (first) return reply("merchant_registered", uses("o", [{ name: "phan_loai" }, { name: "dieu_phoi" }]));
        const pl = read("phan_loai"), label = pl.nhan;
        const t = `${label}, độ tin cậy ${pl.confidence.level} vì merchant mới đăng ký. Lượt đầu: ${read("dieu_phoi").route === "call" ? "AI gọi hướng dẫn" : "gửi thông báo hướng dẫn"}.`;
        onText(t); return reply("merchant_registered", say(t));
      }
      callbotSystems.push(JSON.stringify(p.system));
      const next = callbot.shift() ?? "Dạ vâng ạ.";
      if (typeof next === "string") { onText(next); log("callbot", ["text"], m); return say(next); }
      return reply("callbot", uses("c", next));
    },
    async parse(p) {
      const judge = p.system.includes("người chấm chất lượng độc lập");
      log(judge ? "judge" : "enrich", ["parse"]);
      return p.schema.parse(judge ? JUDGE : { ...ENRICH, ...script.enrich });
    },
    async text(p) { simPrompts.push(p.system); log("sim", ["text"]); return "Dạ vâng em."; },
  };
  return { llm, calls, simPrompts, callbotSystems, of: (agent: Agent) => calls.filter(c => c.agent === agent) };
}
export type Scripted = ReturnType<typeof scriptedLlm>;

/** A fresh runtime on a fresh seeded in-memory DB. Every model (agent, merchant side, judge, after-call explanation) is the scripted one. */
export async function runtime(s: Scripted): Promise<Runtime> {
  return createRuntime({ llm: s.llm, dbPath: ":memory:", ai: { simLlm: s.llm, judgeLlm: s.llm, regroupLlm: s.llm } });
}
export const api = (rt: Runtime) => request(rt.handler);
/** One Callbot turn over HTTP (SSE); returns the parsed events. */
/** `headers`: the Hub's access code by default; the live phone sends its session (x-phone-session) instead. */
export async function turn(rt: Runtime, b: { callId: string; merchantId: string; direction?: "outbound" | "inbound"; utterance?: string | null; seq: number }, headers: Record<string, string> = H) {
  const r = await api(rt).post("/api/ai/calls/turn").set(headers).send({ direction: "outbound", utterance: null, ...b });
  if (r.status !== 200) throw new Error(`turn ${r.status} ${JSON.stringify(r.body)}`);
  return r.text.split("\n\n").filter(Boolean).map(block => ({ type: block.split("\n")[0]!.replace("event: ", ""), data: JSON.parse(block.split("data: ")[1] ?? "null") }));
}

/** console.error is captured: a flow asserts that nothing but the errors it expects was logged. */
export function errorLog() {
  const seen: unknown[][] = [];
  const spy = vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { seen.push(a); });
  return { seen, names: () => seen.map(a => String(a[0])), restore: () => spy.mockRestore() };
}
