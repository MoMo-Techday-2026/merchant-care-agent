import { describe, it, expect } from "vitest";
import { demoNow, LIVE_DEMO_ID, URGENCY_CONFIG, type CallPurpose } from "@mca/shared";
import { openDb } from "../db.js";
import type { UrgentRequest } from "./schedules.js";

// Urgent calls (plan "Hàng đợi gọi", item 6): claim order, the demo phone's bypasses, and every skip reason of createUrgentSchedule.
const NOW = demoNow(), LATE = new Date(NOW.getTime() + 10 * 3600_000); // 12:00 VN, 22:00 VN
const by = "Điều phối";
const u = (score: number, code: UrgentRequest["code"] = "M1"): UrgentRequest => ({ score, uncapped: score, code, reason: `Điểm khẩn ${score}` });
/** Seeded open incidents, tickets and flags removed, so each test sets only the case it checks. `at` moves the clock. */
function mk() {
  const clock = { t: NOW }, db = openDb(":memory:", () => clock.t);
  db.raw.exec("DELETE FROM schedules; DELETE FROM handoffs; DELETE FROM merchant_flags; UPDATE incidents SET status = 'CLOSED'");
  // claim rings an urgent row only while the merchant is at A: a ticket closed "Chưa xong" keeps it there (S2) without being an open case
  const atA = (...ids: string[]) => { for (const id of ids) db.raw.prepare(`INSERT INTO handoffs(merchant_id, to_team, reason, summary, created_at, sla_due_at, escalate_to, status, done_at, done_result)
    VALUES(?2, 'CS', 'Đổi số điện thoại', 's', ?1, ?1, 'x', 'done', ?1, 'not_done')`).run(NOW.toISOString(), id); };
  return { db, s: db.repos.schedules, clock, atA };
}
const made = (r: ReturnType<ReturnType<typeof mk>["s"]["createUrgentSchedule"]>) => { if (!("schedule" in r)) throw new Error(`skipped ${r.skipped}`); return r.schedule; };

describe("lịch gọi khẩn: tạo", () => {
  it("ghi urgency (điểm chưa cắt), urgent_code, purpose.urgent và đến hạn ngay; bước gọi theo tín hiệu nặng nhất", () => {
    const { db, s } = mk();
    const row = made(s.createUrgentSchedule("M-000002", { score: 100, uncapped: 112.5, code: "M1", reason: "Điểm khẩn 100" }, by));
    expect(row).toMatchObject({ merchantId: "M-000002", status: "pending", dueAt: NOW.toISOString(), createdBy: by, reason: "Điểm khẩn 100" });
    const raw = db.raw.prepare("SELECT urgency, urgent_code AS code, purpose FROM schedules WHERE id = ?").get(row.id) as { urgency: number; code: string; purpose: string };
    expect([raw.urgency, raw.code]).toEqual([112.5, "M1"]);
    expect(JSON.parse(raw.purpose)).toEqual({ source: "plan", trigger: "txn_drop", reason: "Điểm khẩn 100", urgent: { code: "M1", score: 100 } } satisfies CallPurpose);
  });
  it("mỗi lý do bỏ qua: off, already_scheduled, open_case (ticket, sự cố), do_not_call", () => {
    const { db, s } = mk();
    URGENCY_CONFIG.enabled = false;
    try { expect(s.createUrgentSchedule("M-000002", u(70), by)).toMatchObject({ skipped: "off" }); } finally { URGENCY_CONFIG.enabled = true; }
    made(s.createUrgentSchedule("M-000002", u(70), by));
    expect(s.createUrgentSchedule("M-000002", u(90, "L2"), by)).toMatchObject({ skipped: "already_scheduled" });
    db.raw.prepare("INSERT INTO handoffs(merchant_id, to_team, reason, summary, created_at, sla_due_at, escalate_to) VALUES('M-000006', 'CS_PAYMENT', 'Tiền chưa về', 's', ?1, ?1, 'x')").run(NOW.toISOString());
    expect(s.createUrgentSchedule("M-000006", u(87, "S2"), by)).toMatchObject({ skipped: "open_case", note: "Đang có ticket mở" });
    db.raw.exec("UPDATE incidents SET status = 'NOTIFYING' WHERE id = (SELECT incident_id FROM incident_merchants WHERE merchant_id = 'M-000003' LIMIT 1)");
    expect(s.createUrgentSchedule("M-000003", u(70), by)).toMatchObject({ skipped: "open_case", note: "Đang có sự cố mở" });
    db.repos.merchants.setDnc("M-000007", true, "merchant yêu cầu", by);
    expect(s.createUrgentSchedule("M-000007", u(70), by)).toMatchObject({ skipped: "do_not_call", note: "Không gọi" });
  });
  it("cap_7d: tối đa 2 cuộc gọi khẩn cho cùng tín hiệu trong 7 ngày; tín hiệu khác, hoặc sau 7 ngày, vẫn gọi; lịch bị bỏ qua không tính", () => {
    const { db, s, clock } = mk();
    const done = (id: number) => db.raw.prepare("UPDATE schedules SET status = 'done' WHERE id = ?").run(id);
    done(made(s.createUrgentSchedule("M-000002", u(70), by)).id);
    db.raw.prepare("UPDATE schedules SET status = 'skipped'").run(); // never became a call
    done(made(s.createUrgentSchedule("M-000002", u(70), by)).id);
    done(made(s.createUrgentSchedule("M-000002", u(70), by)).id);
    expect(s.createUrgentSchedule("M-000002", u(70), by)).toMatchObject({ skipped: "cap_7d" });
    done(made(s.createUrgentSchedule("M-000002", u(70, "L2"), by)).id);
    clock.t = new Date(NOW.getTime() + 7 * 86_400_000 + 1);
    expect("schedule" in s.createUrgentSchedule("M-000002", u(70), by)).toBe(true);
  });
  it("outside_window và hourly_cap chỉ cho quán khác; điện thoại demo gọi mọi giờ và không tính vào 5 cuộc mỗi giờ", () => {
    const { s, clock } = mk();
    for (const id of ["M-000002", "M-000003", "M-000004", "M-000006", "M-000007"]) made(s.createUrgentSchedule(id, u(70), by));
    made(s.createUrgentSchedule(LIVE_DEMO_ID, u(70), by));
    expect(s.createUrgentSchedule("M-000008", u(70), by)).toMatchObject({ skipped: "hourly_cap" });
    clock.t = new Date(NOW.getTime() + 3600_000 + 1); // the hour rolls over
    expect("schedule" in s.createUrgentSchedule("M-000008", u(70), by)).toBe(true);
    clock.t = LATE;
    expect(s.createUrgentSchedule("M-000010", u(70, "L2"), by)).toMatchObject({ skipped: "outside_window" });
    const demo = mk(); demo.clock.t = LATE;
    expect("schedule" in demo.s.createUrgentSchedule(LIVE_DEMO_ID, u(70), by)).toBe(true);
  });
});

