import { describe, it, expect } from "vitest";
import request from "supertest";
import { demoNow } from "@mca/shared";
import { createDataApp } from "./app.js";
import { openDb } from "./db.js";
import { EXTRA_CALLS } from "../seed/callHistoryExtra.js";
import { SEED_QUALITY } from "../seed/quality.js";

const HOUR = 3_600_000, DAY = 24 * HOUR;
const vnMinutes = (iso: string) => { const d = new Date(Date.parse(iso) + 7 * HOUR); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
// demo clock (12:00 VN) and an early-morning reset (08:05 VN): every rule must hold whenever the reset runs
const CLOCKS = [demoNow(), new Date(demoNow().getTime() - 3 * HOUR - 55 * 60_000), new Date(demoNow().getTime() - 10 * HOUR)]; // 12:00, 08:05, 02:00 VN
const ABBR = /\b(CCCD|FO|CS|HKD|OTP|QR|SMS|app|link|ticket|team|reset|online|offline)\b/i;

describe.each(CLOCKS.map(t => [t.toISOString(), t] as const))("lịch sử cuộc gọi seed đa dạng (reset lúc %s)", (_, now) => {
  const db = openDb(":memory:", () => now);
  type C = { id: string; m: string; d: string; t: string; s: string; e: string; q: string | null };
  const all = db.raw.prepare(`SELECT id, merchant_id AS m, direction AS d, "trigger" AS t, started_at AS s, ended_at AS e, quality AS q FROM calls`).all() as C[];
  const extra = all.filter(c => c.id.startsWith("CALL-X"));

  it("mọi cuộc gọi được ghi, có điểm từ seed, nằm trong 30 ngày, trước giờ reset", () => {
    expect(extra.map(c => c.id).sort()).toEqual(EXTRA_CALLS.map(c => c.id).sort());
    for (const c of extra) {
      expect(c.q, c.id).toBe(JSON.stringify(SEED_QUALITY[c.id]));
      expect(Date.parse(c.e)).toBeLessThan(now.getTime()); expect(Date.parse(c.s)).toBeGreaterThan(now.getTime() - 30 * DAY);
    }
  });

  it("khung giờ theo mục đích: hỏi thăm 08–17, sự cố / thiết bị / gọi đến 08–21; không trùng phút với cuộc gọi nào", () => {
    for (const c of extra) {
      const [from, to] = [vnMinutes(c.s), vnMinutes(c.e)], limit = c.t === "nurturing" ? 17 * 60 : 21 * 60;
      expect(from, c.id).toBeGreaterThanOrEqual(8 * 60); expect(to, c.id).toBeLessThanOrEqual(limit); expect(Date.parse(c.e), c.id).toBeGreaterThan(Date.parse(c.s) + 30_000);
    }
    const minute = (iso: string) => iso.slice(0, 16);
    for (const c of extra) expect(all.filter(o => o.id !== c.id && minute(o.s) === minute(c.s)).map(o => o.id), c.id).toEqual([]);
  });

  it("≤ 2 cuộc gọi chủ động / 30 ngày mỗi merchant; không gọi ra merchant không gọi / đối chứng; không đụng merchant chính", () => {
    const barred = new Set((db.raw.prepare("SELECT merchant_id AS m FROM merchant_flags WHERE flag IN ('do_not_call','holdout')").all() as { m: string }[]).map(r => r.m));
    const proactive = (c: C) => c.d === "outbound" && !["incident", "recovery"].includes(c.t) && Date.parse(c.s) > now.getTime() - 30 * DAY;
    for (const c of extra) {
      expect(c.m, c.id).not.toMatch(/^M-H|^M4B-0000(09|10|14)$/);
      if (c.d === "outbound") expect(barred.has(c.m), c.id).toBe(false);
      if (proactive(c)) expect(all.filter(o => o.m === c.m && proactive(o)).length, c.m).toBeLessThanOrEqual(2);
    }
  });

  it("lời thoại: câu đầu là lời giới thiệu trợ lý tự động, không viết tắt; 4 số căn cước bị che khi xem", async () => {
    for (const c of EXTRA_CALLS) {
      expect(c.lines[0]![1], c.id).toMatch(/^Dạ em là Mai, trợ lý tổng đài tự động của MoMo/);
      for (const [, text] of c.lines) expect(text, c.id).not.toMatch(ABBR);
    }
    const app = createDataApp({ db, accessCode: "x", internalToken: "t", dailyCap: 10_000, perMinute: 10_000 });
    const v = (await request(app).get("/api/v1/calls/CALL-X04").set({ "x-access-code": "x" }).expect(200)).body;
    const last4 = (db.raw.prepare("SELECT id_last4 AS l FROM merchants WHERE id = 'M4B-000002'").get() as { l: string }).l;
    expect(JSON.stringify(v.transcript)).not.toContain(last4); expect(v.transcript.every((l: { at?: string }) => typeof l.at === "string")).toBe(true);
  });

  it("không đổi nhóm / điểm / kế hoạch của merchant nào (lịch sử chỉ là cuộc gọi + ticket của nó)", () => {
    const snap = () => db.repos.merchants.rows().map(r => [r.id, r.group, r.band, r.score, r.rule, r.confidence, r.needsReview, r.touch?.trigger ?? null, r.skipped ?? null]);
    const before = snap();
    db.raw.exec("DELETE FROM handoffs WHERE call_id LIKE 'CALL-X%'; DELETE FROM call_lines WHERE call_id LIKE 'CALL-X%'; DELETE FROM calls WHERE id LIKE 'CALL-X%';");
    expect(snap()).toEqual(before);
  });
});

it("ticket mở từ cuộc gọi seed: insight là của chính cuộc gọi đó; ticket còn mở không quá hạn", () => {
  const now = demoNow(), db = openDb(":memory:", () => now);
  const hs = db.repos.handoffs.list(false).filter(h => h.callId?.startsWith("CALL-X"));
  expect(hs.map(h => h.to).sort()).toEqual(["CS_PAYMENT", "FO", "TELESALE"]);
  for (const h of hs) { expect(h.insight).toMatchObject({ own: true, callId: h.callId }); expect(h.dossier?.callId).toBe(h.callId); }
  expect(hs.filter(h => !h.doneAt).every(h => !h.overdue && h.takenAt)).toBe(true);
});
