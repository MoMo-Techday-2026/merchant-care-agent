import { describe, it, expect } from "vitest";
import type { DatabaseSync } from "node:sqlite";
import { CONFIG, planTouch } from "@mca/shared";
import { migrate } from "./migrate.js";
import { openDb } from "./db.js";
import { profileOf } from "./repos/profile.js";

const { DatabaseSync: Sqlite } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
const NOW = new Date("2026-11-27T05:00:00Z"), DAY = 86400000;
const ago = (d: number) => new Date(NOW.getTime() - d * DAY).toISOString();
const mk = () => {
  const db: DatabaseSync = new Sqlite(":memory:"); db.exec("PRAGMA foreign_keys = ON");
  migrate(db, fn => { db.exec("BEGIN"); try { const r = fn(); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; } });
  db.exec(`INSERT INTO merchants(id, store_name, owner_name, phone, id_last4, district, purchased_at, delivered_at, mapped_at, first_txn_at, created_at)
    VALUES('m1','Tiệm','Chủ','0900','1234','Q1','${ago(100)}','${ago(99)}','${ago(98)}','${ago(97)}','${ago(100)}')`);
  return db;
};
const p = (db: DatabaseSync) => profileOf(db, "m1", NOW, CONFIG)!;

describe("profileOf", () => {
  it("id lạ → undefined", () => { expect(profileOf(mk(), "nope", NOW, CONFIG)).toBeUndefined(); });
  it("flag do_not_call → flags.doNotCall", () => {
    const db = mk(); expect(p(db).flags).toEqual({ doNotCall: false, holdout: false, suspectedFraud: false });
    db.exec(`INSERT INTO merchant_flags(merchant_id, flag, set_at) VALUES('m1','do_not_call','${ago(1)}')`);
    expect(p(db).flags.doNotCall).toBe(true);
  });
  it("2 guidance_failed trong 180 ngày + 1 ở 200 ngày → fail180 = 2", () => {
    const db = mk();
    for (const d of [10, 50, 200]) db.exec(`INSERT INTO care_events(merchant_id, at, kind) VALUES('m1','${ago(d)}','guidance_failed')`);
    expect(p(db).selfServe).toEqual({ success180: 0, fail180: 2, foVisits180: 0 });
  });
  it("touchpoints [neg 3d, pos 10d] → sentiment negative, lastNegativeAt = 3d", () => {
    const db = mk();
    db.exec(`INSERT INTO touchpoints(merchant_id, at, channel, "trigger", sentiment) VALUES('m1','${ago(3)}','ai_call','nurturing','negative'),('m1','${ago(10)}','ai_call','nurturing','positive')`);
    expect(p(db)).toMatchObject({ sentimentHistory: "negative", lastNegativeAt: ago(3) });
  });
  it("2 thiết bị, 1 offline → soundboxOnline false; offlineSinceDays, pin thấp nhất, SIM gần hết hạn nhất", () => {
    const db = mk();
    db.exec(`INSERT INTO devices(id, merchant_id, serial, model, connection, online, offline_since, battery_pct, sim_expires_at) VALUES
      ('d1','m1','s1','MD711','SIM',1,NULL,80,'${ago(-30)}'),('d2','m1','s2','Y6G','SIM',0,'${ago(2.5)}',25,'${ago(-5)}')`);
    expect(p(db).device).toEqual({ soundboxOnline: false, offlineSinceDays: 2, simExpiresInDays: 5, batteryPct: 25, simExpiresAt: ago(-5) }); // renew_sim extends the earliest
  });
  it("override → segment.group = override (độ tin cậy Cao 100)", () => {
    const db = mk(); expect(p(db).segment!.group).toBe("B");
    db.exec(`INSERT INTO group_overrides(merchant_id, grp, reason, "by", at) VALUES('m1','C','Care lead','ops','${ago(1)}')`);
    expect(p(db)).toMatchObject({ groupOverride: { group: "C", reason: "Care lead" }, segment: { group: "C", confidence: { level: "Cao", pct: 100 } } });
  });
  it("giao dịch 30 ngày (không phải 200 dòng gần nhất) → txn_drop / AT_RISK có dữ liệu", () => {
    const db = mk(); const ins = db.prepare("INSERT INTO transactions(merchant_id, at, amount) VALUES('m1', ?, 35000)");
    for (let d = 8; d < 30; d++) for (let i = 0; i < 20; i++) ins.run(ago(d + i / 100)); // 440 receipts, none in the last 7 days
    ins.run(ago(40));
    expect(p(db).transactions).toHaveLength(440);
  });
  it("sự cố NOTIFYING → openIncident; resolved → lastIncidentClosedAt", () => {
    const db = mk();
    db.exec(`INSERT INTO incidents(id, title, severity, system, status, approved_message, eta_text, created_by, created_at, updated_at, resolved_at) VALUES
      ('i1','Sự cố A','P2','QR','NOTIFYING','Xin lỗi','14:00','x','${ago(1)}','${ago(1)}',NULL),('i2','Sự cố B','P3','QR','RESOLVED','m','e','x','${ago(5)}','${ago(5)}','${ago(4)}');
      INSERT INTO incident_merchants VALUES('i1','m1'),('i2','m1')`);
    expect(p(db)).toMatchObject({ openIncident: { id: "i1", title: "Sự cố A", approvedMessage: "Xin lỗi", etaText: "14:00" }, lastIncidentClosedAt: ago(4) });
  });
  it("callLog = 10 touchpoint gần nhất có call_id (cũ → mới), kèm trigger/direction/enrich.summary", () => {
    const db = mk();
    db.exec(`INSERT INTO calls(id, merchant_id, direction, "trigger", reason, started_at, summary) VALUES('c1','m1','outbound','nurturing','r1','${ago(2)}','tóm tắt')`);
    db.exec(`INSERT INTO touchpoints(merchant_id, at, channel, "trigger", proactive, call_id) VALUES('m1','${ago(2)}','ai_call','nurturing',1,'c1'),('m1','${ago(1)}','in_app','welcome',1,NULL)`);
    const m = p(db);
    expect(m.callLog).toMatchObject([{ id: "c1", direction: "outbound", trigger: "nurturing", reason: "r1", startedAt: ago(2), enrich: { summary: "tóm tắt" } }]);
    expect(m.lastProactiveTouchAt).toBe(ago(1));
  });
  it("lastRecoveryAt = touchpoint recovery mới nhất; không có → bỏ trống", () => {
    const db = mk(); expect(p(db).lastRecoveryAt).toBeUndefined();
    db.exec(`INSERT INTO touchpoints(merchant_id, at, channel, "trigger", proactive) VALUES('m1','${ago(20)}','ai_call','recovery',0),('m1','${ago(5)}','ai_call','recovery',0),('m1','${ago(1)}','ai_call','nurturing',1)`);
    expect(p(db).lastRecoveryAt).toBe(ago(5));
  });
  it("master_data NULL → không có master; có JSON → master đúng object", () => {
    const db = mk(); expect(p(db).master).toBeUndefined();
    const master = { source: "Minh họa", profile: { monthsOnMoMo: 72 }, stores: [{ code: "CH-1", data: { ticketResult: "Tự xử lý" } }] };
    db.prepare("UPDATE merchants SET master_data = ? WHERE id = 'm1'").run(JSON.stringify(master));
    expect(p(db).master).toEqual(master);
  });
});

