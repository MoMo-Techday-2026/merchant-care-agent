import { describe, it, expect } from "vitest";
import { demoNow } from "@mca/shared";
import { openDb } from "../db.js";

describe("views.dashboard", () => {
  it("tổng khớp rows(); coverage loại holdout; minh họa chỉ nằm dưới illustrative", () => {
    const db = openDb(":memory:"), rs = db.repos.merchants.rows(), v = db.repos.views.dashboard();
    expect(v.groups.A + v.groups.B + v.groups.C).toBe(rs.length);
    expect(v.groups.C).toBe(rs.filter(r => r.group === "C").length);
    expect(v.review).toBe(rs.filter(r => r.needsReview).length);
    expect(v.touchesPlanned.ai_call + v.touchesPlanned.in_app).toBe(rs.filter(r => r.touch).length);
    expect(v.coverage30.eligible).toBe(rs.filter(r => !r.flags.includes("HOLDOUT")).length);
    expect(v.coverage30.cared).toBeGreaterThan(0); expect(v.coverage30.cared).toBeLessThanOrEqual(v.coverage30.eligible);
    expect(v.incidentsActive).toBe(2);
    expect(Object.keys(v)).toEqual(["groups", "review", "coverage30", "handoffs", "incidentsActive", "touchesPlanned", "illustrative"]);
    expect(v.illustrative.churnCaredVsHoldout).toEqual({ cared: 0, holdout: 11.1 });
  });
  it("handoff quá SLA khi now vượt sla_due_at", () => {
    let t = demoNow(); const db = openDb(":memory:", () => t);
    const before = db.repos.views.dashboard().handoffs;
    expect(before.open).toBe(4);
    const h = db.repos.handoffs.add({ merchantId: "M-H00001", to: "CS_PAYMENT", reason: "tiền treo", summary: "2 triệu" });
    expect(db.repos.views.dashboard().handoffs).toEqual({ open: 5, overdue: before.overdue });
    t = new Date(Date.parse(h.slaDueAt) + 60_000);
    const after = db.repos.views.dashboard().handoffs;
    expect(after.open).toBe(5); expect(after.overdue).toBeGreaterThan(before.overdue);
    expect(after.overdue).toBe(db.repos.handoffs.list(true).filter(x => x.overdue).length);
  });
});
