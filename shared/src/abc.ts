/** Self-handling label model v2 (doc "Chấm điểm khả năng tự xử lý của merchant — Nhãn A/B/C", 29/11; Sheet "Bảng điểm" holds the weights).
 * Each signal with data gives s ∈ [−2, +2] with weight w and time factor c (= 1: the data has no event dates). Blank is left out; 0 is data (evidence of B).
 *   M = Σ c·w·s / Σ c·w (tilt)   E = min(Σ c·w, 12) (evidence)
 *   d_A = −1 + E·(M − 0.5)/2   d_B = 0   d_C = −1 + E·(−M − 0.5)/2   label = argmax d, tie → B   P(g) = 2^d_g / Σ 2^d
 * Hard rules C1–C3 run first (→ C); an A with a C event in the last 30 days is held at B. Every merchant gets A, B or C; little data only lowers the confidence. */
import type { MasterData, MasterKey, MasterValues } from "./master.js";

export type AbcGroup = "A" | "B" | "C";
export type SignalCode = "K1"|"K2"|"K3"|"K4"|"K5"|"K6"|"K7"|"K8"|"H1"|"H2"|"H3"|"H4"|"H5"|"H6"|"H7"|"H8"|"H9"|"H10"|"H11"|"H12"|"P1"|"P2"|"P3"|"P4"|"P5"|"P6"|"P7";
export type HardRule = "C1" | "C2" | "C3";
/** Why the label is what it is: a hard rule, the highest group score, or an A held at B by a C event in the last 30 days. */
export type AbcRule = HardRule | "SCORE" | "CAP30";
export type ConfidenceLevel = "Cao" | "Trung bình" | "Thấp";
/** Confidence of the label = its probability. `pct` = round(100 · P(label)); level from pct: Cao ≥ 85, Trung bình 60–84, Thấp < 60. */
export interface Confidence { level: ConfidenceLevel; pct: number }
/** A signal behind the label. `name`: plain Vietnamese signal name; `text`: the evidence in plain words (ready to show; never the code). */
export interface SignalNote { code: SignalCode; name: string; s: number; text: string }
/** A blank signal worth asking about in a call (doc "Nên hỏi thêm"). `question`: what to find out, in plain words. */
export interface AskNext { code: SignalCode; name: string; question: string }
/** A store whose own label differs from the MID label: it meets a hard rule, or a non-owner operates it and its own data weighs ≥ 4. Use it for speaker/SIM issues of that store.
 * `lean`: only when `group` is B, same rule as the MID label (the AI call picks the store's pacing from it). */
export interface StoreLabel { code: string; group: AbcGroup; confidence: Confidence; why: string; lean?: "A" | "C" }

export const ABC_MODEL = {
  base: { A: -1, B: 0, C: -1 } as Record<AbcGroup, number>, eMax: 12, high: 85, mid: 60, storeMinW: 4, recentDays: 30,
  weights: { K1: 4, K2: 3, K3: 3, K4: 3, K5: 3, K6: 3, K7: 2, K8: 2.5, H1: 3, H2: 2, H3: 1.5, H4: 1.5, H5: 2, H6: 1.5, H7: 1.5, H8: 2, H9: 2, H10: 2.5, H11: 1.5, H12: 2,
    P1: 1.5, P2: 1, P3: 1.5, P4: 2, P5: 1, P6: 1, P7: 1 } satisfies Record<SignalCode, number>,
};
export type AbcModel = typeof ABC_MODEL;

export interface AbcResult {
  label: AbcGroup; rule: AbcRule; hard: HardRule[];
  probs: Record<AbcGroup, number>; d: Record<AbcGroup, number>; confidence: Confidence;
  M: number; E: number; W: number;
  /** Only when label is B: "A" if P(A) > P(C), else "C" (replaces B+ / B−). */
  lean?: "A" | "C";
  top: SignalNote[]; askNext: AskNext[]; reasons: string[]; stores: StoreLabel[];
  signals: Partial<Record<SignalCode, number>>;
}

