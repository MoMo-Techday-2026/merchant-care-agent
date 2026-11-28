import { describe, it, expect } from "vitest";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { migrate } from "./migrate.js";

const { DatabaseSync: Sqlite } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
const ALL = readdirSync(new URL("../migrations/", import.meta.url)).filter(f => f.endsWith(".sql")).sort().map(f => f.slice(0, 3)); // every migration on disk, in order
const tx = (db: DatabaseSync) => <T>(fn: () => T): T => { db.exec("BEGIN"); try { const r = fn(); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; } };

describe("migrate", () => {
  it("áp migrations một lần theo thứ tự; chạy lại là no-op", () => {
    const db = new Sqlite(":memory:"); db.exec("PRAGMA foreign_keys = ON");
    expect(migrate(db, tx(db))).toEqual(ALL);
    expect(migrate(db, tx(db))).toEqual([]);
    expect(db.prepare("SELECT version FROM schema_migrations ORDER BY version").all().map(r => (r as { version: string }).version)).toEqual(ALL);
    expect(db.prepare("SELECT count(*) n FROM sqlite_master WHERE name = 'transactions'").get()).toMatchObject({ n: 1 });
  });
  it("hai instance cùng file: instance kia áp xong giữa lúc đọc và tx → kiểm lại trong tx, không áp lại", () => {
    const f = join(mkdtempSync(join(tmpdir(), "mca-")), "m.db"), a = new Sqlite(f), b = new Sqlite(f);
    let raced = false;
    const txB = <T>(fn: () => T): T => { if (!raced) { raced = true; expect(migrate(a, tx(a))).toHaveLength(ALL.length); } return tx(b)(fn); };
    expect(migrate(b, txB)).toEqual([]);
    expect(b.prepare("SELECT count(*) n FROM schema_migrations").get()).toMatchObject({ n: ALL.length });
    a.close(); b.close();
  });
  it("003 giữ lượt live đã bắt đầu và sửa thống kê cuộc gọi cũ chưa kết nối", () => {
    const db = new Sqlite(":memory:");
    try {
      for (const file of ["001_init.sql", "002_incident_request.sql"])
        db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), "utf8"));
      db.exec(`CREATE TABLE schema_migrations(version TEXT PRIMARY KEY, applied_at TEXT NOT NULL);
        INSERT INTO schema_migrations VALUES ('001','t'), ('002','t');
        INSERT INTO merchants(id,store_name,owner_name,phone,id_last4,district,purchased_at,created_at) VALUES('m','s','o','0900','1234','d','t','t');
        INSERT INTO calls(id, merchant_id,direction,"trigger",started_at,source) VALUES
          ('old-live','m','outbound','nurturing','2026-11-27T05:00:00Z','live'),
          ('old-seed','m','outbound','nurturing','2026-11-27T05:00:00Z','seed');
        INSERT INTO touchpoints(merchant_id,at,channel,"trigger",call_id,outcome,sentiment) VALUES
          ('m','2026-11-27T05:00:00Z','ai_call','nurturing','old-live','completed','positive'),
          ('m','2026-11-27T05:00:00Z','ai_call','nurturing','old-seed','completed','positive');`);
      expect(migrate(db, tx(db))).toEqual(ALL.slice(2));
      expect(db.prepare("SELECT outbound_slot AS slot FROM calls WHERE id='old-live'").get()).toMatchObject({ slot: 1 });
      expect(db.prepare("SELECT outcome,sentiment FROM touchpoints WHERE call_id='old-live'").get()).toMatchObject({ outcome: "no_answer", sentiment: null });
      expect(db.prepare("SELECT outcome FROM touchpoints WHERE call_id='old-seed'").get()).toMatchObject({ outcome: "completed" });
    } finally { db.close(); }
  });
  it("010 (QC D4): rows written before the fix lose 'Agent:' / 'Enrich:' / seed wording", () => {
    const db = new Sqlite(":memory:");
    try {
      const files = ["001_init.sql", "002_incident_request.sql", "003_call_admission.sql", "004_schedules.sql", "005_replay.sql", "006_master_data.sql", "007_orchestrations.sql", "008_handoff_dossier.sql", "009_inapp_follow_up.sql"];
      for (const file of files) db.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), "utf8"));
      db.exec(`CREATE TABLE schema_migrations(version TEXT PRIMARY KEY, applied_at TEXT NOT NULL);
        INSERT INTO schema_migrations VALUES ${files.map(f => `('${f.slice(0, 3)}','t')`).join(",")};
        INSERT INTO merchants(id,store_name,owner_name,phone,id_last4,district,purchased_at,created_at) VALUES('m','s','o','0900','1234','d','t','t');
        INSERT INTO merchant_flags(merchant_id, flag, set_at, reason) VALUES('m','do_not_call','t','Agent: thôi đừng gọi nữa');
        INSERT INTO audit(at, actor, entity, entity_id, action, before, after, reason) VALUES('t','agent','merchant','m','dnc_on','false','true','Agent: thôi đừng gọi nữa'), ('t','agent','merchant','m','dnc_on','false','true','Enrich: merchant yêu cầu không gọi');
        INSERT INTO settings(key, value, updated_at, updated_by) VALUES('rules','{}','t','seed');`);
      expect(migrate(db, tx(db))).toEqual(ALL.filter(v => v >= "010"));
      expect(db.prepare("SELECT reason FROM merchant_flags").get()).toEqual({ reason: "Cuộc gọi AI: thôi đừng gọi nữa" });
      expect(db.prepare("SELECT reason FROM audit ORDER BY id").all()).toEqual([{ reason: "Cuộc gọi AI: thôi đừng gọi nữa" }, { reason: "Merchant yêu cầu không gọi nữa (qua cuộc gọi AI)" }]);
      expect(db.prepare("SELECT updated_by AS by FROM settings").get()).toEqual({ by: "Hệ thống" });
    } finally { db.close(); }
  });
  it("CHECK enum + FK CASCADE", () => {
    const db = new Sqlite(":memory:"); db.exec("PRAGMA foreign_keys = ON"); migrate(db, tx(db));
    db.exec("INSERT INTO merchants(id, store_name, owner_name, phone, id_last4, district, purchased_at, created_at) VALUES('m','s','o','0900','1234','d','t','t')");
    expect(() => db.exec("INSERT INTO group_overrides(merchant_id, grp, reason, \"by\", at) VALUES('m','D','r','b','t')")).toThrow(/CHECK/);
    expect(() => db.exec("INSERT INTO touchpoints(merchant_id, at, channel, \"trigger\", sentiment) VALUES('m','t','ai_call','x','angry')")).toThrow(/CHECK/);
    expect(() => db.exec("INSERT INTO devices(id, merchant_id, serial, model, connection, online) VALUES('d','nope','s','m','SIM',1)")).toThrow(/FOREIGN KEY/);
    db.exec("INSERT INTO devices(id, merchant_id, serial, model, connection, online) VALUES('d','m','s','m','SIM',1)");
    db.exec("DELETE FROM merchants WHERE id = 'm'");
    expect(db.prepare("SELECT count(*) n FROM devices").get()).toMatchObject({ n: 0 });
  });
});
