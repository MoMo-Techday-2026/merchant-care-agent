import { describe, it, expect } from "vitest";
import request from "supertest";
import { CALL_OUTCOMES, CALL_TOPICS, demoNow, noticeOutcome, ticketOutcome } from "@mca/shared";
import { createDataApp } from "./app.js";
import { openDb } from "./db.js";
import { SEED_QUALITY } from "../seed/quality.js";
import { LibrarySchema } from "./replay.js";
import library from "../seed/transcripts.json" with { type: "json" };

const H = { "x-access-code": "x" }, I = { "x-internal-token": "t" };
const mk = () => {
  const t = demoNow(), db = openDb(":memory:", () => t);
  return { db, app: createDataApp({ db, accessCode: "x", internalToken: "t", dailyCap: 10_000, perMinute: 10_000 }) };
};
const counted = (db: ReturnType<typeof openDb>) => {
  const raw = db.raw as unknown as { prepare: (s: string) => Record<string, (...a: unknown[]) => unknown> }, prepare = raw.prepare.bind(raw), c = { n: 0 };
  raw.prepare = (sql: string) => { const st = prepare(sql); for (const m of ["get", "all", "run"]) { const f = st[m]!.bind(st); st[m] = (...a: unknown[]) => (c.n++, f(...a)); } return st; };
  return c;
};

