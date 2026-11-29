import { CONFIG, type RuleConfig } from "./config.js";

// PIC table from the PRD: business team name and who it escalates to
const TEAM: Record<keyof RuleConfig["slaMinutes"], [string, string]> = { CS_PAYMENT: ["CS thanh toán", "Trưởng nhóm CS"], RISK: ["Rủi ro", "Trưởng nhóm Rủi ro"], CS: ["CS chung", "Trưởng nhóm CS"],
  RETENTION: ["Giữ chân khách hàng", "Trưởng nhóm Giữ chân khách hàng"], FO: ["FO khu vực", "Quản lý FO vùng"], TELESALE: ["CS", "Trưởng nhóm CS"], INCIDENT_P1: ["Ops trực", "Trưởng ca Ops"] };
export const slaFor = (to: keyof RuleConfig["slaMinutes"], cfg: RuleConfig = CONFIG) => ({ minutes: cfg.slaMinutes[to], team: TEAM[to][0], escalateTo: TEAM[to][1] });
