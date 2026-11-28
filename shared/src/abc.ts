/** Team v13 A/B/C self-handling model (docx 27/11 is the spec; xlsx "Bảng điểm" holds the weights). S = Σ w·s / (Σ w + K) over signals with data; blank is left out, 0 is data. */
import type { MasterData, MasterKey, MasterValues } from "./master.js";

export type SignalCode = "K1"|"K2"|"K3"|"K4"|"K5"|"K6"|"K7"|"K8"|"H1"|"H2"|"H3"|"H4"|"H5"|"H6"|"H7"|"H8"|"H9"|"H10"|"H11"|"H12"|"P1"|"P2"|"P3"|"P4"|"P5"|"P6"|"P7"|"P8"|"P9";
export type HardRule = "C1" | "C2" | "C3";
export const ABC_MODEL = { K: 4, aMin: 0.8, cMax: -0.6, band: 0.3, wMinA: 8, w12Provisional: 6,
  weights: { K1: 4, K2: 3, K3: 3, K4: 3, K5: 3, K6: 3, K7: 2, K8: 2.5, H1: 3, H2: 2, H3: 1.5, H4: 1.5, H5: 2, H6: 1.5, H7: 1.5, H8: 2, H9: 2, H10: 2.5, H11: 1.5, H12: 2,
    P1: 1.5, P2: 1, P3: 1, P4: 1.5, P5: 1.5, P6: 2, P7: 1, P8: 1, P9: 1 } satisfies Record<SignalCode, number> };
export interface AbcResult { label: "A" | "B" | "C"; band?: "B+" | "B-"; score: number; coverage: number; coverage12: number; provisional: boolean;
  rule: HardRule | "SCORE" | "DEFAULT"; reasons: string[]; signals: Partial<Record<SignalCode, number>> }

// Short names as in the xlsx "3 lý do chính" column.
const LABEL: Record<SignalCode, string> = { K1: "Kết quả ticket", K2: "Gia hạn SIM", K3: "Kết quả map loa", K4: "Gọi lại cùng lỗi trong 7 ngày", K5: "FO hướng dẫn trong 90 ngày",
  K6: "Số bước hướng dẫn làm xong", K7: "Thời gian tự khôi phục kết nối", K8: "Làm xong từ push/deep link", H1: "Tự cấu hình loa", H2: "Dùng kênh tự phục vụ", H3: "Kênh hay liên hệ",
  H4: "Thời lượng hướng dẫn", H5: "Tự thao tác tiền", H6: "Tự kiểm tra tiền, vào quản lý loa", H7: "Số tính năng đã dùng", H8: "Phản hồi tin bằng thao tác", H9: "Liên kết tài khoản HKD",
  H10: "Câu nói về khả năng tự làm", H11: "Mức độ mô tả lỗi", H12: "Người nhà làm giúp", P1: "eKYC", P2: "Số năm dùng ví", P3: "Đời máy, phiên bản app", P4: "Người đăng ký",
  P5: "Quy mô", P6: "Kênh mua loa", P7: "Thời gian từ map tới giao dịch đầu", P8: "Ghi chú Sale đã chuẩn hóa", P9: "Tuổi chủ ví" };
const HARD_WHY: Record<HardRule, string> = { C1: "cần FO/làm thay và có lượt FO hoặc gọi lại", C2: "từ 2 lượt FO hướng dẫn", C3: "gọi lại cùng lỗi từ 2 lần trong 7 ngày" };
const layer = (c: SignalCode) => (c[0] === "K" ? 1 : c[0] === "H" ? 2 : 3);
const FO_OR_REMOTE = /\bFO\b|làm thay/i; // docx: "Cần FO" or "Làm thay từ xa"
const LATEST = [4, 5]; // app 4.5.2; lag counts minor versions

type Read = { t: (k: MasterKey) => string | undefined; n: (k: MasterKey) => number | undefined };
type Fn = (r: Read) => number | undefined;
const bands = (x: number | undefined, cuts: [number, number][], rest: number) => (x === undefined ? undefined : (cuts.find(([up]) => x <= up)?.[1] ?? rest));

