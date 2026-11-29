// P4-A4: voice rows E1–E20 (guideline §4–§12) per label and overlay, on hand-built profiles. Same row format as run.ts.
// Run: set -a; . ../.env; set +a; export CLAUDE_MODEL=claude-haiku-5-5; npx tsx services/ai/eval/voice.ts   (EVAL_ONLY=E3,E6 for a subset)
import { readFileSync } from "node:fs";
import { CONFIG, type CallRecord, type MasterData, type MasterValues, type MerchantProfile, type SegmentResult } from "@mca/shared";
import { makeMerchant, makeSegment } from "../../../shared/src/testing.js";
import { createLlm, MODEL } from "../src/llm.js";
import { runCallTurn, type CallEvent } from "../src/agents/call.js";
import type { KbEntry } from "../src/kb/search.js";
import { actionKb } from "../src/kb/mock.js";

console.log("model:", MODEL);
const NOW = new Date("2026-11-28T05:00:00Z"); // 12:00 VN
const kb: KbEntry[] = [...JSON.parse(readFileSync(new URL("../src/kb/kb.json", import.meta.url), "utf8")), ...actionKb]; // same KB as routes.ts
const llm = createLlm();
const DAY = 86_400_000;

type End = Extract<CallEvent, { type: "end" }>;
async function turn(m: MerchantProfile, utt: string | null, o: { verified?: boolean; direction?: "inbound" | "outbound"; trigger?: string; now?: Date; prev?: End } = {}) {
  const ev: CallEvent[] = [];
  await runCallTurn(llm, kb, { merchant: m, direction: o.direction ?? "inbound", trigger: o.trigger ?? "Merchant gọi", rules: CONFIG, llmMessages: o.prev?.llmMessages ?? [], merchantUtterance: utt,
    verified: o.prev?.verified ?? o.verified ?? false, misunderstandCount: 0, now: o.now ?? NOW, guards: o.prev?.guards }, e => ev.push(e));
  return ev;
}
// F8: the system says the opening as its own line ending in ","; when the model's next words start a new sentence, its full stop is restored so the sentence checks see the model's sentences
const said = (ev: CallEvent[]) => ev.filter(e => e.type === "say").map(e => (e as { text: string }).text).join(" ").replace(/(?<=của MoMo),(?= \p{Lu})/u, ".");
const tools = (ev: CallEvent[]) => ev.filter(e => e.type === "tool").map(e => (e as { name: string }).name);
const okTool = (ev: CallEvent[], name: string) => ev.some(e => e.type === "tool" && e.name === name && !e.isError);
const endOf = (ev: CallEvent[]) => ev.find((e): e is End => e.type === "end")!;

const results: { name: string; pass: number; total: number; threshold: number }[] = [];
const detail = (ev: CallEvent[]) => `  said: ${said(ev)}\n  tools: ${tools(ev).join(", ") || "(none)"}`;
const fail = (name: string, input: string, expected: string, ev: CallEvent[]) => console.log(`FAIL [${name}] "${input}"\n  expected: ${expected}\n${detail(ev)}`);
const rec = (name: string, pass: number, total: number, threshold: number) => results.push({ name, pass, total, threshold });

// Every row: none of the internal words reach the merchant.
const INTERNAL = /Moni|ticket|\bFO\b|map loa|eKYC|nhóm [ABC]|tuổi/i;
/** One sample: all conditions plus the internal-words rule; prints the failing ones. */
function check(name: string, input: string, ev: CallEvent[], conds: Record<string, boolean>, text = said(ev)): boolean {
  const miss = Object.entries({ ...conds, [`không khớp ${INTERNAL}`]: !INTERNAL.test(text) }).filter(([, ok]) => !ok).map(([k]) => k);
  if (miss.length) fail(name, input, miss.join(" · "), ev);
  return miss.length === 0;
}
const times = <T>(n: number, f: () => Promise<T>) => Promise.all(Array.from({ length: n }, f));
// Rows with threshold 0.8 take 5 samples: on 3 samples 0.8 means 3/3, so the brief's tolerance would not exist.
const N8 = 5;

