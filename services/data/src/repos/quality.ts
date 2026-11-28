import { judgeAgreement, noticeOutcome, ticketOutcome, type CallJudge, type CallOutcome, type CallQuality, type CallReview, type CallReviewBody, type CallTopic, type DashboardView, type InsightsView, type QualityStats, type ResolutionRow, type Sentiment, type TicketInsight } from "@mca/shared";
import { HttpErr, row, rows, run, type Ctx } from "./ctx.js";
import { clean } from "../pii.js";

const DAY = 86_400_000;
/** Người chấm thắng điểm AI: one SQL expression per field (calls.review / calls.quality JSON). */
export const EFFECTIVE = (field: "outcome" | "rating" | "handling" | "communication") => `coalesce(json_extract(review, '$.${field}'), json_extract(quality, '$.${field}'))`;
const SENTIMENTS: Sentiment[] = ["positive", "neutral", "negative"];
const vnDay = (iso: string) => new Date(Date.parse(iso) + 7 * 3_600_000).toISOString().slice(0, 10);
const WATCH_LIMIT = 8, RECENT_LIMIT = 10, DAYS = 14;

/** Chất lượng 29/11: người chấm lại, số liệu Dashboard (phủ merchant bị ảnh hưởng, giải quyết theo kênh, chất lượng) và trang Insight. Each read is one statement. */
export function qualityRepo({ db, now }: Ctx) {
  const since = (days = 30) => new Date(now().getTime() - days * DAY).toISOString();
  function stats(from: string): QualityStats {
    const r = row<Omit<QualityStats, "sentiment"> & Record<Sentiment, number | null>>(db, `SELECT count(*) AS scored, coalesce(sum(review IS NOT NULL), 0) AS reviewed,
      round(avg(${EFFECTIVE("rating")}), 1) AS rating, round(avg(${EFFECTIVE("handling")}), 1) AS handling, round(avg(${EFFECTIVE("communication")}), 1) AS communication,
      round(avg(satisfaction), 1) AS satisfaction, sum(sentiment = 'positive') AS positive, sum(sentiment = 'neutral') AS neutral, sum(sentiment = 'negative') AS negative
      FROM calls WHERE quality IS NOT NULL AND started_at >= ?`, from)!;
    const { positive, neutral, negative, ...rest } = r;
    // đánh giá độc lập 29/11: calls scored by both the judge and a person (1 statement)
    const pairs = rows<{ judge: string; review: string }>(db, "SELECT judge, review FROM calls WHERE judge IS NOT NULL AND review IS NOT NULL AND started_at >= ?", from)
      .map(p => ({ judge: JSON.parse(p.judge) as CallJudge, review: JSON.parse(p.review) as CallReview }));
    return { ...rest, sentiment: { positive: positive ?? 0, neutral: neutral ?? 0, negative: negative ?? 0 }, agreement: judgeAgreement(pairs) };
  }

  return {
    /** POST /calls/:id/review: stores who scored, when, the scores and the note (replaces an earlier human score). */
    review(callId: string, b: CallReviewBody): CallReview {
      const c = row<{ ended: number }>(db, "SELECT ended FROM calls WHERE id = ?", callId);
      if (!c) throw new HttpErr(404, "not_found");
      if (!c.ended) throw new HttpErr(409, "call_open", "Cuộc gọi chưa kết thúc, chấm sau khi cuộc gọi xong");
      const review: CallReview = { ...b, at: now().toISOString() };
      run(db, "UPDATE calls SET review = ? WHERE id = ?", JSON.stringify(review), callId);
      return review;
    },

    /** Đánh giá độc lập 29/11: stores the judge's scores on a finished call; reasons pass the same masking as every stored text (căn cước, OTP, account, phone). 2 statements. */
    saveJudge(callId: string, j: Omit<CallJudge, "at">): boolean {
      const c = row<{ last4: string | null }>(db, "SELECT m.id_last4 AS last4 FROM calls c LEFT JOIN merchants m ON m.id = c.merchant_id WHERE c.id = ? AND c.ended = 1", callId);
      if (!c) return false;
      const scores = Object.fromEntries(Object.entries(j.scores).map(([k, v]) => [k, { score: v.score, reason: clean(v.reason, c.last4 ?? undefined) }]));
      run(db, "UPDATE calls SET judge = ? WHERE id = ?", JSON.stringify({ ...j, scores, at: now().toISOString() }), callId);
      return true;
    },

    /** Dashboard rows, 30 days: coverage of incident-affected merchants, resolution by channel, quality + sentiment. 3 statements. */
    dashboard(): Pick<DashboardView, "affected" | "resolution" | "quality"> {
      const from = since();
      // incident touches are stored with proactive = 0 (schedules), so count by incident_id; "cared" = a two-way or confirmed outcome
      const affected = row<DashboardView["affected"]>(db, `WITH aff AS (SELECT DISTINCT im.merchant_id AS mid, im.incident_id AS iid FROM incident_merchants im JOIN incidents i ON i.id = im.incident_id
          WHERE i.status NOT IN ('PENDING_APPROVAL', 'REJECTED') AND i.created_at >= ?)
        SELECT count(DISTINCT mid) AS merchants,
          count(DISTINCT CASE WHEN EXISTS(SELECT 1 FROM touchpoints t WHERE t.merchant_id = aff.mid AND t.incident_id = aff.iid) THEN mid END) AS reached,
          count(DISTINCT CASE WHEN EXISTS(SELECT 1 FROM touchpoints t WHERE t.merchant_id = aff.mid AND t.incident_id = aff.iid
            AND t.outcome IN ('opened', 'self_done', 'completed', 'connected', 'visited', 'done_by_agent')) THEN mid END) AS cared FROM aff`, from)!;
      const tally = new Map<ResolutionRow["channel"], ResolutionRow>((["notice", "ai_call", "telesale", "field"] as const).map(channel => [channel, { channel, resolved: 0, inProgress: 0, unresolved: 0 }]));
      const add = (channel: ResolutionRow["channel"], o: CallOutcome | undefined, n: number) => {
        const t = tally.get(channel)!;
        if (o === "resolved") t.resolved += n; else if (o === "unresolved") t.unresolved += n; else if (o === "in_progress") t.inProgress += n;
      };
      for (const r of rows<{ k: string; a: string | null; b: string | null; n: number }>(db, `
        SELECT 'notice' AS k, outcome AS a, CASE WHEN incident_id IS NOT NULL OR "trigger" = 'incident' THEN '1' END AS b, count(*) AS n FROM touchpoints WHERE channel IN ('in_app', 'soundbox') AND at >= ?1 GROUP BY 2, 3
        UNION ALL SELECT 'ai_call', ${EFFECTIVE("outcome")}, NULL, count(*) FROM calls WHERE started_at >= ?1 AND quality IS NOT NULL GROUP BY 2
        UNION ALL SELECT to_team, status, done_result, count(*) FROM handoffs WHERE to_team IN ('TELESALE', 'FO') AND created_at >= ?1 GROUP BY 1, 2, 3`, from)) {
        if (r.k === "notice") add("notice", noticeOutcome(r.a, r.b === "1"), r.n);
        else if (r.k === "ai_call") add("ai_call", r.a as CallOutcome, r.n);
        else add(r.k === "FO" ? "field" : "telesale", ticketOutcome(r.a ?? "open", r.b), r.n);
      }
      return { affected, resolution: [...tally.values()], quality: stats(from) };
    },

    /** Trang Insight: topics and watch list over 30 days, sentiment per VN day over 14 days. 3 statements. */
    insights(): InsightsView {
      const from = since(), at = now();
      const topics = rows<InsightsView["topics"][number]>(db, `SELECT json_extract(quality, '$.topic') AS topic, count(*) AS calls, coalesce(sum(sentiment = 'negative'), 0) AS negative,
        coalesce(sum(${EFFECTIVE("outcome")} = 'unresolved'), 0) AS unresolved FROM calls WHERE quality IS NOT NULL AND started_at >= ? GROUP BY 1 ORDER BY calls DESC, topic`, from);
      const days = new Map(Array.from({ length: DAYS }, (_, k) => {
        const d = vnDay(new Date(at.getTime() - (DAYS - 1 - k) * DAY).toISOString());
        return [d, { date: d, positive: 0, neutral: 0, negative: 0 }];
      }));
      for (const r of rows<{ d: string; s: Sentiment; n: number }>(db, `SELECT date(started_at, '+7 hours') AS d, sentiment AS s, count(*) AS n FROM calls
        WHERE quality IS NOT NULL AND sentiment IS NOT NULL AND started_at >= ? AND started_at <= ? GROUP BY 1, 2`, since(DAYS), at.toISOString())) {
        const day = days.get(r.d); if (day && SENTIMENTS.includes(r.s)) day[r.s] += r.n;
      }
      // newest scored calls; a merchant is watched when its LATEST scored call is unresolved, negative or rated ≤ 2 (a later good call clears it)
      const calls = rows<{ callId: string; merchantId: string; storeName: string; at: string; sentiment: Sentiment | null; outcome: CallOutcome; rating: number; quality: string }>(db,
        `SELECT c.id AS callId, c.merchant_id AS merchantId, m.store_name AS storeName, c.started_at AS at, c.sentiment, ${EFFECTIVE("outcome")} AS outcome, ${EFFECTIVE("rating")} AS rating, c.quality
         FROM calls c JOIN merchants m ON m.id = c.merchant_id WHERE c.quality IS NOT NULL AND c.started_at >= ? AND c.started_at <= ? ORDER BY c.started_at DESC, c.id LIMIT 300`, from, at.toISOString());
      const seen = new Set<string>(), watch: InsightsView["watch"] = [];
      let watchTotal = 0; // review 29/11: the card shows every watched merchant, the table the first WATCH_LIMIT
      for (const c of calls) {
        if (seen.has(c.merchantId)) continue;
        seen.add(c.merchantId);
        const reasons = [c.outcome === "unresolved" && "Chưa giải quyết", c.sentiment === "negative" && "Cảm xúc tiêu cực", c.rating <= 2 && `Điểm ${c.rating}/5`].filter((x): x is string => !!x);
        if (reasons.length) watchTotal++;
        if (reasons.length && watch.length < WATCH_LIMIT) watch.push({ merchantId: c.merchantId, storeName: c.storeName, callId: c.callId, at: c.at, reasons, insight: (JSON.parse(c.quality) as CallQuality).insight });
      }
      const shown = new Set<string>(); // the same merchant + insight twice (repeated scripted calls) shows once
      const recent = calls.map(({ quality, ...c }) => { const q = JSON.parse(quality) as CallQuality; return { ...c, insight: q.insight, topic: q.topic as CallTopic }; })
        .filter(c => !shown.has(c.merchantId + c.insight) && !!shown.add(c.merchantId + c.insight)).slice(0, RECENT_LIMIT);
      return { quality: stats(from), topics, sentimentDaily: [...days.values()], watch, watchTotal, recent };
    },

    /** Hồ sơ ticket: the insight of the ticket's own call, else of the merchant's newest scored call. One statement for all rows. */
    ticketInsights(hs: { id: number }[]): Map<number, TicketInsight> {
      if (!hs.length) return new Map();
      return new Map(rows<{ hid: number; callId: string; at: string; quality: string; review: string | null; sentiment: Sentiment | null; own: number }>(db, `SELECT h.id AS hid, c.id AS callId, c.started_at AS at, c.quality, c.review, c.sentiment, c.id IN (coalesce(h.call_id, ''), coalesce(h.linked_call_id, '')) AS own
        FROM handoffs h JOIN calls c ON c.id = coalesce(
          (SELECT id FROM calls WHERE id IN (h.call_id, h.linked_call_id) AND quality IS NOT NULL ORDER BY started_at DESC LIMIT 1),
          (SELECT id FROM calls WHERE merchant_id = h.merchant_id AND quality IS NOT NULL ORDER BY started_at DESC LIMIT 1))
        WHERE h.id IN (SELECT value FROM json_each(?))`, JSON.stringify(hs.map(h => h.id))).map(r => {
        const q = JSON.parse(r.quality) as CallQuality, h = r.review ? JSON.parse(r.review) as CallReview : null;
        return [r.hid, { callId: r.callId, at: r.at, text: q.insight, outcome: h?.outcome ?? q.outcome, sentiment: r.sentiment, rating: h?.rating ?? q.rating, own: !!r.own }];
      }));
    },
  };
}
export type QualityRepo = ReturnType<typeof qualityRepo>;