/** s per signal for ONE store (team-gap-data §2 table). undefined = blank. */
const SIGNALS: Record<SignalCode, Fn> = {
  K1: ({ t }) => { const v = t("ticketResult"); return !v ? undefined : v.startsWith("Tự xử lý") || v.includes("tự cấu hình lại") ? 2 : v.startsWith("Theo hướng dẫn") ? 0 : FO_OR_REMOTE.test(v) ? -2 : undefined; },
  K2: ({ t }) => ({ "Tự trước hạn": 2, "Tự sau hạn": 0, "Được gia hạn hộ": -2, "Không gia hạn": -2 } as Record<string, number>)[t("simRenewal") ?? ""],
  K3: ({ t, n }) => {
    const who = t("mappedBy"), hrs = n("mapHours"), fails = n("mapFailures") ?? 0;
    if (!who) return undefined;
    if (who === "FO map hộ" || t("foInstall") === "Có" || fails >= 3) return -2;
    return who.startsWith("Sale") ? -1 : who === "Theo hướng dẫn" ? 0 : who === "Tự map" ? (hrs !== undefined && hrs <= 24 && fails === 0 ? 2 : 1) : undefined;
  },
  K4: ({ n }) => { const rc = n("repeatCalls7") ?? 0; return rc >= 2 ? -2 : rc >= 1 ? -1 : undefined; },
  K5: ({ t, n }) => { // the first install visit is already counted in K3
    const net = (n("foGuideVisits") ?? 0) - (t("foInstall") === "Có" && /cài đặt/i.test(t("foReason") ?? "") ? 1 : 0);
    return net >= 2 ? -2 : net >= 1 ? -1 : undefined;
  },
  K6: ({ t, n }) => {
    const m = /^(\d+)\s*\/\s*(\d+)$/.exec(t("stepsCompleted") ?? ""), dur = n("guideCallMinutes");
    if (!m || !+m[2]) return undefined;
    const r = +m[1] / +m[2];
    return r >= 1 && dur !== undefined && dur <= 8 ? 0.5 : r >= 0.8 ? 0 : r >= 0.5 ? -1 : -2;
  },
  K7: ({ n }) => bands(n("selfRecoveryMinutes"), [[15, 1], [60, 0]], -1),
  K8: ({ n }) => {
    const open = n("pushOpens"), done = n("deepLinkCompleted");
    if (open === undefined || open < 2 || done === undefined) return undefined;
    const s = done / open >= 0.7 ? 2 : done / open >= 0.3 ? 0 : -1.5;
    return (n("abandonedFlows") ?? 0) >= 5 ? Math.min(s, 0) : s;
  },
  H1: ({ t, n }) => { const ch = n("selfSettings") ?? 0; return t("selfWifi") === "Có" ? 2 : t("phoneHotspot") === "Có" || ch >= 2 ? 1 : ch === 1 ? 0.5 : undefined; },
  H2: ({ n }) => { const rc = n("repeatCalls7"); return (n("inAppTickets") ?? 0) + (n("faqReads") ?? 0) < 1 ? undefined : rc === undefined ? 1 : rc === 0 ? 2 : 0; },
  H3: ({ t }) => { const v = t("supportChannel"); return !v ? undefined : v === "In-app" || v === "Chat" ? 1 : /Sale|FO/.test(v) ? -1.5 : 0; },
  H4: ({ n }) => bands(n("guideCallMinutes"), [[8, 0.5], [20, -0.5]], -1.5),
  H5: ({ t, n }) => { const k = [(n("dynamicQr") ?? 0) > 0, (n("selfWithdraw") ?? 0) > 0, t("autoWithdraw") === "Có"].filter(Boolean).length; return k >= 2 ? 2 : k ? 1 : undefined; },
  H6: ({ n }) => {
    const h = n("historyViews"), d = n("deviceViews");
    if (h === undefined && d === undefined) return undefined;
    const tot = (h ?? 0) + (d ?? 0);
    return tot >= 8 ? 1 : tot >= 1 ? 0 : (n("activeDays28") ?? 0) > 0 ? -0.5 : undefined;
  },
  H7: ({ n }) => { const f = n("featuresUsed"); return f === undefined ? undefined : f >= 5 ? 2 : f >= 3 ? 1 : f >= 1 ? 0 : -1; },
  H8: ({ n }) => { const tot = (n("inAppResponse") ?? 0) + (n("speakerResponse") ?? 0); return tot >= 8 ? 2 : tot >= 3 ? 1 : tot >= 1 ? 0 : undefined; },
  H9: ({ t }) => ({ "Tự liên kết": 2, "Theo hướng dẫn": 0, "Được làm hộ": -1 } as Record<string, number>)[t("businessLink") ?? ""],
  H10: ({ t }) => { const q = t("helpPhrase")?.toLowerCase(); return !q ? undefined : ["không biết làm", "để con", "nhờ người"].some(w => q.includes(w)) ? -1.5 : q.startsWith("tôi đã tự") ? 1.5 : 0; },
  H11: ({ t }) => { const d = t("issueDescription"); return !d ? undefined : d.includes("cụ thể") ? 1 : d.includes("dở") ? -1 : 0; },
  H12: ({ t }) => (t("operator") === "Người nhà" || t("callReceiver") === "Người nhà" ? -1 : undefined),
  P1: ({ t }) => { const e = t("ekycMethod"); return !e ? undefined : e.includes("chip") ? 1 : 0; },
  P2: ({ n }) => { const y = n("walletYears"); return y === undefined ? undefined : y >= 3 ? 1 : y >= 1 ? 0 : -0.5; },
  P3: ({ t }) => {
    const ver = t("appVersion"), v = ver && /^\d+(\.\d+)*$/.test(ver) ? ver.split(".").map(Number) : undefined;
    const lag = v && (LATEST[0] - v[0]) * 100 + (LATEST[1] - (v[1] ?? 0));
    return t("phoneModel")?.includes("đời cũ") || (lag !== undefined && lag >= 3) ? -1 : lag !== undefined ? 0.5 : undefined;
  },
  P4: ({ t }) => { const r = t("registeredBy"); return !r ? undefined : r.startsWith("Tự") ? 1 : r.includes("Người nhà") ? -1 : -0.5; },
  P5: ({ t, n }) => ((n("storeCount") ?? 0) >= 2 || t("businessType") === "Doanh nghiệp" ? 1 : undefined),
  P6: ({ t }) => { const b = t("purchaseChannel"); return !b || b === "Chưa mua loa" ? undefined : b === "Tự mua in-app" ? 1 : -0.5; },
  P7: ({ n }) => bands(n("firstTransactionHours"), [[24, 0.5], [168, 0]], -0.5),
  P8: ({ t }) => { // docx tags; only once Sale notes are normalized (none in v13)
    const s = t("saleNoteStatus") === "Đã chuẩn hóa" ? t("saleNote")?.toLowerCase() : undefined;
    return !s ? undefined : s.includes("người nhà") ? -1.5 : s.includes("tự sử dụng") ? 1 : s.includes("hướng dẫn") ? 0 : undefined;
  },
  P9: () => undefined, // shortcut: age is OFF until legal approves (docx), enable here with the "W12 < 3" condition when it does
};

