import { describe, expect, it } from "vitest";
import { demoNow } from "@mca/shared";
import { openDb } from "../db.js";

const inCohort = (r: { flags: string[]; onboardedAt?: string | null }, lo = -Infinity) => !r.flags.includes("HOLDOUT") && (lo === -Infinity || (!!r.onboardedAt && Date.parse(r.onboardedAt) >= lo));
const STATUSES = ["done", "inProgress", "waitingHuman", "notContacted"] as const;

/** One cohort merchant with no contact at all (its touchpoints, tickets and calls removed), plus helpers to write its history directly. */
function blank() {
  const db = openDb(":memory:", demoNow), views = db.repos.views;
  const sql = (q: string, ...p: (string | number | null)[]) => db.raw.prepare(q).run(...p);
  const id = views.careList({ status: "notContacted", size: Infinity }).items.find(m => !m.calledIn)!.id;
  for (const t of ["touchpoints", "handoffs", "calls"]) sql(`DELETE FROM ${t} WHERE merchant_id = ?`, id);
  const at = (minAgo: number) => new Date(demoNow().getTime() - minAgo * 60_000).toISOString();
  const statusOf = () => STATUSES.find(k => views.careList({ status: k, q: id, size: Infinity }).items.some(m => m.id === id));
  const notice = (minAgo: number, trigger: string, outcome: string, response: "yes" | "no" | null = null) =>
    Number(sql(`INSERT INTO touchpoints(merchant_id, at, channel, "trigger", proactive, outcome, response) VALUES(?,?, 'in_app', ?, 1, ?, ?)`, id, at(minAgo), trigger, outcome, response).lastInsertRowid);
  /** An ended call and the touchpoint finish() writes for it (trigger = the call's stored trigger, as calls.finish does). */
  const call = (callId: string, minAgo: number, o: { trigger: string; direction?: "outbound" | "inbound"; purpose?: object; quality?: object; needsHuman?: 0 | 1; judge?: object; review?: object; touch?: string | null; incidentId?: string }) => {
    sql(`INSERT INTO calls(id, merchant_id, direction, "trigger", started_at, ended, purpose, quality, needs_human, judge, review) VALUES(?,?,?,?,?,1,?,?,?,?,?)`, callId, id, o.direction ?? "outbound", o.trigger, at(minAgo),
      o.purpose ? JSON.stringify(o.purpose) : null, o.quality ? JSON.stringify(o.quality) : null, o.needsHuman ?? 0, o.judge ? JSON.stringify(o.judge) : null, o.review ? JSON.stringify(o.review) : null);
    if (o.touch !== null) sql(`INSERT INTO touchpoints(merchant_id, at, channel, "trigger", outcome, call_id, incident_id) VALUES(?,?, 'ai_call', ?, ?, ?, ?)`, id, at(minAgo), o.trigger, o.touch ?? "completed", callId, o.incidentId ?? null);
  };
  const ticket = (minAgo: number, o: { callId?: string; linked?: string; status?: "open" | "taken" | "done"; result?: string; to?: string }) =>
    Number(sql(`INSERT INTO handoffs(merchant_id, call_id, linked_call_id, to_team, reason, summary, created_at, sla_due_at, escalate_to, status, done_at, done_result) VALUES(?,?,?,?, 'x', 'x', ?, ?, 'PIC', ?, ?, ?)`,
      id, o.callId ?? null, o.linked ?? null, o.to ?? "TELESALE", at(minAgo), at(minAgo - 240), o.status ?? "open", o.status === "done" ? at(minAgo - 5) : null, o.result ?? null).lastInsertRowid);
  return { db, views, sql, id, at, statusOf, notice, call, ticket };
}
const quality = (outcome: string, rating = 3, topic = "check_in") => ({ outcome, rating, handling: rating, communication: rating, sentimentStart: "neutral", topic, insight: "" });

