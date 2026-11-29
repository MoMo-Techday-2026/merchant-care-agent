import type { DashboardView, Group } from "@mca/shared";
import { rows, type Ctx } from "./ctx.js";
import type { HandoffsRepo } from "./handoffs.js";
import type { IncidentsRepo } from "./incidents.js";
import type { MerchantsRepo } from "./merchants.js";
import type { QualityRepo } from "./quality.js";
import { careList, careView, type CareListQuery } from "./care.js";
import { merchantInsights, merchantInsightsList, type InsightListQuery, type InsightQuery } from "./merchantInsights.js";
import { timeline } from "./timeline.js";

const DAY = 86400000;
const REACHED = "('completed','connected','escalated','visited','opened','sent','played','self_done','not_done','not_done_no_call')";

export function viewsRepo({ db, now }: Ctx, merchants: MerchantsRepo, handoffs: HandoffsRepo, incidents: IncidentsRepo, quality: QualityRepo) {
  return {
    dashboard(): DashboardView {
      const at = now(), rs = merchants.rows();
      const groups: Record<Group, number> = { A: 0, B: 0, C: 0 }, touchesPlanned: DashboardView["touchesPlanned"] = { ai_call: 0, in_app: 0 };
      for (const r of rs) { groups[r.group]++; if (r.touch) touchesPlanned[r.touch.channel]++; }
      // PRD coverage: a proactive touch that reached the merchant in the last 30 days; holdout is excluded from both sides
      const cared = new Set(rows<{ id: string }>(db, `SELECT DISTINCT merchant_id AS id FROM touchpoints WHERE proactive = 1 AND outcome IN ${REACHED} AND at >= ? AND at <= ?`,
        new Date(at.getTime() - 30 * DAY).toISOString(), at.toISOString()).map(r => r.id));
      const eligible = rs.filter(r => !r.flags.includes("HOLDOUT"));
      const coverageByStage: DashboardView["coverageByStage"] = {};
      for (const merchant of eligible) {
        const stage = coverageByStage[merchant.stage] ??= { cared: 0, eligible: 0 };
        stage.eligible++;
        if (cared.has(merchant.id)) stage.cared++;
      }
      return { groups, review: rs.filter(r => r.needsReview).length,
        coverage30: { cared: eligible.filter(r => cared.has(r.id)).length, eligible: eligible.length }, coverageByStage,
        // chất lượng 29/11: the hard-coded churn card and the "0 phút" first-touch card are gone; every number below is computed from the DB
        handoffs: handoffs.counts(at), incidentsActive: incidents.active(), touchesPlanned, ...quality.dashboard() };
    },
    /** Trang Thống kê: lọc theo ngày onboard (YYYY-MM-DD, giờ Việt Nam); bỏ trống = mọi merchant, tính đến hiện tại. */
    care: (range: { from?: string; to?: string } = {}) => careView({ db, now }, merchants, range),
    /** Một ô ở chỉ số chính, lọc và phân trang ở server. */
    careList: (q: CareListQuery) => careList({ db, now }, merchants, q),
    /** Trang Insight khách hàng: kỳ hôm nay / 7 / 30 ngày, lọc nhóm A/B/C và khu vực. */
    merchantInsights: (q: InsightQuery = {}) => merchantInsights({ db, now }, merchants, q),
    /** Bấm một vấn đề hoặc lý do rời bỏ: danh sách merchant theo trang. */
    merchantInsightsList: (q: InsightListQuery) => merchantInsightsList({ db, now }, merchants, q),
    /** Tab Hành trình của một merchant; null khi không có merchant. */
    timeline: (merchantId: string) => timeline({ db, now }, merchantId),
  };
}
export type ViewsRepo = ReturnType<typeof viewsRepo>;
