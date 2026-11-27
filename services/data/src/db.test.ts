import { describe, it, expect } from "vitest";
import { join } from "node:path";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { CONFIG } from "@mca/shared";
import { openDb } from "./db.js";

const NOW = new Date("2026-11-27T05:00:00Z"), min = (m: number) => new Date(NOW.getTime() + m * 60000);
const turn = { expectedSeq: 0, merchantId: "M-H00001", direction: "inbound" as const, trigger: "inbound", reason: "r", startedAt: NOW.toISOString(), agentState: { a: 1 }, lines: [{ role: "merchant" as const, text: "alo" }],
  actions: [{ tool: "t", input: { x: 1 }, result: undefined }], ended: false, patch: {} };

describe("db", () => {
  it("seed 32 merchant (29 Lộc + 3 hero) khi rỗng; mở lại: schema_migrations 001–004", () => {
    const db = openDb(":memory:", () => NOW);
    const ids = db.repos.profile.list().map(p => p.id);
    expect(ids).toHaveLength(32); expect(ids.slice(0, 3)).toEqual(["M-H00001", "M-H00002", "M-H00003"]);
    expect(db.raw.prepare("SELECT version FROM schema_migrations ORDER BY version").all()).toEqual([{ version: "001" }, { version: "002" }, { version: "003" }, { version: "004" }]);
  });
  it("file DB: mở lại qua ngày giữ DNC và lịch hẹn", () => {
    const p = join(mkdtempSync(join(tmpdir(), "mca-")), "a", "b", "t.db"); // R34: DB_PATH trong thư mục chưa có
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
    expect(profile.get("M-H00001")!.segment).toMatchObject({ group: "C", confidence: 1 });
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
    for (const bad of [{ maxProactiveCalls30d: 5 }, { amountHandoffThreshold: 50_000 }, { callWindow: { startHour: 21, endHour: 8 } }, { ageThreshold: 65.5 }])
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
    expect(late).toMatchObject({ overdue: true, escalatedAt: min(20).toISOString(), notifications: [{ recipients: ["Risk", "Trưởng nhóm Risk"], message: `${a.id} quá SLA chưa nhận; tự leo thang.` }] });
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
  it("calls.finish: ghi cột Enrich + touchpoint + care_event + audit nhóm; idempotent; callLog thấy cuộc gọi", () => {
    const db = openDb(":memory:", () => NOW), { calls, profile, audit } = db.repos;
    calls.startOutbound("c1", "M-H00001");
    calls.commitTurn("c1", { ...turn, merchantId: "M-H00001", direction: "outbound", trigger: "soundbox_offline_while_selling", reason: "Loa offline 2 ngày", ended: true });
    const e = { issue: "soundbox" as const, actionTaken: "Merchant thử hướng dẫn, loa vẫn im", selfResolved: false, selfServiceOutcome: "failed" as const, needsHuman: false, summary: "Loa im, chị không tự làm được", sentiment: "negative" as const, satisfaction1to5: 2, doNotCallRequested: true };
    const f = calls.finish("c1", { enrich: e, enrichFailed: false, handoff: { to: "CS", reason: "xin gặp người" } })!;
    expect(f).toMatchObject({ enrich: e, groupBefore: "B", groupAfter: "C" }); // second failure → S1
    expect(calls.finish("c1", { enrich: e, enrichFailed: false })).toEqual(f); expect(calls.finish("nope", { enrich: e, enrichFailed: false })).toBeUndefined();
    const p = profile.get("M-H00001")!;
    expect(p).toMatchObject({ selfServe: { fail180: 2 }, sentimentHistory: "negative", lastNegativeAt: NOW.toISOString(), lastProactiveTouchAt: NOW.toISOString(), flags: { doNotCall: true }, segment: { group: "C" } });
    expect(p.callLog.at(-1)).toMatchObject({ id: "c1", trigger: "soundbox_offline_while_selling", direction: "outbound", enrich: { summary: e.summary, sentiment: "negative" } });
    expect(audit.list("merchant", "M-H00001").map(a => a.kind).sort()).toEqual(["dnc_on", "group_auto"]);
    expect(db.repos.handoffs.list(false).filter(h => h.callId === "c1")).toHaveLength(1);
    expect(calls.list({ merchantId: "M-H00001" })[0]).toMatchObject({ id: "c1", ended: true, needsHuman: false, source: "live" });
  });
  it("merchants.lookup: id / SĐT / 3 số cuối; tối đa 5; rows lọc review/group/q", () => {
    const db = openDb(":memory:", () => NOW), { merchants } = db.repos;
    expect(merchants.lookup("m-h00001")).toMatchObject([{ id: "M-H00001", storeName: "Cơm Tấm Cô Ba" }]); expect(merchants.lookup("0900000801")[0]!.id).toBe("M-H00001");
    expect(merchants.lookup("801").map(x => x.id)).toContain("M-H00001"); expect(merchants.lookup("%").length).toBe(0); expect(merchants.lookup("").length).toBe(0);
    expect(merchants.rows({ group: "A" }).every(r => r.group === "A")).toBe(true); expect(merchants.rows({ q: "cơm tấm" }).map(r => r.id)).toContain("M-H00001");
    expect(merchants.rows({ review: true }).every(r => r.needsReview && r.confidence < 0.7)).toBe(true);
    expect(merchants.rows().find(r => r.id === "M-H00001")).toMatchObject({ stage: "ACTIVE", group: "B", careOverride: null, stats: { lastTxnAt: expect.any(String) } });
  });
});
