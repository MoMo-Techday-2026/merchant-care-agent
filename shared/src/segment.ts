import { CONFIG, type RuleConfig } from "./config.js";
import type { MerchantProfile, SegmentResult } from "./types.js";

const HIGH = 0.9, LOW = 0.6;

function byRules(m: MerchantProfile, now: Date, cfg: RuleConfig): SegmentResult {
  const { success180, fail180, foVisits180 } = m.selfServe;
  const hasHistory = success180 + fail180 + foVisits180 > 0;
  const age = m.ownerBirthYear ? now.getFullYear() - m.ownerBirthYear : undefined;
  const ageRule = cfg.useAgeRule && age !== undefined && age >= cfg.ageThreshold && m.appOpenDays30 <= cfg.rareAppDays;
  const inAppActive = m.purchaseChannel === "in_app" && m.appOpenDays30 >= cfg.frequentAppDays;

  if (!hasHistory) {
    if (ageRule) return res("C", "NEW", [`Chủ ví ≥ ${cfg.ageThreshold} tuổi, gần như không mở app`], true);
    if (inAppActive) return res("A", "NEW", ["Tự mua loa qua in-app", `Mở app ${m.appOpenDays30}/30 ngày`], true);
    return res("B", "NEW", ["Chưa có lịch sử tự xử lý; mặc định cần hỗ trợ"], true);
  }
  if (fail180 >= cfg.failureThreshold || foVisits180 >= cfg.foThreshold) {
    const reasons = [];
    if (fail180 >= cfg.failureThreshold) reasons.push(`Hướng dẫn thất bại ${fail180} lần/180 ngày`);
    if (foVisits180 >= cfg.foThreshold) reasons.push(`Từng cần FO ${foVisits180} lần`);
    return res("C", "S1", reasons, false, fail180 === cfg.failureThreshold && foVisits180 === 0);
  }
  if (ageRule) return res("C", "S2", [`Chủ ví ≥ ${cfg.ageThreshold} tuổi, gần như không mở app`], false);
  if (success180 >= cfg.successThreshold) return res("A", "S3", [`Tự xử lý thành công ${success180} lần/180 ngày`], false, success180 === cfg.successThreshold);
  if (inAppActive) return res("A", "S4", ["Tự mua loa qua in-app", `Mở app ${m.appOpenDays30}/30 ngày`], false, m.appOpenDays30 <= cfg.frequentAppDays + 1);
  return res("B", "S5", ["Từng xử lý được khi có hướng dẫn hoặc dùng app ít"], false, success180 === 1 || (m.purchaseChannel === "in_app" && m.appOpenDays30 === cfg.frequentAppDays - 1));
}

export function segment(m: MerchantProfile, now: Date = new Date(), cfg: RuleConfig = CONFIG): SegmentResult {
  const r = byRules(m, now, cfg), o = m.groupOverride;
  // FR-04: a Care-lead override wins until removed; the rule reasons stay visible under it
  return o ? { ...r, group: o.group, reasons: [`Care lead sửa nhóm: ${o.reason}`, ...r.reasons], confidence: 1, insufficientData: false } : r;
}

function res(group: SegmentResult["group"], rule: SegmentResult["rule"], reasons: string[], insufficientData: boolean, nearThreshold = false): SegmentResult {
  return { group, rule, reasons, insufficientData, confidence: insufficientData || nearThreshold ? LOW : HIGH };
}