/** Plain names (doc "Bảng điểm theo tín hiệu", column "Tín hiệu"), shown to staff instead of the codes. */
export const SIGNAL_NAME: Record<SignalCode, string> = {
  K1: "Kết quả ticket gần nhất", K2: "Cách gia hạn SIM", K3: "Kết quả map loa", K4: "Gọi lại cùng lỗi trong 7 ngày", K5: "FO hướng dẫn trong 90 ngày",
  K6: "Số bước hướng dẫn làm xong", K7: "Thời gian tự khôi phục kết nối", K8: "Làm xong từ thông báo, đường dẫn", H1: "Tự cấu hình loa", H2: "Dùng kênh tự phục vụ",
  H3: "Kênh hay liên hệ", H4: "Thời lượng hướng dẫn", H5: "Tự thao tác tiền", H6: "Tự kiểm tra tiền, vào quản lý loa", H7: "Số tính năng đã dùng",
  H8: "Phản hồi tin trong app", H9: "Liên kết tài khoản hộ kinh doanh", H10: "Câu nói về khả năng tự làm", H11: "Mức độ mô tả lỗi", H12: "Người nhà làm giúp",
  P1: "Kinh nghiệm dùng MoMo", P2: "Điện thoại, phiên bản app", P3: "Quy mô", P4: "Kênh mua loa", P5: "Thời gian từ map tới giao dịch đầu", P6: "Ghi chú Sale", P7: "Tuổi chủ ví" };
/** Doc order for "Nên hỏi thêm", with what an AI call or CS asks. */
const ASK: [SignalCode, string][] = [["K3", "Đã tự map loa chưa, mất bao lâu"], ["H12", "Ai thường thao tác app và loa: chủ, nhân viên hay người nhà"],
  ["H1", "Có tự cấu hình WiFi cho loa không"], ["H10", "Anh/chị có tự làm được không hay cần người làm giúp"], ["K6", "Làm xong mấy bước khi được hướng dẫn"],
  ["K2", "Gia hạn SIM loa bằng cách nào"], ["H5", "Có tự tạo QR, rút tiền trong app không"], ["H9", "Đã liên kết tài khoản hộ kinh doanh chưa, ai làm"]];
const HARD_TEXT: Record<HardRule, string> = { C1: "Luật cứng: ticket gần nhất cần FO hoặc làm thay từ xa, có thêm lượt FO hoặc gọi lại cùng lỗi",
  C2: "Luật cứng: FO đến cài đặt, hướng dẫn từ 2 lượt trong 90 ngày", C3: "Luật cứng: gọi lại cùng lỗi từ 2 lần trong 7 ngày" };
/** Signals about the wallet owner (doc "phạm vi MID"), left out of a store's own label. */
const MID_SCOPE: readonly SignalCode[] = ["P1", "P2", "P3", "P7", "H5", "H9"];
const FO_OR_REMOTE = /\bFO\b|làm thay/i; // "Cần FO" or "Làm thay từ xa"
const LATEST = [4, 5]; // app 4.5.2; lag counts minor versions (numeric compare, never string)
const EPS = 1e-9; // score ties (e.g. the doc's "K3 −1" row lands on d_C = 0 exactly) go to B despite float noise

type Read = { t: (k: MasterKey) => string | undefined; n: (k: MasterKey) => number | undefined };
type Sig = [s: number, text: string] | undefined;
const num = (x: number) => x.toLocaleString("vi-VN");
const bands = (x: number | undefined, cuts: [number, number][], rest: number) => (x === undefined ? undefined : (cuts.find(([up]) => x <= up)?.[1] ?? rest));
const withText = (s: number | undefined, text: string): Sig => (s === undefined ? undefined : [s, text]);