describe("lịch gọi khẩn: thứ tự nhận và ngoại lệ của điện thoại demo", () => {
  it("điện thoại demo trước quán điểm cao hơn; điểm cao trước lịch cũ hơn; lịch thường (không khẩn) sau cùng", () => {
    const { s, atA } = mk();
    atA("M-000007", "M-000002", LIVE_DEMO_ID);
    const [old] = s.create(["M-000006"], new Date(NOW.getTime() - 3600_000).toISOString(), "Hỏi thăm", by); // due an hour ago
    const low = made(s.createUrgentSchedule("M-000007", u(65), by)); // older urgent row, lower score
    const high = made(s.createUrgentSchedule("M-000002", u(90), by));
    const demo = made(s.createUrgentSchedule(LIVE_DEMO_ID, u(61), by));
    expect([s.claim(), s.claim(), s.claim(), s.claim()].map(c => c?.id)).toEqual([demo.id, high.id, low.id, old!.id]);
  });
  it("hết hạn mức tự động (hold): chỉ lịch khẩn của điện thoại demo vẫn đổ chuông; lịch thường của demo và lịch khẩn quán khác bị giữ", () => {
    const { s, atA } = mk(), hold = "Hết hạn mức gọi tự động hôm nay";
    atA(LIVE_DEMO_ID, "M-000002");
    s.create([LIVE_DEMO_ID], NOW.toISOString(), "Hỏi thăm", by);
    const other = made(s.createUrgentSchedule("M-000002", u(90), by));
    expect(s.claim(hold)).toBeNull();
    expect(Object.fromEntries(s.list().map(r => [r.merchantId, [r.status, r.note]]))).toEqual({ [LIVE_DEMO_ID]: ["pending", hold], "M-000002": ["pending", hold] });
    const demo = made(s.createUrgentSchedule(LIVE_DEMO_ID, u(70), by));
    expect(s.claim(hold)).toMatchObject({ id: demo.id, merchantId: LIVE_DEMO_ID, ring: true, purpose: { urgent: { code: "M1", score: 70 } } });
    expect(s.list().find(r => r.id === other.id)).toMatchObject({ status: "pending", note: hold });
  });
  it("ngoài 08:00–21:00: chỉ lịch khẩn của điện thoại demo được nhận (cả qua vòng hỏi của điện thoại); lịch khác chờ sáng", () => {
    const { s, clock, atA } = mk();
    atA(LIVE_DEMO_ID);
    s.create([LIVE_DEMO_ID], NOW.toISOString(), "Hỏi thăm", by);
    const other = made(s.createUrgentSchedule("M-000002", u(90), by));
    clock.t = LATE;
    expect(s.claim()).toBeNull();
    expect(s.claim(undefined, LIVE_DEMO_ID)).toBeNull();
    const demo = made(s.createUrgentSchedule(LIVE_DEMO_ID, u(70), by));
    expect(s.hasDue(LIVE_DEMO_ID)).toBe(true);
    expect(s.claim(undefined, LIVE_DEMO_ID)).toMatchObject({ id: demo.id, ring: true });
    expect(s.list().find(r => r.id === other.id)).toMatchObject({ status: "pending" });
  });
});
