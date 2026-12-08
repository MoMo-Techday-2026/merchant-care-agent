import { describe, expect, it } from "vitest";
import request from "supertest";
import { demoNow, LIVE_DEMO_ID as TAN, type IncidentView } from "@mca/shared";
import { createDataApp } from "./app.js";
import { openDb, type Db } from "./db.js";
import { responseHead } from "./repos/noti.js";
import { incidentPhaseUntil } from "../../../hub/src/lib/incidentPhase.js";

// SEED_OPEN_INCIDENTS=off (api/index.ts): every reset runs no incident; the open ones of the seed wait for approval as fresh drafts, the closed ones stay as history.
const access = { "x-access-code": "demo" }, admin = { ...access, "x-admin-code": "admin" };
const CLOSED = ["INC-2026-1028-02", "INC-2026-0911-01"]; // newest first
const P1 = "INC-2026-1125-04", P2 = "INC-2026-1125-03", P3 = "INC-2026-1125-01";
const OPS = "ĐINH QUỐC BẢO", APPROVER = "VŨ THANH HÀ"; // the Hub's Ops actor creates them; an Admin approves
const mk = () => {
  const clock = { t: demoNow().getTime() }, db = openDb(":memory:", () => new Date(clock.t), { openIncidents: false });
  const approve = (id: string, by = APPROVER) => db.repos.incidents.approve(id, { action: "approve", expectedVersion: db.repos.incidents.get(id)!.version, by });
  return { clock, db, approve, app: request(createDataApp({ db, accessCode: "demo", internalToken: "token", adminCode: "admin" })) };
};

/** What the Hub reads after a reset: 3 drafts waiting for approval (newest first) + the closed history, no "Giai đoạn sự cố!" band, no notice, no merchant in an open incident. */
async function beforeAnyIncident(db: Db, app: ReturnType<typeof request>, now: number) {
  const items = (await app.get("/api/v1/incidents").set(access).expect(200)).body.items as IncidentView[];
  expect(items.map(i => [i.id, i.status])).toEqual([[P1, "PENDING_APPROVAL"], [P2, "PENDING_APPROVAL"], [P3, "PENDING_APPROVAL"], ...CLOSED.map(id => [id, "CLOSED"])]);
  for (const i of items.slice(0, 3)) {
    expect(i).toMatchObject({ createdBy: OPS, version: 1, progress: { called: 0, inappSent: 0, soundboxPlayed: 0 } });
    expect(Date.parse(i.createdAt)).toBeLessThan(now);
    expect(i.timeline).toEqual([{ at: i.createdAt, by: OPS, reason: null, label: expect.any(String) }]); // only the "created" step, like incidents.create
    expect(i.affectedMerchantIds).toContain(TAN); // the scope resolved now: anh Tân joins it like any Hub-made incident
  }
  expect(incidentPhaseUntil(items, now)).toBeNull();
  expect(db.raw.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  // the notices of the seed's running incidents and the "Đã hiểu" taps seed/noti.ts puts on them are left out (the closed incidents have no seeded notice)
  expect(db.raw.prepare("SELECT count(*) AS n FROM touchpoints WHERE incident_id IS NOT NULL OR summary LIKE ?").get(`${responseHead("incident", "no")}%`)).toEqual({ n: 0 });
  expect(db.raw.prepare("SELECT incident_id AS id FROM incident_merchants UNION SELECT incident_id FROM handoffs WHERE incident_id IS NOT NULL ORDER BY 1").all().map(r => r.id)).toEqual([...CLOSED].sort());
  expect(db.repos.incidents.active()).toBe(0);
  expect(db.repos.profile.list().filter(p => p.openIncident || p.urgency?.parts.some(x => x.code === "S1")).map(p => p.id)).toEqual([]);
  expect(db.repos.merchants.rows().find(r => r.id === TAN)!.urgency).toEqual({ display: 19, group: "C", lead: "M1" });
}

/** The approval as from the Hub: anh Tân's ring is due 5 s later and is the first call claimed. */
function ringsTanFirst({ clock, db, approve }: ReturnType<typeof mk>, id: string) {
  clock.t += 60_000;
  expect(approve(id).status).toBe("NOTIFYING");
  expect(db.repos.schedules.claim(undefined, TAN)).toBeNull(); // not yet: the in-app notice lands first
  clock.t += 5_000;
  const ring = db.repos.schedules.claim()!;
  expect(ring).toMatchObject({ merchantId: TAN, ring: true });
  return ring;
}

describe("SEED_OPEN_INCIDENTS=off: reset chưa chạy sự cố nào, 3 sự cố chờ duyệt sẵn", () => {
  it("seed, /reset và /phone/reset: 3 sự cố chờ duyệt + 2 đã đóng; không giai đoạn sự cố, không S1; anh Tân C 19, chấm lại vẫn C 19", async () => {
    const { clock, db, app, approve } = mk();
    try {
      await beforeAnyIncident(db, app, clock.t); // first seed of the empty DB
      expect(db.repos.urgency.rescore(TAN, "Lan Ops").change).toMatchObject({ before: { display: 19, group: "C" }, after: { display: 19, group: "C", lead: "M1" } });
      expect(() => approve(P1, OPS)).toThrow(expect.objectContaining({ status: 409, code: "self_approval" })); // the creator cannot approve
      approve(P1);
      clock.t += 60_000;
      await app.post("/api/v1/reset").set(admin).expect(200, { merchants: 67 });
      await beforeAnyIncident(db, app, clock.t);
      await app.post("/api/v1/phone/reset").set(admin).expect(200);
      expect(db.repos.incidents.list().filter(i => i.status === "PENDING_APPROVAL").map(i => [i.id, i.affectedMerchantIds.includes(TAN)])).toEqual([[P1, true], [P2, true], [P3, true]]);
    } finally { db.close(); }
  });

  it.each([P1, P2])("duyệt %s → chuông anh Tân được nhận đầu tiên, 5 giây sau khi duyệt", id => {
    const t = mk();
    try { ringsTanFirst(t, id); } finally { t.db.close(); }
  });

  it("duyệt sự cố P3: gửi thông báo cả anh Tân, không gọi (P3 không có cuộc gọi, như sự cố tạo tay)", () => {
    const { clock, db, approve } = mk();
    try {
      clock.t += 60_000;
      approve(P3);
      expect(db.raw.prepare("SELECT channel FROM touchpoints WHERE incident_id = ? AND merchant_id = ? ORDER BY channel").all(P3, TAN).map(r => r.channel)).toContain("in_app");
      clock.t += 5_000;
      expect(db.repos.schedules.claim(undefined, TAN)).toBeNull();
    } finally { db.close(); }
  });

  it("duyệt một sự cố, hai sự cố kia vẫn chờ duyệt; xử lý xong sự cố đầu thì duyệt tiếp được, chuông anh Tân lại đổ trước", () => {
    const t = mk(), { db } = t;
    try {
      db.repos.rings.decline(ringsTanFirst(t, P1).callId); // he declines: the retry waits as a pending schedule
      expect([P2, P3].map(id => db.repos.incidents.get(id)!.status)).toEqual(["PENDING_APPROVAL", "PENDING_APPROVAL"]);
      db.repos.incidents.status(P1, "RESOLVED", db.repos.incidents.get(P1)!.version, APPROVER);
      ringsTanFirst(t, P2);
      expect(db.repos.incidents.get(P3)!.status).toBe("PENDING_APPROVAL");
    } finally { db.close(); }
  });
});
