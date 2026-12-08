import { afterEach, describe, it, expect, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { ABC_MODEL_VERSION, calibrate, thresholdRationale, vnDay, type ThresholdAgentInput } from "@mca/shared";
import { createDataApp } from "./app.js";
import { openDb, type Db } from "./db.js";
import type { ThresholdHooks } from "./routes/public.js";
import { THRESHOLD_AGENT_DAILY } from "./repos/thresholds.js";
import { CALIBRATION_IDS, HERO_IDS } from "../seed/heroes.js";
import { LABEL_MERCHANTS } from "../seed/reviewLabels.js";

const NOW = new Date("2026-12-09T03:00:00Z"), MIN = 60_000, DAY = 86_400_000; // 10:00 VN
const [BUN, COM, KHOA] = CALIBRATION_IDS; // Bún Riêu 66, Cơm Gà 67, Tạp Hóa 69 (B, Trung bình)
const OPS = "ĐINH QUỐC BẢO", ADMIN = "VŨ THANH HÀ", H = { "x-access-code": "x" };
const agree = { group: "B", reason: "Đồng ý nhóm AI đề xuất", by: OPS, explicit: true };
/** A rationale the agent might write: the template reworded, still exact. */
const goodAgent = (input: ThresholdAgentInput) => ({ status: "done", value: input.proposed, rationale: thresholdRationale(input).replace("Trong 90 ngày qua, ", "Trong 90 ngày gần đây, ") });

function mk(threshold?: ThresholdHooks, db: Db = openDb(":memory:", () => new Date(clock.t))) {
  const work: Promise<unknown>[] = [], inputs: ThresholdAgentInput[] = [];
  const hooks = threshold ?? { trigger: true, agent: async (i: ThresholdAgentInput) => { inputs.push(i); return goodAgent(i); } };
  const app = createDataApp({ db, accessCode: "x", internalToken: "t", dailyCap: 10_000, perMinute: 10_000, waitUntil: p => { work.push(p); }, threshold: hooks });
  const settle = () => Promise.all(work.splice(0));
  const queue = async () => (await request(app).get("/api/v1/merchants?review=1").set(H).expect(200)).body.items as { id: string; reviewAudit?: true }[];
  const view = async () => (await request(app).get("/api/v1/threshold").set(H).expect(200)).body;
  return { db, app, work, inputs, settle, queue, view };
}
const clock = { t: NOW.getTime() };
afterEach(() => { clock.t = NOW.getTime(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });
const labels = (db: Db) => db.raw.prepare(`SELECT merchant_id AS m, "by", ai_group AS ai, ai_pct AS pct, ops_group AS ops, explicit, queue, threshold_at AS t, model_version AS v, reason, source FROM review_labels WHERE source = 'ops' ORDER BY id`).all();
const proposals = (db: Db) => db.raw.prepare("SELECT id, status, from_value AS f, to_value AS t, signature AS sig, rationale_by AS by, agent_status AS agent, note FROM threshold_proposals ORDER BY id").all() as
  { id: number; status: string; f: number; t: number; sig: string; by: string; agent: string; note: string | null }[];

describe("migration 022 + seed", () => {
  it("tables, one pending proposal at most, one sample row per merchant and day", () => {
    const { db } = mk();
    expect(db.raw.prepare("SELECT version FROM schema_migrations WHERE version = '022'").get()).toEqual({ version: "022" });
    const ins = () => db.raw.prepare("INSERT INTO threshold_proposals(status, from_value, to_value, signature, stats, rationale, rationale_by, agent_status, created_at) VALUES('pending', 0.7, 0.65, 's', '{}', 'r', 'template', 'pending', 't')").run();
    ins(); expect(ins).toThrow(/UNIQUE/);
    db.raw.prepare("INSERT INTO review_samples(day, merchant_id) VALUES('2026-12-09', 'M-000002')").run();
    expect(() => db.raw.prepare("INSERT INTO review_samples(day, merchant_id) VALUES('2026-12-09', 'M-000002')").run()).toThrow(/UNIQUE|PRIMARY/);
  });
  it("seed: 180 illustrative labels in the shape the card shows, no proposal; label merchants are old, non-hero, not queued; the 3 story merchants sit at 66/67/69", () => {
    const { db } = mk(), ps = db.repos.profile.list(), rows = db.repos.merchants.rows();
    expect(db.raw.prepare("SELECT count(*) n, count(DISTINCT merchant_id) m, min(at) lo FROM review_labels WHERE source = 'seed'").get()).toMatchObject({ n: 180, m: 49 });
    expect(proposals(db)).toEqual([]);
    const c = calibrate(db.repos.thresholds.labels(), 0.7, NOW, { sources: ["ops", "seed"] });
    expect(c.bands.map(b => [b.n, b.kept, b.audit])).toEqual([[18, 12, 0], [14, 10, 0], [33, 28, 0], [50, 48, 0], [31, 30, 31], [18, 18, 18], [6, 6, 6], [4, 4, 4]]);
    expect([c.code, c.proposed, c.counted, c.reference, c.seeded]).toEqual(["lower", 0.65, 174, 6, 174]);
    expect(LABEL_MERCHANTS).toHaveLength(49);
    for (const id of LABEL_MERCHANTS) {
      const p = ps.find(x => x.id === id)!, r = rows.find(x => x.id === id)!;
      expect([id, HERO_IDS.has(id), (NOW.getTime() - Date.parse(p.lifecycle.purchasedAt)) / DAY >= 60, r.needsReview && !r.reviewAudit]).toEqual([id, false, true, false]);
    }
    expect(CALIBRATION_IDS.map(id => { const s = ps.find(p => p.id === id)!.segment!; return [id, s.group, s.confidence.level, s.confidence.pct, HERO_IDS.has(id)]; }))
      .toEqual([[BUN, "B", "Trung bình", 66, true], [COM, "B", "Trung bình", 67, true], [KHOA, "B", "Trung bình", 69, true]]);
  });
  it("prod path: a DB seeded before 022 gets the tables, the 3 merchants and the 180 labels once; users' writes kept; FK clean (node:sqlite and libsql)", () => {
    for (const driver of ["", "libsql"]) {
      vi.stubEnv("DB_DRIVER", driver);
      const p = join(mkdtempSync(join(tmpdir(), "mca-")), "prod.db"), n = (d: Db, sql: string) => (d.raw.prepare(sql).get() as { n: number }).n;
      const a = openDb(p, () => NOW), seedAt = (d: Db) => (d.raw.prepare("SELECT v FROM meta WHERE k = 'seedAt'").get() as { v: string }).v, at0 = seedAt(a);
      a.repos.merchants.setDnc("M-H00002", true, "khách nhờ", "ops");
      const ids = CALIBRATION_IDS.map(id => `'${id}'`).join(",");
      a.raw.exec(`DROP TABLE review_labels; DROP TABLE threshold_proposals; DROP TABLE review_samples; ALTER TABLE merchants DROP COLUMN group_review; DELETE FROM schema_migrations WHERE version = '022';
        ${["care_events", "devices", "transactions", "touchpoints"].map(t => `DELETE FROM ${t} WHERE merchant_id IN (${ids});`).join("")} DELETE FROM merchants WHERE id IN (${ids});`);
      expect(n(a, "SELECT count(*) n FROM merchants")).toBe(64); a.close();
      const later = new Date(NOW.getTime() + 3 * DAY), b = openDb(p, () => later);
      expect([driver, n(b, "SELECT count(*) n FROM merchants"), n(b, "SELECT count(*) n FROM review_labels WHERE source = 'seed'"), n(b, "SELECT count(*) n FROM threshold_proposals")]).toEqual([driver, 67, 180, 0]);
      expect(b.raw.prepare("SELECT version FROM schema_migrations WHERE version = '022'").get()).toEqual({ version: "022" });
      expect(b.raw.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
      expect(b.repos.profile.get("M-H00002")!.flags.doNotCall).toBe(true); expect(seedAt(b)).toBe(at0); // no re-seed
      expect(b.repos.profile.get(BUN)!.segment!.confidence).toEqual({ level: "Trung bình", pct: 66 });
      expect(b.repos.thresholds.view().calibration).toMatchObject({ code: "lower", proposed: 0.65 });
      b.close();
      const c = openDb(p, () => later);
      expect([n(c, "SELECT count(*) n FROM merchants"), n(c, "SELECT count(*) n FROM review_labels")]).toEqual([67, 180]); // nothing twice
      c.close();
    }
  });
  it("the 3 story merchants keep their confidence through a week of Hub ticks (in-app sends, follow-ups; background calls skip HERO_IDS)", () => {
    vi.stubEnv("SIM_TRAFFIC", "on"); vi.stubEnv("SIM_INTERVAL_SEC", "0"); vi.stubEnv("SIM_MAX_ACTIVE", "100");
    const { db } = mk(), pct = () => CALIBRATION_IDS.map(id => db.repos.profile.get(id)!.segment!.confidence);
    const start = pct();
    for (let h = 0; h < 7 * 24; h += 2) { clock.t += 2 * 3_600_000; db.repos.schedules.claimTraffic(true); db.repos.schedules.followUp(); }
    expect(pct()).toEqual(start);
    expect(pct().every(c => c.level === "Trung bình" && c.pct >= 65 && c.pct < 70)).toBe(true);
  }, 60_000);
});

describe("label capture (setGroup)", () => {
  it("agree with the engine: reviewed marker, no pin, engine confidence kept; the label stores the engine view before the decision", () => {
    const { db } = mk(), { merchants, profile } = db.repos;
    merchants.rows();
    const r = merchants.setGroup(BUN, "B", "Đồng ý nhóm AI đề xuất", OPS, true)!;
    expect(r.counted).toBe(true);
    const p = profile.get(BUN)!;
    expect([p.groupOverride, p.groupReview, p.segment!.confidence]).toEqual([undefined, { group: "B", pct: 66, at: NOW.toISOString(), by: OPS }, { level: "Trung bình", pct: 66 }]);
    expect(db.raw.prepare("SELECT count(*) n FROM group_overrides WHERE merchant_id = ?").get(BUN)).toEqual({ n: 0 });
    expect(merchants.rows({ review: true }).some(x => x.id === BUN)).toBe(false);
    expect(labels(db)).toEqual([{ m: BUN, by: OPS, ai: "B", pct: 66, ops: "B", explicit: 1, queue: "low", t: 0.7, v: ABC_MODEL_VERSION, reason: "Đồng ý nhóm AI đề xuất", source: "ops" }]);
    expect(merchants.detail(BUN, r.pre)).toEqual(merchants.detail(BUN)); // the response built from what setGroup loaded = a fresh read
  });
  it("disagree pins as before; on a pinned merchant the label still carries the engine group and pct (never Cao 100), queue 'none' → not counted", () => {
    const { db } = mk(), { merchants, profile } = db.repos, eng = profile.get("M-H00001")!.segment!;
    expect(merchants.setGroup("M-H00001", "C", "Chị Ba nhờ cháu làm hộ", OPS, true)!.counted).toBe(false); // M-H00001 is not queued (Cao): a "Đổi nhóm", reference only
    expect(profile.get("M-H00001")!.segment).toMatchObject({ group: "C", confidence: { level: "Cao", pct: 100 } });
    merchants.setGroup("M-H00001", "A", "Đổi lại", OPS, true);
    expect(labels(db)).toMatchObject([{ ai: eng.group, pct: eng.confidence.pct, ops: "C", explicit: 0, queue: "none" }, { ai: eng.group, pct: eng.confidence.pct, ops: "A", explicit: 0, queue: "none" }]);
    merchants.setGroup("M-H00001", eng.group, "Theo AI", OPS, true); // agreeing on a pinned merchant removes the pin and marks it reviewed
    expect([profile.get("M-H00001")!.groupOverride, profile.get("M-H00001")!.groupReview?.group]).toEqual([undefined, eng.group]);
  });
  it("disagree in the queue is counted; null clears pin and marker and stores no label; explicit=false is stored as 0; unknown id → null", () => {
    const { db } = mk(), { merchants, profile } = db.repos;
    expect(merchants.setGroup(COM, "A", "Chủ quán tự làm hết", OPS, true)!.counted).toBe(true);
    expect(profile.get(COM)!.groupOverride).toMatchObject({ group: "A" });
    merchants.setGroup(KHOA, "B", "Đồng ý", "TRẦN BẢO VY");
    expect(labels(db)).toMatchObject([{ m: COM, ai: "B", pct: 67, ops: "A", explicit: 1, queue: "low" }, { m: KHOA, ai: "B", pct: 69, ops: "B", explicit: 0, queue: "low" }]);
    merchants.setGroup(COM, null, "Theo luật tự động", OPS); merchants.setGroup(KHOA, null, "Theo luật tự động", OPS);
    expect([profile.get(COM)!.groupOverride, profile.get(KHOA)!.groupReview]).toEqual([undefined, undefined]);
    expect(labels(db)).toHaveLength(2);
    expect(db.repos.audit.list("merchant", COM).map(a => [a.before, a.after])).toEqual([["A", "auto B"], ["B", "A"]]);
    expect(merchants.setGroup("nope", "A", "không có", OPS)).toBeNull();
  });
  it("a failing audit write rolls back the label and the marker", () => {
    const { db } = mk();
    vi.spyOn(db.repos.audit, "add").mockImplementation(() => { throw new Error("audit down"); });
    expect(() => db.repos.merchants.setGroup(BUN, "B", "Đồng ý", OPS, true)).toThrow("audit down");
    expect([labels(db), db.repos.profile.get(BUN)!.groupReview]).toEqual([[], undefined]);
  });
  it("the reviewed marker lapses once the engine group differs: the merchant is back in the queue", () => {
    const { db } = mk(), { merchants } = db.repos;
    merchants.setGroup(BUN, "B", "Đồng ý", OPS, true);
    expect(merchants.rows({ review: true }).some(r => r.id === BUN)).toBe(false);
    db.raw.prepare("UPDATE merchants SET group_review = json_set(group_review, '$.group', 'A') WHERE id = ?").run(BUN); // reviewed when the engine said A; it says B now
    expect(merchants.rows({ review: true }).some(r => r.id === BUN)).toBe(true);
  });
});

describe("random review sample (Kiểm ngẫu nhiên)", () => {
  const today = vnDay(NOW.getTime()), sample = (db: Db) => (db.raw.prepare("SELECT merchant_id AS id FROM review_samples WHERE day = ? ORDER BY merchant_id").all(today) as { id: string }[]).map(r => r.id);
  it("the first list read of the VN day picks 5% (3 merchants) above the threshold; fixed for the day even when the threshold changes; rowOf never writes", () => {
    const { db } = mk(), { merchants, profile, settings } = db.repos;
    merchants.rowOf(profile.get("M-000002")!, settings.get(), NOW);
    expect(sample(db)).toEqual([]);
    const rows = merchants.rows(), picked = sample(db);
    expect(picked).toHaveLength(3);
    for (const id of picked) {
      const r = rows.find(x => x.id === id)!;
      expect([id, HERO_IDS.has(id), r.needsReview, r.reviewAudit, r.overridden, r.confidence.level !== "Thấp" && r.confidence.pct >= 70]).toEqual([id, false, true, true, false, true]);
    }
    expect(rows.filter(r => r.reviewAudit).map(r => r.id).sort()).toEqual(picked);
    settings.put({ ...settings.get(), lowConfidence: 0.65 }, ADMIN, "thử");
    merchants.rows(); expect(sample(db)).toEqual(picked);
    clock.t += DAY; merchants.rows(); expect(sample(db)).toEqual(picked); // tomorrow's sample is its own day
    expect((db.raw.prepare("SELECT count(DISTINCT day) n FROM review_samples").get() as { n: number }).n).toBe(2);
  });
  it("never picks heroes / story merchants, pinned, reviewed, Thấp or under-threshold merchants; rate 0 turns it off", () => {
    const { db } = mk(), { merchants, settings, profile } = db.repos;
    settings.put({ ...settings.get(), auditRatePct: 20 }, ADMIN, "kiểm nhiều");
    merchants.setGroup("M-000002", "C", "Ghim", OPS); merchants.setGroup("M-000003", profile.get("M-000003")!.segment!.group, "Đã duyệt", OPS);
    merchants.rows();
    const picked = sample(db), ps = db.repos.profile.list();
    expect(picked.length).toBeGreaterThan(5);
    expect(picked.filter(id => HERO_IDS.has(id) || ["M-000002", "M-000003"].includes(id))).toEqual([]);
    expect(picked.every(id => { const s = ps.find(p => p.id === id)!.segment!; return s.confidence.level !== "Thấp" && s.confidence.pct >= 70; })).toBe(true);
    const off = mk().db;
    off.repos.settings.put({ ...off.repos.settings.get(), auditRatePct: 0 }, ADMIN, "tắt");
    expect([off.repos.merchants.rows().filter(r => r.reviewAudit), sample(off)]).toEqual([[], []]);
  });
  it("two instances racing on the first read of the day end up with one set, never the union", () => {
    const { db } = mk(), raw = db.raw as unknown as { prepare: (s: string) => Record<string, (...a: unknown[]) => unknown> }, prepare = raw.prepare.bind(raw);
    raw.prepare = (s: string) => {
      const st = prepare(s);
      if (!s.startsWith("INSERT OR IGNORE INTO review_samples")) return st;
      const run = st.run!.bind(st);
      return { ...st, run: (...a: unknown[]) => { prepare("INSERT INTO review_samples(day, merchant_id) VALUES(?, 'M-000002')").run!(today); return run(...a); } }; // the other instance commits first
    };
    db.repos.merchants.rows();
    expect(sample(db)).toEqual(["M-000002"]);
  });
  it("a pick on a sampled merchant is labelled 'audit' and counted", () => {
    const { db } = mk(), { merchants } = db.repos;
    const id = merchants.rows().find(r => r.reviewAudit)!.id, g = db.repos.profile.get(id)!.segment!.group;
    expect(merchants.setGroup(id, g, "Đúng nhóm", OPS, true)!.counted).toBe(true);
    expect(labels(db)).toMatchObject([{ m: id, queue: "audit", explicit: 1 }]);
    expect(merchants.rows({ review: true }).some(r => r.id === id)).toBe(false);
  });
});

describe("proposals (thresholds repo)", () => {
  const live = (db: Db, id: string = BUN, g = "B", by = OPS) => db.repos.merchants.setGroup(id, g as "B", "Đồng ý", by, true);
  it("afterLabel: pending with the template; same numbers → nothing; new deciding numbers → supersede + new; label elsewhere → nothing; no recommendation → supersede", () => {
    const { db } = mk(), t = db.repos.thresholds;
    live(db);
    const a = t.afterLabel(0.7)!;
    expect(a.input).toMatchObject({ current: 0.7, proposed: 0.65, direction: "lower", deciding: { from: 65, to: 69, n: 51, kept: 49 } });
    expect(proposals(db)).toEqual([{ id: a.id, status: "pending", f: 0.7, t: 0.65, sig: "70|65|51/49", by: "template", agent: "pending", note: null }]);
    expect(db.raw.prepare("SELECT rationale FROM threshold_proposals").get()).toEqual({ rationale: thresholdRationale(a.input) });
    expect(t.afterLabel(0.7)).toBeNull();
    db.repos.merchants.setGroup("M4B-000001", "C", "Kiểm", OPS, true); // not queued, outside the deciding band: reference only
    expect(t.afterLabel(0.7)).toBeNull();
    live(db, COM); // a second pick in 65–69
    const b = t.afterLabel(0.7)!;
    expect(proposals(db).map(p => [p.status, p.sig, p.note])).toEqual([["superseded", "70|65|51/49", "Có số liệu mới"], ["pending", "70|65|52/50", null]]);
    expect(t.afterLabel(0.65)).toBeNull(); // at 65% the rule says keep
    expect(proposals(db).map(p => [p.id, p.status, p.note])).toEqual([[a.id, "superseded", "Có số liệu mới"], [b.id, "superseded", "Số liệu mới không còn ủng hộ đề xuất"]]);
  });
  it("a rejection holds while the numbers are the same; after Hoàn tác the same numbers propose again", () => {
    const { db } = mk(), t = db.repos.thresholds;
    live(db);
    const a = t.afterLabel(0.7)!;
    t.reject(a.id, ADMIN, "Chờ thêm dữ liệu");
    expect(t.afterLabel(0.7)).toBeNull();
    live(db, COM); const b = t.afterLabel(0.7)!; // new numbers → a new proposal
    t.approve(b.id, ADMIN); t.revert(b.id, ADMIN);
    const c = t.afterLabel(0.7)!;
    expect([c.id > b.id, proposals(db).map(p => p.status)]).toEqual([true, ["rejected", "reverted", "pending"]]);
  });
  it("finishAgent: a valid answer replaces the template; wrong value / bad text / malformed / not pending keep it; idempotent", () => {
    const { db } = mk(), t = db.repos.thresholds;
    live(db);
    const a = t.afterLabel(0.7)!, rat = () => db.raw.prepare("SELECT rationale, rationale_by AS by, agent_status AS s FROM threshold_proposals WHERE id = ?").get(a.id);
    for (const bad of [{ status: "done", value: 0.6, rationale: goodAgent(a.input).rationale }, { status: "done", value: 0.65, rationale: goodAgent(a.input).rationale.replace("Hạ", "Nâng") },
      { status: "done", value: 0.65, rationale: `${goodAgent(a.input).rationale} Mã M4B-5B1E7C20A4.` }, { status: "done", value: "0.65", rationale: "x" }, { status: "fallback", reason: "cap" }, null]) {
      db.raw.prepare("UPDATE threshold_proposals SET agent_status = 'pending' WHERE id = ?").run(a.id);
      t.finishAgent(a.id, a.input, bad);
      expect([bad, rat()]).toEqual([bad, { rationale: thresholdRationale(a.input), by: "template", s: "fallback" }]);
    }
    db.raw.prepare("UPDATE threshold_proposals SET agent_status = 'pending' WHERE id = ?").run(a.id);
    t.finishAgent(a.id, a.input, { ...goodAgent(a.input), value: 0.65 + 1e-12, extra: 1 }); // float noise is the same threshold (0,65000001 would not be: cut 66)
    expect(rat()).toEqual({ rationale: goodAgent(a.input).rationale, by: "agent", s: "done" });
    t.finishAgent(a.id, a.input, { status: "fallback" }); expect(rat()).toMatchObject({ by: "agent", s: "done" }); // a late second answer changes nothing
    live(db, COM); const b = t.afterLabel(0.7)!; // a superseded proposal never takes the agent's text
    t.finishAgent(a.id, a.input, goodAgent(a.input)); expect(rat()).toMatchObject({ by: "agent" });
    t.approve(b.id, ADMIN); t.finishAgent(b.id, b.input, goodAgent(b.input)); // decided before the agent answered: the text the Admin saw stays
    expect(db.raw.prepare("SELECT rationale_by AS by, agent_status AS s FROM threshold_proposals WHERE id = ?").get(b.id)).toEqual({ by: "template", s: "fallback" });
  });
  it("view: live calibration + illustrative; impact for the pending value; an agent silent for 2 min turns into the template (written only then); history hides superseded", () => {
    const { db } = mk(), t = db.repos.thresholds;
    db.repos.merchants.rows();
    let v = t.view();
    expect([v.current, v.calibration.code, v.illustrative, v.pending, v.impact, v.history, v.revertableId, v.audit]).toEqual([0.7, "lower", true, null, null, [], null, { ratePct: 5, today: 3 }]);
    live(db); const a = t.afterLabel(0.7)!;
    v = t.view();
    expect(v.pending).toMatchObject({ id: a.id, from: 0.7, to: 0.65, direction: "lower", deciding: { n: 51, kept: 49, ratePct: 96, lowPct: 87 }, rationaleBy: "template", agentStatus: "pending", illustrative: true });
    expect(v.impact).toEqual({ now: 7, after: 5, moved: 2, changePct: 4 });
    const writes = () => (db.raw.prepare("SELECT agent_status AS s FROM threshold_proposals WHERE id = ?").get(a.id) as { s: string }).s;
    clock.t += 2 * MIN - 1; expect([t.view().pending!.agentStatus, writes()]).toEqual(["pending", "pending"]);
    clock.t += 2; expect([t.view().pending!.agentStatus, writes()]).toEqual(["fallback", "fallback"]);
    live(db, COM); const b = t.afterLabel(0.7)!; t.reject(b.id, ADMIN, "Chờ thêm dữ liệu");
    v = t.view();
    expect([v.pending, v.history.map(h => [h.id, h.status, h.note])]).toEqual([null, [[b.id, "rejected", "Chờ thêm dữ liệu"]]]);
  });
  it("approve: lowConfidence through the settings path (audit names the proposal); stale threshold → 409; decided → 409; reject audits; Hoàn tác only the latest approved while unchanged", () => {
    const { db } = mk(), t = db.repos.thresholds, { settings, audit } = db.repos;
    live(db); const a = t.afterLabel(0.7)!;
    const v = t.approve(a.id, ADMIN);
    expect([settings.get().lowConfidence, v.current, v.revertableId, v.pending]).toEqual([0.65, 0.65, a.id, null]);
    expect(audit.list("settings")[0]).toMatchObject({ kind: "settings_update", actor: ADMIN, reason: `Duyệt đề xuất hiệu chỉnh ngưỡng #${a.id}: 70% → 65%` });
    expect(JSON.parse(audit.list("settings")[0]!.after!).lowConfidence).toBe(0.65);
    expect(() => t.approve(a.id, ADMIN)).toThrow(expect.objectContaining({ status: 409, code: "not_pending" }));
    expect(() => t.approve(999, ADMIN)).toThrow(expect.objectContaining({ status: 404 }));
    // a proposal made under 70% cannot be approved once someone set 75% by hand
    t.revert(a.id, ADMIN);
    expect(audit.list("settings")[0]).toMatchObject({ reason: `Hoàn tác đề xuất #${a.id}: 65% → 70%` }); expect(settings.get().lowConfidence).toBe(0.7);
    expect(() => t.revert(a.id, ADMIN)).toThrow(expect.objectContaining({ status: 409, code: "not_revertable" }));
    live(db, COM); const b = t.afterLabel(0.7)!;
    settings.put({ ...settings.get(), lowConfidence: 0.75 }, ADMIN, "đặt tay");
    expect(() => t.approve(b.id, ADMIN)).toThrow(expect.objectContaining({ status: 409, code: "stale_threshold" }));
    t.reject(b.id, ADMIN, "Không phù hợp");
    expect(audit.list("settings")[0]).toMatchObject({ kind: "threshold_rejected", actor: ADMIN, before: "70% → 65%", reason: "Không phù hợp" });
    expect(() => t.reject(b.id, ADMIN, "lần hai")).toThrow(expect.objectContaining({ status: 409 }));
  });
  it("Hoàn tác is refused once the threshold moved on, and supersedes a proposal made under the undone value", () => {
    const { db } = mk(), t = db.repos.thresholds, { settings } = db.repos;
    live(db); const a = t.afterLabel(0.7)!; t.approve(a.id, ADMIN);
    db.raw.prepare("INSERT INTO threshold_proposals(status, from_value, to_value, signature, stats, rationale, rationale_by, agent_status, created_at) VALUES('pending', 0.65, 0.7, 's', ?, 'r', 'template', 'done', ?)")
      .run(JSON.stringify(a.input), NOW.toISOString());
    t.revert(a.id, ADMIN);
    expect(proposals(db).map(p => p.status)).toEqual(["reverted", "superseded"]);
    live(db, COM); const b = t.afterLabel(0.7)!; t.approve(b.id, ADMIN);
    settings.put({ ...settings.get(), lowConfidence: 0.6 }, ADMIN, "đặt tay");
    expect(() => t.revert(b.id, ADMIN)).toThrow(expect.objectContaining({ code: "not_revertable" }));
    expect(t.view().revertableId).toBeNull();
  });
});

describe("routes", () => {
  it("approve / reject / revert and PUT /settings: 403 for anyone but Admin, before 400/404/409; 200 for ADMIN and an Admin user", async () => {
    const { app } = mk();
    for (const by of ["OPS_TEAM", OPS, "TELESALE", "Người lạ", ""]) {
      for (const a of ["approve", "reject", "revert"]) for (const id of ["1", "999", "x"])
        await request(app).post(`/api/v1/threshold/proposals/${id}/${a}`).set(H).send({ by, note: "" }).expect(403, { error: "forbidden", message: "Chỉ Admin được duyệt đề xuất ngưỡng." });
      await request(app).put("/api/v1/settings").set(H).send({ by }).expect(403);
    }
    await request(app).post("/api/v1/threshold/proposals/x/approve").set(H).send({ by: "ADMIN" }).expect(400);
    await request(app).post("/api/v1/threshold/proposals/999/approve").set(H).send({ by: ADMIN }).expect(404);
    await request(app).post("/api/v1/threshold/proposals/999/reject").set(H).send({ by: ADMIN, note: "ok" }).expect(400, { error: "bad_request", message: "Lý do từ chối cần từ 3 đến 300 ký tự", fields: { note: "Lý do từ chối cần từ 3 đến 300 ký tự" } });
    await request(app).post("/api/v1/threshold/proposals/999/revert").set(H).send({ by: "ADMIN" }).expect(404);
  });
  it("PATCH group: only an explicit OPS/Admin pick on a queued merchant proposes, in the background; CareRouting-style and other roles store a label but never propose", async () => {
    const { db, app, settle } = mk();
    await request(app).get("/api/v1/merchants").set(H);
    await request(app).patch(`/api/v1/merchants/${BUN}/group`).set(H).send({ ...agree, explicit: undefined }).expect(200); // the Hub before this change sends no flag
    await request(app).patch(`/api/v1/merchants/${COM}/group`).set(H).send({ ...agree, by: "LÂM GIA HÂN" }).expect(200); // TELESALE
    await request(app).patch("/api/v1/merchants/M-H00001/group").set(H).send({ ...agree, group: "C" }).expect(200); // not queued (Đổi nhóm)
    await settle();
    expect(labels(db)).toMatchObject([{ m: BUN, explicit: 0, queue: "low" }, { m: COM, explicit: 0, queue: "low" }, { m: "M-H00001", explicit: 0, queue: "none" }]);
    expect(proposals(db)).toEqual([]);
    await request(app).patch(`/api/v1/merchants/${BUN}/group`).set(H).send({ group: null, reason: "Theo luật tự động", by: OPS }).expect(200);
    await request(app).patch("/api/v1/merchants/nope/group").set(H).send(agree).expect(404);
  });
  it("kill switches: trigger off → no proposal; no agent → the template, at once", async () => {
    const off = mk({ trigger: false });
    await request(off.app).patch(`/api/v1/merchants/${BUN}/group`).set(H).send(agree).expect(200);
    await off.settle(); expect([off.work.length, proposals(off.db)]).toEqual([0, []]);
    const noAgent = mk({ trigger: true });
    await request(noAgent.app).patch(`/api/v1/merchants/${BUN}/group`).set(H).send(agree).expect(200);
    await noAgent.settle(); expect(proposals(noAgent.db)).toMatchObject([{ status: "pending", by: "template", agent: "fallback" }]);
    const throws = mk({ trigger: true, agent: async () => { throw new Error("ai down"); } });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await request(throws.app).patch(`/api/v1/merchants/${BUN}/group`).set(H).send(agree).expect(200);
    await throws.settle(); expect(proposals(throws.db)).toMatchObject([{ status: "pending", by: "template", agent: "fallback" }]);
  });
  it("the agent is asked at most THRESHOLD_AGENT_DAILY times per VN day: flipping one merchant keeps making proposals, the later ones keep the template at once; the next day it is asked again", async () => {
    const { db, app, settle, inputs } = mk();
    const flip = async (i: number) => { // "Theo luật tự động", then an explicit pick that alternates the deciding numbers (49/51 ↔ 48/51)
      await request(app).patch(`/api/v1/merchants/${BUN}/group`).set(H).send({ group: null, reason: "Theo luật tự động", by: OPS }).expect(200);
      clock.t += MIN; // the same-day label that counts is the latest one
      await request(app).patch(`/api/v1/merchants/${BUN}/group`).set(H).send(i % 2 ? { ...agree, group: "A", reason: "Ops chốt lại sau khi gọi" } : agree).expect(200);
      await settle();
    };
    for (let i = 0; i < THRESHOLD_AGENT_DAILY + 2; i++) await flip(i);
    const ps = proposals(db);
    expect([ps.length, inputs.length]).toEqual([THRESHOLD_AGENT_DAILY + 2, THRESHOLD_AGENT_DAILY]);
    expect(ps.slice(-2)).toMatchObject([{ status: "superseded", by: "template", agent: "fallback" }, { status: "pending", by: "template", agent: "fallback" }]);
    clock.t += DAY; await flip(0);
    expect([proposals(db).at(-1), inputs.length]).toEqual([expect.objectContaining({ status: "pending", by: "agent", agent: "done" }), THRESHOLD_AGENT_DAILY + 1]);
  });
  it("PUT /settings: changing the threshold by hand supersedes the pending proposal; other edits keep it", async () => {
    const { db, app, settle } = mk();
    await request(app).patch(`/api/v1/merchants/${BUN}/group`).set(H).send(agree).expect(200); await settle();
    const put = (rules: object) => request(app).put("/api/v1/settings").set(H).send({ rules, reason: "Chỉnh cấu hình", by: ADMIN }).expect(200);
    await put({ ...db.repos.settings.get(), maxCallMinutes: 4 });
    expect(proposals(db).map(p => p.status)).toEqual(["pending"]);
    await put({ ...db.repos.settings.get(), lowConfidence: 0.75 });
    expect(proposals(db).map(p => [p.status, p.note])).toEqual([["superseded", "Ngưỡng đã được đổi trực tiếp trong Cấu hình chung"]]);
  });
  it("end to end: queue 8 (3 random) → Ops agrees on Bún Riêu → 7 and a proposal written by the agent (7 → 5) → Admin approves → 5 → Hoàn tác → 7 → Theo luật tự động → 8", async () => {
    const { db, app, settle, queue, view, inputs } = mk();
    const start = await queue();
    expect([start.length, start.filter(r => r.reviewAudit).length]).toEqual([8, 3]);
    expect(start.map(r => r.id)).toEqual(expect.arrayContaining([BUN, COM, KHOA, "M4B-88590026EB", "M4B-AF9D005450"]));
    expect((await view()).pending).toBeNull();
    const d = (await request(app).patch(`/api/v1/merchants/${BUN}/group`).set(H).send(agree).expect(200)).body;
    expect(d.row).toMatchObject({ needsReview: false, overridden: false, confidence: { level: "Trung bình", pct: 66 } }); expect(d.merchant.groupReview).toMatchObject({ group: "B", pct: 66, by: OPS });
    await settle();
    expect((await queue()).length).toBe(7);
    let v = await view();
    expect(v.pending).toMatchObject({ from: 0.7, to: 0.65, rationaleBy: "agent", agentStatus: "done", rationale: goodAgent(inputs[0]!).rationale, illustrative: true });
    expect(v.impact).toEqual({ now: 7, after: 5, moved: 2, changePct: 4 });
    v = (await request(app).post(`/api/v1/threshold/proposals/${v.pending.id}/approve`).set(H).send({ by: ADMIN }).expect(200)).body;
    expect([v.current, v.revertableId, db.repos.settings.get().lowConfidence, (await queue()).length]).toEqual([0.65, v.history[0].id, 0.65, 5]);
    v = (await request(app).post(`/api/v1/threshold/proposals/${v.revertableId}/revert`).set(H).send({ by: "ADMIN" }).expect(200)).body;
    expect([v.current, v.history[0].status, (await queue()).length]).toEqual([0.7, "reverted", 7]);
    await request(app).patch(`/api/v1/merchants/${BUN}/group`).set(H).send({ group: null, reason: "Theo luật tự động", by: OPS }).expect(200);
    expect((await queue()).length).toBe(8);
    // the agent saw numbers only: no reason text, merchant id, store or person name
    expect(inputs).toHaveLength(1);
    expect(JSON.stringify(inputs[0])).not.toMatch(/Đồng ý|M4B|M-|Bún|ĐINH|Bảo|[A-Z]{2,}-/u);
  });
});