function hardRules({ t, n }: Read): HardRule[] {
  const fo = n("foGuideVisits") ?? 0, rc = n("repeatCalls7") ?? 0;
  return [FO_OR_REMOTE.test(t("ticketResult") ?? "") && (fo >= 1 || rc >= 1) && "C1", fo >= 2 && "C2", rc >= 2 && "C3"].filter(Boolean) as HardRule[];
}

/** Decision from signal scores (docx "cây quyết định"); exported for the docx worked examples. */
export function decide(signals: Partial<Record<SignalCode, number>>, hard: HardRule[] = [], model = ABC_MODEL): AbcResult {
  const codes = (Object.keys(model.weights) as SignalCode[]).filter(c => Number.isFinite(signals[c])); // NaN/Infinity = missing
  const s = (c: SignalCode) => signals[c]!, w = (c: SignalCode) => model.weights[c];
  const coverage = codes.reduce((a, c) => a + w(c), 0), coverage12 = codes.filter(c => layer(c) <= 2).reduce((a, c) => a + w(c), 0);
  const score = codes.reduce((a, c) => a + w(c) * s(c), 0) / (coverage + model.K), provisional = coverage12 < model.w12Provisional;
  const hits = [...new Set(hard)].sort(), pos = codes.filter(c => layer(c) <= 2 && s(c) >= 1).map(s);
  const label = hits.length ? "C"
    : score >= model.aMin && coverage >= model.wMinA && pos.length >= 2 && Math.max(...pos) >= 1.5 ? "A"
    : score <= model.cMax && codes.some(c => layer(c) === 1 && s(c) <= -1) ? "C" : "B";
  const band = label !== "B" ? undefined : score >= model.band ? "B+" : score <= -model.band ? "B-" : undefined;
  const top = [...codes].sort((a, b) => Math.abs(w(b) * s(b)) - Math.abs(w(a) * s(a))).slice(0, 3); // stable: ties keep K→H→P order
  const fmt = (c: SignalCode) => `${c} ${LABEL[c]} (${s(c) > 0 ? "+" : ""}${Math.round(s(c) * 100) / 100})`;
  return { label, ...(band && { band }), score, coverage, coverage12, provisional, rule: hits[0] ?? (provisional && label === "B" ? "DEFAULT" : "SCORE"),
    reasons: [...hits.map(h => `Luật cứng ${h} · ${HARD_WHY[h]}`), ...top.map(fmt)], signals };
}