/** s and its evidence per signal for ONE store (doc tables "Lớp 1–3"). undefined = blank. */
const SIGNALS: Record<SignalCode, (r: Read) => Sig> = {
  K1: ({ t }) => { const v = t("ticketResult"); return v === undefined ? undefined : withText(v.startsWith("Tự xử lý") || v.includes("tự cấu hình lại") ? 2 : v.startsWith("Theo hướng dẫn") ? 0 : FO_OR_REMOTE.test(v) ? -2 : undefined, `Ticket gần nhất: ${v}`); },
  K2: ({ t }) => { const v = t("simRenewal") ?? ""; return withText(({ "Tự trước hạn": 2, "Tự sau hạn": 0, "Được gia hạn hộ": -2, "Không gia hạn": -2 } as Record<string, number>)[v], `Gia hạn SIM: ${v}`); },
  K3: ({ t, n }) => {
    const who = t("mappedBy"), hrs = n("mapHours"), fails = n("mapFailures") ?? 0, fo = t("foInstall") === "Có";
    if (!who) return undefined;
    const text = `Map loa: ${[who, hrs !== undefined && `${num(hrs)} giờ`, fails > 0 && `thất bại ${fails} lần`, fo && "cần FO lắp đặt"].filter(Boolean).join(", ")}`;
    if (who === "FO map hộ" || fo || fails >= 3) return [-2, text];
    return withText(who.startsWith("Sale") ? -1 : who === "Theo hướng dẫn" ? 0 : who === "Tự map" ? (hrs !== undefined && hrs <= 24 && fails === 0 ? 2 : 1) : undefined, text);
  },
  K4: ({ n }) => { const rc = n("repeatCalls7") ?? 0; return withText(rc >= 2 ? -2 : rc >= 1 ? -1 : undefined, `Gọi lại cùng lỗi ${num(rc)} lần trong 7 ngày`); },
  K5: ({ t, n }) => { // the 90-day count includes the first install visit, already scored in K3 (doc "Cách đọc dữ liệu"): one less when "Cần FO lắp đặt = Có"
    const net = Math.max(0, (n("foGuideVisits") ?? 0) - (t("foInstall") === "Có" ? 1 : 0));
    return withText(net >= 2 ? -2 : net >= 1 ? -1 : undefined, `FO đến hướng dẫn thêm ${num(net)} lượt trong 90 ngày`);
  },
  K6: ({ t, n }) => {
    const m = /^(\d+)\s*\/\s*(\d+)$/.exec(t("stepsCompleted") ?? ""), dur = n("guideCallMinutes");
    if (!m || !+m[2]!) return undefined;
    const r = +m[1]! / +m[2]!;
    return [r >= 1 && dur !== undefined && dur <= 8 ? 0.5 : r >= 0.8 ? 0 : r >= 0.5 ? -1 : -2, `Làm xong ${m[1]}/${m[2]} bước khi được hướng dẫn${dur !== undefined ? `, ${num(dur)} phút` : ""}`];
  },
  K7: ({ n }) => { const v = n("selfRecoveryMinutes"); return withText(bands(v, [[15, 1], [60, 0]], -1), `Tự khôi phục kết nối sau ${num(v ?? 0)} phút`); },
  K8: ({ n }) => {
    const open = n("pushOpens"), done = n("deepLinkCompleted"), quit = n("abandonedFlows") ?? 0;
    if (open === undefined || open < 2 || done === undefined) return undefined;
    const s = done / open >= 0.7 ? 2 : done / open >= 0.3 ? 0 : -1.5;
    return [quit >= 5 ? Math.min(s, 0) : s, `Làm xong ${num(done)}/${num(open)} lần mở thông báo, đường dẫn${quit >= 5 ? `, thoát giữa chừng ${num(quit)} lần` : ""}`];
  },
  H1: ({ t, n }) => { const ch = n("selfSettings") ?? 0;
    return t("selfWifi") === "Có" ? [2, "Tự cấu hình WiFi cho loa"] : withText(ch >= 2 ? 1 : ch === 1 ? 0.5 : undefined, `Tự đổi WiFi, âm lượng ${num(ch)} lần trong 28 ngày`); },
  H2: ({ n }) => { const rc = n("repeatCalls7"), used = (n("inAppTickets") ?? 0) + (n("faqReads") ?? 0);
    return used < 1 ? undefined : [rc === undefined ? 1 : rc === 0 ? 2 : 0, `Dùng ticket trong app, FAQ hoặc chatbot ${num(used)} lần${rc === 0 ? ", không gọi lại" : rc ? ", vẫn gọi lại" : ""}`]; },
  H3: ({ t }) => { const v = t("supportChannel"); return v === undefined ? undefined : [v === "In-app" || v === "Chat" ? 1 : /Sale|FO/.test(v) ? -1.5 : 0, `Kênh hay liên hệ: ${v}`]; },
  H4: ({ n }) => { const v = n("guideCallMinutes"); return withText(bands(v, [[8, 0.5], [20, -0.5]], -1.5), `Cuộc gọi hướng dẫn ${num(v ?? 0)} phút`); },
  H5: ({ t, n }) => { const did = [(n("dynamicQr") ?? 0) > 0 && "tạo QR động", (n("selfWithdraw") ?? 0) > 0 && "rút tiền", t("autoWithdraw") === "Có" && "cài rút tự động"].filter(Boolean);
    return withText(did.length >= 2 ? 2 : did.length ? 1 : undefined, `Tự ${did.join(", ")}`); },
  H6: ({ n }) => {
    const h = n("historyViews"), d = n("deviceViews");
    if (h === undefined && d === undefined) return undefined;
    const tot = (h ?? 0) + (d ?? 0);
    return tot >= 1 ? [tot >= 8 ? 1 : 0, `Tự kiểm tra tiền, vào quản lý loa ${num(tot)} phiên trong 28 ngày`]
      : (n("activeDays28") ?? 0) > 0 ? [-0.5, "Có giao dịch nhưng chưa tự kiểm tra tiền trong app"] : undefined;
  },
  H7: ({ n }) => { const f = n("featuresUsed"); return withText(f === undefined ? undefined : f >= 5 ? 2 : f >= 3 ? 1 : f >= 1 ? 0 : -1, `Dùng ${num(f ?? 0)} tính năng trong 28 ngày`); },
  H8: ({ n }) => { const r = n("inAppResponse") ?? 0; return withText(r >= 5 ? 2 : r >= 2 ? 1 : r === 1 ? 0 : undefined, `Phản hồi tin trong app bằng thao tác ${num(r)} lần`); }, // 0 = blank (no count of notices sent)
  H9: ({ t }) => { const v = t("businessLink") ?? ""; return withText(({ "Tự liên kết": 2, "Theo hướng dẫn": 0, "Được làm hộ": -1 } as Record<string, number>)[v], `Liên kết tài khoản hộ kinh doanh: ${v}`); },
  H10: ({ t }) => { const v = t("helpPhrase"), q = v?.toLowerCase();
    return v === undefined || q === undefined ? undefined : [["không biết làm", "để con", "nhờ người"].some(w => q.includes(w)) ? -1.5 : q.startsWith("tôi đã tự") ? 1.5 : 0, `Từng nói: “${v}”`]; },
  H11: ({ t }) => { const d = t("issueDescription"); return d === undefined ? undefined : [d.includes("cụ thể") ? 1 : d.includes("dở") ? -1 : 0, d]; },
  H12: ({ t }) => (t("operator") === "Người nhà" ? [-1, "Người nhà thường thao tác giúp"] : t("callReceiver") === "Người nhà" ? [-1, "Người nhà nghe máy"] : undefined),
  P1: ({ n }) => {
    const mo = n("monthsOnMoMo"), mm = n("monthsAsMerchant");
    if (mo === undefined) return undefined;
    const s = mo >= 36 || (mm !== undefined && mo - mm >= 12) ? 1 : mo < 12 && (mm === undefined || mo - mm < 1) ? -0.5 : 0; // no "Số tháng làm Merchant": under 12 months → −0.5
    return [s, `Dùng MoMo ${num(mo)} tháng${mm !== undefined ? `, làm merchant ${num(mm)} tháng` : ""}`];
  },
  P2: ({ t }) => {
    const phone = t("phoneModel"), ver = t("appVersion"), v = ver && /^\d+(\.\d+)*$/.test(ver) ? ver.split(".").map(Number) : undefined;
    const lag = v && (LATEST[0]! - v[0]!) * 100 + (LATEST[1]! - (v[1] ?? 0)), old = !!phone?.includes("đời cũ");
    const text = old ? `Điện thoại ${phone}` : `App bản ${ver}${lag !== undefined && lag >= 3 ? `, chậm ${lag} bản` : ""}`;
    return withText(old || (lag !== undefined && lag >= 3) ? -1 : lag !== undefined ? 0.5 : undefined, text);
  },
  P3: ({ t, n }) => { const sc = n("storeCount") ?? 0; return sc >= 2 ? [1, `${num(sc)} cửa hàng`] : t("businessType") === "Doanh nghiệp" ? [1, "Loại hình doanh nghiệp"] : undefined; },
  P4: ({ t }) => { const b = t("purchaseChannel"); return !b || b === "Chưa mua loa" ? undefined : [b === "Tự mua in-app" ? 1 : -0.5, `Mua loa: ${b}`]; },
  P5: ({ n }) => { const h = n("firstTransactionHours"); return withText(bands(h, [[24, 0.5], [168, 0]], -0.5), `Giao dịch đầu sau ${num(h ?? 0)} giờ kể từ khi map loa`); },
  P6: ({ t }) => { // keywords, in this order (Sale notes are not normalized yet)
    const v = t("saleNote"), s = v?.toLowerCase();
    if (!v || !s) return undefined;
    const has = (ws: string[]) => ws.some(w => s.includes(w));
    return withText(has(["người nhà", "thao tác hộ", "từng bước", "không tự"]) ? -1.5 : has(["tự sử dụng", "tự dùng", "rành"]) ? 1 : s.includes("hướng dẫn") ? 0 : undefined, `Ghi chú Sale: “${v}”`);
  },
  P7: () => undefined, // shortcut: owner age is OFF until legal approves (doc); enable with the "layer 1–2 weight < 3" condition, max ±0.5
};