describe("views.care (Thống kê)", () => {
  it("tầng 1 cộng đủ, không tính nhóm đối chứng", () => {
    const db = openDb(":memory:", demoNow), rs = db.repos.merchants.rows(), v = db.repos.views.care();
    expect(v.merchants).toBe(rs.filter(r => inCohort(r)).length);
    expect(v.holdout).toBe(rs.length - v.merchants);
    const s = v.status;
    expect(s.done + s.inProgress + s.waitingHuman).toBe(v.proactive);
    expect(v.proactive + s.notContacted).toBe(v.merchants);
    const all = (status: "done" | "inProgress" | "waitingHuman" | "notContacted") => db.repos.views.careList({ status, size: Infinity }).items;
    for (const k of ["done", "inProgress", "waitingHuman", "notContacted"] as const) expect(db.repos.views.careList({ status: k }).total).toBe(s[k]);
    for (const m of all("waitingHuman")) expect(m.teams.length).toBeGreaterThan(0);
    for (const m of all("inProgress")) expect(m.openReasons.length).toBeGreaterThan(0);
    for (const m of all("done")) { expect(m.openReasons).toEqual([]); expect(m.teams).toEqual([]); }
    for (const m of all("notContacted")) expect(m.lastAt).toBeNull();
    expect(v.active.merchants).toBe(v.proactive);
    expect(v.passive.beforeProactive + v.passive.afterProactive).toBe(v.passive.merchants);
    for (const r of v.active.reasons) { expect(r.done).toBeLessThanOrEqual(r.merchants); expect(r.merchants).toBeLessThanOrEqual(v.proactive); }
  });

  it("lọc theo ngày onboard: chỉ merchant onboard trong khoảng, số nhảy theo", () => {
    const db = openDb(":memory:", demoNow), all = db.repos.views.care();
    // the seed's onboard dates are offsets from demoNow: the window follows it (the last 30 days, VN dates), both bounds checked
    const vnDay = (t: number) => new Date(t + 7 * 3_600_000).toISOString().slice(0, 10), today = demoNow().getTime();
    const from = vnDay(today - 29 * 86_400_000), to = vnDay(today), lo = Date.parse(`${from}T00:00:00+07:00`), hi = Date.parse(`${to}T23:59:59.999+07:00`);
    const v = db.repos.views.care({ from, to });
    expect(v.merchants).toBe(db.repos.merchants.rows().filter(r => inCohort(r, lo) && Date.parse(r.onboardedAt!) <= hi).length);
    expect(v.merchants).toBeGreaterThan(0);
    expect(v.merchants).toBeLessThan(all.merchants);
    expect(v.from).toBe(from);
    const empty = db.repos.views.care({ from: "2030-01-01" });
    expect(empty.merchants).toBe(0); expect(empty.proactive).toBe(0);
    expect(empty.channels.all.every(c => c.handled === 0)).toBe(true);
  });

  it("kênh: chủ động + bị động = tất cả; merchant không tự gửi thông báo", () => {
    const v = openDb(":memory:", demoNow).repos.views.care();
    v.channels.all.forEach((row, i) => {
      expect(row.handled).toBe(v.channels.active[i]!.handled + v.channels.passive[i]!.handled);
      expect(row.resolved).toBeLessThanOrEqual(row.handled);
      if (row.reached !== null) expect(row.reached).toBeLessThanOrEqual(row.handled);
      const sp = row.split; expect(sp.done + sp.forwarded + sp.open + sp.missed).toBe(row.handled);
      expect(Math.min(sp.done, sp.forwarded, sp.open, sp.missed)).toBeGreaterThanOrEqual(0);
    });
    expect(v.channels.passive.find(c => c.channel === "notice")!.handled).toBe(0);
    const ai = v.channels.all.find(c => c.channel === "ai_call")!;
    expect(ai.handled).toBeGreaterThan(0); expect(ai.scored).toBeLessThanOrEqual(ai.handled);
  });

  it("loa đọc không nằm trong giải pháp: lượt loa phát không đổi số nào", () => {
    const db = openDb(":memory:", demoNow), before = db.repos.views.care();
    (db.raw as unknown as { prepare: (q: string) => { run: () => unknown } }).prepare("DELETE FROM touchpoints WHERE channel = 'soundbox'").run();
    const after = db.repos.views.care();
    expect(after.status).toEqual(before.status);
    expect(after.channels.all).toEqual(before.channels.all);
  });

  it("bấm từng lý do: sự cố liệt kê theo mã, loại chăm sóc theo trigger", () => {
    const v = openDb(":memory:", demoNow).repos.views.care();
    const inc = v.active.reasons.find(r => r.reason === "incident")!;
    expect(inc.items.length).toBeGreaterThan(0);
    for (const it of inc.items) if (it.incident) { expect(it.key).toBe("inc:" + it.incident.id); expect(it.incident.affected).toBeGreaterThan(0); }
    for (const r of v.active.reasons) for (const it of r.items) {
      expect(it.done).toBeLessThanOrEqual(it.merchants);
      expect(it.doneBy.notice + it.doneBy.ai_call + it.doneBy.field).toBeLessThanOrEqual(it.done);
      expect(it.merchants).toBeLessThanOrEqual(r.merchants);
    }
    const device = v.active.reasons.find(r => r.reason === "device")!;
    expect(device.items.every(it => it.trigger !== null && it.incident === null)).toBe(true);
  });

  it("bị động: nhóm theo chủ đề cuộc gọi, kết quả theo cuộc gọi gần nhất của merchant", () => {
    const v = openDb(":memory:", demoNow).repos.views.care(), p = v.passive;
    expect(p.groups.reduce((a, g) => a + g.calls, 0)).toBe(p.calls);
    for (const g of p.groups) {
      expect(g.done).toBeLessThanOrEqual(g.merchants);
      expect(g.items.reduce((a, it) => a + it.calls, 0)).toBe(g.calls);
      for (const it of g.items) {
        const sp = it.split; expect(sp.ai + sp.human + sp.waiting + sp.open + sp.missed).toBe(it.merchants);
        expect(it.done).toBe(sp.ai + sp.human);
        expect(it.recent.length).toBe(Math.min(it.calls, 20));
        expect(it.recent.every(c => !/\d{9,}/.test(c.summary))).toBe(true);
      }
    }
  });

  it("danh sách một ô: phân trang, lọc và facets ở server", () => {
    const db = openDb(":memory:", demoNow), views = db.repos.views;
    const k = (["done", "inProgress", "waitingHuman", "notContacted"] as const).reduce((a, b) => views.care().status[a] >= views.care().status[b] ? a : b);
    const full = views.careList({ status: k, size: Infinity });
    expect(full.total).toBeGreaterThan(10);
    // trang 10 dòng ghép lại đúng bằng danh sách đầy đủ, không trùng
    const pages = Math.ceil(full.total / 10), ids: string[] = [];
    for (let p = 1; p <= pages; p++) { const pg = views.careList({ status: k, size: 10, page: p }); expect(pg.items.length).toBeLessThanOrEqual(10); ids.push(...pg.items.map(m => m.id)); }
    expect(ids).toEqual(full.items.map(m => m.id));
    expect(views.careList({ status: k, size: 10, page: 9999 }).page).toBe(pages); // trang vượt quá: kẹp về trang cuối
    // facets đếm trên cả ô, không đổi theo bộ lọc
    const stage = full.items[0]!.stage, byStage = views.careList({ status: k, stage });
    expect(byStage.total).toBe(full.facets.stages[stage]);
    expect(byStage.facets).toEqual(full.facets);
    expect(byStage.items.every(m => m.stage === stage)).toBe(true);
    // tìm theo tên không dấu và theo mã
    const m = full.items[0]!, plain = m.storeName.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase().slice(0, 6);
    expect(views.careList({ status: k, q: plain, size: Infinity }).items.map(x => x.id)).toContain(m.id);
    expect(views.careList({ status: k, q: m.id }).items[0]!.id).toBe(m.id);
    // sắp xếp theo tên
    const named = views.careList({ status: k, sort: "name", size: Infinity }).items.map(x => x.storeName);
    expect(named).toEqual([...named].sort((a, b) => a.localeCompare(b, "vi")));
  });

  it("cuộc gọi nhắc / Ops (trigger scheduled) chốt đúng ca theo trigger trong purpose", () => {
    const b = blank();
    b.notice(120, "battery_low", "call_booked", "yes");
    b.call("C-REMIND", 60, { trigger: "scheduled", purpose: { source: "reminder", trigger: "battery_low", reason: "x" }, quality: quality("resolved") });
    expect(b.statusOf()).toBe("done");
    expect(b.views.care().active.reasons.flatMap(r => r.items).some(it => it.trigger === "scheduled")).toBe(false);
  });

  it("thông báo thông tin (chào mừng, sự cố, định kỳ, sau sự cố) chưa mở = còn chờ, nhưng vẫn tính là đã liên hệ", () => {
    const b = blank(), tp = b.notice(60, "welcome", "sent");
    expect(b.statusOf()).toBe("inProgress");
    b.sql("UPDATE touchpoints SET outcome = 'opened' WHERE id = ?", tp);
    expect(b.statusOf()).toBe("done");
  });

  it("câu trả lời trên thông báo không ghi đè kết quả kiểm tra sau đó; bấm nút chỉ mở màn hình = đã mở", () => {
    const b = blank(), noticeCard = () => b.views.care().channels.active.find(c => c.channel === "notice")!;
    // sim_expiring "Gia hạn ngay": the tap keeps the notice at "sent", the journey line says "opened"; the follow-up check later writes self_done on the notice
    const tp = b.notice(120, "sim_expiring", "self_done", "yes");
    b.sql(`INSERT INTO touchpoints(merchant_id, at, channel, "trigger", outcome, summary) VALUES(?,?, 'in_app', 'noti_response', 'opened', 'x')`, b.id, b.at(100));
    expect(b.statusOf()).toBe("done");
    expect(noticeCard().handled).toBeGreaterThan(0);
    const before = noticeCard();
    b.sql("UPDATE touchpoints SET outcome = 'sent' WHERE id = ?", tp); // tapped, not checked yet
    expect(b.statusOf()).toBe("inProgress");
    expect(noticeCard().reached).toBe(before.reached); // the tap counts as opened
    b.sql("UPDATE touchpoints SET response = NULL WHERE id = ?", tp);
    expect(noticeCard().reached).toBe(before.reached! - 1);
  });

  it("ca CS/FO đóng và link AI gửi trong cuộc gọi không phải MoMo chủ động liên hệ", () => {
    const b = blank();
    b.call("C-IN", 120, { trigger: "inbound", direction: "inbound", quality: quality("in_progress", 3, "speaker_offline"), touch: "escalated" });
    b.sql(`INSERT INTO touchpoints(merchant_id, at, channel, "trigger", outcome, summary) VALUES(?,?, 'in_app', 'self_service_link', 'sent', 'x')`, b.id, b.at(119));
    b.ticket(118, { callId: "C-IN", status: "done", result: "merchant_guided" });
    b.sql(`INSERT INTO touchpoints(merchant_id, at, channel, "trigger", outcome, summary) VALUES(?,?, 'telesale', 'handoff', 'merchant_guided', 'x')`, b.id, b.at(100));
    expect(b.statusOf()).toBe("notContacted");
    expect(b.views.careList({ status: "notContacted", q: b.id }).items.find(m => m.id === b.id)!.calledIn).toBe(true);
  });

  it("bị động: cuộc gọi lặp lại được nối vào ca đang mở (linked_call_id) theo kết quả ca đó; nhiều ca thì ca mới nhất quyết định", () => {
    const b = blank(), outcome = (callId: string) => b.views.care().passive.groups.flatMap(g => g.items).flatMap(it => it.recent).find(c => c.callId === callId)!.outcome;
    b.call("C-IN1", 180, { trigger: "inbound", direction: "inbound", quality: quality("unresolved", 3, "payment_missing"), needsHuman: 1, touch: "escalated" });
    b.call("C-IN2", 120, { trigger: "inbound", direction: "inbound", quality: quality("unresolved", 3, "payment_missing"), needsHuman: 1, touch: "escalated" });
    b.ticket(180, { callId: "C-IN1", linked: "C-IN2", status: "done", result: "merchant_guided", to: "CS_PAYMENT" });
    expect(outcome("C-IN2")).toBe("human");
    expect(outcome("C-IN1")).toBe("human");
    b.ticket(60, { callId: "C-IN1", to: "FO" }); // CS could not finish: a newer FO ticket on the same call, still open
    expect(outcome("C-IN1")).toBe("waiting");
  });

  it("AI gọi: chuyển người = có ca chuyển hoặc lượt ghi escalated, không theo needs_human của Enrich", () => {
    const b = blank(), split = () => b.views.care().channels.active.find(c => c.channel === "ai_call")!.split, s0 = split();
    b.call("C-A", 120, { trigger: "nurturing", quality: quality("resolved"), needsHuman: 1 }); // Enrich thought a person was needed, nothing was filed
    b.call("C-B", 60, { trigger: "nurturing", quality: quality("unresolved"), touch: "escalated" }); // finish() filed a ticket
    b.call("C-C", 30, { trigger: "nurturing", quality: quality("resolved") });
    b.ticket(30, { callId: "C-C" }); // a ticket the call filed during the call
    const s1 = split();
    expect({ done: s1.done - s0.done, forwarded: s1.forwarded - s0.forwarded, open: s1.open - s0.open }).toEqual({ done: 1, forwarded: 2, open: 0 });
  });

  it("cuộc gọi sự cố gắn mã sự cố đã ghi ở lượt chạm; chỉ đoán khi lượt chạm không có mã", () => {
    const b = blank(), items = () => b.views.care().active.reasons.find(r => r.reason === "incident")!.items;
    for (const [iid, minAgo] of [["INC-T-OLD", 300], ["INC-T-NEW", 200]] as const) {
      b.sql(`INSERT INTO incidents(id, title, severity, system, status, created_by, created_at, updated_at) VALUES(?, ?, 'P2', 'APP', 'NOTIFYING', 'Ops', ?, ?)`, iid, iid, b.at(minAgo), b.at(minAgo));
      b.sql("INSERT INTO incident_merchants(incident_id, merchant_id) VALUES(?,?)", iid, b.id);
    }
    b.call("C-INC", 100, { trigger: "incident", quality: quality("resolved", 3, "incident"), incidentId: "INC-T-OLD" });
    expect(items().find(it => it.key === "inc:INC-T-OLD")!.merchants).toBe(1);
    expect(items().find(it => it.key === "inc:INC-T-NEW")!.merchants).toBe(0);
    b.call("C-INC2", 50, { trigger: "incident", quality: quality("resolved", 3, "incident") });
    expect(items().find(it => it.key === "inc:INC-T-NEW")!.merchants).toBe(1);
  });

  it("hỏi thăm sau giao dịch đầu thuộc Merchant mới, giữ chân merchant ngừng dùng thuộc Chăm sóc định kỳ", () => {
    const b = blank();
    b.notice(120, "first_txn_followup", "checked_ok", "yes");
    b.call("C-WB", 60, { trigger: "win_back", quality: quality("resolved") });
    const reasons = b.views.care().active.reasons, of = (t: string) => reasons.find(r => r.items.some(it => it.trigger === t))?.reason;
    expect(of("first_txn_followup")).toBe("onboarding");
    expect(of("win_back")).toBe("nurturing");
  });

  it("điểm cuộc gọi AI: người chấm, rồi AI chấm độc lập, rồi mới tới điểm tự chấm trong Enrich", () => {
    const b = blank(), ai = () => b.views.care().channels.active.find(c => c.channel === "ai_call")!;
    b.sql("UPDATE calls SET quality = NULL, judge = NULL WHERE merchant_id != ?", b.id); // only this merchant's calls are scored
    const s = (score: number) => ({ score, reason: "" }), judge = { outcome: "resolved", overall: 2, scores: { task: s(2), tools: s(2), talk: s(2), safety: s(2) }, model: "judge", at: b.at(0) };
    b.call("C-J", 60, { trigger: "nurturing", quality: quality("resolved", 5), judge });
    expect(ai().rating).toBe(2);
    b.call("C-R", 30, { trigger: "nurturing", quality: quality("resolved", 5), judge, review: { by: "QA", at: b.at(0), outcome: "resolved", handling: 4, communication: 4, rating: 4, note: "" } });
    expect(ai().rating).toBe(3);
    expect(ai().agreement).toMatchObject({ samples: 1 });
  });

  it("tìm theo số cuối SĐT chỉ so với các số còn hiện; số đầy đủ so với số thật", () => {
    const db = openDb(":memory:", demoNow), views = db.repos.views, k = STATUSES.reduce((a, c) => views.care().status[a] >= views.care().status[c] ? a : c);
    const m = views.careList({ status: k, size: Infinity }).items[0]!, tail = /(\d+)\D*$/.exec(m.phoneMasked)![1]!, phone = `0912345${tail}`;
    db.raw.prepare("UPDATE merchants SET phone = ? WHERE id = ?").run(phone, m.id); // a real 10-digit number behind the mask
    const ids = (q: string) => views.careList({ status: k, q, size: Infinity }).items.map(x => x.id);
    expect(ids(tail)).toContain(m.id);
    const across = m.phoneMasked.replace(/\D/g, ""); // "09xx xxx 678" → "09678": digits on both sides of the mask
    expect(phone.endsWith(across)).toBe(false);
    expect(ids(across)).not.toContain(m.id);
    expect(ids(phone)).toContain(m.id);
  });
});
