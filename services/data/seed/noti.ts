import type { DatabaseSync } from "node:sqlite";
import { FOLLOW_UP_TRIGGERS, type CallPurpose, type TouchTrigger } from "@mca/shared";
import { IN_APP_TEXT } from "../src/repos/schedules.js";
import { RESPONSE_TAIL, RESPONSE_TRIGGER, responseHead } from "../src/repos/noti.js";
import { HERO_IDS } from "./heroes.js";

/** Noti history for Kênh tiếp cận › Thông báo (14 days): planned waves to A merchants and the new-merchant flow, each with the merchant's tap (or none) and the result the system
 * recorded. Never touches merchant rows; holdout, do-not-call and the merchants the tests drive are left out. Speaker notices have no buttons. */
type Seen = "opened" | "sent" | "played" | "self_done" | "not_done_no_call";
type Row = [merchantId: string, trigger: string, daysAgo: number, tap: "yes" | "no" | Seen, channel?: "soundbox"];
const A = ["M-000014", "M-000016", "M-000026", "M-000028", "M4B-000019", "M4B-000020", "M4B-000021", "M4B-000022", "M4B-000024", "M4B-000027"];
const ROWS: Row[] = [
  ...([[0.4, "yes"], [1.2, "no"], [1.8, "yes"], [2.5, "opened"], [3.3, "yes"], [4.1, "no"], [5.6, "yes"], [6.2, "opened"], [7.4, "no"], [8.8, "yes"], [10.5, "sent"], [12.3, "sent"]] as const)
    .map(([d, tap], i): Row => [A[i % A.length]!, "nurturing", d, tap]),
  [A[1]!, "txn_drop", 2.2, "yes"], [A[4]!, "txn_drop", 5.1, "no"], [A[7]!, "txn_drop", 9.4, "no"], [A[2]!, "txn_drop", 11.7, "opened"],
  [A[3]!, "soundbox_offline_while_selling", 0.7, "yes"], [A[5]!, "soundbox_offline_while_selling", 3.9, "yes"], [A[8]!, "soundbox_offline_while_selling", 6.8, "yes"],
  [A[6]!, "soundbox_offline_while_selling", 8.3, "no"], [A[9]!, "soundbox_offline_while_selling", 10.9, "self_done"],
  ["M-000014", "sim_expiring", 1.6, "yes"], ["M-000016", "sim_expiring", 4.4, "yes"], ["M-000026", "sim_expiring", 7.9, "no"], ["M4B-000021", "sim_expiring", 12.6, "not_done_no_call"],
  [A[0]!, "battery_low", 2.9, "yes"], [A[6]!, "battery_low", 6.5, "no"], [A[3]!, "battery_low", 9.9, "self_done"],
  ["M-000007", "welcome", 0.6, "yes"], ["M-000008", "map_reminder", 2.8, "no"], ["M-000009", "first_txn_check", 4.6, "yes"], ["M-000010", "first_txn_check", 1.5, "no"],
  [A[2]!, "recovery", 3.5, "yes"], [A[5]!, "recovery", 9.2, "no"], [A[8]!, "recovery", 11.1, "yes"], [A[0]!, "recovery", 12.8, "no"],
  [A[1]!, "recovery", 3.4, "played", "soundbox"], [A[4]!, "recovery", 9.1, "played", "soundbox"], [A[7]!, "recovery", 11.0, "played", "soundbox"],
  // steady daily volume: 3 more a day for 13 days (deterministic mix of waves and answers)
  ...Array.from({ length: 39 }, (_, j): Row => {
    const n = j + 3, trigger = ["nurturing", "soundbox_offline_while_selling", "nurturing", "sim_expiring", "txn_drop", "battery_low", "nurturing", "recovery"][n % 8]!;
    const tap = (["yes", "no", "yes", "opened", "yes", "sent", "no", "yes", "opened", "no"] as const)[(n * 7) % 10]!, check = (FOLLOW_UP_TRIGGERS as readonly string[]).includes(trigger);
    return [trigger === "sim_expiring" ? ["M-000014", "M-000016", "M-000026"][n % 3]! : A[(n * 3) % A.length]!, trigger, Math.floor(n / 3) + [0.1, 0.45, 0.8][n % 3]!,
      check && tap === "opened" ? "self_done" : check && tap === "sent" ? "not_done_no_call" : tap];
  }),
];
const VN = 7 * 3600_000, DAY = 86_400_000;
/** Minutes before `now` of a send `days` ago (whole days back; the fraction picks a working hour, 08:00–19:00 VN). A slot still ahead today moves to yesterday. */
const minutesAgo = (now: Date, days: number, i: number) => {
  const midnight = Math.floor((now.getTime() + VN) / DAY) * DAY - VN, back = Math.floor(days), slot = (8 * 60 + Math.round((days - back) * 660) + (i % 7) * 13) * 60_000;
  const at = midnight - back * DAY + slot;
  return Math.round((now.getTime() - (at > now.getTime() - 60 * 60_000 ? at - DAY : at)) / 60_000);
};
const EFFECT: Record<string, keyof typeof RESPONSE_TAIL> = { soundbox_offline_while_selling: "done_by_agent", nurturing: "checked_ok", first_txn_followup: "checked_ok", recovery: "checked_ok", sim_expiring: "self_done" };
const SPEAKER = "Loa đọc: MoMo hỏi thăm, loa của anh/chị đã báo tiền bình thường sau sự cố chưa?";
const iso = (now: Date, min: number) => new Date(now.getTime() - min * 60_000).toISOString();
const json = (rows: unknown[][]) => JSON.stringify(rows);