describe("chất lượng 29/11", () => {
  it("seed quality.json: every library call and every connected seeded call is scored; values in range (reset never calls the LLM)", () => {
    const lib = LibrarySchema.parse(library);
    for (const i of lib) expect(SEED_QUALITY[i.id], i.id).toBeDefined();
    for (const [k, q] of Object.entries(SEED_QUALITY)) {
      expect(CALL_OUTCOMES, k).toContain(q.outcome); expect(CALL_TOPICS, k).toContain(q.topic);
      for (const s of [q.handling, q.communication, q.rating]) { expect(Number.isInteger(s)).toBe(true); expect(s).toBeGreaterThanOrEqual(1); expect(s).toBeLessThanOrEqual(5); }
      expect(q.insight.length).toBeGreaterThan(5); expect(q.insight.length).toBeLessThanOrEqual(200); expect(q.insight).not.toMatch(/agent|\d{4}/i); // no "agent", no 4-digit CCCD run
    }
    const { db } = mk();
    expect(db.raw.prepare("SELECT count(*) AS n FROM calls WHERE source = 'seed' AND quality IS NULL AND seq > 0").get()).toMatchObject({ n: 0 });
  });

  it("noti / ticket → kết quả: sự cố đã tới merchant = xong; chuyển kênh không tính; 'Chưa xong' = chưa giải quyết", () => {
    expect(noticeOutcome("self_done", false)).toBe("resolved");
    expect(noticeOutcome("opened", true)).toBe("resolved"); expect(noticeOutcome("played", true)).toBe("resolved");
    expect(noticeOutcome("opened", false)).toBe("in_progress"); expect(noticeOutcome("sent", true)).toBe("in_progress");
    expect(noticeOutcome("not_done_no_call", false)).toBe("unresolved");
    expect(noticeOutcome("not_done", false)).toBeUndefined(); expect(noticeOutcome("done_by_agent", false)).toBeUndefined();
    expect(ticketOutcome("open", null)).toBe("in_progress"); expect(ticketOutcome("taken", null)).toBe("in_progress");
    expect(ticketOutcome("done", "not_done")).toBe("unresolved"); expect(ticketOutcome("done", "fixed_on_site")).toBe("resolved");
  });

  it("POST /calls/:id/review: lưu ai chấm + điểm + ghi chú, thắng điểm AI trên nhật ký, Dashboard, Insight; zod + vai trò chỉ xem → 4xx", async () => {
    const { db, app } = mk();
    const id = "CALL-90029", ai = SEED_QUALITY[id]!;
    const before = (await request(app).get("/api/v1/views/dashboard").set(H).expect(200)).body;
    const body = { by: "OPS_TEAM", outcome: "unresolved", handling: 1, communication: 2, rating: 1, note: "Chưa hỏi lại lịch hỏi thăm" };
    await request(app).post(`/api/v1/calls/${id}/review`).set(H).send({ ...body, rating: 6 }).expect(400);
    await request(app).post(`/api/v1/calls/${id}/review`).set(H).send({ ...body, outcome: "done" }).expect(400);
    await request(app).post(`/api/v1/calls/${id}/review`).set(H).send({ ...body, by: "TELESALE" }).expect(403);
    await request(app).post(`/api/v1/calls/${id}/review`).set(H).send({ ...body, by: "Người lạ" }).expect(403);
    await request(app).post("/api/v1/calls/nope/review").set(H).send(body).expect(404);
    const saved = (await request(app).post(`/api/v1/calls/${id}/review`).set(H).send(body).expect(200)).body;
    expect(saved).toMatchObject({ ...body, at: demoNow().toISOString() });
    const view = (await request(app).get(`/api/v1/calls/${id}`).set(H).expect(200)).body;
    expect(view.quality).toEqual(ai); expect(view.review).toMatchObject(body);
    expect(view.lineAt).toHaveLength(view.transcript.length); expect(view.lineAt.every((a: string) => typeof a === "string")).toBe(true);
    const row = (await request(app).get(`/api/v1/calls?merchantId=M-000001`).set(H).expect(200)).body.items.find((c: { id: string }) => c.id === id);
    expect(row).toMatchObject({ outcome: "unresolved", rating: 1, reviewed: true, insight: ai.insight });
    const after = (await request(app).get("/api/v1/views/dashboard").set(H).expect(200)).body;
    expect(after.quality.reviewed).toBe(before.quality.reviewed + 1);
    const ai_ = (v: typeof before) => v.resolution.find((r: { channel: string }) => r.channel === "ai_call");
    expect(ai_(after).unresolved).toBe(ai_(before).unresolved + 1);
    expect(ai_(after).resolved + ai_(after).inProgress).toBe(ai_(before).resolved + ai_(before).inProgress - 1);
    const ins = (await request(app).get("/api/v1/views/insights").set(H).expect(200)).body;
    expect(ins.watch.some((w: { merchantId: string; reasons: string[] }) => w.merchantId === "M-000001" ? w.reasons.includes("Chưa giải quyết") : false) || ins.watch.length === 8).toBe(true);
    // an open call cannot be scored yet
    db.raw.prepare("INSERT INTO calls(id, merchant_id, direction, \"trigger\", started_at) VALUES('open-1', 'M-000002', 'inbound', 'inbound', ?)").run(demoNow().toISOString());
    expect((await request(app).post("/api/v1/calls/open-1/review").set(H).send(body).expect(409)).body.message).toMatch(/chưa kết thúc/);
  });

  it("Dashboard + Insight từ seed: số thật, đủ 4 kênh, chủ đề, cảm xúc 14 ngày; hồ sơ ticket có insight; < 50 câu lệnh mỗi request", async () => {
    const { db, app } = mk();
    const c = counted(db);
    c.n = 0; const v = db.repos.views.dashboard(); const nDash = c.n;
    c.n = 0; const ins = db.repos.quality.insights(); const nIns = c.n;
    expect(nDash).toBeLessThan(50); expect(nIns).toBeLessThan(10);
    expect(v.resolution.map(r => r.channel)).toEqual(["notice", "ai_call", "telesale", "field"]);
    for (const r of v.resolution) expect(r.resolved + r.inProgress + r.unresolved, r.channel).toBeGreaterThan(0);
    expect(v.affected.merchants).toBeGreaterThan(0); expect(v.affected.reached).toBeLessThanOrEqual(v.affected.merchants); expect(v.affected.cared).toBeLessThanOrEqual(v.affected.reached);
    expect(v.quality.scored).toBeGreaterThan(50); expect(v.quality.rating).toBeGreaterThan(1); expect(v.quality.rating).toBeLessThanOrEqual(5);
    expect(v.quality.sentiment.positive + v.quality.sentiment.neutral + v.quality.sentiment.negative).toBe(v.quality.scored);
    expect(ins.topics.length).toBeGreaterThan(3); expect(ins.topics.reduce((n, t) => n + t.calls, 0)).toBe(ins.quality.scored);
    expect(ins.sentimentDaily).toHaveLength(14); expect(ins.sentimentDaily.some(d => d.positive + d.neutral + d.negative > 0)).toBe(true);
    expect(ins.recent.length).toBe(10); expect(ins.watch.length).toBeGreaterThan(0);
    for (const w of ins.watch) expect(w.reasons.length).toBeGreaterThan(0);
    expect(ins.watch.length).toBeLessThanOrEqual(8); expect(ins.watchTotal).toBeGreaterThanOrEqual(ins.watch.length); // review 29/11: the card counts all, the table lists 8
    expect(ins.watchTotal, "seed: more watched merchants than the table shows").toBeGreaterThan(8);
    c.n = 0; const hs = (await request(app).get("/api/v1/handoffs?status=all&team=TELESALE").set(H).expect(200)).body.items; expect(c.n).toBeLessThan(50);
    expect(hs.some((h: { insight: unknown }) => h.insight)).toBe(true);
    for (const h of hs.filter((x: { insight: unknown }) => x.insight)) expect(h.insight).toMatchObject({ callId: expect.any(String), text: expect.any(String), rating: expect.any(Number), own: h.callId === h.insight.callId });
    c.n = 0; await request(app).get("/api/v1/views/insights").set(H).expect(200); expect(c.n).toBeLessThan(50);
  });

  it("finish lưu điểm AI của Enrich (đã che số căn cước trong insight); Enrich lỗi → không lưu điểm", async () => {
    const { db, app } = mk();
    const turn = (id: string) => ({ expectedSeq: 0, merchantId: "M-H00002", direction: "inbound", trigger: "inbound", reason: "r", startedAt: demoNow().toISOString(), agentState: {},
      lines: [{ role: "agent", text: "Dạ em nghe" }, { role: "merchant", text: "tiền về chưa em" }], actions: [], ended: true, patch: {} });
    const last4 = (db.raw.prepare("SELECT id_last4 AS l FROM merchants WHERE id = 'M-H00002'").get() as { l: string }).l;
    const enrich = { issue: "payment_status", actionTaken: "Tra giao dịch", selfResolved: false, selfServiceOutcome: "not_attempted", needsHuman: false, summary: "Tiền đã về", sentiment: "positive", satisfaction1to5: 5, doNotCallRequested: false,
      quality: { outcome: "resolved", handling: 5, communication: 4, rating: 5, sentimentStart: "neutral", topic: "payment_missing", insight: `Chị đọc căn cước ${last4} rồi hỏi tiền về chưa` } };
    for (const [id, failed] of [["q1", false], ["q2", true]] as const) {
      await request(app).put(`/internal/v1/calls/${id}/turn`).set(I).send(turn(id)).expect(200);
      await request(app).post(`/internal/v1/calls/${id}/finish`).set(I).send({ enrich, enrichFailed: failed }).expect(200);
    }
    const q1 = (await request(app).get("/api/v1/calls/q1").set(H).expect(200)).body;
    expect(q1.quality).toMatchObject({ outcome: "resolved", rating: 5, topic: "payment_missing" }); expect(q1.quality.insight).not.toContain(last4);
    expect(q1.review).toBeNull();
    expect((await request(app).get("/api/v1/calls/q2").set(H).expect(200)).body.quality).toBeNull();
    await request(app).post("/internal/v1/calls/q3/finish").set(I).send({ enrich: { ...enrich, quality: { ...enrich.quality, rating: 9 } }, enrichFailed: false }).expect(400);
  });
});

