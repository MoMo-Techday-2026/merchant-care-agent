import { describe, expect, it } from "vitest";
import request from "supertest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { demoNow, LIVE_DEMO_ID as TAN, urgencyChangeTemplate, type UrgencyChange } from "@mca/shared";
import { createDataApp } from "./app.js";
import { openDb, type Db } from "./db.js";
import { asOf, DAILY_BY, HISTORY_DAYS, ILLUSTRATIVE_VERSION, illustrativeScores, lastRunAt } from "./repos/urgency.js";

// Plan "2 điểm ML chấm hằng ngày": every merchant has 30 days of daily scores (02:00 VN), the tick runs the day's scoring once, anh Tân moves only on stage.
const START = demoNow().getTime(), DAY = 86_400_000, MIN = 60_000;
type P = { id: string; model: "churn" | "battery"; p: number; version: string; at: string; r: number | null };
const preds = (db: Db, id?: string) => db.raw.prepare(`SELECT merchant_id AS id, model, p, version, scored_at AS at, rescore_id AS r FROM predictions ${id ? "WHERE merchant_id = ?" : ""} ORDER BY scored_at, id`)
  .all(...(id ? [id] : [])) as P[];
const speakers = (db: Db) => new Set((db.raw.prepare("SELECT DISTINCT merchant_id AS id FROM devices").all() as { id: string }[]).map(r => r.id));
const file = () => join(mkdtempSync(join(tmpdir(), "mca-daily-")), "d.db");
/** The first daily run after the seed's: 02:00 VN (19:00 UTC) after `t`, plus `plus` ms. */
const nextRun = (t: number, plus = MIN) => lastRunAt(new Date(t)).getTime() + DAY + plus;

