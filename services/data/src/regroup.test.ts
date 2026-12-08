import { describe, expect, it } from "vitest";
import type { CallRegroup } from "@mca/shared";
import request from "supertest";
import { createDataApp } from "./app.js";
import { openDb } from "./db.js";

// Điều phối, signal call_regrouped: the compare runs in calls.finish (same tx, rules only); the explanation is stored once per call.
const NOW = new Date("2026-11-27T05:00:00Z"), min = (m: number) => new Date(NOW.getTime() + m * 60000);
const turn = { expectedSeq: 0, direction: "inbound" as const, trigger: "inbound", reason: "r", startedAt: NOW.toISOString(), agentState: {}, lines: [{ role: "merchant" as const, text: "alo" }], actions: [], ended: true, patch: {} };

describe("calls.finish → regroup (so trước/sau bằng luật)", () => {
  it("Bình Minh (M4B-000010) được gia hạn SIM: Nhóm B → B, không có regroup nên không gọi agent, không ghi gì thêm", () => {
    const db = openDb(":memory:", () => NOW), { calls } = db.repos;
    const renew = { tool: "renew_sim", input: { months: 12, consentConfirmed: true }, result: JSON.stringify({ renewed: true, months: 12, price: 50000 }) };
    calls.commitTurn("sim", { ...turn, merchantId: "M4B-000010", actions: [renew] });
    const e = { issue: "soundbox" as const, actionTaken: "Gia hạn SIM 12 tháng", selfResolved: false, selfServiceOutcome: "not_attempted" as const, needsHuman: false, summary: "AI gia hạn SIM", sentiment: "positive" as const, satisfaction1to5: 5, doNotCallRequested: false };
    const seen: unknown[] = [];
    const f = calls.finish("sim", { enrich: e, enrichFailed: false }, g => seen.push(g))!;
    expect(f).toMatchObject({ groupBefore: "B", groupAfter: "B" });
    expect(seen).toEqual([]);
    db.close();
  });
  it("đổi nhóm B → C (ba cuộc gọi thật cùng lỗi loa chưa xong, luật C3) → regroup có câu mẫu; cuộc gọi nền thì không; lưu lời giải thích một lần, không đổi hàng chờ", () => {
    const id = "M4B-000005", e = { issue: "soundbox" as const, actionTaken: "Hướng dẫn", selfResolved: false, selfServiceOutcome: "failed" as const, needsHuman: false, summary: "Loa không kêu", sentiment: "neutral" as const, satisfaction1to5: null, doNotCallRequested: false };
    const runCalls = (bg: boolean) => {
      const db = openDb(":memory:", () => NOW), { calls } = db.repos;
      const out = ["t1", "t2", "user"].map((c, k) => {
        calls.commitTurn(c, { ...turn, merchantId: id, startedAt: min(-60 + k).toISOString(), agentState: bg ? { guards: { noCharge: true } } : {} });
        let regroup: CallRegroup | undefined;
        return { ...calls.finish(c, { enrich: e, enrichFailed: false }, g => { regroup = g; })!, regroup };
      });
      return { db, out };
    };
    const bg = runCalls(true);
    expect(bg.out.map(f => f.regroup)).toEqual([undefined, undefined, undefined]); bg.db.close();
    const { db, out } = runCalls(false), last = out.at(-1)!;
    expect(last).toMatchObject({ groupBefore: "B", groupAfter: "C" });
    expect(last.regroup!.changed).toContain("group");
    expect(last.regroup!.template).toMatch(/^Sau cuộc gọi, luật chấm lại: Cần hướng dẫn, nghiêng (tự làm được|cần làm giúp) \((Cao|Trung bình|Thấp) \d+%\) → Cần làm giúp \(/);
    const queueBefore = db.repos.merchants.rows({ review: true }).map(r => r.id).sort();
    const save = (note: string) => db.repos.calls.saveRegroupNote("user", { note, by: "agent", before: "Cần hướng dẫn, nghiêng tự làm được · Cao 88%", after: "Cần làm giúp · Cao 95%" });
    expect(save("Cần hướng dẫn, nghiêng tự làm được → Cần làm giúp vì ba lần hướng dẫn sửa loa chưa xong.")).toEqual({ saved: true });
    expect(save("Lần ghi thứ hai.")).toEqual({ saved: false });
    expect(db.repos.calls.saveRegroupNote("nope", { note: "x", by: "system", before: "", after: "" })).toBeUndefined();
    const logs = db.raw.prepare("SELECT actor, action, before, after, reason FROM audit WHERE action = 'regroup_note'").all().map(r => ({ ...r }));
    expect(logs).toEqual([{ actor: "AI điều phối", action: "regroup_note", before: "Cần hướng dẫn, nghiêng tự làm được · Cao 88%", after: "Cần làm giúp · Cao 95%", reason: "Cần hướng dẫn, nghiêng tự làm được → Cần làm giúp vì ba lần hướng dẫn sửa loa chưa xong." }]);
    expect(db.raw.prepare("SELECT regroup_note AS n FROM calls WHERE id = 'user'").get()).toEqual({ n: "Cần hướng dẫn, nghiêng tự làm được → Cần làm giúp vì ba lần hướng dẫn sửa loa chưa xong." });
    expect(db.repos.merchants.rows({ review: true }).map(r => r.id).sort()).toEqual(queueBefore); // the note never moves the review queue
    let again: CallRegroup | undefined;
    db.repos.calls.finish("user", { enrich: e, enrichFailed: false }, g => { again = g; });
    expect(again).toBeUndefined(); // a repeat finish returns the stored result: no second compare
    db.close();
  });
  it("route nội bộ /calls/:id/finish trả regroup ở lần đầu (cho dịch vụ AI), lần sau thì không; /regroup-note lưu một lần", async () => {
    const db = openDb(":memory:", () => NOW), app = request(createDataApp({ db, accessCode: "x", internalToken: "t" })), I = { "x-internal-token": "t" };
    const e = { issue: "soundbox", actionTaken: "Hướng dẫn", selfResolved: false, selfServiceOutcome: "failed", needsHuman: false, summary: "Loa không kêu", sentiment: "neutral", satisfaction1to5: null, doNotCallRequested: false };
    for (const [k, c] of ["t1", "t2", "user"].entries()) {
      db.repos.calls.commitTurn(c, { ...turn, merchantId: "M4B-000005", startedAt: min(-60 + k).toISOString() });
      const b = (await app.post(`/internal/v1/calls/${c}/finish`).set(I).send({ enrich: e, enrichFailed: false }).expect(200)).body;
      expect(!!b.regroup).toBe(c === "user");
    }
    expect((await app.post("/internal/v1/calls/user/finish").set(I).send({ enrich: e, enrichFailed: false }).expect(200)).body.regroup).toBeUndefined();
    const note = { note: "Sau cuộc gọi, luật chấm lại: Cần hướng dẫn, nghiêng tự làm được → Cần làm giúp.", by: "system", before: "B", after: "C" };
    expect((await app.post("/internal/v1/calls/user/regroup-note").set(I).send(note).expect(200)).body).toEqual({ saved: true });
    expect((await app.post("/internal/v1/calls/user/regroup-note").set(I).send(note).expect(200)).body).toEqual({ saved: false });
    await app.post("/internal/v1/calls/nope/regroup-note").set(I).send(note).expect(404);
    await app.post("/internal/v1/calls/user/regroup-note").set(I).send({ ...note, by: "model" }).expect(400);
    expect(db.raw.prepare("SELECT actor FROM audit WHERE action = 'regroup_note'").all().map(r => ({ ...r }))).toEqual([{ actor: "Hệ thống" }]);
    db.close();
  });
});
