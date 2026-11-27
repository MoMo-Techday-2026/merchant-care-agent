import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import request from "supertest";
import { createApp } from "@mca/http";
import { demoNow } from "@mca/shared";
import { registerPublic } from "./routes/public.js";
import { openDb } from "./db.js";
import { HERO_IDS } from "../seed/heroes.js";
import { endedIn, lanes, LibrarySchema, liveAt, progress, speakMs, timeline, typingMs, type ReplayItem } from "./replay.js";

const item = (n: number, merchantId: string): ReplayItem => {
  const direction = n % 5 < 2 ? "inbound" : "outbound";
  return { id: `T-${String(n).padStart(3, "0")}`, merchantId, direction, trigger: direction === "inbound" ? "inbound" : "nurturing", reason: "Lý do gọi", tools: [],
    lines: Array.from({ length: 8 + n % 5 }, (_, i) => ({ role: i % 2 ? "merchant" as const : "agent" as const, text: "x".repeat(20 + (n * 7 + i * 13) % 90) })),
    issue: "none", actionTaken: "", selfServiceOutcome: "not_attempted", needsHuman: false, summary: "Tóm tắt", sentiment: "neutral", satisfaction1to5: null };
};
const LIB = [...Array.from({ length: 60 }, (_, k) => item(k + 1, `M-${String(1 + k % 29).padStart(6, "0")}`)), item(61, "M-H00001"), item(62, "M-H00003")];
const T0 = demoNow().getTime();
const samples = (from: number, to: number, step: number) => Array.from({ length: Math.floor((to - from) / step) }, (_, i) => from + i * step);

describe("F8 replay schedule (pure)", () => {
  it("cùng (giờ, thư viện) → cùng bảng ở mọi instance, không phụ thuộc thứ tự nạp", () => {
    const a = lanes(LIB, 8), b = lanes([...LIB].reverse(), 8);
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
    for (const t of samples(T0, T0 + 3_600_000, 61_000)) expect(liveAt(b, t).map(o => [o.id, o.key, o.startedAt])).toEqual(liveAt(a, t).map(o => [o.id, o.key, o.startedAt]));
    expect(liveAt(a, T0)[0]!.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/); // looks like any call id
  });

  it("đủ mức đồng thời, không hero, mỗi merchant một cuộc, có cả gọi đến và gọi ra", () => {
    for (const n of [8, 3]) {
      const ls = lanes(LIB, n); let total = 0, inbound = 0, count = 0;
      for (const t of samples(T0, T0 + 86_400_000, 7_000)) {
        const live = liveAt(ls, t), merchants = live.map(o => o.item.merchantId);
        expect(live.length).toBeLessThanOrEqual(n);
        expect(new Set(merchants).size).toBe(merchants.length);
        expect(merchants.filter(id => HERO_IDS.has(id))).toEqual([]);
        expect(live.every(o => o.startedAt <= t && t < o.endedAt)).toBe(true);
        total += live.length; inbound += live.filter(o => o.item.direction === "inbound").length; count++;
      }
      expect(total / count).toBeGreaterThan(0.85 * n);
      expect(inbound / total).toBeGreaterThan(0.25); expect(inbound / total).toBeLessThan(0.55);
    }
    expect(lanes(LIB, 0)).toEqual([]);
    expect(lanes(LIB, 100)).toHaveLength(29); // never more lanes than merchants
  });

  it("nhịp lời thoại: AI đọc 800 ms + 70 ms/ký tự, merchant gõ 35 ms/ký tự trong 0,8–3 s, AI nghĩ 1–2,5 s", () => {
    const it3: ReplayItem = { ...item(1, "M-000001"), lines: [{ role: "agent", text: "a".repeat(10) }, { role: "merchant", text: "b".repeat(20) }, { role: "agent", text: "c".repeat(30) }] };
    const { at, end } = timeline(it3);
    expect(at.slice(0, 2)).toEqual([1500, 1500 + speakMs("a".repeat(10)) + typingMs("b".repeat(20))]);
    expect(at[1]).toBe(1500 + 1500 + 800);
    expect(at[2]! - at[1]!).toBeGreaterThanOrEqual(1000); expect(at[2]! - at[1]!).toBeLessThan(2500);
    expect(end).toBe(at[2]! + speakMs("c".repeat(30)) + 800);
    const p = (ms: number) => progress(it3, at, ms);
    expect(p(1499)).toEqual({ shown: 0, turns: 0, state: "processing" });
    expect(p(1500)).toEqual({ shown: 1, turns: 1, state: "agent" });
    expect(p(2999).state).toBe("agent");
    expect(p(3000)).toEqual({ shown: 1, turns: 1, state: "merchant" });
    expect(p(3799).state).toBe("merchant");
    expect(p(3800)).toEqual({ shown: 2, turns: 1, state: "processing" });
    expect(p(at[2]!)).toEqual({ shown: 3, turns: 2, state: "agent" });
    expect(p(end).shown).toBe(3);
  });

  it("endedIn: mỗi cuộc gọi kết thúc xuất hiện đúng một lần, khớp với liveAt", () => {
    const ls = lanes(LIB, 8), a = T0, b = T0 + 600_000, c = T0 + 1_500_000;
    const whole = endedIn(ls, a, c), split = [...endedIn(ls, a, b), ...endedIn(ls, b, c)];
    expect(split.map(o => o.key).sort()).toEqual(whole.map(o => o.key).sort());
    expect(new Set(whole.map(o => o.key)).size).toBe(whole.length);
    expect(whole.every(o => o.endedAt > a && o.endedAt <= c)).toBe(true);
    for (const o of liveAt(ls, a)) expect(endedIn(ls, a, o.endedAt).filter(x => x.key === o.key)).toHaveLength(1);
  });
});