describe("điểm ML chấm hằng ngày", () => {
  it("seed: 30 lần chấm 02:00 cho mọi quán, pin chỉ quán có loa; điểm mới nhất = công thức lúc 02:00; anh Tân kết thúc 0,12 / 0,10", () => {
    const db = openDb(":memory:", () => new Date(START)), all = preds(db), sp = speakers(db), last = lastRunAt(db.now()), ps = db.repos.profile.list();
    const times = [...new Set(all.map(x => x.at))];
    expect(times).toHaveLength(HISTORY_DAYS);
    expect(times.at(-1)).toBe(last.toISOString());
    expect(times.every((t, i) => t.endsWith("T19:00:00.000Z") && (i === 0 || Date.parse(t) - Date.parse(times[i - 1]!) === DAY))).toBe(true);
    expect(all.every(x => x.r === null && x.version === ILLUSTRATIVE_VERSION)).toBe(true);
    expect(all).toHaveLength(HISTORY_DAYS * (ps.length + sp.size));
    for (const p of ps.filter(x => x.id !== TAN)) {
      const mine = all.filter(x => x.id === p.id), churn = mine.filter(x => x.model === "churn"), bat = mine.filter(x => x.model === "battery");
      const devs = db.repos.merchants.detail(p.id)!.devices, [c, b] = illustrativeScores(p, last, devs, START), t10 = Date.parse(churn[10]!.at);
      expect([churn.length, bat.length]).toEqual([HISTORY_DAYS, sp.has(p.id) ? HISTORY_DAYS : 0]);
      expect(churn.at(-1)!.p).toBe(c!.p); // no jump at the first daily run
      // every older point is the formula on the data as of that run (transactions before it; asOf: offline from when it went silent, illustrative battery %)
      const [c10, b10] = illustrativeScores(asOf(p, devs, t10, START), new Date(t10), devs, START);
      expect(churn[10]!.p).toBe(c10!.p);
      if (bat.length) expect([bat.at(-1)!.p, bat[10]!.p]).toEqual([b!.p, b10!.p]);
    }
    const tan = all.filter(x => x.id === TAN), tc = tan.filter(x => x.model === "churn").map(x => x.p), tb = tan.filter(x => x.model === "battery").map(x => x.p);
    expect([tc.at(-1), tb.at(-1), tc.length, tb.length]).toEqual([0.12, 0.1, HISTORY_DAYS, HISTORY_DAYS]);
    expect(tc.every(p => p >= 0.07 && p <= 0.12) && tb.every(p => p === 0.1)).toBe(true);
    expect(tc.slice(-8).every((p, i, a) => !i || p >= a[i - 1]!) && tc.at(-8)! <= 0.08).toBe(true); // his sales dropped this last week: churn rises to 0,12
    expect(new Set(all.filter(x => x.id === "M-000007" && x.model === "battery").map(x => x.p)).size).toBeGreaterThan(2); // battery 12% today: it ran down over the last days
    expect(db.raw.prepare("SELECT v FROM meta WHERE k = 'mlRunAt'").get()).toMatchObject({ v: last.toISOString() });
    db.close();
  });

  it("reset anh Tân và reset toàn bộ tạo lại đúng lịch sử (điểm Chấm lại ngay đi theo reset)", () => {
    const clock = { t: START }, db = openDb(":memory:", () => new Date(clock.t)), all0 = preds(db), tan = preds(db, TAN);
    clock.t += MIN; db.repos.urgency.rescore(TAN, "Lan");
    expect(preds(db, TAN)).toHaveLength(tan.length + 2);
    db.resetLive();
    expect(preds(db, TAN)).toEqual(tan.map(x => ({ ...x }))); // same clock day: same series
    expect(db.repos.profile.get(TAN)!.urgency).toMatchObject({ display: 11, group: "C" });
    db.reset();
    expect(preds(db)).toEqual(all0); // the same history, battery series included
    db.close();
  });

  it("DB cũ (chỉ có 2 điểm seed của anh Tân): bổ sung lịch sử một lần khi mở, anh Tân giữ nguyên; mở lại không thêm dòng nào", () => {
    const path = file(), a = openDb(path, () => new Date(START)), full = preds(a).length;
    a.raw.exec(`DELETE FROM predictions; DELETE FROM meta WHERE k = 'mlRunAt';
      INSERT INTO predictions(merchant_id, model, p, reasons, version, scored_at) VALUES('${TAN}', 'churn', 0.12, '[]', '${ILLUSTRATIVE_VERSION}', '${new Date(START - 7 * DAY).toISOString()}'),
      ('${TAN}', 'battery', 0.1, '[]', '${ILLUSTRATIVE_VERSION}', '${new Date(START - 7 * DAY).toISOString()}')`);
    a.close();
    const b = openDb(path, () => new Date(START + 5 * MIN)), added = preds(b).length - 2;
    expect(added).toBe(full - 2 * HISTORY_DAYS); // every merchant but anh Tân
    expect(preds(b, TAN).map(x => x.at)).toEqual([new Date(START - 7 * DAY).toISOString(), new Date(START - 7 * DAY).toISOString()]);
    expect(b.repos.profile.get(TAN)!.urgency).toMatchObject({ display: 11, group: "C" });
    b.close();
    const c = openDb(path, () => new Date(START + 10 * MIN));
    expect(preds(c)).toHaveLength(added + 2);
    c.close();
  });

  it("DB có lịch sử của công thức cũ: viết lại một lần bằng công thức hiện tại khi mở, anh Tân và điểm Chấm lại ngay giữ nguyên", () => {
    const path = file(), a = openDb(path, () => new Date(START)), full = preds(a), mv = () => a.raw.prepare("SELECT v FROM meta WHERE k = 'mlVersion'").get();
    expect(mv()).toEqual({ v: ILLUSTRATIVE_VERSION });
    a.repos.urgency.rescore("M-H00001", "Lan");
    const kept = preds(a).filter(x => x.r !== null);
    a.raw.exec(`UPDATE predictions SET p = 0.5, version = 'minh họa 1.0' WHERE rescore_id IS NULL; UPDATE meta SET v = 'minh họa 1.0' WHERE k = 'mlVersion'`);
    const tan = preds(a, TAN);
    a.close();
    const b = openDb(path, () => new Date(START)), now = preds(b);
    const key = (xs: P[]) => xs.map(x => `${x.id} ${x.model} ${x.at} ${x.p} ${x.version}`).sort();
    expect(key(now.filter(x => x.r === null && x.id !== TAN))).toEqual(key(full.filter(x => x.id !== TAN))); // same clock: the seed's history
    expect([preds(b, TAN), now.filter(x => x.r !== null)]).toEqual([tan, kept]);
    b.close();
    const c = openDb(path, () => new Date(START + 10 * MIN));
    expect(preds(c)).toEqual(now); // once
    c.close();
  });

  it("chấm hằng ngày: một lần mỗi ngày sau 02:00, bỏ qua anh Tân; hai tick cùng lúc (hai instance) chỉ một lần chạy", () => {
    const path = file(), clock = { t: START }, a = openDb(path, () => new Date(clock.t)), b = openDb(path, () => new Date(clock.t)), n0 = preds(a).length, tan = preds(a, TAN).length;
    expect(a.repos.urgency.daily()).toBeNull(); // the seed already holds today's 02:00 run
    clock.t = nextRun(START) - 2 * MIN; // 01:59 VN
    expect(a.repos.urgency.daily()).toBeNull();
    clock.t += 2 * MIN; // 02:01 VN
    const r = a.repos.urgency.daily(), runAt = lastRunAt(new Date(clock.t)).toISOString();
    expect(r).toMatchObject({ scored: a.repos.profile.list().length - 1 });
    expect(b.repos.urgency.daily()).toBeNull(); // the other instance's tick in the same minute
    expect(a.repos.urgency.daily()).toBeNull();
    const fresh = preds(a).filter(x => x.at === runAt);
    expect(fresh).toHaveLength(preds(a).length - n0);
    expect(fresh).toHaveLength(r!.scored + [...speakers(a)].filter(id => id !== TAN).length);
    expect([preds(a, TAN).length, fresh.some(x => x.id === TAN)]).toEqual([tan, false]); // anh Tân moves only on stage
    a.close(); b.close();
  });

  it("trang quán: lịch sử 30 ngày trong Merchant360 (cũ trước), điểm Chấm lại ngay đánh dấu now; quán mới đăng ký chưa có điểm", async () => {
    const clock = { t: START }, db = openDb(":memory:", () => new Date(clock.t)), H = { "x-access-code": "x" };
    const app = createDataApp({ db, accessCode: "x", internalToken: "t", dailyCap: 10_000, perMinute: 10_000 });
    const get = async (id: string) => (await request(app).get(`/api/v1/merchants/${id}`).set(H).expect(200)).body;
    const v0 = await get("M-H00001");
    expect([v0.predictionHistory.length, v0.predictionHistory.every((x: { now: boolean }) => !x.now), v0.predictions.map((x: { model: string }) => x.model)]).toEqual([2 * HISTORY_DAYS, true, ["churn", "battery"]]);
    expect(v0.predictionHistory.at(-1).scoredAt).toBe(lastRunAt(new Date(START)).toISOString());
    clock.t += MIN; db.repos.urgency.rescore("M-H00001", "Lan");
    const v1 = await get("M-H00001");
    expect(v1.predictionHistory.slice(-2).map((x: { now: boolean; scoredAt: string }) => [x.now, x.scoredAt])).toEqual([[true, new Date(clock.t).toISOString()], [true, new Date(clock.t).toISOString()]]);
    expect(v1.predictions.map((x: { scoredAt: string }) => x.scoredAt)).toEqual([new Date(clock.t).toISOString(), new Date(clock.t).toISOString()]);
    // urgency over time: anh Tân at C 8–11 (his churn 0,07–0,12, rising this last week) for 30 days at 02:00 (rebuilt), then "Chấm lại ngay" → a stored change 11 → 70 (A) and the score now
    const t0 = (await get(TAN)).urgencyHistory as { at: string; display: number; group: string; kind: string; before?: number }[];
    expect([t0.length, t0.filter(x => x.kind === "day").every(x => x.display >= 7 && x.display <= 11 && x.group === "C" && x.at.endsWith("T19:00:00.000Z")), t0.at(-1)]).toEqual([HISTORY_DAYS + 1, true, { at: new Date(clock.t).toISOString(), display: 11, group: "C", kind: "now" }]);
    clock.t += MIN; db.repos.urgency.rescore(TAN, "Lan");
    expect((await get(TAN)).urgencyHistory.slice(-2)).toEqual([{ at: new Date(clock.t).toISOString(), display: 70, group: "A", kind: "rescore", before: 11 }, { at: new Date(clock.t).toISOString(), display: 70, group: "A", kind: "now" }]);
    const id = "M4B-88590026EB"; // as a merchant registered after the last run: no score yet
    db.raw.prepare("DELETE FROM predictions WHERE merchant_id = ?").run(id);
    expect([(await get(id)).predictionHistory, (await get(id)).predictions]).toEqual([[], []]);
    db.close();
  });

  /** A merchant at C whose sales stop for the last 7 days before the next run: the run scores churn high → A. */
  function dropSales(db: Db, runAt: number): string {
    const sp = speakers(db), id = db.repos.profile.list().find(p => /^M4B-/.test(p.id) && p.urgency!.group === "C" && !p.flags.doNotCall && sp.has(p.id)
      && p.transactions.some(t => START - Date.parse(t.at) < DAY))!.id;
    db.raw.prepare("DELETE FROM transactions WHERE merchant_id = ? AND at > ?").run(id, new Date(lastRunAt(new Date(runAt)).getTime() - 7 * DAY).toISOString());
    return id;
  }
  const change = (db: Db, id: string) => db.raw.prepare("SELECT created_by AS by, urgency_change AS c FROM urgency_rescores WHERE merchant_id = ?").all(id) as { by: string; c: string }[];

  it("lên A lúc 02:00 (ngoài khung giờ gọi) → ticket ngay, lý do viết theo mẫu (không gọi model)", () => {
    const clock = { t: START }, db = openDb(":memory:", () => new Date(clock.t)), id = dropSales(db, nextRun(START));
    clock.t = nextRun(START);
    db.repos.urgency.daily();
    const [row, ...more] = change(db, id), c = JSON.parse(row!.c) as UrgencyChange;
    expect([row!.by, more.length, c.before.group, c.after.group, c.after.lead]).toEqual([DAILY_BY, 0, "C", "A", "M1"]);
    expect(c.note).toMatchObject({ by: "system", text: urgencyChangeTemplate(c) });
    expect(db.repos.handoffs.forMerchant(id).map(h => [h.to, h.reason])).toEqual([["TELESALE", "Cần xử lý khẩn: Rời bỏ trong 30 ngày"]]);
    expect(db.raw.prepare("SELECT count(*) AS n FROM schedules WHERE merchant_id = ? AND urgent_code IS NOT NULL").get(id)).toMatchObject({ n: 0 });
    db.close();
  });

  it("tick đầu tiên trong khung giờ (Hub mở lúc 09:00): route nhận lịch chấm trước rồi nhận ngay cuộc gọi khẩn vừa tạo", async () => {
    const clock = { t: START }, db = openDb(":memory:", () => new Date(clock.t)), id = dropSales(db, nextRun(START, 7 * 60 * MIN));
    const app = createDataApp({ db, accessCode: "x", internalToken: "t", dailyCap: 10_000, perMinute: 10_000 });
    clock.t = nextRun(START, 7 * 60 * MIN); // 09:00 VN
    const claimed = (await request(app).post("/internal/v1/schedules/claim").set({ "x-internal-token": "t" }).send({}).expect(200)).body.claimed;
    expect(JSON.parse(change(db, id)[0]!.c)).toMatchObject({ before: { group: "C" }, after: { group: "A", lead: "M1" }, scheduleId: expect.any(Number) });
    expect(claimed).toMatchObject({ merchantId: id, purpose: { urgent: { code: "M1" } } });
    db.close();
  });
});
