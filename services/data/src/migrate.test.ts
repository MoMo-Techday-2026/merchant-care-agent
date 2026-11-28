import { describe, it, expect } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { migrate } from "./migrate.js";

const { DatabaseSync: Sqlite } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
const tx = (db: DatabaseSync) => <T>(fn: () => T): T => { db.exec("BEGIN"); try { const r = fn(); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; } };

describe("migrate", () => {
  it("áp migrations một lần theo thứ tự; chạy lại là no-op", () => {
    const db = new Sqlite(":memory:"); db.exec("PRAGMA foreign_keys = ON");
    expect(migrate(db, tx(db))).toEqual(["001", "002", "003", "004", "005", "006", "007", "008", "009"]);
    expect(migrate(db, tx(db))).toEqual([]);
    expect(db.prepare("SELECT version FROM schema_migrations ORDER BY version").all().map(r => (r as { version: string }).version)).toEqual(["001", "002", "003", "004", "005", "006", "007", "008", "009"]);
    expect(db.prepare("SELECT count(*) n FROM sqlite_master WHERE name = 'transactions'").get()).toMatchObject({ n: 1 });
  });
  it("hai instance cùng file: instance kia áp xong giữa lúc đọc và tx → kiểm lại trong tx, không áp lại", () => {
    const f = join(mkdtempSync(join(tmpdir(), "mca-")), "m.db"), a = new Sqlite(f), b = new Sqlite(f);
    let raced = false;
    const txB = <T>(fn: () => T): T => { if (!raced) { raced = true; expect(migrate(a, tx(a))).toHaveLength(9); } return tx(b)(fn); };
    expect(migrate(b, txB)).toEqual([]);
    expect(b.prepare("SELECT count(*) n FROM schema_migrations").get()).toMatchObject({ n: 9 });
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
      expect(migrate(db, tx(db))).toEqual(["003", "004", "005", "006", "007", "008", "009"]);
      expect(db.prepare("SELECT outbound_slot AS slot FROM calls WHERE id='old-live'").get()).toMatchObject({ slot: 1 });
      expect(db.prepare("SELECT outcome,sentiment FROM touchpoints WHERE call_id='old-live'").get()).toMatchObject({ outcome: "no_answer", sentiment: null });
      expect(db.prepare("SELECT outcome FROM touchpoints WHERE call_id='old-seed'").get()).toMatchObject({ outcome: "completed" });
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
