import { describe, it, expect } from "vitest";
import { demoNow } from "@mca/shared";
import { openDb } from "../db.js";

describe("views.dashboard", () => {
  it("tổng khớp rows(); coverage loại holdout; không còn thẻ số cứng (churn, phút)", () => {
    const db = openDb(":memory:", demoNow), rs = db.repos.merchants.rows(), v = db.repos.views.dashboard();
    expect(v.groups.A + v.groups.B + v.groups.C).toBe(rs.length);
    expect(v.groups.C).toBe(rs.filter(r => r.group === "C").length);
    expect(v.review).toBe(rs.filter(r => r.needsReview).length);
    expect(v.touchesPlanned.ai_call + v.touchesPlanned.in_app + v.touchesPlanned.telesale).toBe(rs.filter(r => r.touch).length);
    expect(v.touchesPlanned.telesale).toBe(rs.filter(r => r.touch?.channel === "telesale").length); // group C: CS task, never a proactive AI call
    expect(v.coverage30.eligible).toBe(rs.filter(r => !r.flags.includes("HOLDOUT")).length);
    expect(v.coverage30.cared).toBeGreaterThan(0); expect(v.coverage30.cared).toBeLessThanOrEqual(v.coverage30.eligible);
    expect(v.incidentsActive).toBe(2);
    expect(Object.keys(v)).toEqual(["groups", "review", "coverage30", "coverageByStage", "handoffs", "incidentsActive", "touchesPlanned", "affected", "resolution", "quality"]);
    expect(JSON.stringify(v)).not.toMatch(/illustrative|churn|firstTouch/);
  });
  it("handoff quá SLA khi now vượt sla_due_at", () => {
    let t = demoNow(); const db = openDb(":memory:", () => t);
    const before = db.repos.views.dashboard().handoffs;
    expect(before.open).toBe(10); // 4 Lộc + 6 open seed tickets
    const h = db.repos.handoffs.add({ merchantId: "M-H00001", to: "CS_PAYMENT", reason: "tiền treo", summary: "2 triệu" });
    expect(db.repos.views.dashboard().handoffs).toEqual({ open: 11, overdue: before.overdue });
    t = new Date(Date.parse(h.slaDueAt) + 60_000);
    const after = db.repos.views.dashboard().handoffs;
    expect(after.open).toBe(11); expect(after.overdue).toBeGreaterThan(before.overdue);
    expect(after.overdue).toBe(db.repos.handoffs.list(false).filter(x => x.overdue).length); // QC O7: claimed tickets run late too
  });
  it("statement budget: < 50 statements per dashboard (each is a round trip on a shared remote DB)", () => {
    const db = openDb(":memory:", demoNow), raw = db.raw as unknown as { prepare: (s: string) => Record<string, (...a: unknown[]) => unknown> }, prepare = raw.prepare.bind(raw);
    let n = 0;
    raw.prepare = (sql: string) => { const st = prepare(sql); for (const m of ["get", "all", "run"]) { const f = st[m]!.bind(st); st[m] = (...a: unknown[]) => (n++, f(...a)); } return st; };
    db.repos.views.dashboard();
    expect(n).toBeLessThan(50);
  });
});

it("dashboard: phủ merchant bị ảnh hưởng theo incident_id (tiếp cận / chăm sóc xong) và phủ theo chặng", () => {
  const at = demoNow();
  const db = openDb(":memory:", () => at);
  try {
    const {incidents,views}=db.repos;
    const draft=incidents.create({title:"Mất kết nối loa", description:"", severity:"P2", system:"SOUNDBOX_NOTIFY",
      scope:{merchantIds:["M-H00001"]}, startedAt:new Date(at.getTime()-60*60000).toISOString(), approvedMessage:"Đang khắc phục",
      soundboxText:"Loa có thể báo chậm", inapp:{title:"Mất kết nối loa",body:"MoMo đang khắc phục"}, by:"Ops"}, "dashboard-incident");
    const inc=incidents.approve(draft.id,{action:"approve",expectedVersion:1,by:"PIC"});
    const baseline=views.dashboard().affected;
    expect(baseline.reached).toBeLessThanOrEqual(baseline.merchants); expect(baseline.cared).toBeLessThanOrEqual(baseline.reached);
    db.raw.prepare("DELETE FROM touchpoints WHERE merchant_id = 'M-H00001' AND incident_id = ?").run(inc.id);
    const fresh=views.dashboard().affected;
    const put=db.raw.prepare("INSERT INTO touchpoints(merchant_id, at, channel, trigger, outcome, incident_id) VALUES('M-H00001',?,'ai_call','incident',?,?)");
    put.run(new Date(at.getTime()-50*60000).toISOString(),"no_answer",inc.id);
    const tried=views.dashboard().affected;
    expect(tried).toEqual({ merchants: fresh.merchants, reached: fresh.reached+1, cared: fresh.cared }); // a call attempt reaches, it does not care
    put.run(new Date(at.getTime()-30*60000).toISOString(),"completed",inc.id);
    put.run(new Date(at.getTime()-10*60000).toISOString(),"completed",inc.id);
    const v=views.dashboard();
    expect(v.affected).toEqual({ merchants: fresh.merchants, reached: fresh.reached+1, cared: fresh.cared+1 }); // one merchant, counted once
    expect(Object.values(v.coverageByStage).reduce((sum,c)=>sum+c.eligible,0)).toBe(v.coverage30.eligible);
    expect(Object.values(v.coverageByStage).reduce((sum,c)=>sum+c.cared,0)).toBe(v.coverage30.cared);
  } finally {
    db.close();
  }
});