/** Caller wraps in the seed tx, after the merchants and the incident notices are in. One script (3 statements) whatever the row count. */
export function seedNoti(db: DatabaseSync, now: Date): void {
  const notices: unknown[][] = [], lines: unknown[][] = [], calls: unknown[][] = [];
  ROWS.forEach(([mid, trigger, days, tap, channel], i) => {
    const at = minutesAgo(now, days, i), tapAt = at - (8 + (i * 17) % 50); // minutes ago; the tap comes 8–57 minutes after the send
    const answered = tap === "yes" || tap === "no", outcome = !answered ? tap : tap === "no" ? "declined" : EFFECT[trigger] ?? "call_booked";
    notices.push([mid, iso(now, at), channel ?? "in_app", trigger, trigger === "recovery" ? 0 : 1, outcome, channel ? SPEAKER : IN_APP_TEXT[trigger] ?? null,
      !channel && (FOLLOW_UP_TRIGGERS as readonly string[]).includes(trigger) ? 1 : 0, answered ? tap : null, answered ? iso(now, tapAt) : null]);
    if (!answered) return;
    const head = responseHead(trigger, tap);
    lines.push([mid, iso(now, tapAt), outcome, `${head}: ${RESPONSE_TAIL[outcome as keyof typeof RESPONSE_TAIL]}`]);
    if (outcome === "call_booked") calls.push([mid, iso(now, tapAt - 25), head, iso(now, tapAt), JSON.stringify({ source: "reminder", trigger: trigger as TouchTrigger, reason: head } satisfies CallPurpose)]);
  });
  // today's incident notices: about half of the merchants who opened one pressed "Đã hiểu" (their outcome stays, so the incident counters stay as they were)
  const incidentTaps = `FROM touchpoints WHERE channel = 'in_app' AND "trigger" = 'incident' AND outcome = 'opened' AND id % 2 = 0 AND merchant_id NOT IN (SELECT value FROM json_each(?3))`;
  const tapAt = `min(?4, strftime('%Y-%m-%dT%H:%M:%fZ', at, '+' || (6 + id % 30) || ' minutes'))`, heroes = JSON.stringify([...HERO_IDS]);
  for (const l of lines) notices.push([l[0], l[1], "in_app", RESPONSE_TRIGGER, 0, l[2], l[3], 0, null, null]); // the journey lines (Hành trình), one per tap
  // one script = one round trip on a remote DB (seed budget, seedBudget.test.ts); the values are our own seed data, quoted as SQL literals
  const q = (v: string) => `'${v.replaceAll("'", "''")}'`, nowQ = q(now.toISOString()), heroQ = q(heroes), tapQ = tapAt.replace("?4", nowQ), taps = incidentTaps.replace("?3", heroQ);
  db.exec(`INSERT INTO touchpoints(merchant_id, at, channel, "trigger", proactive, counts_toward_cap, outcome, summary, follow_up, response, response_at)
    SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]'), json_extract(value, '$[4]'), 0, json_extract(value, '$[5]'),
      json_extract(value, '$[6]'), json_extract(value, '$[7]'), json_extract(value, '$[8]'), json_extract(value, '$[9]') FROM (SELECT key, value FROM json_each(${q(json(notices))}) ORDER BY key)
    UNION ALL SELECT merchant_id, ${tapQ}, 'in_app', '${RESPONSE_TRIGGER}', 0, 0, 'declined', ${q(`${responseHead("incident", "no")}: ${RESPONSE_TAIL.declined}`)}, 0, NULL, NULL ${taps};
  UPDATE touchpoints SET response = 'no', response_at = ${tapQ} WHERE id IN (SELECT id ${taps});
  INSERT INTO schedules(merchant_id, due_at, reason, status, created_by, created_at, updated_at, purpose) SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'),
    'done', 'Merchant (qua thông báo)', json_extract(value, '$[3]'), json_extract(value, '$[1]'), json_extract(value, '$[4]') FROM json_each(${q(json(calls))}) ORDER BY key;`);
}
