import { describe, it, expect } from "vitest";
import type { DatabaseSync } from "node:sqlite";
import { migrate } from "./migrate.js";

const { DatabaseSync: Sqlite } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
const tx = (db: DatabaseSync) => <T>(fn: () => T): T => { db.exec("BEGIN"); try { const r = fn(); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; } };

describe("migrate", () => {
  it("áp migrations một lần theo thứ tự; chạy lại là no-op", () => {
    const db = new Sqlite(":memory:"); db.exec("PRAGMA foreign_keys = ON");
    expect(migrate(db, tx(db))).toEqual(["001", "002"]);
    expect(migrate(db, tx(db))).toEqual([]);
    expect(db.prepare("SELECT version FROM schema_migrations ORDER BY version").all().map(r => (r as { version: string }).version)).toEqual(["001", "002"]);
    expect(db.prepare("SELECT count(*) n FROM sqlite_master WHERE name = 'transactions'").get()).toMatchObject({ n: 1 });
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
