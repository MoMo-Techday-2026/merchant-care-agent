import { describe, it, expect } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { openDb } from "./db.js";
import { createDataApp } from "./app.js";

const NOW = new Date("2026-11-29T03:00:00Z"); // 10:00 VN

describe("spend: daily budgets in the shared DB", () => {
  it("take: adds unless it passes the cap; n = 0 reads; no cap always adds; reset keeps the count; a new Vietnam day starts at 0", () => {
    let t = NOW.getTime();
    const db = openDb(":memory:", () => new Date(t)), { spend } = db.repos;
    expect(spend.take("tts", 8, 12)).toEqual({ ok: true, left: 4 });
    expect(spend.take("tts", 8, 12)).toEqual({ ok: false, left: 4 });
    expect(spend.take("tts", 4, 12)).toEqual({ ok: true, left: 0 });
    expect(spend.take("tts", 0, 12)).toEqual({ ok: false, left: 0 }); // exhausted
    expect(spend.take("live", 0, 5)).toEqual({ ok: true, left: 5 });
    expect(spend.take("live", 9, 5)).toEqual({ ok: false, left: 5 }); // a first request bigger than the cap is refused too
    spend.take("stt", 30); spend.take("stt", 15);
    expect(spend.take("stt", 0, 3600)).toEqual({ ok: true, left: 3555 });
    db.reset(); // the demo reset never gives the money back
    expect(spend.take("tts", 0, 12).left).toBe(0);
    t += 14 * 3_600_000; // 00:00 VN next day
    expect(spend.take("tts", 0, 12)).toEqual({ ok: true, left: 12 });
  });

  it("two servers on one DB share the count, and a restart keeps it (internal route)", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "mca-spend-")), "s.db");
    const a = openDb(file, () => NOW), b = openDb(file, () => NOW);
    const post = (db: typeof a, body: object) => request(createDataApp({ db, accessCode: "x", internalToken: "t" })).post("/internal/v1/spend").set("x-internal-token", "t").send(body);
    expect((await post(a, { kind: "live", n: 1, cap: 2 }).expect(200)).body).toEqual({ ok: true, left: 1 });
    expect((await post(b, { kind: "live", n: 1, cap: 2 }).expect(200)).body).toEqual({ ok: true, left: 0 });
    expect((await post(a, { kind: "live", n: 1, cap: 2 }).expect(200)).body).toEqual({ ok: false, left: 0 });
    a.close(); b.close();
    const c = openDb(file, () => NOW);
    expect((await post(c, { kind: "live", n: 0, cap: 2 }).expect(200)).body).toEqual({ ok: false, left: 0 });
    await post(c, { kind: "nope", n: 1 }).expect(400);
    await post(c, { kind: "tts", n: -1 }).expect(400);
    c.close();
  });
});
