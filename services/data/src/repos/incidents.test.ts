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

it("speaker and in-app-opened counts come from the care log; seed timeline steps read as words, never 'status'", () => {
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
    expect(created).toMatchObject({ status: "PENDING_APPROVAL", version: 1, affectedMerchantIds: ["M-H00001", "M-H00005"], affectedCount: 2, timeline: [{ by: "Ops A" }] }); // the live phone's merchant joins every scope
    expect(db.repos.profile.get("M-H00001")!.openIncident).toBeUndefined();
    expect((await create(input).expect(200)).body.id).toBe(created.id);
    await create({ ...input, title: "Nội dung khác" }).expect(409, { error: "duplicate" });

    const approve = (body: object) => app.post(path + "/" + created.id + "/approve").set(access).send(body);
    await approve({ action: "approve", expectedVersion: 1, by: "Ops A" }).expect(409, { error: "self_approval" });
    await approve({ action: "changes", expectedVersion: 1, by: "PIC B", reason: "Cần bổ sung thời gian dự kiến" }).expect(200);
    await approve({ action: "approve", expectedVersion: 1, by: "PIC B" }).expect(409, { error: "version_conflict" });
    const { body: approved } = await approve({ action: "approve", expectedVersion: 2, by: "PIC B", message: "Loa sẽ kết nối lại lúc 14:00." }).expect(200);
    expect(approved).toMatchObject({ status: "NOTIFYING", affectedMerchantIds: ["M-H00001", "M-H00005"], affectedCount: 2, version: 3 });
    expect(db.repos.profile.get("M-H00001")!.openIncident?.approvedMessage).toBe("Loa sẽ kết nối lại lúc 14:00.");
    // approval sent the notice to the whole scope: no incident touch is left for the plan; the hero gets in-app + speaker, never a call schedule
    expect(planTouch(db.repos.profile.get("M-H00001")!, now).touch?.trigger).not.toBe("incident");
    expect(db.repos.profile.get("M-H00001")!.openIncident?.notified).toBe(true);
    expect(db.repos.profile.get("M-H00001")!.device.soundboxOnline).toBe(false); // the hero's speaker is offline in the seed: in-app only, the speaker is counted, not sent
    expect(db.raw.prepare("SELECT channel, summary FROM touchpoints WHERE incident_id = ? AND merchant_id = 'M-H00001' ORDER BY channel").all(created.id).map(r => ({ ...r })))
      .toEqual([{ channel: "in_app", summary: "Loa mất kết nối: MoMo đang xử lý" }]);
    // the live phone's merchant, added to every scope: the notice, its online speaker and the only call schedule
    expect(db.raw.prepare("SELECT channel FROM touchpoints WHERE incident_id = ? AND merchant_id = 'M-H00005' ORDER BY channel").all(created.id).map(r => ({ ...r }))).toEqual([{ channel: "in_app" }, { channel: "soundbox" }]);
    expect(db.raw.prepare("SELECT merchant_id AS m FROM schedules WHERE json_extract(purpose, '$.incidentId') = ?").all(created.id).map(r => ({ ...r }))).toEqual([{ m: "M-H00005" }]);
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
    await status("FOLLOWING_UP",4).expect(409, { error: "bad_transition" }); // bỏ bước "Bắt đầu theo dõi"
    await status("CLOSED",4).expect(200);
    const result=(await app.get(path + "/" + created.id).set(access).expect(200)).body;
    expect(result.timeline).toHaveLength(6); // + "Gửi theo kế hoạch đã duyệt"; không còn mục "Đang theo dõi"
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
    expect(catalog.merchants).toHaveLength(67);
    expect(catalog.actors.length).toBeGreaterThan(1);
    expect(catalog.merchants.find((m:{id:string})=>m.id==="M-H00001").models).toContain("MD711");
    // the seeded P1 waiting for approval (scope Hà Nội) counts the Hà Nội merchants, not 0
    const hanoi=[...catalog.merchants.filter((m:{province:string})=>m.province==="Hà Nội").map((m:{id:string})=>m.id),"M-H00005"]; // + the live phone's merchant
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

const P1_HN = "INC-2026-1125-04"; // seed: "Gián đoạn thanh toán QR tại Hà Nội", P1, waiting for approval
const ids = (db: ReturnType<typeof openDb>, sql: string, ...a: string[]) => (db.raw.prepare(sql).all(...a) as { m: string }[]).map(r => r.m);

it("kế hoạch kênh P1 Hà Nội theo luật: 14 merchant Hà Nội + anh Tân (A 6, B 5, C 4), 13 loa đang kết nối + 2 mất kết nối, đề xuất gọi 5 trên 8 đủ điều kiện, anh Tân đầu tiên, có ca P1", async () => {
  const db = openDb(":memory:", demoNow);
  try {
    const app = request(createDataApp({ db, accessCode: "demo", internalToken: "token" }));
    const plan = (await app.post("/api/v1/incidents/plan").set(access).send({ incidentId: P1_HN }).expect(200)).body;
    expect({ ...plan, inApp: plan.inApp.length, speaker: plan.speaker.length, call: { ...plan.call, proposed: plan.call.proposed.length } }).toEqual({
      severity: "P1", systemLabel: "Thanh toán QR", total: 15, byGroup: { A: 6, B: 5, C: 4 }, inApp: 15, speaker: 13, speakerOffline: 2, noContact: 0,
      call: { proposed: 5, eligible: 8, held: 1, cap: 5, reason: null }, handoffP1: true });
    expect(plan.call.proposed[0]).toBe("M-H00005"); // the live phone rings first
    // the create page asks by scope + severity: same rule, same numbers
    const byScope = (await app.post("/api/v1/incidents/plan").set(access).send({ scope: { provinces: ["Hà Nội"] }, severity: "P1", system: "QR_PAYMENT" }).expect(200)).body;
    expect(byScope).toEqual(plan);
    expect((await app.post("/api/v1/incidents/plan").set(access).send({ scope: { provinces: ["Hà Nội"] }, severity: "P3" }).expect(200)).body.call).toMatchObject({ proposed: [], cap: 0, reason: "severity" });
    await app.post("/api/v1/incidents/plan").set(access).send({ incidentId: "INC-nope" }).expect(404);
    await app.post("/api/v1/incidents/plan").set(access).send({ incidentId: P1_HN, severity: "P1" }).expect(400);
    await app.post("/api/v1/incidents/plan").send({ incidentId: P1_HN }).expect(401);
    await request(createDataApp({ db, accessCode: "demo", internalToken: "token" })).post("/internal/v1/incidents/plan").set("x-internal-token", "token").send({ incidentId: P1_HN }).expect(200, plan);
  } finally { db.close(); }
});

it("duyệt P1 gửi theo kế hoạch trong một transaction: thông báo cho mọi merchant, loa cho loa đang kết nối, lịch gọi đúng danh sách đề xuất (≤ 5, không hero), nhật ký có số đã gửi", async () => {
  const db = openDb(":memory:", demoNow);
  try {
    const app = request(createDataApp({ db, accessCode: "demo", internalToken: "token" }));
    const plan = (await app.post("/api/v1/incidents/plan").set(access).send({ incidentId: P1_HN }).expect(200)).body;
    const before = db.repos.incidents.get(P1_HN)!;
    const { body: done } = await app.post(`/api/v1/incidents/${P1_HN}/approve`).set(access).send({ action: "approve", expectedVersion: before.version, by: "PIC B" }).expect(200);
    expect(done.status).toBe("NOTIFYING");
    expect(ids(db, "SELECT merchant_id AS m FROM touchpoints WHERE incident_id = ? AND channel = 'in_app' ORDER BY merchant_id", P1_HN)).toEqual([...plan.inApp].sort());
    expect(ids(db, "SELECT merchant_id AS m FROM touchpoints WHERE incident_id = ? AND channel = 'soundbox' ORDER BY merchant_id", P1_HN)).toEqual([...plan.speaker].sort());
    const queued = db.raw.prepare("SELECT merchant_id AS m, created_by AS by, purpose, status FROM schedules WHERE json_extract(purpose, '$.incidentId') = ? ORDER BY id").all(P1_HN) as { m: string; by: string; purpose: string; status: string }[];
    expect(queued.map(q => q.m)).toEqual(plan.call.proposed);
    expect(queued.length).toBeLessThanOrEqual(5);
    expect(queued.every(q => q.status === "pending" && q.by === "Lên kế hoạch chăm sóc" && JSON.parse(q.purpose).trigger === "incident" && JSON.parse(q.purpose).source === "plan")).toBe(true);
    expect(queued.filter(q => q.m.startsWith("M-H")).map(q => q.m)).toEqual(["M-H00005"]); // no hero but the live phone's merchant, first
    expect(queued[0]!.m).toBe("M-H00005");
    expect(done.timeline.at(-1)).toMatchObject({ by: "Hệ thống", label: "Gửi theo kế hoạch đã duyệt: thông báo trong ứng dụng 15 · loa đọc 13 · 5 cuộc gọi AI đã xếp" });
    expect(done.progress).toMatchObject({ inappSent: 15, soundboxPlayed: 13, called: 0 });
    expect(db.repos.handoffs.list(false, "INCIDENT_P1").filter(h => h.reason === before.title)).toHaveLength(1);
    // the call list stays on the incident until a call is answered (its schedules carry it; background traffic never turns it into a call);
    // every other merchant heard it from the notice, so nothing else is planned for them while it is open
    for (const p of db.repos.profile.many(done.affectedMerchantIds)) expect(planTouch(p, demoNow(), db.repos.settings.get()).touch?.trigger ?? null, p.id).toBe(plan.call.proposed.includes(p.id) ? "incident" : null);
  } finally { db.close(); }
});

it("calls: false → chỉ thông báo và loa, không lịch gọi; P3 → không lịch gọi", async () => {
  for (const [severity, calls] of [["P1", false], ["P3", undefined]] as const) {
    const db = openDb(":memory:", demoNow);
    try {
      const app = request(createDataApp({ db, accessCode: "demo", internalToken: "token" }));
      const { body: inc } = await app.post("/api/v1/incidents").set(access).set("Idempotency-Key", "k").send({ ...input, severity, scope: { provinces: ["Hà Nội"] } }).expect(200);
      const { body: done } = await app.post(`/api/v1/incidents/${inc.id}/approve`).set(access).send({ action: "approve", expectedVersion: 1, by: "PIC B", ...(calls === false ? { calls } : {}) }).expect(200);
      expect(db.raw.prepare("SELECT count(*) AS n FROM schedules WHERE json_extract(purpose, '$.incidentId') = ?").get(inc.id)).toEqual({ n: 0 });
      expect(done.progress.inappSent).toBe(15);
      expect(done.timeline.at(-1).label).toBe("Gửi theo kế hoạch đã duyệt: thông báo trong ứng dụng 15 · loa đọc 13 · 0 cuộc gọi AI đã xếp");
    } finally { db.close(); }
  }
});

