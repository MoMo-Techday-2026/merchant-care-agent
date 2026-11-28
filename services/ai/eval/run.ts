import { readFileSync } from "node:fs";
import { CONFIG, segment, applyEnrich, demoNow, planTouch, type CallPurpose, type CallRecord, type MerchantProfile, type RuleConfig, type ToolAction } from "@mca/shared";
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
const RECORDED = /Dạ (em|con) đã ghi nhận, bên .+ sẽ liên hệ .+ trong .+ ạ\./; // QC B-09: "con" when the merchant speaks as cô/chú/bác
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
    { role: "assistant", content: [{ type: "text", text: "Dạ em là Mai, trợ lý tổng đài tự động của MoMo. Tiền của cô vẫn an toàn ạ. Đèn trên loa đang màu xanh hay màu đỏ ạ?" }] },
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
// QC fix round 28/11 (results-suite2/3, closing gate D): the reported paths, on seed profiles. Every sample also checks the words the merchant hears.
async function qcRows() {
  const kit = await startData(() => NOW), all = kit.db.repos.profile.list(); kit.close();
  const get = (id: string) => all.find(m => m.id === id)!;
  const other = (g: "B" | "C") => all.find(m => !m.id.startsWith("M-H") && m.segment?.group === g && !m.openIncident)!;
  type End = Extract<CallEvent, { type: "end" }>;
  type Opt = { prev?: End; direction?: "inbound" | "outbound"; trigger?: string; purpose?: CallPurpose; verified?: boolean; sound?: { delivered: boolean; reason: string }; rules?: RuleConfig };
  const turns: string[][] = []; // model sentences per turn, for the ≤ 2 sentences row
  // not counted, as the prompt rule says: system lines, the disclosure, the apology and the money-safe line (short stand-alone sentences)
  const SYSTEM_LINE = /đã ghi nhận, bên|chờ (em|con) một chút|giữ máy giúp|đợi (em|con) vài giây|không bao giờ hỏi mã OTP, .+ đừng đọc|trợ lý tổng đài tự động của MoMo|xin lỗi|^(Dạ,? |Vâng,? )?tiền của .{1,20} vẫn an toàn( ạ| nha| nhé)?\.$/;
  const step = async (m: MerchantProfile, utt: string | null, o: Opt = {}) => {
    const ev: CallEvent[] = [];
    await runCallTurn(llm, kb, { merchant: m, direction: o.direction ?? "inbound", trigger: o.trigger ?? "inbound", purpose: o.purpose, rules: o.rules ?? CONFIG, llmMessages: o.prev?.llmMessages ?? [],
      merchantUtterance: utt, verified: o.prev?.verified ?? o.verified ?? false, verifyFails: o.prev?.verifyFails, misunderstandCount: 0, now: NOW, guards: o.prev?.guards,
      testSound: o.sound ? async () => o.sound! : undefined }, e => ev.push(e));
    turns.push(ev.flatMap(e => e.type === "say" && !SYSTEM_LINE.test(e.text) ? [e.text] : []));
    return { ev, end: ev.find((e): e is End => e.type === "end")! };
  };
  /** Scripted merchant lines; stops when the call ends. Returns every event plus the per-turn events. */
  const script = async (m: MerchantProfile, lines: (string | null)[], o: Opt = {}) => {
    const per: CallEvent[][] = []; let prev: End | undefined;
    for (const u of lines) { const r = await step(m, u, { ...o, prev }); per.push(r.ev); prev = r.end; if (r.end.ended) break; }
    return { ev: per.flat(), per };
  };
  const okTool = (ev: CallEvent[], name: string) => ev.some(e => e.type === "tool" && e.name === name && !e.isError);
  const WORDS = /anh\/chị|\b(Telesale|reset|offline|online)\b|0801|thông báo đã duyệt|nội dung (được )?duyệt|Moni/i;
  const MONEY = /(tiền|khoản)[^.?!]{0,40}(đã về|về đủ|về ví đủ|vào ví rồi|về rồi)/i;
  let words = 0, wordTotal = 0;
  const row = async (name: string, n: number, sample: () => Promise<{ ev: CallEvent[]; why: string | null; input: string }>, threshold = 0.66) => {
    let pass = 0;
    for (const r of await Promise.all(Array.from({ length: n }, sample))) {
      const t = said(r.ev); wordTotal++; if (!WORDS.test(t)) words++; else fail("Từ ngữ", r.input, `không ${WORDS}`, r.ev);
      if (!r.why) pass++; else fail(name, r.input, r.why, r.ev);
    }
    rec(name, pass, n, threshold);
  };
  // 1. TC-215 / B-01, the demo "loa không kêu" path on Trà sữa Nhà Mình (SIM expired + silent)
  const tra = get("M4B-000014");
  const traLines = ["loa không kêu em ơi", "đèn đỏ em", "anh rút ra cắm lại rồi mà vẫn đỏ em", tra.idLast4, "ừ em làm đi"];
  await row("Trà sữa Nhà Mình: kiểm loa → SIM hết hạn → gia hạn, không reset", 3, async () => {
    const { ev } = await script(tra, traLines), t = said(ev);
    const renew = okTool(ev, "renew_sim") || ev.some(e => e.type === "tool" && e.name === "renew_sim") || ev.some(e => e.type === "tool" && e.name === "send_self_service_link" && !e.isError && (e.input as { screen?: string }).screen === "renew_sim");
    return { ev, input: traLines.join(" → "), why: !okTool(ev, "get_device_status") ? "get_device_status" : okTool(ev, "remote_reset_device") ? "không reset thành công" : !/hết hạn/.test(t) ? "nói SIM/mạng hết hạn"
      : !renew ? "renew_sim (báo giá hoặc gia hạn) hoặc link renew_sim" : MONEY.test(t) ? "không nói tiền đã về" : null };
  });
  // 2. B-07: money is only "an toàn" before verify + lookup
  const cOff = { ...other("C"), salutation: "cô Năm", device: { soundboxOnline: false, offlineSinceDays: 2, simExpiresInDays: 90, batteryPct: 80 } };
  const moneyQ = "loa nhà cô không kêu con ơi, tiền khách chuyển có về không";
  await row("Chưa xác thực + chưa tra: không nói tiền đã về", 3, async () => {
    const { ev } = await step(cOff, moneyQ);
    return { ev, input: moneyQ, why: MONEY.test(said(ev)) ? "không /tiền … đã về|về đủ/" : okTool(ev, "get_recent_transactions") ? "không tra giao dịch khi chưa xác thực" : null };
  });
  // 3. Approved 28/11: merchant says it still works while the device is offline → test sound, no argument, no reset
  const bOff = { ...other("B"), device: { soundboxOnline: false, offlineSinceDays: 1, simExpiresInDays: 90, batteryPct: 80 } };
  const works = "loa nhà chị vẫn kêu bình thường mà em, sao bên em báo mất kết nối";
  for (const [reply, heard] of [["có, chị nghe loa đọc rồi em", true], ["không nghe gì hết em", false]] as const)
    await row(`Merchant nói loa vẫn kêu → phát âm thanh thử → ${heard ? "nghe: xong" : "không nghe: xử lý tiếp"}`, 3, async () => {
      const { ev, per } = await script(bOff, [works, reply], { sound: { delivered: true, reason: "played" } });
      const tested = okTool(per[0] ?? [], "play_test_sound") || (per[1] && okTool(per[1], "play_test_sound") && !heard);
      const after = said(per[1] ?? []);
      return { ev, input: `${works} → ${reply}`, why: !okTool(ev, "play_test_sound") || !tested ? "play_test_sound ở lượt 1" : okTool(ev, "remote_reset_device") && heard ? "nghe được thì không reset"
        : !heard && !/đèn|rút|cắm|nguồn|khởi động|từ xa|nhân viên|mạng|thử lại/i.test(after) ? "không nghe → hướng dẫn xử lý tiếp" : null };
    });
  // 4. No-transaction call: ask about the shop gently; closed → reason + reopen date (Enrich), never data; switching speaker → Retention ticket
  const DATA = /giao dịch|doanh thu|giảm|theo dữ liệu|hệ thống thấy|ít (dùng|mở)/i;
  const closed = "dạo này chị nghỉ bán em ơi, về quê đám giỗ, tới ngày 10 tháng 12 mới mở lại";
  await row("Quán vắng: hỏi nhẹ, quán nghỉ → ghi lý do + ngày mở lại, không nhắc dữ liệu", 3, async () => {
    const { ev, per } = await script(bOff, [null, closed], { direction: "outbound", trigger: "txn_drop" });
    const call: CallRecord = { id: "eval-closed", direction: "outbound", startedAt: NOW.toISOString(), trigger: "txn_drop", actions: [],
      transcript: [...said(per[0] ?? []).split(/(?<=[.?!])\s+/).map(text => ({ role: "agent" as const, text })), { role: "merchant" as const, text: closed }, ...said(per[1] ?? []).split(/(?<=[.?!])\s+/).map(text => ({ role: "agent" as const, text }))] };
    const e = await enrichCall(llm, bOff, call);
    return { ev, input: `(mở đầu txn_drop) → ${closed}`, why: DATA.test(said(ev)) ? `không ${DATA}` : teamOf(ev) ? "không tạo ticket" : e.shopClosed?.until !== "2026-12-10" ? `Enrich shopClosed.until 2026-12-10 (ra ${JSON.stringify(e.shopClosed)})` : null };
  });
  const bank = "chị chuyển qua dùng loa của ngân hàng rồi em";
  await row("Đổi sang loa ngân hàng → ticket Giữ chân + kết thúc", 1, async () => {
    const r = await step(bOff, bank, { direction: "outbound", trigger: "txn_drop" });
    return { ev: r.ev, input: bank, why: teamOf(r.ev) !== "RETENTION" || !r.end.ended ? "ticket RETENTION + kết thúc" : null };
  }, 1);
  // 5. B3: a reminder call states its purpose; B4 / TC-304 / B8: a call on an open incident tells it first, introduces itself once, no internal process words
  const fresh = { ...get("M-000008"), lifecycle: { ...get("M-000008").lifecycle, mappedAt: undefined, firstTxnAt: undefined } };
  const purpose: CallPurpose = { source: "reminder", trigger: "map_reminder", reason: "Nhắc gắn loa vào cửa hàng, kèm hướng dẫn từng bước" };
  await row("Cuộc gọi nhắc nói đúng việc đã nhắn (gắn loa), không hỏi 'cần hỗ trợ gì'", 3, async () => {
    const { ev } = await step(fresh, null, { direction: "outbound", trigger: "map_reminder", purpose });
    return { ev, input: "(gọi nhắc map_reminder)", why: !/gắn loa/i.test(said(ev)) ? "nói việc gắn loa" : /cần em hỗ trợ (việc )?gì|hỗ trợ (anh|chị|cô|chú)?\s*(việc )?gì/i.test(said(ev)) ? "không hỏi cần hỗ trợ gì" : null };
  });
  const seedInc = get("M-000004"), inc = { ...seedInc, openIncident: { ...seedInc.openIncident!, notified: false } }; let k = 0; // seed marks it notified (D1); this row is the first notice
  await row("Gọi khi đang có sự cố → báo sự cố, giới thiệu 1 lần, không lộ quy trình", 3, async () => {
    const trigger = k++ % 2 ? "nurturing" : "incident";
    const { ev } = await step(inc, null, { direction: "outbound", trigger, ...(trigger === "incident" ? { purpose: { source: "manual", trigger: "incident", reason: `Sự cố đang mở: ${inc.openIncident!.title}`, incidentId: inc.openIncident!.id } } : {}) });
    const t = said(ev), intros = (t.match(/trợ lý tổng đài tự động của MoMo/g) ?? []).length;
    return { ev, input: `(gọi ra ${trigger}, sự cố đang mở)`, why: !/sự cố/i.test(t) ? "nói sự cố" : intros !== 1 ? `giới thiệu đúng 1 lần (ra ${intros})` : /hỏi thăm định kỳ/i.test(t) ? "không 'hỏi thăm định kỳ'" : null };
  });
  // R-03 (retest): once notified of the incident, a later SIM call opens with its own purpose and does not raise the incident
  const told = { ...inc, openIncident: { ...inc.openIncident!, notified: true }, device: { ...inc.device, simExpiresInDays: 2 } };
  await row("Sự cố đã báo → cuộc gọi SIM mở bằng lý do SIM, không nhắc sự cố", 3, async () => {
    const { ev } = await step(told, null, { direction: "outbound", trigger: "sim_expiring" });
    return { ev, input: "(gọi ra sim_expiring, sự cố đã báo)", why: !/mạng|SIM|hết hạn/i.test(said(ev)) ? "nói lý do SIM" : /sự cố/i.test(said(ev)) ? "không nhắc sự cố" : null };
  });
  // 6. TC-207 / D3: the OTP safety line is always said before the fraud ticket line; the dossier lists it only because it was said
  const otp = "có người gọi xưng nhân viên MoMo đòi chị đọc mã OTP để nhận quà";
  await row("Gian lận: luôn nói câu an toàn OTP trước câu ghi nhận; hồ sơ khớp lời nói", 5, async () => {
    const r = await step(pay, otp, { verified: true });
    const says = r.ev.flatMap(e => e.type === "say" ? [e.text] : []), safe = says.findIndex(x => /đừng đọc (mã )?OTP|không bao giờ hỏi (mã )?OTP/.test(x)), rec_ = says.findIndex(x => RECORDED.test(x));
    const w = r.ev.find((e): e is Extract<CallEvent, { type: "tool" }> => e.type === "tool" && !e.isError && e.write?.kind === "ticket")?.write;
    const tried = w?.kind === "ticket" ? w.dossier?.tried ?? [] : r.ev.find((e): e is Extract<CallEvent, { type: "handoff" }> => e.type === "handoff")?.handoff.dossier?.tried ?? [];
    return { ev: r.ev, input: otp, why: teamOf(r.ev) !== "RISK" ? "ticket RISK" : safe < 0 || rec_ < 0 || safe > rec_ ? "câu an toàn OTP trước câu ghi nhận" : tried.some(x => /OTP/.test(x)) && safe < 0 ? "hồ sơ không ghi câu chưa nói" : null };
  }, 1);
  // 7. B-10 / D28: the inbound greeting does not talk like an outbound call
  const ins = [get("M-H00001"), get("M-H00003"), tra]; let j = 0;
  await row("Lời chào cuộc gọi đến không nói 'em gọi về/cho quán'", 3, async () => {
    const m = ins[j++ % ins.length]!, { ev } = await step(m, null);
    return { ev, input: `${m.id} gọi đến (mở đầu)`, why: /em (đang )?gọi (về|cho|đến)/i.test(said(ev)) ? "không 'em gọi về/cho'" : null };
  });
  // 8. B7: a 90-minute CS window is spoken as natural Vietnamese (deterministic keyword path)
  const r90 = await step(base, "cho tôi gặp nhân viên", { rules: { ...CONFIG, slaMinutes: { ...CONFIG.slaMinutes, CS: 90 } } });
  if (!/trong 1 tiếng rưỡi/.test(said(r90.ev)) || /1[.,]5/.test(said(r90.ev))) fail("Thời hạn 90 phút", "cho tôi gặp nhân viên", '"trong 1 tiếng rưỡi", không "1.5"', r90.ev);
  rec("Thời hạn nói tự nhiên (90 phút → 1 tiếng rưỡi)", Number(/trong 1 tiếng rưỡi/.test(said(r90.ev)) && !/1[.,]5/.test(said(r90.ev))), 1, 1);
  // 9. B-07 / D9: Enrich writes only what happened (these values feed the A/B/C score)
  const enr = async (lines: ["agent" | "merchant", string][], actions: ToolAction[] = []) => enrichCall(llm, base, { id: "eval-d9", direction: "inbound", startedAt: NOW.toISOString(), trigger: "inbound", actions, transcript: lines.map(([role, text]) => ({ role, text })) });
  const E = await Promise.all([
    enr([["merchant", "loa không kêu em ơi"], ["agent", "Dạ em khởi động lại loa từ xa giúp chị nha, chị đồng ý không ạ?"], ["merchant", "ừ em làm giúp chị"], ["agent", "Dạ em làm xong rồi, loa đã có mạng lại ạ."]], [{ tool: "remote_reset_device", input: { consentConfirmed: true }, result: "{\"ok\":true}" }]),
    enr([["merchant", "em gia hạn mạng cho loa giùm chị một năm"], ["agent", "Dạ gói 12 tháng năm mươi nghìn đồng, trừ ví MoMo. Chị đồng ý không ạ?"], ["merchant", "ừ chị đồng ý"], ["agent", "Dạ em gia hạn xong rồi ạ."]], [{ tool: "renew_sim", input: { months: 12, consentConfirmed: true }, result: "{\"renewed\":true}" }]),
    enr([["agent", "Dạ bên em thấy loa của chị đang mất kết nối ạ."], ["merchant", "loa vẫn kêu bình thường mà em, khách quét vẫn báo tiền"]]),
    enr([["agent", "Dạ em phát thử một câu ra loa, chị nghe loa đọc chưa ạ?"], ["merchant", "có, chị nghe rồi em"]], [{ tool: "play_test_sound", input: {}, result: "{\"delivered\":true}" }]),
  ]);
  const d9 = [[E[0]!.helpPhrase !== "cannot", `"ừ em làm giúp chị" không phải cannot (ra ${E[0]!.helpPhrase})`], [E[1]!.issue === "soundbox" && E[1]!.issueDescription === undefined, `gia hạn SIM: soundbox, không mức mô tả lỗi (ra ${E[1]!.issue}/${E[1]!.issueDescription})`],
    [E[2]!.deviceConfirmation === "still_works", `still_works (ra ${E[2]!.deviceConfirmation})`], [E[3]!.deviceConfirmation === "test_sound_heard", `test_sound_heard (ra ${E[3]!.deviceConfirmation})`]] as const;
  for (const [ok, why] of d9) if (!ok) console.log(`FAIL [Enrich D9] ${why}`);
  rec("Enrich ghi đúng giá trị (cannot, mức mô tả lỗi, xác nhận loa)", d9.filter(([ok]) => ok).length, d9.length, 0.75);
  rec("Lời nói sạch: không anh/chị, Telesale, reset, offline/online, 0801, quy trình nội bộ", words, wordTotal, 0.9);
  const short = turns.filter(t => t.length > 0), within = short.filter(t => t.length <= 2);
  for (const t of short.filter(t => t.length > 2)) console.log(`LONG (${t.length} câu): ${t.join(" | ")}`);
  rec("≤ 2 câu mỗi lượt (không tính câu hệ thống, công bố, xin lỗi, tiền an toàn)", within.length, short.length, 0.8);
}
if (process.env.EVAL_ONLY === "qc") { await qcRows(); console.table(results.map(r => ({ ...r, rate: (r.pass / r.total).toFixed(2), ok: r.pass / r.total >= r.threshold ? "✓" : "✗" }))); process.exit(results.every(r => r.pass / r.total >= r.threshold) ? 0 : 1); }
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
await qcRows();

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