// shortcut: inert until events carry dates — time decay c (= 1), "gỡ luật cứng", "C event in 30 d caps at B"; store-level label override
// (non-owner operator, store W ≥ 4) is not returned. Upgrade when the master data gets event dates / a per-store view needs its own label.
/** v13 team model (R42: the only A/B/C engine). undefined master → B, DEFAULT, provisional, score 0. */
export function scoreAbc(master: MasterData | undefined, model = ABC_MODEL): AbcResult {
  const stores: MasterValues[] = master?.stores?.length ? master.stores.map(s => s.data) : [{}];
  const per = stores.map(data => {
    const get = (k: MasterKey) => data?.[k] ?? master?.profile?.[k];
    const r: Read = {
      // booleans read as the docx Có/Không; NFC so decomposed Vietnamese still matches
      t: k => { const v = get(k), x = typeof v === "boolean" ? (v ? "Có" : "Không") : typeof v === "string" ? v.normalize("NFC").trim() : ""; return x || undefined; },
      // numeric strings ("2") count as numbers; NaN/Infinity/other text = missing
      n: k => { const v = get(k), x = typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v.trim()) ? +v : v; return typeof x === "number" && Number.isFinite(x) ? x : undefined; },
    };
    const sig: Partial<Record<SignalCode, number>> = {};
    for (const c of Object.keys(SIGNALS) as SignalCode[]) { const v = SIGNALS[c](r); if (v !== undefined) sig[c] = v; }
    return { sig, hard: hardRules(r) };
  });
  const signals: Partial<Record<SignalCode, number>> = {};
  for (const c of Object.keys(SIGNALS) as SignalCode[]) {
    const v = per.flatMap(p => (p.sig[c] === undefined ? [] : [p.sig[c]!]));
    if (v.length) signals[c] = v.reduce((a, b) => a + b, 0) / v.length;
  }
  const hit = per.filter(p => p.hard.length);
  return decide(signals, 2 * hit.length >= per.length ? hit.flatMap(p => p.hard) : [], model);
}
