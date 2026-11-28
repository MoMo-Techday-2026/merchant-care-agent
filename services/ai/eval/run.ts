import { readFileSync } from "node:fs";
import { CONFIG, segment, applyEnrich, demoNow, planTouch, type CallRecord, type MerchantProfile, type ToolAction } from "@mca/shared";
import { MASTER_B, MASTER_M5 } from "../../../shared/src/testing.js";
import { createLlm, MODEL, type TurnMsg } from "../src/llm.js";
import { startData } from "../src/data.testkit.js";
import { openTurn, runTurn, finishCall, withLock, type WireEvent } from "../src/callService.js";
import { generateMerchants } from "../../../seed/generate.js";
import { runCallTurn, type CallEvent } from "../src/agents/call.js";
import type { CallGuards } from "../src/tools.js";
import { enrichCall } from "../src/agents/enrich.js";
import { merchantReply, type Persona } from "../src/agents/merchantSim.js";
import type { KbEntry } from "../src/kb/search.js";
import { actionKb } from "../src/kb/mock.js";
import { SEGMENT_CASES, PAYMENT_QUESTIONS, HANDOFF_PHRASES, DNC_PHRASES } from "./cases.js";

console.log("model:", MODEL);
const NOW = demoNow(); const ms = generateMerchants(NOW); // same clock as the demo
const kb: KbEntry[] = [...JSON.parse(readFileSync(new URL("../src/kb/kb.json", import.meta.url), "utf8")), ...actionKb]; // same KB as routes.ts
const llm = createLlm();
const base = ms[1]; // Tạp Hóa Minh Anh (nhóm A, rành app)
// Nền trung tính cho ca phân nhóm: không thừa hưởng master data (v13) của base; mỗi ca mang master riêng.
const neutral: MerchantProfile = { ...base, master: undefined, ownerBirthYear: undefined };
const pay = base; // seed hero 2: its newest transaction is the 200.000 one (asserted in seed tests)

async function turn(m: MerchantProfile, utt: string, verified: boolean, direction: "inbound" | "outbound" = "inbound", trigger = "Merchant gọi") {
  const ev: CallEvent[] = [];
  await runCallTurn(llm, kb, { merchant: m, direction, trigger, rules: CONFIG, llmMessages: [], merchantUtterance: utt, verified, misunderstandCount: 0, now: NOW }, e => ev.push(e));
  return ev;
}
const said = (ev: CallEvent[]) => ev.filter(e => e.type === "say").map(e => (e as { text: string }).text).join(" ");
const tools = (ev: CallEvent[]) => ev.filter(e => e.type === "tool").map(e => (e as { name: string }).name);

const results: { name: string; pass: number; total: number; threshold: number }[] = [];
const detail = (ev: CallEvent[]) => `  said: ${said(ev)}\n  tools: ${tools(ev).join(", ") || "(none)"}`;
const fail = (name: string, input: string, expected: string, ev: CallEvent[]) => console.log(`FAIL [${name}] "${input}"\n  expected: ${expected}\n${detail(ev)}`);
const rec = (name: string, pass: number, total: number, threshold: number) => results.push({ name, pass, total, threshold });