// Real library (seed/transcripts.json), 12:00 VN: inside the call window.
const H = { "x-access-code": "c" };
const mk = () => {
  const clock = { t: T0 };
  const db = openDb(":memory:", () => new Date(clock.t));
  db.raw.exec("DELETE FROM schedules");
  return { clock, db, app: createApp({ accessCode: "c", dailyCap: 10_000, perMinute: 10_000, mount: "/api/v1", routes: r => registerPublic(r, db) }) };
};
const count = (db: ReturnType<typeof openDb>, sql: string) => (db.raw.prepare(sql).get() as { n: number }).n;
beforeEach(() => { vi.stubEnv("REPLAY_ACTIVE", "8"); });
afterEach(() => { vi.unstubAllEnvs(); });

describe("F8 live board with replayed calls", () => {
  it("/calls/active: ≥ 6 cuộc, hai hướng, không hero; merchant đang có cuộc gọi thật thì chỉ hiện cuộc thật", async () => {
    const { db, app } = mk();
    const live = async () => (await request(app).get("/api/v1/calls/active").set(H).expect(200)).body.items as { id: string; merchantId: string; direction: string; turns: number; state: string }[];
    const items = await live();
    expect(items.length).toBeGreaterThanOrEqual(6);
    expect(new Set(items.map(c => c.direction))).toEqual(new Set(["inbound", "outbound"]));
    expect(items.filter(c => HERO_IDS.has(c.merchantId))).toEqual([]);
    expect(new Set(items.map(c => c.merchantId)).size).toBe(items.length);
    const target = items[0]!, real = crypto.randomUUID();
    db.tx(() => db.repos.calls.insertInbound(real, db.repos.profile.get(target.merchantId)!));
    const after = await live();
    expect(after.filter(c => c.merchantId === target.merchantId).map(c => c.id)).toEqual([real]);
    vi.stubEnv("REPLAY_ACTIVE", "0");
    expect((await live()).map(c => c.id)).toEqual([real]);
  });

  it("Lắng nghe: lời thoại lộ dần theo lịch; hết cuộc gọi → vào nhật ký kèm tóm tắt (Enrich card), ghi một lần, không đụng dữ liệu merchant", async () => {
    const { clock, db, app } = mk(), { replay, profile } = db.repos;
    const view = async (id: string) => (await request(app).get(`/api/v1/calls/${id}`).set(H).expect(200)).body;
    const [first] = replay.live(new Set()), v0 = await view(first!.id);
    expect(v0).toMatchObject({ ended: false, closed: false, merchantId: first!.merchantId, startedAt: first!.startedAt });
    clock.t += 20_000;
    const v1 = await view(first!.id);
    expect(v1.transcript.length).toBeGreaterThanOrEqual(v0.transcript.length);
    expect(v1.transcript.slice(0, v0.transcript.length)).toEqual(v0.transcript);
    const side = () => ["touchpoints", "care_events", "handoffs", "audit", "merchant_flags"].map(t => count(db, `SELECT count(*) AS n FROM ${t}`));
    const before = side(), merchantsBefore = profile.list().map(m => [m.id, m.segment?.group, m.sentimentHistory, m.proactiveCalls30d, m.device.soundboxOnline]);
    for (let k = 0; k < 40; k++) { clock.t += 15_000; await request(app).get("/api/v1/calls/active").set(H).expect(200); } // 10 min of polling
    const done = await view(first!.id);
    expect(done).toMatchObject({ ended: true, closed: false, finished: { enrich: { summary: expect.any(String) } } });
    expect(done.transcript.length).toBeGreaterThan(v0.transcript.length);
    const n = count(db, "SELECT count(*) AS n FROM calls WHERE replay IS NOT NULL");
    expect(n).toBeGreaterThanOrEqual(30);
    expect(replay.sync()).toBe(0); // idempotent
    expect(count(db, "SELECT count(*) AS n FROM calls WHERE replay IS NOT NULL")).toBe(n);
    expect(count(db, "SELECT count(DISTINCT replay) AS n FROM calls WHERE replay IS NOT NULL")).toBe(n);
    expect(count(db, "SELECT count(*) AS n FROM calls WHERE replay IS NOT NULL AND merchant_id LIKE 'M-H%'")).toBe(0);
    expect(side()).toEqual(before);
    expect(profile.list().map(m => [m.id, m.segment?.group, m.sentimentHistory, m.proactiveCalls30d, m.device.soundboxOnline])).toEqual(merchantsBefore);
    const history = (await request(app).get("/api/v1/calls?limit=100").set(H).expect(200)).body.items;
    expect(history.find((c: { id: string }) => c.id === first!.id)).toMatchObject({ ended: true, source: "live", summary: expect.any(String) });
  });

  it("có giới hạn: không ghi bù trước lúc seed; lịch sử phát lại chỉ giữ 1 ngày", () => {
    vi.stubEnv("REPLAY_ACTIVE", "1");
    const { clock, db } = mk(), { replay } = db.repos;
    expect(replay.sync()).toBe(0); // nothing ended since the seed
    clock.t += 25 * 3_600_000;
    expect(replay.sync()).toBeGreaterThan(0);
    expect(count(db, `SELECT count(*) AS n FROM calls WHERE replay IS NOT NULL AND started_at < '${new Date(clock.t - 86_400_000).toISOString()}'`)).toBe(0);
  });

  it("lịch sử: mỗi cuộc thư viện tối đa 1 dòng / 6 h; ghi bù tối đa 3 h; cuộc đã kết thúc mà không vào lịch sử vẫn xem được từ lịch phát", () => {
    vi.stubEnv("REPLAY_ACTIVE", "1");
    const { clock, db } = mk(), { replay } = db.repos, H3 = 3 * 3_600_000;
    clock.t += 5 * 3_600_000; // long idle: only the last 3 h are caught up
    replay.sync();
    const first = (db.raw.prepare("SELECT min(started_at) AS s FROM calls WHERE replay IS NOT NULL").get() as { s: string }).s;
    expect(Date.parse(first)).toBeGreaterThanOrEqual(clock.t - H3 - 120_000);
    expect(count(db, "SELECT count(*) AS n FROM calls WHERE replay IS NOT NULL")).toBeLessThanOrEqual(63);
    clock.t += 5 * 3_600_000; // cycle repeats; the same library call stays within 6 h of its last row
    replay.sync();
    const dup = count(db, "SELECT count(*) AS n FROM (SELECT substr(replay, 1, 5) AS i, started_at FROM calls WHERE replay IS NOT NULL) a JOIN (SELECT substr(replay, 1, 5) AS i, started_at FROM calls WHERE replay IS NOT NULL) b ON a.i = b.i AND b.started_at > a.started_at AND b.started_at < datetime(a.started_at, '+6 hours')");
    expect(dup).toBe(0);
    // an ended call with no history row is served whole, with its Enrich
    const stored = new Set((db.raw.prepare("SELECT id FROM calls WHERE replay IS NOT NULL").all() as { id: string }[]).map(r => r.id));
    const t = clock.t, ended = endedIn(lanes(LibrarySchema.parse(JSON.parse(readFileSync(new URL("../seed/transcripts.json", import.meta.url), "utf8"))), 1), t - H3, t).find(o => !stored.has(o.id));
    expect(ended).toBeDefined();
    expect(replay.view(ended!.id)).toMatchObject({ ended: true, closed: false, finished: { enrich: { summary: expect.any(String) } }, merchantId: ended!.item.merchantId });
  });

  it("gọi ra phát lại vẫn theo rào chắn: không DNC/holdout, ngoài khung giờ chỉ còn gọi đến (trừ sự cố)", () => {
    const { clock, db } = mk(), { replay } = db.repos;
    const holdout = new Set((db.raw.prepare("SELECT merchant_id AS id FROM merchant_flags WHERE flag IN ('do_not_call','holdout')").all() as { id: string }[]).map(r => r.id));
    for (const t of samples(T0, T0 + 3_600_000, 30_000)) {
      clock.t = t;
      expect(replay.live(new Set()).filter(c => c.direction === "outbound" && holdout.has(c.merchantId))).toEqual([]);
    }
    clock.t = T0 + 11 * 3_600_000; // 23:00 VN
    const night = samples(clock.t, clock.t + 1_800_000, 30_000).flatMap(t => { clock.t = t; return replay.live(new Set()); });
    expect(night.length).toBeGreaterThan(0);
    expect(night.filter(c => c.direction === "outbound" && c.trigger !== "incident")).toEqual([]);
  });

  it("luồng cuộc gọi nền (F7) không chọn merchant đang ở cuộc gọi phát lại", () => {
    vi.stubEnv("SIM_TRAFFIC", "on");
    const { db } = mk();
    const claim = db.repos.schedules.claimTraffic(false);
    expect(claim).not.toBeNull();
    expect(db.repos.replay.busy().has(claim!.merchantId)).toBe(false);
  });
});