function hardRules({ t, n }: Read): HardRule[] {
  const fo = n("foGuideVisits") ?? 0, rc = n("repeatCalls7") ?? 0; // C1 needs a second event: one FO visit or one repeat call
  return [FO_OR_REMOTE.test(t("ticketResult") ?? "") && (fo >= 1 || rc >= 1) && "C1", fo >= 2 && "C2", rc >= 2 && "C3"].filter(Boolean) as HardRule[];
}

const levelOf = (pct: number, model: AbcModel): ConfidenceLevel => (pct >= model.high ? "Cao" : pct >= model.mid ? "Trung bình" : "Thấp");
const scaleText = (s: number) => (s >= 1.5 ? "rõ là tự làm" : s > 0 ? "nghiêng tự làm" : s === 0 ? "làm được khi có hướng dẫn" : s > -1.5 ? "nghiêng cần hỗ trợ" : "rõ là cần làm thay");

export interface DecideOptions {
  /** Time factor per signal (doc: ≤ 90 d 1.0 · 91–180 d 0.7 · 181–365 d 0.4 · older 0); default 1 — the data has no event dates. */
  c?: Partial<Record<SignalCode, number>>;
  hard?: HardRule[];
  /** A C event in the last 30 days (plain words); holds an A at B. */
  recentC?: string;
  /** Evidence text per signal (scoreAbc fills it from the data); missing → the signal name and its scale word. */
  notes?: Partial<Record<SignalCode, string>>;
  /** Shown after a hard-rule line, e.g. "2/3 cửa hàng". */
  hardScope?: string;
  model?: AbcModel;
}

