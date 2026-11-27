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
    expect(Object.keys(v)).toEqual(["groups", "review", "coverage30", "coverageByStage", "firstTouch", "handoffs", "incidentsActive", "touchesPlanned", "illustrative"]);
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

it("dashboard đo lượt đầu tiên từ touchpoint đã hoàn thành và phủ theo chặng", () => {
  const at = demoNow();
  const db = openDb(":memory:", () => at);
  try {
    const {incidents,views}=db.repos;
    const draft=incidents.create({title:"Mất kết nối loa", description:"", severity:"P2", system:"SOUNDBOX_NOTIFY",
      scope:{merchantIds:["M-H00001"]}, startedAt:new Date(at.getTime()-60*60000).toISOString(), approvedMessage:"Đang khắc phục",
      soundboxText:"", inapp:{title:"",body:""}, by:"Ops"}, "dashboard-incident");
    const inc=incidents.approve(draft.id,{action:"approve",expectedVersion:1,by:"PIC"});
    const baseline=views.dashboard().firstTouch;
    const put=db.raw.prepare("INSERT INTO touchpoints(merchant_id, at, channel, trigger, outcome, incident_id) VALUES('M-H00001',?,'ai_call','incident',?,?)");
    put.run(new Date(at.getTime()-50*60000).toISOString(),"failed",inc.id);
    put.run(new Date(at.getTime()-30*60000).toISOString(),"completed",inc.id);
    put.run(new Date(at.getTime()-10*60000).toISOString(),"completed",inc.id);
    const v=views.dashboard();
    expect(v.firstTouch.incidents).toBe(baseline.incidents+1);
    expect(v.firstTouch.meanMinutes).toBeCloseTo(((baseline.meanMinutes??0)*baseline.incidents+30)/v.firstTouch.incidents, 0);
    expect(Object.values(v.coverageByStage).reduce((sum,c)=>sum+c.eligible,0)).toBe(v.coverage30.eligible);
    expect(Object.values(v.coverageByStage).reduce((sum,c)=>sum+c.cared,0)).toBe(v.coverage30.cared);
  } finally {
    db.close();
  }
});