describe("đánh giá độc lập 29/11: AI chấm độc lập + người chấm lại cùng tiêu chí", () => {
  const crit = (score: number, reason = "Có bằng chứng trong cuộc gọi") => ({ score, reason });
  const judge = { outcome: "resolved", overall: 4, scores: { task: crit(5), tools: crit(4), talk: crit(4), safety: crit(3, "Chủ quán đọc 4 số cuối LAST4 nhưng AI không dặn giữ mã") }, model: "claude-sonnet-5-5" };

  it("seed (không gọi LLM): cuộc gọi lịch sử có điểm AI độc lập; 15–20 cuộc có người chấm lại, vài ca lệch; Dashboard ra tỷ lệ khớp + độ lệch", () => {
    const { db } = mk();
    const n = (sql: string) => (db.raw.prepare(sql).get() as { n: number }).n;
    expect(n("SELECT count(*) AS n FROM calls WHERE judge IS NOT NULL")).toBeGreaterThan(50);
    const reviewed = n("SELECT count(*) AS n FROM calls WHERE judge IS NOT NULL AND json_extract(review, '$.tools') IS NOT NULL");
    expect(reviewed).toBeGreaterThanOrEqual(15); expect(reviewed).toBeLessThanOrEqual(20);
    const a = db.repos.views.dashboard().quality.agreement!;
    expect(a.samples).toBeGreaterThanOrEqual(15);
    expect(a.matchRate).toBeGreaterThan(50); expect(a.matchRate).toBeLessThan(100); // mostly agree, a few planned disagreements
    expect(a.avgGap).toBeGreaterThan(0); expect(a.avgGap).toBeLessThan(1);
    for (const r of db.raw.prepare("SELECT judge FROM calls WHERE judge IS NOT NULL").all() as { judge: string }[]) {
      const j = JSON.parse(r.judge);
      expect(CALL_OUTCOMES).toContain(j.outcome); expect(j.at).toEqual(expect.any(String));
      for (const k of ["task", "tools", "talk", "safety"]) { expect(j.scores[k].score).toBeGreaterThanOrEqual(1); expect(j.scores[k].score).toBeLessThanOrEqual(5); expect(j.scores[k].reason).not.toMatch(/\d{4}/); }
    }
  });

  it("chưa có cặp AI + người → không có tỷ lệ (UI hiện câu giải thích, không 0%)", () => {
    const { db } = mk();
    db.raw.prepare("UPDATE calls SET review = NULL").run();
    expect(db.repos.views.dashboard().quality.agreement).toEqual({ samples: 0, matchRate: null, avgGap: null });
  });

  it("POST /internal/v1/calls/:id/judge: zod, chỉ cuộc đã kết thúc, che 4 số cuối căn cước; nhật ký hiện AI x · Người y", async () => {
    const { db, app } = mk();
    const id = "CALL-90029", last4 = (db.raw.prepare("SELECT m.id_last4 AS l FROM calls c JOIN merchants m ON m.id = c.merchant_id WHERE c.id = ?").get(id) as { l: string }).l;
    const body = { ...judge, scores: { ...judge.scores, safety: crit(3, judge.scores.safety.reason.replace("LAST4", last4)) } };
    await request(app).post(`/internal/v1/calls/${id}/judge`).send(body).expect(401);
    await request(app).post(`/internal/v1/calls/${id}/judge`).set(I).send({ ...body, overall: 0 }).expect(400);
    await request(app).post(`/internal/v1/calls/${id}/judge`).set(I).send({ ...body, scores: { ...body.scores, tools: undefined } }).expect(400);
    await request(app).post("/internal/v1/calls/nope/judge").set(I).send(body).expect(404);
    db.raw.prepare("INSERT INTO calls(id, merchant_id, direction, \"trigger\", started_at) VALUES('open-1', 'M-000002', 'inbound', 'inbound', ?)").run(demoNow().toISOString());
    await request(app).post("/internal/v1/calls/open-1/judge").set(I).send(body).expect(404);
    await request(app).post(`/internal/v1/calls/${id}/judge`).set(I).send(body).expect(200);
    const view = (await request(app).get(`/api/v1/calls/${id}`).set(H).expect(200)).body;
    expect(view.judge).toMatchObject({ outcome: "resolved", overall: 4, model: "claude-sonnet-5-5", at: demoNow().toISOString(), scores: { task: { score: 5 } } });
    expect(view.judge.scores.safety.reason).not.toContain(last4);
    await request(app).post(`/api/v1/calls/${id}/review`).set(H).send({ by: "OPS_TEAM", outcome: "resolved", task: 4, tools: 4, talk: 2, safety: 3, rating: 3 }).expect(200);
    const row = (await request(app).get("/api/v1/calls?merchantId=M-000001").set(H).expect(200)).body.items.find((c: { id: string }) => c.id === id);
    expect(row).toMatchObject({ aiRating: 4, humanRating: 3, rating: 3, reviewed: true });
  });

  it("POST /calls/:id/review theo 4 tiêu chí: lưu cả cặp cũ handling/communication; thiếu điểm → 400; chỉ Ops/Admin", async () => {
    const { app } = mk();
    const id = "CALL-90029", body = { by: "ADMIN", outcome: "in_progress", task: 3, tools: 2, talk: 5, safety: 4, rating: 3, note: "Thiếu bước tạo yêu cầu" };
    const saved = (await request(app).post(`/api/v1/calls/${id}/review`).set(H).send(body).expect(200)).body;
    expect(saved).toMatchObject({ ...body, handling: 3, communication: 5 });
    await request(app).post(`/api/v1/calls/${id}/review`).set(H).send({ ...body, task: undefined }).expect(400);
    await request(app).post(`/api/v1/calls/${id}/review`).set(H).send({ ...body, safety: 6 }).expect(400);
    await request(app).post(`/api/v1/calls/${id}/review`).set(H).send({ ...body, by: "FIELD_SALE" }).expect(403);
    expect((await request(app).get(`/api/v1/calls/${id}`).set(H).expect(200)).body.review).toMatchObject({ task: 3, tools: 2, talk: 5, safety: 4 });
  });
});
