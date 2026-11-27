import { readFileSync } from "node:fs";
import { envNum, inCallWindow, type CallView, type Group, type LiveCall, type RuleConfig } from "@mca/shared";
import { endedIn, lanes, LibrarySchema, liveAt, progress, type Occurrence, type ReplayItem } from "../replay.js";
import { row, rows, run, type Ctx } from "./ctx.js";
import type { ProfileRepo } from "./profile.js";

const LIBRARY = LibrarySchema.parse(JSON.parse(readFileSync(new URL("../../seed/transcripts.json", import.meta.url), "utf8")));
const DAY = 86_400_000, HOUR = 3_600_000;
const LOOKBACK = 3 * HOUR; // longest catch-up after idle; also how long an ended replay stays viewable
const EVERY = 6 * HOUR; // at most one history row per library call per this long
const iso = (t: number) => new Date(t).toISOString();

/** F8: replayed calls on the live board, shown like real ones. Once over, each lands in the call history once (row + lines + stored summary, no Enrich side effects). */
export function replayRepo({ db, now, tx }: Ctx, profile: ProfileRepo, cfg: () => RuleConfig, library: ReplayItem[] = LIBRARY) {
  let memo: { n: number; ls: ReturnType<typeof lanes> } | undefined;
  const plan = () => { const n = envNum(process.env.REPLAY_ACTIVE, 8); return (memo?.n === n ? memo : memo = { n, ls: lanes(library, n) }).ls; };
  /** Outbound replays keep the outbound guardrails as of now: no DNC / holdout / suspected-fraud merchant; inside the call window unless incident. */
  function allowed() {
    const barred = new Set(rows<{ id: string }>(db, "SELECT merchant_id AS id FROM merchant_flags WHERE flag IN ('do_not_call','holdout','suspected_fraud')").map(r => r.id));
    const rules = cfg();
    return (o: Occurrence) => o.item.direction === "inbound" || (!barred.has(o.item.merchantId) && (o.item.trigger === "incident" || inCallWindow(new Date(o.startedAt), rules)));
  }
  /** Writes the occurrences that pass the checks below, in order, with a fixed number of statements; returns how many were written. */
  function materialize(occ: Occurrence[]): number {
    if (!occ.length) return 0;
    const mids = [...new Set(occ.map(o => o.item.merchantId))], j = JSON.stringify(mids), maxCall = `+${cfg().maxCallMinutes} minutes`;
    const groups = new Map(profile.many(mids).map(p => [p.id, p.segment?.group ?? null]));
    const first = Math.min(...occ.map(o => o.startedAt)), last = Math.max(...occ.map(o => o.endedAt));
    const real = rows<{ mid: string; s: string; e: string }>(db, `SELECT merchant_id AS mid, started_at AS s, coalesce(ended_at, strftime('%Y-%m-%dT%H:%M:%fZ', started_at, ?)) AS e FROM calls
      WHERE merchant_id IN (SELECT value FROM json_each(?)) AND replay IS NULL AND started_at < ?`, maxCall, j, iso(last)).filter(r => r.e > iso(first));
    const recent = rows<{ key: string; s: string }>(db, "SELECT replay AS key, started_at AS s FROM calls WHERE replay IS NOT NULL AND started_at > ?", iso(first - EVERY));
    const todo = occ.filter(o => {
      const { item } = o, start = iso(o.startedAt), end = iso(o.endedAt);
      if (!groups.get(item.merchantId)) return false; // merchant gone
      // a real call with this merchant overlapped: the board showed that one instead
      if (real.some(r => r.mid === item.merchantId && r.s < end && r.e > start)) return false;
      // keep Nhật ký / Merchant 360 from filling with the same call: one row per library call per 6 h (view() serves the rest from the schedule)
      if (recent.some(r => r.key.startsWith(`${item.id}:`) && r.s > iso(o.startedAt - EVERY))) return false;
      recent.push({ key: o.key, s: start });
      return true;
    });
    if (!todo.length) return 0;
    const written = new Set(rows<{ id: string }>(db, `INSERT OR IGNORE INTO calls(id, merchant_id, direction, "trigger", reason, started_at, ended_at, seq, ended, issue, action_taken, self_resolved, self_service_outcome,
      needs_human, summary, sentiment, satisfaction, dnc_requested, group_before, group_after, finished_at, replay)
      SELECT ${Array.from({ length: 20 }, (_, k) => `json_extract(value, '$[${k}]')`).join(", ")}, json_extract(value, '$[20]'), json_extract(value, '$[21]') FROM json_each(?) ORDER BY key RETURNING id`,
      JSON.stringify(todo.map(o => { const { item } = o, end = iso(o.endedAt), group = groups.get(item.merchantId)!;
        return [o.id, item.merchantId, item.direction, item.trigger, item.reason, iso(o.startedAt), end, progress(item, o.at, Infinity).turns, 1, item.issue, item.actionTaken, item.selfServiceOutcome === "succeeded" ? 1 : 0,
          item.selfServiceOutcome, item.needsHuman ? 1 : 0, item.summary, item.sentiment, item.satisfaction1to5, 0, group, group, end, o.key]; }))).map(r => r.id));
    const done = todo.filter(o => written.has(o.id));
    const lines = done.flatMap(o => o.item.lines.map((l, i) => [o.id, i, l.role, l.text, iso(o.startedAt + o.at[i]!)]));
    if (lines.length) run(db, "INSERT INTO call_lines(call_id, idx, role, text, at) SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]'), json_extract(value, '$[4]') FROM json_each(?) ORDER BY key", JSON.stringify(lines));
    const tools = done.flatMap(o => o.item.tools.map((tool, i) => [o.id, i, tool]));
    if (tools.length) run(db, "INSERT INTO call_actions(call_id, idx, tool) SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]') FROM json_each(?) ORDER BY key", JSON.stringify(tools));
    return done.length;
  }

  return {
    /** Replayed calls on the line now, minus merchants already on a real call (`busy`). */
    live(busy: Set<string>): LiveCall[] {
      const t = now().getTime(), on = liveAt(plan(), t).filter(o => !busy.has(o.item.merchantId));
      if (!on.length) return [];
      const ok = allowed(), live = on.filter(ok), ps = new Map(profile.many(live.map(o => o.item.merchantId)).map(p => [p.id, p]));
      return live.flatMap(o => {
        const m = ps.get(o.item.merchantId); if (!m) return [];
        const p = progress(o.item, o.at, t - o.startedAt);
        return [{ id: o.id, merchantId: o.item.merchantId, storeName: m.storeName, group: m.segment?.group ?? null, direction: o.item.direction, trigger: o.item.trigger,
          reason: o.item.reason, startedAt: iso(o.startedAt), turns: p.turns, lastLine: o.item.lines[p.shown - 1] ?? null, state: p.state }];
      });
    },
    /** Merchants on a replayed call now: background traffic picks someone else. */
    busy: () => new Set(liveAt(plan(), now().getTime()).map(o => o.item.merchantId)),
    /** A replayed call still on the line, with the lines spoken so far (a finished one is read from the history after `sync`). */
    view(id: string): CallView | undefined {
      const t = now().getTime(), o = liveAt(plan(), t).find(x => x.id === id);
      if (!o) { // hung up recently but not kept in the history: whole call + stored Enrich
        const e = endedIn(plan(), t - LOOKBACK, t).find(x => x.id === id), i = e?.item, group = i && profile.get(i.merchantId)?.segment?.group;
        if (!e || !i || !group) return undefined;
        const enrich = { issue: i.issue, actionTaken: i.actionTaken, selfResolved: i.selfServiceOutcome === "succeeded", ...(i.selfServiceOutcome ? { selfServiceOutcome: i.selfServiceOutcome } : {}),
          needsHuman: i.needsHuman, summary: i.summary, sentiment: i.sentiment, satisfaction1to5: i.satisfaction1to5, doNotCallRequested: false };
        return { seq: progress(i, e.at, Infinity).turns, ended: true, closed: false, transcript: i.lines, finished: { enrich, groupBefore: group, groupAfter: group }, enrich, merchantId: i.merchantId,
          direction: i.direction, trigger: i.trigger, reason: i.reason, startedAt: iso(e.startedAt), actions: i.tools.map(tool => ({ tool, input: undefined, result: undefined })) };
      }
      const p = progress(o.item, o.at, t - o.startedAt);
      return { seq: p.turns, ended: false, closed: false, transcript: o.item.lines.slice(0, p.shown), merchantId: o.item.merchantId, direction: o.item.direction,
        trigger: o.item.trigger, reason: o.item.reason, startedAt: iso(o.startedAt), actions: [] };
    },
    /** Lazily writes replayed calls that hung up since the last sync (never before the seed, at most one day back) and drops replayed history older than a day. Idempotent. */
    sync(): number {
      const t = now().getTime(), marks = rows<{ v: string }>(db, "SELECT v FROM meta WHERE k IN ('replayUpTo', 'seedAt')").flatMap(r => (r.v ? [Date.parse(r.v)] : []));
      const from = Math.max(t - LOOKBACK, ...(marks.length ? marks : [t]));
      if (from >= t) return 0;
      return tx(() => {
        run(db, "INSERT OR REPLACE INTO meta(k, v) VALUES('replayUpTo', ?)", iso(t));
        const ended = endedIn(plan(), from, t);
        const n = ended.length ? materialize(ended.filter(allowed())) : 0;
        if (n) run(db, "DELETE FROM calls WHERE replay IS NOT NULL AND started_at < ?", iso(t - DAY));
        return n;
      });
    },
  };
}
export type ReplayRepo = ReturnType<typeof replayRepo>;