/** The v2 decision from signal scores (doc "Công thức chấm điểm"); exported for the doc's worked examples. */
export function decide(signals: Partial<Record<SignalCode, number>>, o: DecideOptions = {}): Omit<AbcResult, "stores"> {
  const model = o.model ?? ABC_MODEL;
  const cw = (k: SignalCode) => (o.c?.[k] ?? 1) * model.weights[k];
  const codes = (Object.keys(model.weights) as SignalCode[]).filter(k => Number.isFinite(signals[k]) && cw(k) > 0); // NaN/Infinity = missing
  const s = (k: SignalCode) => signals[k]!;
  const W = codes.reduce((a, k) => a + cw(k), 0), M = W ? codes.reduce((a, k) => a + cw(k) * s(k), 0) / W : 0, E = Math.min(W, model.eMax);
  const d: Record<AbcGroup, number> = { A: model.base.A + E * (M - 0.5) / 2, B: model.base.B, C: model.base.C + E * (-M - 0.5) / 2 };
  const z = 2 ** d.A + 2 ** d.B + 2 ** d.C, probs: Record<AbcGroup, number> = { A: 2 ** d.A / z, B: 2 ** d.B / z, C: 2 ** d.C / z };
  const byScore: AbcGroup = d.A > d.B + EPS && d.A > d.C ? "A" : d.C > d.B + EPS && d.C > d.A ? "C" : "B";
  const hard = [...new Set(o.hard ?? [])].sort();
  const rule = (hard.length ? hard[0]! : byScore === "A" && o.recentC ? "CAP30" : "SCORE") as AbcRule;
  const label: AbcGroup = hard.length ? "C" : rule === "CAP30" ? "B" : byScore;
  const pct = Math.round(probs[label] * 100), confidence: Confidence = { level: levelOf(pct, model), pct };
  // top 3 behind the label: A → most positive c·w·s, C → most negative, B → zeros first (the B evidence), then the mildest signals; ties keep K → H → P order
  const support = (k: SignalCode) => (label === "A" ? cw(k) * s(k) : label === "C" ? -cw(k) * s(k) : cw(k) * (2 - Math.abs(s(k))));
  const top: SignalNote[] = codes.filter(k => (label === "A" ? s(k) > 0 : label === "C" ? s(k) < 0 : true)).sort((a, b) => support(b) - support(a)).slice(0, 3)
    .map(k => ({ code: k, name: SIGNAL_NAME[k], s: s(k), text: o.notes?.[k] ?? `${SIGNAL_NAME[k]}: ${scaleText(s(k))}` }));
  const askNext: AskNext[] = confidence.level === "Cao" ? [] : ASK.filter(([k]) => !codes.includes(k)).slice(0, 2).map(([k, question]) => ({ code: k, name: SIGNAL_NAME[k], question }));
  const thin = label === "B" && rule === "SCORE" && (!W ? "Chưa có dữ liệu hành vi để chấm" : Math.abs(M) > 0.5 + 2 / model.eMax ? `Dữ liệu còn ít, chưa đủ để xếp ${M > 0 ? "A" : "C"}` : undefined);
  const reasons = [...hard.map(h => `${HARD_TEXT[h]}${o.hardScope ? ` (${o.hardScope})` : ""}`), ...(rule === "CAP30" ? [`Có sự cố cần hỗ trợ trong ${model.recentDays} ngày gần đây (${o.recentC}) nên chưa xếp A`] : []),
    ...(thin ? [thin] : []), ...top.map(t => t.text)];
  return { label, rule, hard, probs, d, confidence, M, E, W, ...(label === "B" && { lean: probs.A > probs.C ? "A" as const : "C" as const }), top, askNext, reasons, signals };
}

