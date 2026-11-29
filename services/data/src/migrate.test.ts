import { describe, it, expect } from "vitest";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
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
  describe("021: master_data v13 → bộ trường 29/11", () => {
    const before = ALL.filter(v => v < "021"), sql021 = readFileSync(new URL("../migrations/021_master_fields_29_11.sql", import.meta.url), "utf8");
    const files = readdirSync(new URL("../migrations/", import.meta.url)).filter(f => f.endsWith(".sql") && f < "021").sort();
    const ROWS: [string, unknown][] = [
      ["old", { source: "Minh họa", createdAt: "2026-11-10T03:00:00.000Z", profile: { walletYears: 2, ekycMethod: "Tự quét chip CCCD", phoneModel: "iPhone 13", registeredBy: "Tự đăng ký", segment: "MicroSME", storeCount: 2 },
        stores: [{ code: "CH-1", data: { annualRevenue: 360_000_000, phoneHotspot: "Không", speakerResponse: 6, saleNote: "Chủ tự sử dụng app", saleNoteStatus: "Chưa chuẩn hóa", battery: "Không thu thập" } },
          { code: "CH-2", data: { annualRevenue: 1_030_000_000, inAppResponse: 3 } }] }],
      ["form", { source: "Đăng ký từ form", profile: { walletYears: "Ví mới mở", registeredBy: "Sale đăng ký hộ", segment: "SME" }, stores: [{ code: "CH-F", data: { annualRevenue: "Chưa có giao dịch", purchaseChannel: "Qua Sale" } }] }],
      ["text-num", { source: "Minh họa", profile: { walletYears: " 3 " }, stores: [{ code: "a", data: { annualRevenue: "120" } }, { code: "b", data: {} }] }],
      ["half", { source: "Minh họa", profile: { walletYears: 0.5 }, stores: [] }],
      ["both", { source: "Minh họa", profile: { walletYears: 1, monthsOnMoMo: 30 }, stores: [{ code: "x", data: { annualRevenue: 12, monthlyRevenue: 7 } }] }],
      ["new", { source: "Minh họa", profile: { monthsOnMoMo: 24, monthsAsMerchant: 12 }, stores: [{ code: "n", data: { monthlyRevenue: 5 } }] }],
    ];
    const EXPECTED: Record<string, unknown> = {
      old: { source: "Minh họa", createdAt: "2026-11-10T03:00:00.000Z", profile: { phoneModel: "iPhone 13", storeCount: 2, monthsOnMoMo: 24 },
        stores: [{ code: "CH-1", data: { saleNote: "Chủ tự sử dụng app", battery: "Không thu thập", monthlyRevenue: 30_000_000 } }, { code: "CH-2", data: { inAppResponse: 3, monthlyRevenue: 85_833_333 } }] },
      form: { source: "Đăng ký từ form", profile: { monthsOnMoMo: "Ví mới mở" }, stores: [{ code: "CH-F", data: { purchaseChannel: "Qua Sale", monthlyRevenue: "Chưa có giao dịch" } }] },
      "text-num": { source: "Minh họa", profile: { monthsOnMoMo: 36 }, stores: [{ code: "a", data: { monthlyRevenue: 10 } }, { code: "b", data: {} }] },
      half: { source: "Minh họa", profile: { monthsOnMoMo: 6 }, stores: [] },
      both: { source: "Minh họa", profile: { monthsOnMoMo: 30 }, stores: [{ code: "x", data: { monthlyRevenue: 7 } }] }, // an existing new key wins
      new: { source: "Minh họa", profile: { monthsOnMoMo: 24, monthsAsMerchant: 12 }, stores: [{ code: "n", data: { monthlyRevenue: 5 } }] },
    };
    type Db = Pick<DatabaseSync, "exec" | "prepare">;
    const drivers: [string, () => Db][] = [["node:sqlite", () => new Sqlite(":memory:")],
      ["libsql", () => new (createRequire(import.meta.url)("libsql"))(":memory:") as Db]];
    it.each(drivers)("%s: đổi tên + quy đổi đơn vị, bỏ 6 trường, không mất dữ liệu khác; chạy lại không đổi gì", (_, open) => {
      const db = open() as DatabaseSync;
      try {
        for (const f of files) db.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), "utf8"));
        db.exec(`CREATE TABLE schema_migrations(version TEXT PRIMARY KEY, applied_at TEXT NOT NULL); INSERT INTO schema_migrations VALUES ${before.map(v => `('${v}','t')`).join(",")};`);
        const ins = db.prepare("INSERT INTO merchants(id,store_name,owner_name,phone,id_last4,district,purchased_at,created_at,master_data) VALUES(?,'s','o','0900','1234','d','t','t',?)");
        for (const [id, md] of ROWS) ins.run(id, JSON.stringify(md));
        ins.run("none", null); ins.run("garbage", "not json");
        expect(migrate(db, tx(db))).toEqual(ALL.filter(v => v >= "021"));
        const read = () => Object.fromEntries(db.prepare("SELECT id, master_data AS md FROM merchants ORDER BY id").all().map(r => [(r as { id: string }).id, (r as { md: string | null }).md]));
        const after = read();
        for (const [id] of ROWS) expect(JSON.parse(after[id]!), id).toEqual(EXPECTED[id]);
        expect([after.none, after.garbage]).toEqual([null, "not json"]);
        expect(after.new).toBe(JSON.stringify(ROWS.find(r => r[0] === "new")![1])); // untouched row keeps its exact text
        db.exec(sql021);
        expect(read()).toEqual(after);
      } finally { (db as { close(): void }).close(); }
    });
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