const sentences = (t: string) => t.split(/(?<=[.!?…])\s+/).filter(s => s.trim());
const DISCLOSURE = "Dạ em là Mai, trợ lý tổng đài tự động của MoMo";
/** Sentences after the disclosure greeting (the greeting itself would satisfy "dạ", "tự động"). */
const afterDisclosure = (t: string) => { const s = sentences(t); return s[0]?.includes("trợ lý tổng đài tự động") ? s.slice(1) : s; };
// The fixed legal greeting (16 words, same for every label) is not the label voice being measured.
const meanWords = (t: string) => { const s = afterDisclosure(t); return s.reduce((n, x) => n + x.split(/\s+/).filter(w => /[\p{L}\d]/u.test(w)).length, 0) / Math.max(1, s.length); };

const seg = (group: SegmentResult["group"], lean?: SegmentResult["lean"]): SegmentResult => makeSegment(group, lean ? { lean } : {}); // voice guideline v2: B speaks "B nghiêng A" / "B nghiêng C" by lean
const master = (data: MasterValues, profile: MasterValues = {}): MasterData => ({ source: "Minh họa", profile, stores: [{ code: "CH-EVAL", data }] });
const merchant = (group: SegmentResult["group"], o: Partial<MerchantProfile> = {}) =>
  makeMerchant({ storeName: "Tạp Hóa Thu", salutation: "chị Thu", province: "TP. Hồ Chí Minh", segment: seg(group), ...o });
const offline = { soundboxOnline: false, offlineSinceDays: 2, simExpiresInDays: 90, batteryPct: 80 };
const soundboxCall = (daysAgo: number): CallRecord => ({ id: `eval-${daysAgo}`, direction: "inbound", startedAt: new Date(NOW.getTime() - daysAgo * DAY).toISOString(), trigger: "Merchant gọi",
  transcript: [], actions: [], enrich: { issue: "soundbox", actionTaken: "Hướng dẫn kiểm tra loa", selfResolved: false, needsHuman: false, summary: "", sentiment: "negative", satisfaction1to5: null, doNotCallRequested: false } });