// shortcut: no event dates in the master data (counts per 7/28/90-day window only) → c = 1 for every signal, and "gỡ luật cứng" (≥ 2 self-handled events after the latest C event)
// cannot be applied: the hard rules fire from undated counts, so "after" is unknown. Upgrade when tickets / map / SIM / FO events carry dates (doc "Cần sửa ở nguồn dữ liệu").
/** Model v2 on a merchant's master data. Multi-store: s per store, the MID takes the mean s over stores with data; a hard rule binds the MID when at least half
 * the stores meet one, and a store meeting one still gets its own C. `recentC`: a dated C event in the last 30 days found by the caller (segment.ts reads the call log). */
export function scoreAbc(master: MasterData | undefined, o: { recentC?: string; model?: AbcModel } = {}): AbcResult {
  const model = o.model ?? ABC_MODEL;
  const stores: { code: string; data: MasterValues }[] = master?.stores?.length ? master.stores.map(s => ({ code: s.code, data: s.data ?? {} })) : [{ code: "", data: {} }];
  const per = stores.map(({ code, data }) => {
    const get = (k: MasterKey) => data[k] ?? master?.profile?.[k];
    const r: Read = {
      // booleans read as the source's Có/Không; NFC so decomposed Vietnamese still matches
      t: k => { const v = get(k), x = typeof v === "boolean" ? (v ? "Có" : "Không") : typeof v === "string" ? v.normalize("NFC").trim() : ""; return x || undefined; },
      // numeric strings ("2") count as numbers; NaN/Infinity/other text = missing
      n: k => { const v = get(k), x = typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v.trim()) ? +v : v; return typeof x === "number" && Number.isFinite(x) ? x : undefined; },
    };
    const sig: Partial<Record<SignalCode, number>> = {}, notes: Partial<Record<SignalCode, string>> = {};
    for (const k of Object.keys(SIGNALS) as SignalCode[]) { const v = SIGNALS[k](r); if (v) { sig[k] = v[0]; notes[k] = v[1]; } }
    return { code, sig, notes, hard: hardRules(r), operator: r.t("operator") };
  });
  const signals: Partial<Record<SignalCode, number>> = {}, notes: Partial<Record<SignalCode, string>> = {};
  for (const k of Object.keys(SIGNALS) as SignalCode[]) {
    const has = per.filter(p => p.sig[k] !== undefined);
    if (has.length) { signals[k] = has.reduce((a, p) => a + p.sig[k]!, 0) / has.length; notes[k] = has[0]!.notes[k]!; }
  }
  const hit = per.filter(p => p.hard.length), binds = 2 * hit.length >= per.length;
  const mid = decide(signals, { hard: binds ? hit.flatMap(p => p.hard) : [], recentC: o.recentC, notes, hardScope: per.length > 1 && binds ? `${hit.length}/${per.length} cửa hàng` : undefined, model });
  const own = (p: (typeof per)[number]) => Object.fromEntries(Object.entries(p.sig).filter(([k]) => !MID_SCOPE.includes(k as SignalCode))) as Partial<Record<SignalCode, number>>;
  const storeLabels: StoreLabel[] = master?.stores?.length ? per.flatMap(p => {
    const sig = own(p), w = Object.keys(sig).reduce((a, k) => a + model.weights[k as SignalCode], 0);
    const staff = !!p.operator && !/^chủ/i.test(p.operator);
    if (!p.hard.length && !(staff && w >= model.storeMinW)) return [];
    const r = decide(sig, { hard: p.hard, notes: p.notes, model });
    return r.label === mid.label ? [] : [{ code: p.code, group: r.label, confidence: r.confidence, why: p.hard.length ? HARD_TEXT[p.hard.sort()[0]!] : `Người thao tác: ${p.operator}`, ...(r.lean && { lean: r.lean }) }];
  }) : [];
  return { ...mid, stores: storeLabels };
}
