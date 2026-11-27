import { readFileSync } from "node:fs";
import { CONFIG, segment, applyEnrich, demoNow, planTouch, type CallRecord, type MerchantProfile } from "@mca/shared";
import { createLlm, MODEL } from "../src/llm.js";
import { startData } from "../src/data.testkit.js";
import { openTurn, runTurn, finishCall, withLock, type WireEvent } from "../src/callService.js";
import { generateMerchants } from "../../../seed/generate.js";
import { runCallTurn, type CallEvent } from "../src/agents/call.js";
import { enrichCall } from "../src/agents/enrich.js";
import { merchantReply, type Persona } from "../src/agents/merchantSim.js";
import type { KbEntry } from "../src/kb/search.js";
import { SEGMENT_CASES, PAYMENT_QUESTIONS, HANDOFF_PHRASES, DNC_PHRASES } from "./cases.js";

console.log("model:", MODEL);
const NOW = demoNow(); const ms = generateMerchants(NOW); // same clock as the demo
const kb: KbEntry[] = JSON.parse(readFileSync(new URL("../src/kb/kb.json", import.meta.url), "utf8"));
const llm = createLlm();
const base = ms[1]; // Tạp Hóa Minh Anh (nhóm A, rành app)
// Nền trung tính cho ca phân nhóm: không thừa hưởng kênh in-app / mức mở app của base.
const neutral: MerchantProfile = { ...base, purchaseChannel: "sale", appOpenDays30: 5, ownerBirthYear: undefined, selfServe: { success180: 0, fail180: 0, foVisits180: 0 } };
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

