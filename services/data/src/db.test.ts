import { describe, it, expect, vi } from "vitest";
import { join } from "node:path";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { CONFIG } from "@mca/shared";
import type { DatabaseSync } from "node:sqlite";
import { connect, openDb, remoteRow } from "./db.js";

const NOW = new Date("2026-11-27T05:00:00Z"), min = (m: number) => new Date(NOW.getTime() + m * 60000);
const turn = { expectedSeq: 0, merchantId: "M-H00001", direction: "inbound" as const, trigger: "inbound", reason: "r", startedAt: NOW.toISOString(), agentState: { a: 1 }, lines: [{ role: "merchant" as const, text: "alo" }],
  actions: [{ tool: "t", input: { x: 1 }, result: undefined }], ended: false, patch: {} };

describe("db", () => {
  it("seed 66 merchant (4 hero + 29 mẫu + 30 v13 + 3 minh họa) khi rỗng; mở lại: schema_migrations 001–006", () => {
    const db = openDb(":memory:", () => NOW);
    const ids = db.repos.profile.list().map(p => p.id);
    expect(ids).toHaveLength(67); expect(ids.slice(0, 4)).toEqual(["M-H00001", "M-H00002", "M-H00003", "M-H00004"]);
    expect(db.raw.prepare("SELECT version FROM schema_migrations ORDER BY version").all()).toEqual(readdirSync(new URL("../migrations/", import.meta.url)).filter(f => f.endsWith(".sql")).sort().map(f => ({ version: f.slice(0, 3) })));
  });
  it("driver: TURSO_DATABASE_URL thôi không đổi driver (prod đã có biến TURSO_*); chỉ DB_DRIVER=libsql mới bật libsql", () => {
    const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
    try {
      vi.stubEnv("TURSO_DATABASE_URL", "libsql://nowhere.invalid"); vi.stubEnv("DB_DRIVER", "");
      const a = openDb(":memory:", () => NOW); expect(a.raw).toBeInstanceOf(DatabaseSync); expect(a.repos.profile.list()).toHaveLength(67); a.close();
      vi.stubEnv("TURSO_DATABASE_URL", ""); vi.stubEnv("DB_DRIVER", "libsql");
      const b = openDb(":memory:", () => NOW); expect(b.raw).not.toBeInstanceOf(DatabaseSync); expect(b.repos.profile.list()).toHaveLength(67); b.close();
      vi.stubEnv("VERCEL", "1"); expect(() => openDb(":memory:", () => NOW)).toThrow("DB_DRIVER=libsql needs TURSO_DATABASE_URL"); // never a silent per-instance file on Vercel
    } finally { vi.unstubAllEnvs(); }
  });
  it("libsql/Turso: tên cột là từ khóa bị viết hoa (KEY, LAST) → trả về chữ thường; bỏ _metadata; camelCase giữ nguyên", () => {
    expect(remoteRow({ KEY: "T-1:2", LAST: "x", BEFORE: null, entityId: "M", _metadata: { duration: 1 } })).toEqual({ key: "T-1:2", last: "x", before: null, entityId: "M" });
    const plain = { id: 1, storeName: "a" }; expect(remoteRow(plain)).toBe(plain); expect(remoteRow(undefined)).toBeUndefined();
  });
  it("file DB: mở lại qua ngày giữ DNC và lịch hẹn", () => {
    const p = join(mkdtempSync(join(tmpdir(), "mca-")), "a", "b", "t.db"); // DB_PATH trong thư mục chưa có
    const a = openDb(p, () => NOW);
    a.repos.merchants.setDnc("M-H00002", true, "khách nhờ", "ops");
    const [schedule] = a.repos.schedules.create(["M-H00001"], "2026-11-28T06:00:00.000Z", "Hỏi thăm", "ops");
    a.close();
    const b = openDb(p, () => NOW); expect(b.repos.profile.get("M-H00002")!.flags.doNotCall).toBe(true); b.close();
    const c = openDb(p, () => new Date("2026-11-28T05:00:00Z"));
    expect(c.repos.profile.get("M-H00002")!.flags.doNotCall).toBe(true);
    expect(c.repos.schedules.list()).toContainEqual(schedule);
    c.close();
  });
  it("hero thêm sau: DB đã seed từ trước được bổ sung đúng hero còn thiếu, neo giờ lúc mở lại; dữ liệu cũ giữ nguyên", () => {
    const p = join(mkdtempSync(join(tmpdir(), "mca-")), "late.db"), n = (d: ReturnType<typeof openDb>) => (d.raw.prepare("SELECT count(*) n FROM merchants").get() as { n: number }).n;
    const a = openDb(p, () => NOW);
    a.raw.exec(["care_events", "devices", "transactions", "touchpoints"].map(t => `DELETE FROM ${t} WHERE merchant_id = 'M-H00004';`).join("") + "DELETE FROM merchants WHERE id = 'M-H00004';"); // a DB seeded before the hero existed
    // prod today: seeded before the live phone's merchant and before migration 024
    a.raw.exec("DELETE FROM merchants WHERE id = 'M-H00005'; DROP TABLE ring_invites; DROP TABLE phone_sessions; DROP TABLE phone_unlock_tries; DELETE FROM schema_migrations WHERE version = '024';");
    a.repos.merchants.setDnc("M-H00002", true, "khách nhờ", "ops");
    const seedAt = a.raw.prepare("SELECT v FROM meta WHERE k = 'seedAt'").get()!.v;
    const others = () => JSON.stringify(a.raw.prepare("SELECT id, store_name FROM merchants WHERE id NOT IN ('M-H00004', 'M-H00005') ORDER BY id").all());
    const before = others();
    expect(n(a)).toBe(65); a.close();
    const later = new Date("2026-12-08T03:00:00Z"), b = openDb(p, () => later);
    expect(n(b)).toBe(67);
    // anh Tân: inserted alone (nobody else re-seeded), group B ≥ 70%, neutral: speaker online, SIM far out, steady sales, no planned touch
    expect(JSON.stringify(b.raw.prepare("SELECT id, store_name FROM merchants WHERE id NOT IN ('M-H00004', 'M-H00005') ORDER BY id").all())).toBe(before);
    const tan = b.repos.profile.get("M-H00005")!;
    expect([tan.idLast4, tan.salutation, tan.segment?.group, tan.device.soundboxOnline, tan.device.simExpiresInDays > 200, tan.transactions.length > 100]).toEqual(["1234", "anh Tân", "B", true, true, true]);
    expect(tan.segment!.confidence.pct).toBeGreaterThanOrEqual(70);
    expect(b.raw.prepare("SELECT count(*) n FROM ring_invites").get()).toEqual({ n: 0 }); // 024 applied on the upgrade
    const h4 = b.repos.profile.get("M-H00004")!;
    expect([h4.idLast4, h4.device.simExpiresInDays, h4.transactions.length]).toEqual(["6784", 2, 210]);
    expect(b.raw.prepare("SELECT sim_expires_at AS e FROM devices WHERE merchant_id = 'M-H00004'").get()).toEqual({ e: new Date(later.getTime() + 71 * 3600_000).toISOString() });
    expect(b.repos.profile.get("M-H00002")!.flags.doNotCall).toBe(true); // users' writes survive
    expect(b.raw.prepare("SELECT v FROM meta WHERE k = 'seedAt'").get()!.v).toBe(seedAt); // no re-seed
    expect(b.raw.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    b.close();
    const c = openDb(p, () => later); expect(n(c)).toBe(67); c.close(); // nothing missing: nothing inserted twice
  });
  it("hai instance cùng file: seed đúng một lần; instance đang giữ khóa ghi → instance kia lỗi locked (không seed chồng), thử lại thì thấy dữ liệu cũ", () => {
    const p = join(mkdtempSync(join(tmpdir(), "mca-")), "s.db"), seedAt = (d: ReturnType<typeof openDb>) => d.raw.prepare("SELECT v FROM meta WHERE k = 'seedAt'").get()!.v;
    const a = openDb(p, () => NOW); a.repos.merchants.setDnc("M-H00002", true, "khách nhờ", "ops");
    const b = openDb(p, () => min(60)); expect(seedAt(b)).toBe(seedAt(a)); expect(b.repos.profile.get("M-H00002")!.flags.doNotCall).toBe(true); b.close();
    a.raw.exec("BEGIN IMMEDIATE"); // a cold start mid-migration/seed holds the write lock
    expect(() => openDb(p, () => min(60))).toThrow(/locked|busy/i);
    a.raw.exec("ROLLBACK");
    const c = openDb(p, () => min(60)); expect(seedAt(c)).toBe(NOW.toISOString()); expect(c.repos.profile.get("M-H00002")!.flags.doNotCall).toBe(true); expect(c.repos.profile.list()).toHaveLength(67);
    a.close(); c.close();
  });
  it("tx: throw → rollback; lồng nhau chung một transaction", () => {
    const db = openDb(":memory:", () => NOW), { merchants, audit } = db.repos;
    expect(() => db.tx(() => { merchants.setDnc("M-H00001", true, "lý do một", "ops"); throw new Error("boom"); })).toThrow("boom");
    expect(db.repos.profile.get("M-H00001")!.flags.doNotCall).toBe(false); expect(audit.list()).toHaveLength(0);
    expect(() => db.tx(() => { db.tx(() => merchants.setDnc("M-H00001", true, "lý do hai", "ops")); throw new Error("outer"); })).toThrow("outer");
    expect(audit.list()).toHaveLength(0);
  });
  it("audit mới nhất trước; lọc theo entity + id", () => {
    const db = openDb(":memory:", () => NOW), { audit } = db.repos;
    audit.add({ actor: "a", entity: "merchant", entityId: "M-H00001", action: "dnc_on", before: "false", after: "true", reason: "r1" });
    audit.add({ actor: "a", entity: "merchant", entityId: "M-H00002", action: "group_override", before: "A", after: "B", reason: "r2" });
    expect(audit.list().map(a => a.reason)).toEqual(["r2", "r1"]); expect(audit.list("merchant", "M-H00001")).toMatchObject([{ kind: "dnc_on", entityId: "M-H00001", actor: "a" }]);
  });
  it("setGroup: override + audit; clear → auto; setDnc không đổi → false, không audit", () => {
    const db = openDb(":memory:", () => NOW), { merchants, profile, audit } = db.repos;
    merchants.setGroup("M-H00001", "C", "Chị Ba nhờ cháu", "lan");
    expect(profile.get("M-H00001")!.segment).toMatchObject({ group: "C", confidence: { level: "Cao", pct: 100 } });
    merchants.setGroup("M-H00001", null, "Hoàn tác", "lan");
    expect(audit.list("merchant", "M-H00001").map(a => [a.before, a.after])).toEqual([["C", "auto B"], ["B", "C"]]);
    expect(merchants.setDnc("M-H00001", false, "không đổi", "lan")).toBe(false); expect(audit.list("merchant", "M-H00001")).toHaveLength(2);
  });
  it("settings: get = CONFIG khi mới seed; put hợp lệ + audit before/after; sai miền → ZodError; khóa mới lấy mặc định", () => {
    const db = openDb(":memory:", () => NOW), { settings, audit } = db.repos;
    expect(settings.get()).toEqual(CONFIG);
    settings.put({ ...CONFIG, amountHandoffThreshold: 2_000_000 }, "ops", "nâng ngưỡng");
    expect(settings.get().amountHandoffThreshold).toBe(2_000_000); expect(settings.view()).toMatchObject({ updatedBy: "ops" });
    const a = audit.list("settings")[0]!; expect(a).toMatchObject({ kind: "settings_update", reason: "nâng ngưỡng" }); expect(JSON.parse(a.before!).amountHandoffThreshold).toBe(1_000_000); expect(JSON.parse(a.after!).amountHandoffThreshold).toBe(2_000_000);
    for (const bad of [{ maxProactiveCalls30d: 5 }, { amountHandoffThreshold: 50_000 }, { callWindow: { startHour: 21, endHour: 8 } }, { lowConfidence: 2 }])
      expect(() => settings.put({ ...CONFIG, ...bad }, "ops", "sai")).toThrow();
    db.raw.prepare("UPDATE settings SET value = ? WHERE key = 'rules'").run(JSON.stringify({ maxCallMinutes: 7 })); // an older row without newer keys
    expect(settings.get()).toEqual({ ...CONFIG, maxCallMinutes: 7 });
  });
  it("handoff: SLA từ settings; nhận → nhận lần 2 'taken'; done cần đã nhận", () => {
    const db = openDb(":memory:", () => NOW), { handoffs } = db.repos;
    const h = handoffs.add({ merchantId: "M-H00001", callId: undefined, to: "CS_PAYMENT", reason: "vượt ngưỡng", summary: "s" });
    expect(h).toMatchObject({ team: "CS thanh toán", group: "B", storeName: "Cơm Tấm Cô Ba", slaDueAt: min(30).toISOString(), escalateTo: "Trưởng nhóm CS", overdue: false });
    expect(handoffs.done(h.id, "lan", "chưa nhận")).toBe("not_taken");
    expect(handoffs.take(h.id, "lan")).toMatchObject({ takenBy: "lan" }); expect(handoffs.take(h.id, "minh")).toBe("taken"); expect(handoffs.take(999, "x")).toBeUndefined();
    expect(handoffs.done(h.id, "lan", "đã xử lý xong")).toMatchObject({ doneAt: NOW.toISOString() });
    expect(db.repos.audit.list("handoff")).toMatchObject([{ kind: "handoff_done", reason: "đã xử lý xong" }]);
    expect(handoffs.list(true).some(x => x.id === h.id)).toBe(false); expect(handoffs.list(false).some(x => x.id === h.id)).toBe(true);
  });
  it("leo thang: quá SLA chưa nhận → 1 thông báo [team, escalateTo], đúng một lần, chỉ ca 'open'", () => {
    const db = openDb(":memory:", () => NOW), { handoffs } = db.repos;
    const a = handoffs.add({ merchantId: "M-H00001", to: "RISK", reason: "nghi gian lận", summary: "s" }); // 15 min
    const b = handoffs.add({ merchantId: "M-H00002", to: "RISK", reason: "nghi gian lận", summary: "s" }); handoffs.take(b.id, "lan");
    expect(handoffs.list(true, "RISK", min(10)).find(x => x.id === a.id)).toMatchObject({ overdue: false, escalatedAt: null, notifications: [] });
    const late = handoffs.list(true, "RISK", min(20)).find(x => x.id === a.id)!;
    expect(late).toMatchObject({ overdue: true, escalatedAt: min(20).toISOString(), notifications: [{ recipients: ["Rủi ro", "Trưởng nhóm Rủi ro"], message: "Quá SLA chưa có người nhận, đã tự báo:" }] });
    expect(handoffs.list(true, "RISK", min(40)).find(x => x.id === a.id)!.notifications).toHaveLength(1); // once
    expect(handoffs.list(false, "RISK", min(40)).find(x => x.id === b.id)).toMatchObject({ escalatedAt: null, notifications: [] }); // taken: nobody to escalate to
    expect(handoffs.list(true, "CS", min(40)).filter(x => x.to !== "CS")).toEqual([]); // team filter
  });
  it("calls: commitTurn ghi lines/actions/agent_state, seq CAS, call_ended; round-trip", () => {
    const db = openDb(":memory:", () => NOW), { calls } = db.repos;
    expect(calls.commitTurn("c1", turn)).toEqual({ seq: 1 });
    expect(calls.commitTurn("c1", { ...turn, expectedSeq: 1, lines: [{ role: "agent", text: "chào chị" }], actions: [], ended: true })).toEqual({ seq: 2 });
    expect(calls.get("c1")).toMatchObject({ merchantId: "M-H00001", seq: 2, ended: true, agentState: { a: 1 }, transcript: [{ role: "merchant", text: "alo" }, { role: "agent", text: "chào chị" }], actions: [{ tool: "t", input: { x: 1 } }] });
    expect(() => calls.commitTurn("c1", { ...turn, expectedSeq: 2 })).toThrow("call_ended");
    expect(() => calls.commitTurn("c2", { ...turn, expectedSeq: 4 })).toThrow("stale_seq");
    expect(() => calls.commitTurn("c1", { ...turn, merchantId: "M-H00002" })).toThrow("call_mismatch");
    expect(() => calls.commitTurn("c3", { ...turn, merchantId: "nope" })).toThrow("not_found");
  });
  it("calls.finish: ghi cột Enrich + touchpoint + care_event + audit nhóm + master data; idempotent; callLog thấy cuộc gọi", () => {
    const db = openDb(":memory:", () => NOW), { calls, profile, audit } = db.repos;
    calls.startOutbound("c1", "M-H00001");
    const reset = { tool: "remote_reset_device", input: { consentConfirmed: true }, result: JSON.stringify({ ok: true, soundboxOnline: true }) };
    calls.commitTurn("c1", { ...turn, merchantId: "M-H00001", direction: "outbound", trigger: "soundbox_offline_while_selling", reason: "Loa offline 2 ngày", actions: [reset], ended: true });
    const e = { issue: "soundbox" as const, actionTaken: "Merchant thử hướng dẫn, loa vẫn im; reset từ xa", selfResolved: false, selfServiceOutcome: "failed" as const, needsHuman: false, summary: "Loa im, chị không tự làm được", sentiment: "negative" as const, satisfaction1to5: 2, doNotCallRequested: true };
    const f = calls.finish("c1", { enrich: e, enrichFailed: false, handoff: { to: "CS", reason: "xin gặp người" } })!;
    expect(f).toMatchObject({ enrich: e, groupBefore: "B", groupAfter: "C" }); // "Làm thay từ xa" + the repeat call already on file → C1
    expect(calls.finish("c1", { enrich: e, enrichFailed: false })).toEqual(f); expect(calls.finish("nope", { enrich: e, enrichFailed: false })).toBeUndefined();
    const p = profile.get("M-H00001")!;
    expect(p).toMatchObject({ selfServe: { fail180: 2 }, sentimentHistory: "negative", lastNegativeAt: NOW.toISOString(), lastProactiveTouchAt: NOW.toISOString(), flags: { doNotCall: true }, segment: { group: "C", rule: "C1" } });
    expect(p.master!.stores[0]!.data.ticketResult).toBe("Làm thay từ xa"); // persisted in master_data, re-read from the DB
    expect(p.callLog.at(-1)).toMatchObject({ id: "c1", trigger: "soundbox_offline_while_selling", direction: "outbound", enrich: { summary: e.summary, sentiment: "negative" } });
    expect(audit.list("merchant", "M-H00001").map(a => a.kind).sort()).toEqual(["dnc_on", "group_auto"]);
    expect(db.repos.handoffs.list(false).filter(h => h.callId === "c1")).toHaveLength(1);
    expect(calls.list({ merchantId: "M-H00001" })[0]).toMatchObject({ id: "c1", ended: true, needsHuman: false, source: "live" });
  });
  it("calls.finish: cuộc gọi nền (agentState.guards.noCharge) lưu lịch sử nhưng không ghi master, không đổi nhóm", () => {
    const db = openDb(":memory:", () => NOW), { calls, profile } = db.repos, before = profile.get("M-H00001")!.master;
    const reset = { tool: "remote_reset_device", input: { consentConfirmed: true }, result: JSON.stringify({ ok: true, soundboxOnline: true }) };
    calls.commitTurn("bg", { ...turn, agentState: { guards: { noCharge: true } }, actions: [reset], ended: true });
    const e = { issue: "soundbox" as const, actionTaken: "Reset từ xa", selfResolved: false, selfServiceOutcome: "not_attempted" as const, needsHuman: false, summary: "Reset loa từ xa", sentiment: "neutral" as const, satisfaction1to5: null, doNotCallRequested: false };
    expect(calls.finish("bg", { enrich: e, enrichFailed: false })).toMatchObject({ groupBefore: "B", groupAfter: "B" });
    const p = profile.get("M-H00001")!;
    expect(p.master).toEqual(before); expect(p.segment!.group).toBe("B"); expect(p.callLog.at(-1)!.id).toBe("bg");
  });
  it("calls.finish: 2 cuộc gọi nền + 1 cuộc gọi thật cùng lỗi loa trong 7 ngày → không C3 (cuộc gọi nền không tính); đối chứng 3 cuộc thật → C3", () => {
    const id = "M4B-000005", e = { issue: "soundbox" as const, actionTaken: "Hướng dẫn", selfResolved: false, selfServiceOutcome: "failed" as const, needsHuman: false, summary: "Loa không kêu", sentiment: "neutral" as const, satisfaction1to5: null, doNotCallRequested: false };
    const run = (bg: boolean) => {
      const db = openDb(":memory:", () => NOW), { calls, profile } = db.repos;
      expect(profile.get(id)!.segment!.group).toBe("B"); expect(profile.get(id)!.openIncident).toBeUndefined();
      ["t1", "t2", "user"].forEach((c, k) => {
        calls.commitTurn(c, { ...turn, merchantId: id, startedAt: min(-60 + k).toISOString(), agentState: c !== "user" && bg ? { guards: { noCharge: true } } : {}, actions: [], ended: true });
        calls.finish(c, { enrich: e, enrichFailed: false });
      });
      const p = profile.get(id)!;
      return { group: p.segment!.group, rule: p.segment!.rule, bg: p.callLog.filter(c => c.background).map(c => c.id) };
    };
    expect(run(true)).toMatchObject({ group: "B", bg: ["t1", "t2"] });
    expect(run(false)).toMatchObject({ group: "C", rule: "C3", bg: [] });
  });
  it("calls.finish: agent gia hạn SIM cho M4B-000010 (câu chuyện SIM) → chỉ K2 Được gia hạn hộ, vẫn B (không C1)", () => {
    const db = openDb(":memory:", () => NOW), { calls, profile } = db.repos, before = profile.get("M4B-000010")!;
    const renew = { tool: "renew_sim", input: { months: 12, consentConfirmed: true }, result: JSON.stringify({ renewed: true, months: 12, price: 50000 }) };
    calls.commitTurn("sim", { ...turn, merchantId: "M4B-000010", actions: [renew], ended: true });
    const e = { issue: "soundbox" as const, actionTaken: "Gia hạn SIM 12 tháng", selfResolved: false, selfServiceOutcome: "not_attempted" as const, needsHuman: false, summary: "Agent gia hạn SIM", sentiment: "positive" as const, satisfaction1to5: 5, doNotCallRequested: false };
    expect(before.segment!.group).toBe("B");
    expect(calls.finish("sim", { enrich: e, enrichFailed: false })).toMatchObject({ groupBefore: "B", groupAfter: "B" });
    const d = profile.get("M4B-000010")!.master!.stores[0]!.data;
    expect([d.simRenewal, d.ticketResult]).toEqual(["Được gia hạn hộ", before.master!.stores[0]!.data.ticketResult]);
  });
  it("calls.finish: H1 làm theo hướng dẫn xong (không link) → vẫn B, master ghi Theo hướng dẫn + số bước", () => {
    const db = openDb(":memory:", () => NOW), { calls, profile } = db.repos;
    calls.startOutbound("c2", "M-H00001");
    calls.commitTurn("c2", { ...turn, merchantId: "M-H00001", direction: "outbound", trigger: "soundbox_offline_while_selling", reason: "Loa offline 2 ngày", actions: [], ended: true });
    const e = { issue: "soundbox" as const, actionTaken: "Hướng dẫn cắm lại nguồn", selfResolved: true, selfServiceOutcome: "succeeded" as const, needsHuman: false, summary: "Chị làm theo hướng dẫn, loa kêu lại", sentiment: "positive" as const, satisfaction1to5: 5, doNotCallRequested: false, stepsDone: 4, stepsTotal: 4, helpPhrase: "guided" as const };
    expect(calls.finish("c2", { enrich: e, enrichFailed: false })).toMatchObject({ groupBefore: "B", groupAfter: "B" });
    expect(profile.get("M-H00001")!.master!.stores[0]!.data).toMatchObject({ ticketResult: "Theo hướng dẫn", stepsCompleted: "4 / 4", helpPhrase: "Hướng dẫn giúp tôi bước tiếp theo" });
  });
  it("merchants.lookup: id / SĐT / 3 số cuối; tối đa 5; rows lọc review/group/q", () => {
    const db = openDb(":memory:", () => NOW), { merchants } = db.repos;
    expect(merchants.lookup("m-h00001")).toMatchObject([{ id: "M-H00001", storeName: "Cơm Tấm Cô Ba" }]); expect(merchants.lookup("0900000801")[0]!.id).toBe("M-H00001");
    expect(merchants.lookup("801").map(x => x.id)).toContain("M-H00001"); expect(merchants.lookup("%").length).toBe(0); expect(merchants.lookup("").length).toBe(0);
    expect(merchants.rows({ group: "A" }).every(r => r.group === "A")).toBe(true); expect(merchants.rows({ q: "cơm tấm" }).map(r => r.id)).toContain("M-H00001");
    expect(merchants.rows({ review: true }).every(r => r.needsReview && (r.reviewAudit || r.confidence.level === "Thấp" || r.confidence.pct < 70))).toBe(true);
    expect(merchants.rows().find(r => r.id === "M-H00001")).toMatchObject({ stage: "ACTIVE", group: "B", careOverride: null, stats: { lastTxnAt: expect.any(String) } });
  });
});

// The two Turso errors seen on prod (09/12), verbatim.
const GONE = `Hrana(Api("status=404 Not Found, body={\"error\":\"stream not found: a37fb8de:102883da\"}"))`, CLOSED = `Hrana(Http("connection closed before message completed"))`;
/** Turso stand-in over one shared SQLite DB. A fault throws once on the first SQL it matches: before the SQL runs, or after (`ran`: the response was lost).
 * The connection then answers "stream not found" to everything (the driver keeps the dead baton); closing it drops its open transaction, as the server does. */
function fakeTurso(...faults: { on: RegExp; msg: string; ran?: boolean }[]) {
  const { DatabaseSync: Sqlite } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
  const base = new Sqlite(":memory:"); base.exec("CREATE TABLE t(v TEXT)");
  const f = { opens: 0, rows: () => base.prepare("SELECT v FROM t ORDER BY rowid").all().map(r => r.v) };
  const open = () => {
    f.opens++; let dead = false;
    const hit = <T>(sql: string, run: () => T): T => {
      if (dead) throw new Error(GONE);
      const i = faults.findIndex(x => x.on.test(sql)); if (i < 0) return run();
      const [x] = faults.splice(i, 1); if (x!.ran) run();
      dead = true; throw new Error(x!.msg);
    };
    return { prepare: (sql: string) => { const s = base.prepare(sql); return { get: (...a: never[]) => hit(sql, () => s.get(...a)), all: (...a: never[]) => hit(sql, () => s.all(...a)), run: (...a: never[]) => hit(sql, () => s.run(...a)) }; },
      exec: (sql: string) => hit(sql, () => base.exec(sql)), close: () => { if (base.isTransaction) base.exec("ROLLBACK"); } } as unknown as DatabaseSync;
  };
  const { db, tx } = connect(open, true), add = (v: string) => db.prepare("INSERT INTO t VALUES(?)").run(v);
  return { f, db, tx, add };
}

describe("libsql: một lần thử lại khi stream Turso chết", () => {
  it("câu lệnh ngoài transaction: stream not found → chạy lại 1 lần trên kết nối mới; câu đã prepare trước đó cũng chạy được", () => {
    const { f, db, add } = fakeTurso({ on: /INSERT/, msg: GONE });
    const read = db.prepare("SELECT count(*) AS n FROM t"); // prepared on the connection that dies
    add("a");
    expect(f.rows()).toEqual(["a"]); expect(f.opens).toBe(2);
    expect(read.get()).toEqual({ n: 1 }); expect(f.opens).toBe(2);
  });
  it("connection closed: SELECT chạy lại; câu ghi có thể đã chạy thì ném lỗi, không ghi 2 lần", () => {
    const w = fakeTurso({ on: /INSERT/, msg: CLOSED, ran: true });
    expect(() => w.add("a")).toThrow("connection closed"); expect(w.f.rows()).toEqual(["a"]); expect(w.f.opens).toBe(1);
    const r = fakeTurso({ on: /SELECT/, msg: CLOSED });
    expect(r.db.prepare("SELECT count(*) AS n FROM t").get()).toEqual({ n: 0 }); expect(r.f.opens).toBe(2);
  });
  it("transaction: không chạy lại từng câu; cả hàm chạy lại 1 lần khi stream chết trước COMMIT (BEGIN, giữa chừng, COMMIT chưa tới server); không ghi 2 lần", () => {
    for (const on of [/BEGIN/, /INSERT/, /COMMIT/]) {
      const { f, tx, add } = fakeTurso({ on, msg: GONE }); let n = 0;
      expect(tx(() => { n++; add("a"); add("b"); return "ok"; })).toBe("ok");
      expect([String(on), f.rows(), f.opens]).toEqual([String(on), ["a", "b"], 2]);
      expect(n).toBe(on.source === "BEGIN" ? 1 : 2);
    }
    // the function swallows the error: no later statement runs outside the dead transaction, the whole function goes again
    const { f, tx, add } = fakeTurso({ on: /INSERT/, msg: GONE }); let n = 0;
    tx(() => { n++; try { add("a"); } catch { /* swallowed */ } add("b"); });
    expect([f.rows(), n, f.opens]).toEqual([["a", "b"], 2, 2]);
  });
  it("COMMIT bị cắt (connection closed) có thể đã ghi: ném lỗi, không chạy lại", () => {
    const { f, tx, add } = fakeTurso({ on: /COMMIT/, msg: CLOSED, ran: true }); let n = 0;
    expect(() => tx(() => { n++; add("a"); })).toThrow("connection closed");
    expect([f.rows(), n, f.opens]).toEqual([["a"], 1, 1]);
  });
  it("lỗi khác không thử lại; chỉ thử lại 1 lần", () => {
    const a = fakeTurso({ on: /INSERT/, msg: "SQLITE_CONSTRAINT: UNIQUE constraint failed" }); let n = 0;
    expect(() => a.add("a")).toThrow("SQLITE_CONSTRAINT"); expect(a.f.opens).toBe(1);
    const b = fakeTurso();
    expect(() => b.tx(() => { n++; b.add("a"); throw new Error("boom"); })).toThrow("boom");
    expect([b.f.rows(), n, b.f.opens]).toEqual([[], 1, 1]);
    const c = fakeTurso({ on: /BEGIN/, msg: GONE }, { on: /BEGIN/, msg: GONE }); n = 0;
    expect(() => c.tx(() => { n++; })).toThrow("stream not found"); expect([n, c.f.opens]).toEqual([0, 2]);
    const d = fakeTurso({ on: /INSERT/, msg: GONE }, { on: /INSERT/, msg: GONE });
    expect(() => d.add("a")).toThrow("stream not found"); expect([d.f.rows(), d.f.opens]).toEqual([[], 2]);
  });
});