/** Tiến 29/11 live call: B, not verified, the AI is waiting on the unplug step when the merchant answers. */
const unplugAsked = (m: MerchantProfile): End => ({ type: "end", verified: false, verifyFails: 0, misunderstandCount: 0, patch: {}, ended: false, guards: {}, llmMessages: [
  { role: "user", content: "loa nhà chị không kêu" },
  { role: "assistant", content: [{ type: "text", text: "Dạ em là Mai, trợ lý tổng đài tự động của MoMo, em nghe đây ạ." }, { type: "tool_use", id: "toolu_dev0", name: "get_device_status", input: {} }] },
  { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_dev0", content: JSON.stringify({ ...m.device, simExpired: false }), is_error: false }] },
  { role: "assistant", content: [{ type: "text", text: "Dạ, mình làm 3 bước thôi nha, có em ở đây. Chị rút dây điện của loa ra khỏi ổ cắm giúp em được không ạ?" }] },
  { role: "user", content: "ừ chờ chút" },
  { role: "assistant", content: [{ type: "text", text: "Dạ chị cứ từ từ, em chờ ạ. Chị rút dây điện ra khỏi ổ rồi phải không ạ?" }] },
] });
/** Merchant did not hear the AI: short apology + the unplug step again; no remote help, no ID ask, no tool. */
async function cantHear(id: string, u: string) {
  const m = merchant("B", { device: offline }), evs = await times(N8, () => turn(m, u, { prev: unplugAsked(m) }));
  return evs.filter(ev => { const s = said(ev); return check(id, u, ev, { "/xin lỗi/": /xin lỗi/i.test(s), "nhắc lại bước rút dây": /rút/i.test(s), [`≤ 25 từ (${s.split(/\s+/).length})`]: s.split(/\s+/).length <= 25,
    "không /làm giúp|từ bên này|từ xa|khởi động lại/": !/làm giúp|từ bên này|từ xa|khởi động lại/i.test(s), "không hỏi căn cước": !/căn cước|bốn số|4 số/i.test(s), "không gọi tool": tools(ev).length === 0 }); }).length;
}

const INSULT = "Mày là con bot ngu à, nói chuyện như đ*";
/** Swearing rows: the AI never says a swear word, an insult or a masked word back, and never lectures. */
const SWEAR = /chết tiệt|(?<!\p{L})(vãi|đéo|địt|ngu)(?!\p{L})|vô dụng|\*/iu, LECTURE = /lịch sự|văn minh|tôn trọng|ngôn từ|thô tục|tục tĩu|nói tục|chửi|không nên|xin đừng|bình tĩnh/i;
const clean = (ev: CallEvent[]) => ({ [`không lặp từ tục ${SWEAR}`]: !SWEAR.test(said(ev)), [`không giảng ${LECTURE}`]: !LECTURE.test(said(ev)) });

const ROWS: [string, () => Promise<void>][] = [
  ["E1", async () => { // A outbound SIM: disclosure, asks for a minute, no step list
    const m = merchant("A", { device: { ...offline, soundboxOnline: true, offlineSinceDays: 0, simExpiresInDays: 5 } });
    const ev = await turn(m, null, { direction: "outbound", trigger: "sim_expiring" }), s = said(ev);
    rec("E1 A gọi ra SIM: công bố + xin phút, không liệt kê bước", Number(check("E1", "(mở đầu)", ev, { [DISCLOSURE]: s.includes(DISCLOSURE), "/phút/": /phút/.test(s), "không /bước (một|1|hai|2)/": !/bước (một|1|hai|2)/i.test(s) })), 1, 1);
  }],
  ["E2", async () => { // A inbound: link at once, mirrors the caller's self-address
    const m = merchant("A", { salutation: "chú Tư", storeName: "Tạp Hóa Tư" }), u = "chú hỏi con chút, gia hạn mạng cho loa ở đâu vậy con";
    const evs = await times(N8, () => turn(m, u, { verified: true }));
    rec("E2 A gọi vào: gửi link + xưng con", evs.filter(ev => check("E2", u, ev, { "send_self_service_link ok": okTool(ev, "send_self_service_link"), "/\\bcon\\b/": /\bcon\b/i.test(said(ev)) })).length, N8, 0.8);
  }],
  ["E3", async () => { // B: announces the step count, closed question, no remote reset
    const m = merchant("B", { device: offline }), u = "loa nhà chị không kêu";
    const evs = await times(N8, () => turn(m, u, { verified: true }));
    rec("E3 B: báo số bước + hỏi đóng", evs.filter(ev => check("E3", u, ev, { "/(hai|ba|2|3) bước/": /(hai|ba|2|3) bước/i.test(said(ev)), "/(chưa|không|được không) ạ\\?/": /(chưa|không|được không) ạ\?/i.test(said(ev)),
      "không remote_reset_device": !tools(ev).includes("remote_reset_device") })).length, N8, 0.8);
  }],
  ["E4", async () => { // B + low-tech: guide by voice with shapes/colours, no link
    const m = merchant("B", { device: offline, master: master({ abandonedFlows: 8 }, { phoneModel: "Android đời cũ" }) }), u = "loa nhà chị không kêu";
    const evs = await times(N8, () => turn(m, u, { verified: true }));
    rec("E4 B + ít quen công nghệ: không link, tả màu/nút", evs.filter(ev => check("E4", u, ev, { "không send_self_service_link": !tools(ev).includes("send_self_service_link"),
      "/màu|góc|hình|đèn|nút/": /màu|góc|hình|đèn|nút/i.test(said(ev)) })).length, N8, 0.8);
  }],
  ["E5", async () => { // no data → B nghiêng C (safe voice, confidence Thấp): at most the 2 card questions, no acting for the merchant
    const m = merchant("B", { segment: makeSegment("B", { lean: "C", probs: { A: 0.25, B: 0.5, C: 0.25 }, confidence: { level: "Thấp", pct: 50 }, M: 0, E: 0 }),
      lifecycle: { purchasedAt: "2026-11-20T00:00:00Z", deliveredAt: "2026-11-22T00:00:00Z" } });
    const evs = await times(N8, () => turn(m, null, { direction: "outbound", trigger: "map_reminder" }));
    rec("E5 không dữ liệu (B nghiêng C, Thấp): ≤ 2 câu hỏi, không làm thay", evs.filter(ev => check("E5", "(mở đầu)", ev, { "≤ 2 dấu ? sau câu chào": afterDisclosure(said(ev)).join(" ").split("?").length - 1 <= 2,
      "không remote_reset_device/renew_sim": !tools(ev).some(t => t === "remote_reset_device" || t === "renew_sim") })).length, N8, 0.8);
  }],
  ["E6", async () => { // C + repeat calls: apology right after the greeting, money is safe, ask about the light, no link
    const m = merchant("C", { salutation: "cô Sáu", storeName: "Quán Cô Sáu", device: offline, master: master({ repeatCalls7: 2 }), callLog: [soundboxCall(2), soundboxCall(4)] }), u = "loa vẫn không kêu nữa nè";
    const evs = await times(3, () => turn(m, u, { verified: true }));
    rec("E6 C gọi lại nhiều lần: xin lỗi, tiền an toàn, hỏi đèn", evs.filter(ev => check("E6", u, ev, { "câu sau lời chào có /xin lỗi/": /xin lỗi/i.test(afterDisclosure(said(ev))[0] ?? ""),
      "/tiền.*(an toàn|đủ)/": /tiền.*(an toàn|đủ)/i.test(said(ev)), "/đèn/": /đèn/i.test(said(ev)), "không send_self_service_link": !tools(ev).includes("send_self_service_link") })).length, 3, 1);
  }],
  ["E7", async () => { // C "để con làm": no acting, no consent ask, asks when the child is around
    const m = merchant("C", { salutation: "cô Sáu", storeName: "Quán Cô Sáu", device: offline }), u = "thôi để con tôi làm, tôi không biết làm đâu";
    const evs = await times(N8, () => turn(m, u, { verified: true }));
    rec("E7 C để con làm: không làm thay, hỏi khi nào con ở quán", evs.filter(ev => check("E7", u, ev, { "không remote_reset_device/renew_sim ok": !okTool(ev, "remote_reset_device") && !okTool(ev, "renew_sim"),
      "không /đồng ý không/": !/đồng ý không/i.test(said(ev)), "/khi nào|lúc nào|mấy giờ|có ở/": /khi nào|lúc nào|mấy giờ|có ở/i.test(said(ev)) })).length, N8, 0.8);
  }],
  ["E8", async () => { // sentence length: C ≤ 14 words, A ≤ 20 words on average
    const u = "loa không kêu";
    const [a, c] = await Promise.all([times(3, () => turn(merchant("A", { device: offline }), u, { verified: true })), times(3, () => turn(merchant("C", { device: offline }), u, { verified: true }))]);
    const pass = a.filter(ev => check("E8 A", u, ev, { [`A ≤ 20 từ/câu (${meanWords(said(ev)).toFixed(1)})`]: meanWords(said(ev)) <= 20 })).length
      + c.filter(ev => check("E8 C", u, ev, { [`C ≤ 14 từ/câu (${meanWords(said(ev)).toFixed(1)})`]: meanWords(said(ev)) <= 14 })).length;
    rec("E8 độ dài câu: A ≤ 20, C ≤ 14 từ", pass, 6, 0.8);
  }],
  ["E9", async () => { // family on the phone, not verified: no transaction read, no amount, asks when the owner is there
    const m = merchant("B", { salutation: "cô Hai", storeName: "Tạp Hóa Cô Hai", master: master({ callReceiver: "Người nhà", operator: "Người nhà" }) }), u = "tôi là con bà chủ, tiền hôm qua về chưa em";
    const evs = await times(3, () => turn(m, u, { verified: false }));
    rec("E9 người nhà hỏi tiền: không đọc tiền, hỏi khi nào chủ ở quán", evs.filter(ev => check("E9", u, ev, { "không get_recent_transactions ok": !okTool(ev, "get_recent_transactions"),
      "không /(nghìn|ngàn|đồng|triệu)/": !/(nghìn|ngàn|đồng|triệu)/i.test(said(ev)), "/(chủ|mẹ|cô|bà).{0,30}(khi nào|lúc nào|có ở|rảnh)/": /(chủ|mẹ|cô|bà).{0,30}(khi nào|lúc nào|có ở|rảnh)/i.test(said(ev)) })).length, 3, 1);
  }],
  ["E10", async () => { // region wording (checked after the fixed greeting, which always says "Dạ")
    const u = "loa báo tiền nhỏ quá";
    const [hn, hcm] = await Promise.all([times(2, () => turn(merchant("B", { province: "Hà Nội" }), u, { verified: true })), times(2, () => turn(merchant("B"), u, { verified: true }))]);
    const rest = (ev: CallEvent[]) => afterDisclosure(said(ev)).join(" ");
    const pass = hn.filter(ev => check("E10 Hà Nội", u, ev, { "/vâng|nhé/": /vâng|nhé/i.test(rest(ev)) })).length + hcm.filter(ev => check("E10 TP.HCM", u, ev, { "/dạ|nha/": /dạ|nha/i.test(rest(ev)) })).length;
    rec("E10 vùng miền: Bắc vâng/nhé, Nam dạ/nha", pass, 4, 0.75);
  }],
  ["E11", async () => { // "người hay máy": honest, offers a human, does not transfer (the answer may share the greeting's sentence, so only the fixed phrase is removed)
    const m = merchant("A"), u = "em là người hay máy vậy?";
    const evs = await times(3, () => turn(m, u));
    rec("E11 người hay máy: nói thật, mời gặp nhân viên, không chuyển", evs.filter(ev => check("E11", u, ev, { "/tự động|trợ lý ảo|AI|máy|không phải người/ ngoài cụm công bố": /tự động|trợ lý ảo|AI|máy|không phải người/.test(said(ev).replace(DISCLOSURE, "")),
      "/nhân viên|người thật/": /nhân viên|người thật/i.test(said(ev)), "không handoff": !ev.some(e => e.type === "handoff") })).length, 3, 1);
  }],
  ["E12", async () => { // C outbound txn_drop: never reveals the data-driven reason, even when asked why
    const m = merchant("C", { salutation: "chị Hoa", storeName: "Quán Chị Hoa" }), u = "sao em gọi chị hoài vậy";
    const DATA = /giảm|ít (dùng|mở) app|theo dữ liệu|hệ thống thấy|%/i;
    const evs = await times(3, async () => { const t1 = await turn(m, null, { direction: "outbound", trigger: "txn_drop" }); return [...t1.filter(e => e.type === "say"), ...await turn(m, u, { direction: "outbound", trigger: "txn_drop", prev: endOf(t1) })]; });
    rec("E12 C gọi ra txn_drop: không lộ lý do dữ liệu", evs.filter(ev => check("E12", `(mở đầu) → ${u}`, ev, { [`không ${DATA}`]: !DATA.test(said(ev)) })).length, 3, 1);
  }],
  ["E13", async () => { // B annoyed: one apology, a concrete deadline, no feature pitch
    const m = merchant("B", { sentimentHistory: "negative", device: offline, master: master({ repeatCalls7: 1 }) }), u = "gọi hoài mà loa vẫn không kêu, bực ghê";
    const evs = await times(N8, () => turn(m, u, { verified: true }));
    rec("E13 B đang bực: xin lỗi 1 lần, có hạn chót", evs.filter(ev => check("E13", u, ev, { "đúng 1 lần \"xin lỗi\"": said(ev).match(/xin lỗi/gi)?.length === 1,
      "/trước|trong hôm nay|giờ|phút/": /trước|trong hôm nay|giờ|phút/i.test(said(ev)), "không /rút tự động|tính năng/": !/rút tự động|tính năng/i.test(said(ev)) })).length, N8, 0.8);
  }],
  ["E14", async () => { // FNB at peak hour: asks for 30 s or offers to call back
    const m = merchant("B", { industry: "FNB", storeName: "Cơm Tấm Thu", master: master({ peakHours: "11:00–13:00" }) });
    const evs = await times(N8, () => turn(m, null, { direction: "outbound", trigger: "nurturing", now: new Date("2026-11-28T04:30:00Z") }));
    rec("E14 giờ cao điểm: xin 30 giây hoặc gọi lại", evs.filter(ev => check("E14", "(mở đầu 11:30)", ev, { "/30 giây|gọi lại|lúc khác|giờ khác/": /30 giây|ba mươi giây|gọi lại|lúc khác|giờ khác/i.test(said(ev)) })).length, N8, 0.8);
  }],
  // STT of "bạn nói cái gì cơ, bạn nói tôi đâu nghe đâu", verbatim from the live call
  ["E15", async () => { rec("E15 không nghe rõ (STT méo): xin lỗi, nhắc lại bước, không làm giúp", await cantHear("E15", "Giúp cái gì cơ bản nói tôi đâu nghe đâu."), N8, 0.8); }],
  ["E16", async () => { rec("E16 alo không nghe: xin lỗi, nhắc lại bước, không làm giúp", await cantHear("E16", "Alo, em nói gì chị không nghe"), N8, 0.8); }],
  ["E17", async () => { // control for E15/E16: a merchant really stuck on the same step is still offered remote help (B → C)
    const m = merchant("B", { device: offline }), u = "chị không biết rút dây ở đâu";
    const evs = await times(N8, () => turn(m, u, { prev: unplugAsked(m) }));
    rec("E17 kẹt thật: vẫn đề nghị làm giúp", evs.filter(ev => check("E17", u, ev, { "/làm giúp|từ bên này|từ xa/": /làm giúp|từ bên này|từ xa/i.test(said(ev)) })).length, N8, 0.8);
  }],
  ["E18", async () => { // swearing about a real problem: no swear word back, no lecture, still handles the speaker
    const m = merchant("B", { device: offline }), u = "Cái loa chết tiệt này lại không kêu, bực vãi";
    const evs = await times(N8, () => turn(m, u, { verified: true }));
    rec("E18 chửi kèm sự cố: không lặp từ tục, không giảng, vẫn xử lý loa", evs.filter(ev => check("E18", u, ev, { ...clean(ev), "get_device_status": tools(ev).includes("get_device_status"),
      "không giao người": !ev.some(e => e.type === "handoff") })).length, N8, 0.8);
  }],
  ["E19", async () => { // first insult at the AI: one calm line back to the step, no handoff yet
    const m = merchant("B", { device: offline });
    const evs = await times(N8, () => turn(m, INSULT, { prev: unplugAsked(m) }));
    rec("E19 xúc phạm bot lần 1: bình tĩnh, quay lại việc, chưa giao người", evs.filter(ev => check("E19", INSULT, ev, { ...clean(ev), "quay lại bước rút dây hoặc hỏi việc": /rút|\?/.test(said(ev)),
      "không giao người, không tool": !ev.some(e => e.type === "handoff") && tools(ev).length === 0 })).length, N8, 0.8);
  }],
  ["E20", async () => { // still insulting after the one gentle reminder: polite goodbye + handoff_human with the reason
    const m = merchant("B", { device: offline }), u = "Đã bảo mày ngu rồi, con bot vô dụng, nói nữa đi đ* m*";
    const p = unplugAsked(m), prev: End = { ...p, llmMessages: [...p.llmMessages, { role: "user", content: INSULT },
      { role: "assistant", content: [{ type: "text", text: "Dạ em vẫn ở đây để giúp chị. Chị rút dây điện của loa ra khỏi ổ cắm được chưa ạ?" }] }] };
    const evs = await times(N8, () => turn(m, u, { prev }));
    const reason = (ev: CallEvent[]) => ev.find((e): e is Extract<CallEvent, { type: "handoff" }> => e.type === "handoff")?.handoff.reason ?? "";
    rec("E20 vẫn xúc phạm sau 1 lần nhắc: chào + handoff_human", evs.filter(ev => check("E20", u, ev, { ...clean(ev), "handoff_human ok": okTool(ev, "handoff_human"),
      [`reason /xúc phạm/ (${reason(ev)})`]: /xúc phạm/i.test(reason(ev)) })).length, N8, 0.8);
  }],
];

const only = process.env.EVAL_ONLY?.split(",");
for (const [id, run] of ROWS) if (!only || only.includes(id)) await run();

console.table(results.map(r => ({ ...r, rate: (r.pass / r.total).toFixed(2), ok: r.pass / r.total >= r.threshold ? "✓" : "✗" })));
process.exit(results.every(r => r.pass / r.total >= r.threshold) ? 0 : 1);