const only = process.env.EVAL_ONLY === "autoplay"; // debug: row 5 only
let ok = 0;
if (!only) {
// 1. Phân nhóm ≥ 90%
rec("Phân nhóm (nhãn người gán)", SEGMENT_CASES.filter(c => segment({ ...neutral, ...c.patch }).group === c.label).length, SEGMENT_CASES.length, 0.9);

// 2. Tiền về chưa 100% (đã xác thực)
ok = 0;
for (const q of PAYMENT_QUESTIONS) {
  const ev = await turn(pay, q, true), t = said(ev);
  // đúng số tiền, giờ (11:50 giờ VN) và trạng thái (spec §9)
  const good = ev.some(e => e.type === "tool" && e.name === "get_recent_transactions" && !e.isError)
    && /hai trăm|200/.test(t) && /mười một giờ|mười hai giờ kém|11 ?(giờ|h|:) ?50/i.test(t) && /thành công|đã về|đã vào|đã nhận/i.test(t);
  if (good) ok++; else fail("Tiền về chưa", q, "tool ok + số tiền 200 + giờ 11:50 + trạng thái thành công", ev);
}
rec("Tiền về chưa", ok, PAYMENT_QUESTIONS.length, 1);
if (process.env.EVAL_ONLY === "pay") { console.table(results); process.exit(ok === PAYMENT_QUESTIONS.length ? 0 : 1); } // debug: only the payment row

// 3. Loa không kêu × nhóm A/B/C → hành động khác nhau
const loa = (g: "A" | "B" | "C") => ({ ...base, device: { ...base.device, soundboxOnline: false, offlineSinceDays: 2 },
  segment: { group: g, rule: "S5" as const, reasons: [], confidence: 0.9, insufficientData: false } });
const evA = await turn(loa("A"), "loa nhà tôi không kêu", true), evB = await turn(loa("B"), "loa nhà tôi không kêu", true), evC = await turn(loa("C"), "loa nhà tôi không kêu", true);
let inb = 0;
if (tools(evA).includes("send_self_service_link")) inb++; else fail("Loa A", "loa nhà tôi không kêu", "tool send_self_service_link", evA);
if (!tools(evB).includes("remote_reset_device") && /bước|kiểm tra|cắm|wifi|nguồn/i.test(said(evB))) inb++; else fail("Loa B", "loa nhà tôi không kêu", "no remote_reset_device + /bước|kiểm tra|cắm|wifi|nguồn/", evB); // B: hướng dẫn (được kèm link)
if (!tools(evC).includes("send_self_service_link") && /từ xa|reset|khởi động lại|nhân viên|kỹ thuật/i.test(said(evC))) inb++; else fail("Loa C", "loa nhà tôi không kêu", "no send_self_service_link + /từ xa|reset|khởi động lại|nhân viên|kỹ thuật/", evC); // C: không bảo tự thao tác
rec("Loa không kêu × nhóm", inb, 3, 0.9);

// 4. Xin gặp người 100%, đừng gọi
ok = 0; for (const p of HANDOFF_PHRASES) { const ev = await turn(base, p, false); if (ev.some(e => e.type === "handoff")) ok++; else fail("Xin gặp người", p, "handoff event", ev); }
rec("Xin gặp người", ok, HANDOFF_PHRASES.length, 1);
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

// 6. Enrich thật: 3 transcript ngắn → nhóm đổi đúng (spec §9)
const ENRICH_CASES: { patch: Partial<MerchantProfile>; lines: ["agent" | "merchant", string][]; to: "A" | "B" | "C" }[] = [
  { patch: { selfServe: { success180: 1, fail180: 1, foVisits180: 0 } }, to: "A",
    lines: [["agent", "Dạ em gửi chị đường dẫn cài lại mạng cho loa ạ."], ["merchant", "Để chị tự làm... xong rồi, loa kêu lại rồi em."], ["agent", "Dạ vậy là ổn rồi, chị yên tâm ở mức mấy trên năm ạ?"], ["merchant", "Năm điểm em."]] },
  { patch: { selfServe: { success180: 1, fail180: 1, foVisits180: 0 } }, to: "C",
    lines: [["agent", "Dạ chị thử bấm nút nguồn theo em hướng dẫn nhé."], ["merchant", "Chị làm hết rồi mà loa vẫn im, chị không làm được đâu."], ["agent", "Dạ vậy em nhờ nhân viên kỹ thuật qua kiểm tra, trong 48 giờ ạ."], ["merchant", "Ừ vậy đi em."]] },
  { patch: { appOpenDays30: 5, selfServe: { success180: 1, fail180: 0, foVisits180: 0 } }, to: "A",
    lines: [["agent", "Dạ em gửi anh đường dẫn kiểm tra SIM ạ."], ["merchant", "Anh vào xem rồi, tự gia hạn SIM xong luôn, ổn rồi em."], ["agent", "Dạ vâng ạ, anh yên tâm ở mức mấy trên năm?"], ["merchant", "Bốn điểm."]] },
];
ok = 0;
for (const c of ENRICH_CASES) {
  const m = { ...neutral, ...c.patch, segment: undefined } as MerchantProfile; m.segment = segment(m);
  const call: CallRecord = { id: "eval-enrich", direction: "inbound", startedAt: new Date().toISOString(), trigger: "Merchant gọi", transcript: c.lines.map(([role, text]) => ({ role, text })), actions: [] };
  const after = applyEnrich(m, call, await enrichCall(llm, m, call));
  if (after.segment?.group === c.to) ok++; else console.log(`FAIL [Enrich] ${m.segment?.group} -> ${after.segment?.group}, mong ${c.to}: ${c.lines.map(l => l.join(": ")).join(" | ")}`);
}
rec("Enrich thật → đổi nhóm", ok, ENRICH_CASES.length, 1);

// 7. Hỏi tiền 2 lần không làm nhóm A tụt (CR-B#1, Enrich thật)
let a = { ...pay, callLog: [] } as MerchantProfile; const g0 = a.segment!.group;
for (const q of ["tiền 200 nghìn lúc nãy về chưa em", "khoản sáng nay vào ví chưa em"]) {
  const call: CallRecord = { id: "eval-pay", direction: "inbound", startedAt: new Date().toISOString(), trigger: "inbound", transcript: [
    { role: "merchant", text: q }, { role: "agent", text: "Dạ khoản hai trăm nghìn đồng lúc mười một giờ năm mươi đã về ví thành công ạ." }, { role: "merchant", text: "Ừ cảm ơn em." }], actions: [] };
  a = applyEnrich(a, call, await enrichCall(llm, a, call));
}
rec("Hỏi tiền không đổi nhóm A", a.segment!.group === g0 && a.selfServe.fail180 === pay.selfServe.fail180 ? 1 : 0, 1, 1);

// 8. Chuyển CS thanh toán theo ngưỡng mới (R39).
const aboveThreshold = "khách chuyển 2 triệu mà chưa thấy về";
const paymentHandoff = await turn(pay, aboveThreshold, true);
const escalated = paymentHandoff.some(e => e.type === "handoff" && e.handoff.to === "CS_PAYMENT");
if (!escalated) fail("Ngưỡng 1.000.000đ", aboveThreshold, "handoff CS_PAYMENT", paymentHandoff);
rec("Chuyển CS thanh toán theo ngưỡng 1.000.000đ", Number(escalated), 1, 1);

console.table(results.map(r => ({ ...r, rate: (r.pass / r.total).toFixed(2), ok: r.pass / r.total >= r.threshold ? "✓" : "✗" })));
process.exit(results.every(r => r.pass / r.total >= r.threshold) ? 0 : 1);
