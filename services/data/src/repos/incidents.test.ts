import { expect, it } from "vitest";
import request from "supertest";
import { demoNow, planTouch } from "@mca/shared";
import { createDataApp } from "../app.js";
import { openDb } from "../db.js";

const input = {
  title: "Loa mất kết nối do nhà mạng", description: "Đang kiểm tra đường truyền",
  system: "TELCO_SIM", severity: "P1", scope: { merchantIds: ["M-H00001"] },
  etaText: "14:00", approvedMessage: "MoMo đang xử lý", soundboxText: "Loa có thể báo chậm", inapp: { title: "Loa mất kết nối", body: "MoMo đang xử lý" }, by: "Ops A",
};
const access = { "x-access-code": "demo" };

it("feedback 29/11: speaker and in-app-opened counts come from the care log; seed timeline steps read as words, never 'status'", () => {
  const db = openDb(":memory:", demoNow);
  try {
    const inc = db.repos.incidents.get("INC-2026-1125-01")!;
    expect(inc.progress).toMatchObject({ soundboxPlayed: 11, inappOpened: 7, inappSent: 11 });
    expect(inc.timeline.map(t => t.label)).toEqual(["Monitoring phát hiện sự cố", "Bắt đầu thông báo merchant"]);
    expect(inc.timeline.every(t => t.reason === null)).toBe(true);
  } finally {
    db.close();
  }
});

it("duyệt incident theo phạm vi, chống duyệt trùng và tạo ca P1 đúng SLA", async () => {
  let now = demoNow();
  const db = openDb(":memory:", () => now);
  try {
    const app = request(createDataApp({ db, accessCode: "demo", internalToken: "token" }));
    const path = "/api/v1/incidents";
    await app.post(path).set("Idempotency-Key", "demo-1").send(input).expect(401);
    const create = (body: object) => app.post(path).set(access).set("Idempotency-Key", "demo-1").send(body);
    const { body: created } = await create(input).expect(200);
    // waiting for approval: the count shows who the scope covers (nothing attached yet, so no merchant has the incident open)
    expect(created).toMatchObject({ status: "PENDING_APPROVAL", version: 1, affectedMerchantIds: ["M-H00001"], affectedCount: 1, timeline: [{ by: "Ops A" }] });
    expect(db.repos.profile.get("M-H00001")!.openIncident).toBeUndefined();
    expect((await create(input).expect(200)).body.id).toBe(created.id);
    await create({ ...input, title: "Nội dung khác" }).expect(409, { error: "duplicate" });

    const approve = (body: object) => app.post(path + "/" + created.id + "/approve").set(access).send(body);
    await approve({ action: "approve", expectedVersion: 1, by: "Ops A" }).expect(409, { error: "self_approval" });
    await approve({ action: "changes", expectedVersion: 1, by: "PIC B", reason: "Cần bổ sung thời gian dự kiến" }).expect(200);
    await approve({ action: "approve", expectedVersion: 1, by: "PIC B" }).expect(409, { error: "version_conflict" });
    const { body: approved } = await approve({ action: "approve", expectedVersion: 2, by: "PIC B", message: "Loa sẽ kết nối lại lúc 14:00." }).expect(200);
    expect(approved).toMatchObject({ status: "NOTIFYING", affectedMerchantIds: ["M-H00001"], affectedCount: 1, version: 3 });
    expect(db.repos.profile.get("M-H00001")!.openIncident?.approvedMessage).toBe("Loa sẽ kết nối lại lúc 14:00.");
    expect(planTouch(db.repos.profile.get("M-H00001")!, now).touch?.trigger).toBe("incident");
    expect(db.repos.profile.get("M-H00002")!.openIncident).toBeUndefined();
    expect(db.repos.handoffs.list(false,"INCIDENT_P1")).toEqual([expect.objectContaining({
      merchantId: "M-H00001", slaDueAt: new Date(now.getTime()+15*60_000).toISOString(),
    })]);
    await approve({ action: "approve", expectedVersion: 3, by: "PIC B" }).expect(409, { error: "bad_transition" });
    expect((await create(input).expect(200)).body.id).toBe(created.id);

    const status = (status: string, expectedVersion: number) => app.post(path + "/" + created.id + "/status").set(access).send({ status, expectedVersion, by: "PIC B" });
    await status("CLOSED",3).expect(409, { error: "bad_transition" });
    await status("RESOLVED",3).expect(200);
    const resolved=now;
    now = new Date(now.getTime() + 49 * 3600_000);
    const merchant=db.repos.profile.get("M-H00001")!;
    expect(merchant.openIncident).toBeUndefined();
    expect(merchant.lastIncidentClosedAt).toBe(resolved.toISOString());
    expect(planTouch(merchant,now).touch?.trigger).toBe("recovery");
    await status("FOLLOWING_UP",4).expect(200);
    await status("CLOSED",5).expect(200);
    const result=(await app.get(path + "/" + created.id).set(access).expect(200)).body;
    expect(result.timeline).toHaveLength(6);
  } finally {
    db.close();
  }
});

it("catalog dùng dữ liệu seed, create kiểm tra scope và reason", async () => {
  const db=openDb(":memory:",demoNow);
  try {
    const app=request(createDataApp({db,accessCode:"demo",internalToken:"token"}));
    const path="/api/v1/incidents";
    const {body:catalog}=await app.get(path+"/catalog").set(access).expect(200);
    expect(catalog.merchants).toHaveLength(62);
    expect(catalog.actors.length).toBeGreaterThan(1);
    expect(catalog.merchants.find((m:{id:string})=>m.id==="M-H00001").models).toContain("MD711");
    // the seeded P1 waiting for approval (scope Hà Nội) counts the Hà Nội merchants, not 0
    const hanoi=catalog.merchants.filter((m:{province:string})=>m.province==="Hà Nội").map((m:{id:string})=>m.id);
    const pending=(await app.get(path+"/INC-2026-1125-04").set(access).expect(200)).body;
    expect(hanoi.length).toBeGreaterThan(5);
    expect(pending).toMatchObject({status:"PENDING_APPROVAL",affectedCount:hanoi.length,affectedMerchantIds:hanoi});
    expect((await app.get(path).set(access).expect(200)).body.items.find((i:{id:string})=>i.id==="INC-2026-1125-04").affectedCount).toBe(hanoi.length);
    await app.post(path).set(access).set("Idempotency-Key","invalid").send({...input,scope:{merchantIds:["unknown"]}}).expect(400);
    await app.post(path).set(access).set("Idempotency-Key","invalid").send({...input,title:"x"}).expect(400);
    const {body:draft}=await app.post(path).set(access).set("Idempotency-Key","reject").send(input).expect(200);
    const reject=(reason:string)=>app.post(path+"/"+draft.id+"/approve").set(access).send({action:"reject",by:"PIC B",expectedVersion:1,reason});
    await reject("x").expect(400);
    expect((await reject("Đã có incident đang xử lý").expect(200)).body.status).toBe("REJECTED");
  } finally {
    db.close();
  }
});
