import type { CallOutcome, CallTopic, ChurnReason, Group, InsightPair, InsightPeriod, MerchantInsightsList, MerchantInsightsView, Sentiment } from "@mca/shared";
import { rows, type Ctx } from "./ctx.js";
import type { MerchantsRepo } from "./merchants.js";
import { EFFECTIVE } from "./quality.js";
import { clean } from "../pii.js";

/** Trang Insight khách hàng. Đếm theo merchant, không theo cuộc gọi.
 * Nguồn: cuộc gọi đã chấm (chủ đề, cảm xúc, kết quả, câu insight), câu trả lời thông báo, ca chuyển nhóm Giữ chân. Không tính lượt loa phát. */
const DAY = 86_400_000, VN = 7 * 3_600_000;
type Call = { id: string; mid: string; at: string; topic: CallTopic | null; sentiment: Sentiment | null; outcome: CallOutcome | null; insight: string | null; last4: string | null };
type Hit = { at: string; call?: Call };
export type InsightQuery = { period?: InsightPeriod; from?: string; to?: string; group?: Group; province?: string };
export type InsightListQuery = InsightQuery & { kind: "problem" | "churn"; key: string; page?: number; size?: number };

/** Kỳ này [lo, hi] và kỳ trước [plo, phi): hôm nay so với cùng khoảng giờ hôm qua; 7/30 ngày và khoảng tùy chọn so với cửa sổ liền trước cùng độ dài;
 * Tất cả: từ đầu, kỳ trước rỗng (không so). from/to là ngày theo giờ Việt Nam (YYYY-MM-DD), to tính hết ngày, không quá hiện tại. */
function windows(period: InsightPeriod, at: number, from?: string, to?: string) {
  if (period === "all") return { lo: 0, hi: at, plo: 0, phi: 0 };
  if (period === "today") { const lo = Math.floor((at + VN) / DAY) * DAY - VN; return { lo, hi: at, plo: lo - DAY, phi: at - DAY }; }
  if (period === "custom") {
    const lo = from ? Date.parse(from + "T00:00:00Z") - VN : 0, hi = Math.min(to ? Date.parse(to + "T00:00:00Z") - VN + DAY - 1 : at, at);
    return lo ? { lo, hi, plo: lo - (hi - lo), phi: lo } : { lo: 0, hi, plo: 0, phi: 0 };
  }
  const d = (period === "30" ? 30 : 7) * DAY;
  return { lo: at - d, hi: at, plo: at - 2 * d, phi: at - d };
}

function compute({ db, now }: Pick<Ctx, "db" | "now">, merchants: MerchantsRepo, q: InsightQuery) {
  const period = q.period ?? "7", at = now().getTime(), w = windows(period, at, q.from, q.to), iso = (t: number) => new Date(t).toISOString();
  const all = merchants.rows();
  const provinces = [...new Set(all.map(m => m.province).filter(Boolean))].sort((a, b) => a.localeCompare(b, "vi"));
  const ms = all.filter(m => (!q.group || m.group === q.group) && (!q.province || m.province === q.province));
  const ids = JSON.stringify(ms.map(m => m.id)), IN = "IN (SELECT value FROM json_each(?))";

  // 3 statements ngoài merchants.rows()
  const calls = rows<Call>(db, `SELECT c.id, c.merchant_id AS mid, c.started_at AS at, json_extract(c.quality, '$.topic') AS topic, c.sentiment, ${EFFECTIVE("outcome")} AS outcome,
      json_extract(c.quality, '$.insight') AS insight, (SELECT m.id_last4 FROM merchants m WHERE m.id = c.merchant_id) AS last4
    FROM calls c WHERE c.quality IS NOT NULL AND c.merchant_id ${IN} AND c.started_at >= ? AND c.started_at <= ? ORDER BY c.started_at, c.id`, ids, iso(w.plo), iso(at));
  const replies = rows<{ mid: string; at: string }>(db, `SELECT merchant_id AS mid, at FROM touchpoints WHERE "trigger" = 'noti_response' AND merchant_id ${IN} AND at >= ? AND at <= ?`, ids, iso(w.plo), iso(at));
  const leaving = rows<{ mid: string; at: string }>(db, `SELECT merchant_id AS mid, created_at AS at FROM handoffs WHERE to_team = 'RETENTION' AND merchant_id ${IN} AND created_at >= ? AND created_at <= ?`, ids, iso(w.plo), iso(at));

  function measure(lo: number, hi: number, closed: boolean) {
    const inside = (t: string) => { const x = Date.parse(t); return x >= lo && (closed ? x <= hi : x < hi); };
    const cs = calls.filter(c => inside(c.at)), last = new Map<string, Call>(), byTopic = new Map<CallTopic, Map<string, Call>>();
    for (const c of cs) { // ascending: the latest call per merchant (and per merchant + topic) wins
      last.set(c.mid, c);
      if (c.topic && c.topic !== "check_in") { let t = byTopic.get(c.topic); if (!t) byTopic.set(c.topic, t = new Map()); t.set(c.mid, c); }
    }
    const spoke = new Set([...last.keys(), ...replies.filter(r => inside(r.at)).map(r => r.mid)]);
    const raised = new Set<string>(), open = new Set<string>();
    for (const t of byTopic.values()) for (const [m, c] of t) { raised.add(m); if (c.outcome !== "resolved") open.add(m); }
    // rời bỏ: chuyển nhóm Giữ chân; khiếu nại mà cuộc gọi gần nhất tiêu cực; giao dịch giảm mà cuộc gọi gần nhất tiêu cực
    const churn = new Map<ChurnReason, Map<string, Hit>>([["leave", new Map()], ["complaint", new Map()], ["revenue", new Map()]]);
    for (const l of leaving) if (inside(l.at)) churn.get("leave")!.set(l.mid, { at: l.at, call: last.get(l.mid) });
    for (const [topic, reason] of [["complaint", "complaint"], ["txn_drop", "revenue"]] as const)
      for (const [m, c] of byTopic.get(topic) ?? []) if (c.sentiment === "negative") churn.get(reason)!.set(m, { at: c.at, call: c });
    const churned = new Set([...churn.values()].flatMap(r => [...r.keys()]));
    return { cs, last, byTopic, spoke, raised, open, churn, churned, negative: [...last.values()].filter(c => c.sentiment === "negative").length };
  }
  const cur = measure(w.lo, w.hi, true), prev = measure(w.plo, w.phi, false), hasBefore = prev.cs.length > 0 || prev.spoke.size > 0;
  const say = (c?: Call) => c?.insight ? clean(c.insight, c.last4 ?? undefined) : null;
  return { period, at, iso, ms, provinces, cur, prev, hasBefore, say };
}