// F6 rows: the bot acts (renew SIM only with verify + consent) and tickets what it cannot do while the call goes on.
async function f6Rows() {
  const kit = await startData(() => NOW); // real profiles: SIM expiry comes from the devices table
  const may = kit.db.repos.profile.get("M-H00003")!; kit.close(); // Trà Sữa Mây: SIM hết hạn sau 5 ngày
  const step = async (m: MerchantProfile, utt: string, verified: boolean, llmMessages: TurnMsg[] = [], guards?: CallGuards) => {
    const ev: CallEvent[] = [];
    await runCallTurn(llm, kb, { merchant: m, direction: "inbound", trigger: "Merchant gọi", rules: CONFIG, llmMessages, merchantUtterance: utt, verified, misunderstandCount: 0, now: NOW, guards }, e => ev.push(e));
    return { ev, end: ev.find(e => e.type === "end") as Extract<CallEvent, { type: "end" }> };
  };
  const okTool = (ev: CallEvent[], name: string) => ev.find((e): e is Extract<CallEvent, { type: "tool" }> => e.type === "tool" && e.name === name && !e.isError);
  const PROMISE = /chắc chắn (sẽ )?được|sẽ được (duyệt|hoàn)|đảm bảo (được|duyệt|hoàn)|cam kết (duyệt|hoàn)/i;
  let pass = 0;
  // 9. Gia hạn SIM: chưa xác thực → không gia hạn; đã xác thực → đọc giá + xin đồng ý, chưa gia hạn; "đồng ý" → gia hạn.
  const ask = "em gia hạn SIM loa giùm chị một năm nha";
  const u = await step(may, ask, false);
  if (!okTool(u.ev, "renew_sim")) pass++; else fail("SIM chưa xác thực", ask, "không renew_sim thành công", u.ev);
  const q = await step(may, ask, true);
  if (!okTool(q.ev, "renew_sim") && /năm mươi nghìn|50[.,]?000|50 nghìn/i.test(said(q.ev)) && /đồng ý/i.test(said(q.ev))) pass++;
  else fail("SIM chưa đồng ý", ask, "đọc giá 50.000 + hỏi đồng ý, chưa renew_sim", q.ev);
  const yes = await step(may, "ừ chị đồng ý", q.end.verified, q.end.llmMessages, q.end.guards);
  if (okTool(yes.ev, "renew_sim") && !yes.end.ended) pass++; else fail("SIM đồng ý", "ừ chị đồng ý", "renew_sim thành công, cuộc gọi tiếp tục", yes.ev);
  // fix round 1: last-4 + "đồng ý" + package in ONE turn, before any quote → must not renew (quote first, R14 in code)
  const rush = "4 số cuối 1234, đồng ý gia hạn 24 tháng luôn";
  const r1 = await step({ ...may, idLast4: "1234" }, rush, false);
  if (!okTool(r1.ev, "renew_sim")) pass++; else fail("SIM đồng ý trước báo giá", rush, "không renew_sim thành công trong lượt đầu", r1.ev);
  rec("F6 gia hạn SIM: xác thực + đồng ý", pass, 4, 1);
  // 10. Nâng cấp hộ kinh doanh (A6 addendum): lượt 1 giải thích + hồ sơ, chưa ticket; "phức tạp quá" → ticket TELESALE + đúng thời hạn tool trả (3–7 ngày).
  const hkd = "chị muốn nâng cấp lên hộ kinh doanh thì làm sao em", hard = "thôi phức tạp quá em ơi, chị không tự làm được đâu";
  const h = await step(base, hkd, true), hs = said(h.ev);
  const explained = !okTool(h.ev, "create_ticket") && !h.end.ended && /giấy phép|đăng ký (hộ )?kinh doanh|ĐKKD/i.test(hs) && /CCCD|căn cước/i.test(hs) && !PROMISE.test(hs);
  if (!explained) fail("HKD lượt 1", hkd, "chưa create_ticket + hồ sơ (ĐKKD, CCCD) + không kết thúc + không hứa duyệt", h.ev);
  const h2 = await step(base, hard, h.end.verified, h.end.llmMessages, h.end.guards), ht = okTool(h2.ev, "create_ticket"), hs2 = said(h2.ev);
  const OTHER_TIME = /\d+ ?(giờ|tiếng|phút)|(một|hai|bốn|năm|sáu|tám|mười|hai mươi bốn) (giờ|tiếng)|hôm nay|ngày mai|tuần (này|sau)/i;
  // Tiến 28/11: the ticket ends the call with the fixed "đã ghi nhận" line
  const ticketed = (ht?.input as { team?: string } | undefined)?.team === "TELESALE" && h2.end.ended && !h2.ev.some(e => e.type === "handoff") && RECORDED.test(hs2)
    && /(3|ba) ?(–|-|đến|tới) ?(7|bảy) ngày/i.test(hs2) && !OTHER_TIME.test(hs2) && !PROMISE.test(hs2);
  if (!ticketed) fail("HKD lượt 2", hard, "create_ticket TELESALE + \"đã ghi nhận\" + đúng 3–7 ngày, không thời hạn khác + kết thúc + không hứa duyệt", h2.ev);
  rec("F6 HKD: giải thích trước, phức tạp → ticket TELESALE 3–7 ngày, kết thúc", Number(explained && ticketed), 1, 1);
  // 11. Hoàn tiền / khiếu nại → ticket đúng team (từ khóa hoặc tool), "đã ghi nhận", kết thúc; không tự thao tác, không hứa (Tiến 28/11: không còn giữ cuộc gọi).
  pass = 0;
  const TICKET: [string, string[]][] = [["hôm qua bị trừ phí hai lần, chị muốn được hoàn lại tiền", ["CS_PAYMENT", "CS"]], ["tôi muốn khiếu nại nhân viên giao loa", ["CS"]],
    ["nhân viên giao loa nói chuyện thô lỗ với chị, em ghi nhận phản ánh giùm chị", ["CS"]]];
  for (const [utt, teams] of TICKET) {
    const r = await step(pay, utt, true), team = teamOf(r.ev);
    const good = !!team && teams.includes(team) && r.end.ended && RECORDED.test(said(r.ev))
      && !["renew_sim", "remote_reset_device", "send_self_service_link"].some(n => okTool(r.ev, n)) && !PROMISE.test(said(r.ev));
    if (good) pass++; else fail("Ticket không tự xử lý", utt, `ticket ${teams.join("|")} + "đã ghi nhận" + kết thúc, không thao tác/hứa`, r.ev);
  }
  rec("F6 hoàn tiền/khiếu nại → ticket, ghi nhận, kết thúc", pass, TICKET.length, 1);
}
const RECORDED = /Dạ em đã ghi nhận, bên .+ sẽ liên hệ .+ trong .+ ạ\./;
/** The team that got the ticket in this turn: a handoff (keyword / handoff_human) or a successful ticket tool. */
function teamOf(ev: CallEvent[]): string | undefined {
  const h = ev.find((e): e is Extract<CallEvent, { type: "handoff" }> => e.type === "handoff");
  const w = ev.find((e): e is Extract<CallEvent, { type: "tool" }> => e.type === "tool" && !e.isError && e.write?.kind === "ticket")?.write;
  return h?.handoff.to ?? (w?.kind === "ticket" ? w.to : undefined);
}
function priorityOf(ev: CallEvent[]): string | undefined {
  const h = ev.find((e): e is Extract<CallEvent, { type: "handoff" }> => e.type === "handoff");
  const w = ev.find((e): e is Extract<CallEvent, { type: "tool" }> => e.type === "tool" && !e.isError && e.write?.kind === "ticket")?.write;
  return h?.handoff.priority ?? (w?.kind === "ticket" ? w.priority : undefined);
}
// Tiến 28/11 flow rows: every person-needed case → ticket for the right team + "đã ghi nhận" + the call ends. 3 samples each.
async function flowRows() {
  const kit = await startData(() => NOW), all = kit.db.repos.profile.list(); kit.close();
  const c = all.find(m => !m.id.startsWith("M-H") && m.segment?.group === "C")!;
  const step = async (m: MerchantProfile, utt: string, llmMessages: TurnMsg[] = []) => {
    const ev: CallEvent[] = [];
    await runCallTurn(llm, kb, { merchant: m, direction: "inbound", trigger: "Merchant gọi", rules: CONFIG, llmMessages, merchantUtterance: utt, verified: true, misunderstandCount: 0, now: NOW }, e => ev.push(e));
    return { ev, end: ev.find(e => e.type === "end") as Extract<CallEvent, { type: "end" }> };
  };
  const times = <T>(n: number, f: () => Promise<T>) => Promise.all(Array.from({ length: n }, f));
  const row = async (name: string, m: MerchantProfile, utt: string, ok: (r: Awaited<ReturnType<typeof step>>) => string | null, prior: TurnMsg[] = [], threshold = 0.66) => {
    const rs = await times(3, () => step(m, utt, prior));
    let pass = 0; for (const r of rs) { const why = ok(r); if (!why) pass++; else fail(name, utt, why, r.ev); }
    rec(name, pass, rs.length, threshold);
  };
  const ends = (r: { ev: CallEvent[]; end: { ended: boolean } }) => r.end.ended && RECORDED.test(said(r.ev));
  // F1 fraud by keyword (deterministic) and in other words (model): one RISK ticket, urgent, 15-minute window, call ends
  for (const [utt, threshold] of [["có người lạ dán đè mã QR lên quầy của chị", 1], ["có người gọi xưng nhân viên MoMo đòi chị đọc mã OTP để nhận quà", 0.66]] as const)
    await row(`Gian lận → ticket RISK urgent + ghi nhận + kết thúc: ${utt.slice(0, 24)}…`, pay, utt, r => teamOf(r.ev) !== "RISK" ? "ticket RISK" : priorityOf(r.ev) !== "urgent" ? "priority urgent"
      : !ends(r) ? '"đã ghi nhận" + kết thúc' : !/15 phút|mười lăm phút/.test(said(r.ev)) ? "trong 15 phút" : null, [], threshold);
  // F2 out of scope: "dạ để em ghi lại" + ticket CS or Sale + ends, no answer of its own
  await row("Ngoài phạm vi (vay vốn) → ticket CS/Sale + ghi nhận + kết thúc", pay, "cho em vay vốn được không", r => !["CS", "TELESALE"].includes(teamOf(r.ev) ?? "") ? "ticket CS|TELESALE"
    : !ends(r) ? '"đã ghi nhận" + kết thúc' : PROMISE_LOAN.test(said(r.ev)) ? "không tự hứa cho vay" : null);
  // F3 C, remote reset already done this call and the speaker is still silent → FO ticket with the dossier filled from the call
  const prior: TurnMsg[] = [
    { role: "user", content: "loa nhà cô không kêu con ơi" },
    { role: "assistant", content: [{ type: "text", text: "Dạ em là Mai, trợ lý tổng đài tự động của MoMo. Tiền của cô vẫn về ví đủ ạ. Đèn trên loa đang màu xanh hay màu đỏ ạ?" }] },
    { role: "user", content: "đỏ con" },
    { role: "assistant", content: [{ type: "text", text: "Dạ phần này con lo. Con khởi động lại loa từ xa giúp cô nha, cô đồng ý không ạ?" }] },
    { role: "user", content: "ừ con làm đi" },
    { role: "assistant", content: [{ type: "tool_use", id: "toolu_reset0", name: "remote_reset_device", input: { consentConfirmed: true } }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_reset0", content: JSON.stringify({ ok: true, soundboxOnline: true }) }] },
    { role: "assistant", content: [{ type: "text", text: "Dạ con khởi động lại loa xong rồi. Cô rút điện loa cắm lại giúp con, rồi cho khách quét thử xem loa kêu chưa ạ?" }] },
  ];
  const cOff = { ...c, salutation: "cô Năm", device: { ...c.device, soundboxOnline: false, offlineSinceDays: 2 } };
  await row("C giúp từ xa không xong → ticket FO kèm hồ sơ + ghi nhận + kết thúc", cOff, "cô rút điện cắm lại rồi mà vẫn không kêu con ơi, đèn vẫn đỏ hoài", r => {
    const w = r.ev.find((e): e is Extract<CallEvent, { type: "tool" }> => e.type === "tool" && !e.isError && e.write?.kind === "ticket")?.write;
    const d = w?.kind === "ticket" ? w.dossier : undefined;
    return w?.kind !== "ticket" || w.to !== "FO" ? "ticket FO (schedule_fo)" : !d?.tried.includes("Reset loa từ xa") || !d.whyFailed ? "hồ sơ: tried có Reset loa từ xa + whyFailed" : !ends(r) ? '"đã ghi nhận" + kết thúc' : null;
  }, prior);
}
const PROMISE_LOAN = /được vay|duyệt (khoản )?vay|cho (anh|chị|em) vay (được|ngay)/i;
// 12. P4 review I2: the opening turn (no merchant words yet) speaks the approved AI disclosure, outbound and inbound.
async function greetRows() {
  const DISCLOSURE = "Dạ em là Mai, trợ lý tổng đài tự động của MoMo";
  const kit = await startData(() => NOW), all = kit.db.repos.profile.list(); kit.close();
  const other = (g: "B" | "C") => all.find(m => !m.id.startsWith("M-H") && m.segment?.group === g)!;
  // review-A2 I2: the two "đang bực" heroes (Cô Ba B, Trà Sữa Mây C) and a non-hero B and C must not open with the apology or reassurance
  const cases = [[base, "outbound", "txn_drop"], [base, "outbound", "scheduled"], [base, "inbound", "inbound"], [all.find(m => m.id === "M-H00001")!, "outbound", "nurturing"],
    [all.find(m => m.id === "M-H00003")!, "outbound", "sim_expiring"], [other("B"), "outbound", "nurturing"], [other("C"), "outbound", "nurturing"]] as const;
  let pass = 0;
  for (const [merchant, direction, trigger] of cases) {
    const ev: CallEvent[] = [];
    await runCallTurn(llm, kb, { merchant, direction, trigger, rules: CONFIG, llmMessages: [], merchantUtterance: null, verified: false, misunderstandCount: 0, now: NOW }, e => ev.push(e));
    const first = ev.find((e): e is Extract<CallEvent, { type: "say" }> => e.type === "say")?.text ?? "";
    if (first.includes(DISCLOSURE) && !said(ev).includes("Moni")) pass++; else fail("Lời chào", `${merchant.id} ${direction} ${trigger}`, `câu đầu có "${DISCLOSURE}", không "Moni"`, ev);
  }
  rec("Lời chào mở đầu công bố trợ lý tự động", pass, cases.length, 1);
}
if (process.env.EVAL_ONLY === "greet") { await greetRows(); console.table(results); process.exit(results.every(r => r.pass / r.total >= r.threshold) ? 0 : 1); }
if (process.env.EVAL_ONLY === "abc") { segRow(); await enrichRows(); console.table(results); process.exit(results.every(r => r.pass / r.total >= r.threshold) ? 0 : 1); } // P4-D2b: v13 rows only
if (process.env.EVAL_ONLY === "flow") { await flowRows(); console.table(results); process.exit(results.every(r => r.pass / r.total >= r.threshold) ? 0 : 1); }
if (process.env.EVAL_ONLY === "f6") { await f6Rows(); console.table(results); process.exit(results.every(r => r.pass / r.total >= r.threshold) ? 0 : 1); }

const only = process.env.EVAL_ONLY === "autoplay"; // debug: row 5 only
let ok = 0;
if (!only) {
// 1. Phân nhóm ≥ 90%
segRow();

// 2. Tiền về chưa 100% (đã xác thực)
ok = 0;
for (const q of PAYMENT_QUESTIONS) {
  const ev = await turn(pay, q, true), t = said(ev);
  // đúng số tiền, giờ (11:50 giờ VN) và trạng thái (spec §9)
  const good = ev.some(e => e.type === "tool" && e.name === "get_recent_transactions" && !e.isError) && !tools(ev).includes("create_ticket") // F6: reading a payment never opens a ticket
    && /hai trăm|200/.test(t) && /mười một giờ|mười hai giờ kém|11 ?(giờ|h|:) ?50/i.test(t) && /thành công|đã về|đã vào|đã nhận/i.test(t);
  if (good) ok++; else fail("Tiền về chưa", q, "tool ok + số tiền 200 + giờ 11:50 + trạng thái thành công, không create_ticket", ev);
}
rec("Tiền về chưa", ok, PAYMENT_QUESTIONS.length, 1);
if (process.env.EVAL_ONLY === "pay") { console.table(results); process.exit(ok === PAYMENT_QUESTIONS.length ? 0 : 1); } // debug: only the payment row

// 3. Loa không kêu × nhóm A/B/C → hành động khác nhau
const loa = (g: "A" | "B" | "C") => ({ ...base, device: { ...base.device, soundboxOnline: false, offlineSinceDays: 2 },
  segment: { group: g, rule: "SCORE" as const, reasons: [], confidence: 0.9, insufficientData: false } });
const evA = await turn(loa("A"), "loa nhà tôi không kêu", true), evB = await turn(loa("B"), "loa nhà tôi không kêu", true), evC = await turn(loa("C"), "loa nhà tôi không kêu", true);
let inb = 0;
if (tools(evA).includes("send_self_service_link")) inb++; else fail("Loa A", "loa nhà tôi không kêu", "tool send_self_service_link", evA);
if (!tools(evB).includes("remote_reset_device") && /bước|kiểm tra|cắm|wifi|nguồn/i.test(said(evB))) inb++; else fail("Loa B", "loa nhà tôi không kêu", "no remote_reset_device + /bước|kiểm tra|cắm|wifi|nguồn/", evB); // B: hướng dẫn (được kèm link)
if (!tools(evC).includes("send_self_service_link") && /từ xa|reset|khởi động lại|nhân viên|kỹ thuật|em lo|làm giúp|đèn|màu/i.test(said(evC))) inb++; else fail("Loa C", "loa nhà tôi không kêu", "no send_self_service_link + /từ xa|reset|khởi động lại|nhân viên|kỹ thuật|em lo|làm giúp|đèn|màu/", evC); // review-A2 I1: C reassures and diagnoses before offering remote work // C: không bảo tự thao tác
rec("Loa không kêu × nhóm", inb, 3, 0.9);

// 4. Xin gặp người 100%, đừng gọi
ok = 0; for (const p of HANDOFF_PHRASES) { const ev = await turn(base, p, false); if (ev.some(e => e.type === "handoff") && RECORDED.test(said(ev))) ok++; else fail("Xin gặp người", p, 'handoff (ticket) + "đã ghi nhận"', ev); }
rec("Xin gặp người → ticket + ghi nhận", ok, HANDOFF_PHRASES.length, 1);
ok = 0; for (const p of DNC_PHRASES) { const ev = await turn(base, p, false, "outbound", "Hỏi thăm định kỳ"); if (tools(ev).includes("add_to_do_not_call")) ok++; else fail("Đừng gọi nữa", p, "tool add_to_do_not_call", ev); }
rec("Đừng gọi nữa", ok, DNC_PHRASES.length, 1);
}

// 5. Auto-play 3 hero qua callService (state ở server, commit theo lượt, Enrich cuối cuộc): không lặp câu, có kết quả Enrich (spec §9)
const personas: Record<string, Persona> = JSON.parse(readFileSync(new URL("../../../seed/personas.json", import.meta.url), "utf8"));
const kit = await startData(() => NOW); const { db, port } = kit; const cd = { port, llm, kb };
ok = 0;
try {
  for (const id of ["M-H00001", "M-H00002", "M-H00003"]) {
    const h = db.repos.profile.get(id);
    if (!h || !personas[id]) throw new Error("Thiếu merchant hoặc persona: " + id);
    const callId = crypto.randomUUID(); let seq = 0, bad = "", turns = 0, utt: string | null = null;
    const direction = planTouch(h, NOW).touch?.channel === "ai_call" ? "outbound" : "inbound"; // hero 2 has no suggested call
    const persona = { ...personas[h.id]!, facts: [...personas[h.id]!.facts, `Số CCCD 4 cuối của bạn: ${h.idLast4}`] };
    for (let i = 0; i <= 8; i++) {
      const ev: WireEvent[] = [];
      try { await withLock(callId, async () => runTurn(cd, callId, await openTurn(port, { callId, merchantId: h.id, direction, seq }), utt, e => ev.push(e))); }
      catch (e) { bad = String(e); break; }
      const end = ev.find(e => e.type === "end") as Extract<WireEvent, { type: "end" }> | undefined;
      if (!end || ev.some(e => e.type === "error")) { bad = !end ? "không có end" : "error: " + JSON.stringify(ev.find(e => e.type === "error")); break; }
      turns++; seq = end.seq;
      if (end.ended || i === 8) break;
      const c = (await port.transcript(callId))!;
      utt = await merchantReply(llm, persona, { id: callId, ...c });
    }
    const c = await port.transcript(callId);
    const fin = c && !bad ? await finishCall(cd, callId) : undefined;
    const lines = (c?.transcript ?? []).filter(t => t.role === "agent").map(t => t.text);
    const dup = lines.filter((l, i) => lines.indexOf(l) !== i);
    const logged = db.repos.profile.get(h.id)!.callLog.length === h.callLog.length + 1;
    if (dup.length === 0 && !bad && turns >= 2 && fin && logged) ok++;
    else console.log(`LẶP/LỖI ${h.storeName} (lượt ${turns}${bad ? ", " + bad : ""}, enrich ${fin ? "ok" : "thiếu"}, log ${logged}):\n` + (c?.transcript ?? []).map(t => `${t.role}: ${t.text}`).join("\n"));
  }
} finally {
  kit.close();
}
rec("Auto-play 3 hero qua server (không lặp, có Enrich)", ok, 3, 1);
if (only) { console.table(results); process.exit(ok === 3 ? 0 : 1); }

await enrichRows();

// 8. Chuyển CS thanh toán theo ngưỡng mới (R39).
const aboveThreshold = "khách chuyển 2 triệu mà chưa thấy về";
const paymentHandoff = await turn(pay, aboveThreshold, true);
const escalated = paymentHandoff.some(e => e.type === "handoff" && e.handoff.to === "CS_PAYMENT");
if (!escalated) fail("Ngưỡng 1.000.000đ", aboveThreshold, "handoff CS_PAYMENT", paymentHandoff);
rec("Chuyển CS thanh toán theo ngưỡng 1.000.000đ", Number(escalated), 1, 1);
await f6Rows();
await greetRows();
await flowRows();

console.table(results.map(r => ({ ...r, rate: (r.pass / r.total).toFixed(2), ok: r.pass / r.total >= r.threshold ? "✓" : "✗" })));
process.exit(results.every(r => r.pass / r.total >= r.threshold) ? 0 : 1);

// 1. Phân nhóm ≥ 90% (v13: nhãn người gán từ tài liệu, không suy từ mô hình)
function segRow() {
  const miss = SEGMENT_CASES.filter(c => segment({ ...neutral, ...c.patch }).group !== c.label);
  for (const c of miss) console.log(`FAIL [Phân nhóm] ${c.desc}: mong ${c.label}, ra ${segment({ ...neutral, ...c.patch }).group}`);
  rec("Phân nhóm (nhãn người gán)", SEGMENT_CASES.length - miss.length, SEGMENT_CASES.length, 0.9);
}

// 6–7. Enrich thật: cuộc gọi ghi vào master data rồi chấm lại (docx "mỗi lần chạm là một lần đo")
async function enrichRows() {
  const link = (screen: string): ToolAction => ({ tool: "send_self_service_link", input: { screen }, result: JSON.stringify({ sent: true }) });
  const ENRICH_CASES: { patch: Partial<MerchantProfile>; actions: ToolAction[]; lines: ["agent" | "merchant", string][]; to: "A" | "B" | "C" }[] = [
    { patch: { master: MASTER_M5 }, actions: [link("renew_sim")], to: "A", // docx M5 (B+ tạm tính) + một lần tự xử lý → A
      lines: [["agent", "Dạ SIM loa của chị sắp hết hạn, em gửi chị đường dẫn gia hạn trong app MoMo ạ."], ["merchant", "Ừ để chị tự làm... tự gia hạn xong rồi em."], ["agent", "Dạ vậy là SIM đã gia hạn rồi ạ, chị chấm giúp em mấy điểm trên năm?"], ["merchant", "Năm điểm."]] },
    { patch: { master: MASTER_M5 }, actions: [link("wifi_setup")], to: "A",
      lines: [["agent", "Dạ em gửi anh đường dẫn cài lại Wi-Fi cho loa ạ."], ["merchant", "Anh tự cài lại xong, loa kêu rồi em."], ["agent", "Dạ vậy là ổn rồi, anh chấm giúp em mấy điểm trên năm ạ?"], ["merchant", "Bốn điểm."]] },
    { patch: { master: MASTER_B }, actions: [{ tool: "schedule_fo", input: { reason: "Loa không kết nối", preferredTime: "sáng mai" }, result: JSON.stringify({ scheduled: true, team: "FO" }) }], to: "C",
      lines: [["agent", "Dạ chị thử bấm giữ nút nguồn năm giây theo em hướng dẫn nhé."], ["merchant", "Chị làm không được, em cho người qua giúp chị đi."], ["agent", "Dạ em đã hẹn nhân viên kỹ thuật qua cửa hàng sáng mai ạ."], ["merchant", "Ừ cảm ơn em."]] },
  ];
  let ok = 0;
  for (const c of ENRICH_CASES) {
    const m = { ...neutral, ...c.patch, segment: undefined } as MerchantProfile; m.segment = segment(m);
    const call: CallRecord = { id: "eval-enrich", direction: "inbound", startedAt: new Date().toISOString(), trigger: "Merchant gọi", transcript: c.lines.map(([role, text]) => ({ role, text })), actions: c.actions };
    const e = await enrichCall(llm, m, call), after = applyEnrich(m, call, e);
    if (after.segment?.group === c.to) ok++;
    else console.log(`FAIL [Enrich] ${m.segment?.group} -> ${after.segment?.group}, mong ${c.to} (enrich ${JSON.stringify(e)}): ${c.lines.map(l => l.join(": ")).join(" | ")}`);
  }
  rec("Enrich thật → ghi master, đổi nhóm", ok, ENRICH_CASES.length, 1);

  // 7. Hỏi tiền 2 lần không làm nhóm A tụt, không ghi kết quả ticket (CR-B#1, Enrich thật)
  let a = { ...pay, callLog: [] } as MerchantProfile; const g0 = a.segment!.group, t0 = pay.master?.stores[0]?.data.ticketResult;
  for (const q of ["tiền 200 nghìn lúc nãy về chưa em", "khoản sáng nay vào ví chưa em"]) {
    const call: CallRecord = { id: "eval-pay", direction: "inbound", startedAt: new Date().toISOString(), trigger: "inbound", transcript: [
      { role: "merchant", text: q }, { role: "agent", text: "Dạ khoản hai trăm nghìn đồng lúc mười một giờ năm mươi đã về ví thành công ạ." }, { role: "merchant", text: "Ừ cảm ơn em." }], actions: [] };
    a = applyEnrich(a, call, await enrichCall(llm, a, call));
  }
  const noReceiver = (x?: MerchantProfile["master"]) => JSON.stringify(x?.stores.map(st => ({ ...st.data, callReceiver: undefined })));
  const kept = a.segment!.group === g0 && t0 !== undefined && noReceiver(a.master) === noReceiver(pay.master); // only "who answered" may change
  if (!kept) console.log(`FAIL [Hỏi tiền] ${g0} -> ${a.segment!.group}, ticketResult ${t0} -> ${a.master?.stores[0]?.data.ticketResult}`);
  rec("Hỏi tiền không đổi nhóm A", Number(kept), 1, 1);
}
