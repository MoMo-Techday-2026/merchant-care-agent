import type { DashboardView, Group } from "@mca/shared";
import { rows, type Ctx } from "./ctx.js";
import type { HandoffsRepo } from "./handoffs.js";
import type { IncidentsRepo } from "./incidents.js";
import type { MerchantsRepo } from "./merchants.js";

const DAY = 86400000;
/** M5: Lộc's scripted Hub dashboard (hub/docs/implementation-notes.md): churn 30 days after an incident, cared 0/6 vs holdout 1/9, in %. Not measured: shown only with the "minh họa" badge. */
const CHURN_CARED_VS_HOLDOUT = { cared: 0, holdout: 11.1 };

export function viewsRepo({ db, now }: Ctx, merchants: MerchantsRepo, handoffs: HandoffsRepo, incidents: IncidentsRepo) {
  return {
    dashboard(): DashboardView {
      const at = now(), rs = merchants.rows();
      const groups: Record<Group, number> = { A: 0, B: 0, C: 0 }, touchesPlanned = { ai_call: 0, in_app: 0 };
      for (const r of rs) { groups[r.group]++; if (r.touch) touchesPlanned[r.touch.channel]++; }
      // PRD coverage: a proactive touch that reached the merchant in the last 30 days; holdout is excluded from both sides
      const cared = new Set(rows<{ id: string }>(db, `SELECT DISTINCT merchant_id AS id FROM touchpoints WHERE proactive = 1 AND outcome IN ('completed','visited','opened','sent','played') AND at >= ? AND at <= ?`,
        new Date(at.getTime() - 30 * DAY).toISOString(), at.toISOString()).map(r => r.id));
      const eligible = rs.filter(r => !r.flags.includes("HOLDOUT"));
      return { groups, review: rs.filter(r => r.needsReview).length, coverage30: { cared: eligible.filter(r => cared.has(r.id)).length, eligible: eligible.length },
        handoffs: handoffs.counts(at), incidentsActive: incidents.active(), touchesPlanned, illustrative: { churnCaredVsHoldout: CHURN_CARED_VS_HOLDOUT } };
    },
  };
}
export type ViewsRepo = ReturnType<typeof viewsRepo>;
