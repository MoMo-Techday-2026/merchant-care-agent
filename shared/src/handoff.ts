import { CONFIG, type RuleConfig } from "./config.js";

// PRD PIC table (FR-21)
const TEAM: Record<keyof RuleConfig["slaMinutes"], [string, string]> = { CS_PAYMENT: ["CS thanh toán", "Trưởng nhóm CS"], RISK: ["Rủi ro", "Trưởng nhóm Rủi ro"], CS: ["CS", "Trưởng nhóm CS"],
  RETENTION: ["Retention", "Trưởng nhóm Retention"], FO: ["FO khu vực", "Quản lý FO vùng"], TELESALE: ["Telesale", "Trưởng nhóm CS"], INCIDENT_P1: ["Ops trực", "Trưởng ca Ops"] };
export const slaFor = (to: keyof RuleConfig["slaMinutes"], cfg: RuleConfig = CONFIG) => ({ minutes: cfg.slaMinutes[to], team: TEAM[to][0], escalateTo: TEAM[to][1] });