it("trần cuộc gọi dùng số lần gọi đã đếm từ touchpoint, kể cả khi không có call_id", () => {
  const db=openDb(":memory:",()=>NOW);
  try {
    const id="M-H00001";
    db.raw.prepare(`INSERT INTO touchpoints(merchant_id,at,channel,trigger,proactive,counts_toward_cap,outcome)
      VALUES(?,?,'ai_call','nurturing',1,1,'completed')`).run(id,ago(1));
    db.raw.prepare(`INSERT INTO touchpoints(merchant_id,at,channel,trigger,proactive,counts_toward_cap,outcome)
      VALUES(?,?,'ai_call','nurturing',1,1,'completed')`).run(id,ago(2));
    const m=db.repos.profile.get(id)!;
    expect(m.proactiveCalls30d).toBe(2);
    expect(planTouch(m,NOW).touch).toMatchObject({channel:"in_app",countsTowardCap:false});
  } finally { db.close(); }
});

it("settings lưu và đọc lại firstTxnFollowupDays / recoveryPauseDays; ngoài khoảng → lỗi", () => {
  const db = openDb(":memory:", () => NOW), { settings } = db.repos;
  try {
    const cur = settings.get();
    settings.put({ ...cur, lifecycle: { ...cur.lifecycle, firstTxnFollowupDays: 10 }, recoveryPauseDays: 0 }, "ops", "thử D6");
    expect(settings.get()).toMatchObject({ lifecycle: { firstTxnFollowupDays: 10 }, recoveryPauseDays: 0 });
    expect(() => settings.put({ ...cur, recoveryPauseDays: 61 }, "ops", "quá dài")).toThrow();
    expect(() => settings.put({ ...cur, lifecycle: { ...cur.lifecycle, firstTxnFollowupDays: 0 } }, "ops", "quá ngắn")).toThrow();
  } finally { db.close(); }
});