export function merchantInsights(ctx: Pick<Ctx, "db" | "now">, merchants: MerchantsRepo, q: InsightQuery = {}): MerchantInsightsView {
  const { period, at, iso, ms, provinces, cur, prev, hasBefore, say } = compute(ctx, merchants, q);
  const pair = (n: number, base: number, b: number, bBase: number): InsightPair => ({ now: n, base, before: hasBefore ? b : null, beforeBase: bBase });
  const problems = [...cur.byTopic].map(([topic, t]) => {
    const latest = [...t.values()].sort((a, b) => b.at.localeCompare(a.at));
    return { topic, merchants: t.size, before: hasBefore ? prev.byTopic.get(topic)?.size ?? 0 : null,
      negative: latest.filter(c => c.sentiment === "negative").length, unresolved: latest.filter(c => c.outcome !== "resolved").length, sample: say(latest[0]) };
  }).sort((a, b) => b.merchants - a.merchants || a.topic.localeCompare(b.topic));
  return {
    period, asOf: iso(at), merchants: ms.length, provinces, hasBefore,
    health: {
      spoke: pair(cur.spoke.size, ms.length, prev.spoke.size, ms.length),
      negative: pair(cur.negative, cur.last.size, prev.negative, prev.last.size),
      churn: pair(cur.churned.size, ms.length, prev.churned.size, ms.length),
      open: pair(cur.open.size, cur.raised.size, prev.open.size, prev.raised.size),
    },
    problems, checkInOnly: [...cur.last.keys()].filter(m => !cur.raised.has(m)).length,
    churn: [...cur.churn].map(([reason, m]) => ({ reason, merchants: m.size, before: hasBefore ? prev.churn.get(reason)!.size : null,
      sample: say([...m.values()].map(h => h.call).find(Boolean)) })).filter(r => r.merchants > 0).sort((a, b) => b.merchants - a.merchants),
  };
}

/** Merchant của một vấn đề hoặc một lý do rời bỏ trong kỳ, mới nhất trước, theo trang (mặc định 20 dòng). */
export function merchantInsightsList(ctx: Pick<Ctx, "db" | "now">, merchants: MerchantsRepo, q: InsightListQuery): MerchantInsightsList {
  const { ms, cur, say } = compute(ctx, merchants, q), size = Math.min(100, Math.max(1, q.size ?? 20)), page = Math.max(1, q.page ?? 1);
  const hits: [string, Hit][] = q.kind === "problem" ? [...cur.byTopic.get(q.key as CallTopic) ?? []].map(([m, c]) => [m, { at: c.at, call: c }])
    : [...cur.churn.get(q.key as ChurnReason) ?? []];
  const byId = new Map(ms.map(m => [m.id, m]));
  const sorted = hits.sort((a, b) => b[1].at.localeCompare(a[1].at) || a[0].localeCompare(b[0]));
  return { total: sorted.length, page, size, items: sorted.slice((page - 1) * size, page * size).map(([id, h]) => {
    const m = byId.get(id)!;
    return { merchantId: id, storeName: m.storeName, province: m.province, group: m.group, at: h.at, outcome: h.call?.outcome ?? null, sentiment: h.call?.sentiment ?? null, insight: say(h.call), callId: h.call?.id ?? null };
  }) };
}
