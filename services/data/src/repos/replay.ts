import { readFileSync } from "node:fs";
import { envNum, inCallWindow, outboundExclusion, proactiveCalls30d, type CallView, type LiveCall, type MerchantProfile, type RuleConfig } from "@mca/shared";
import { endedIn, lanes, LibrarySchema, liveAt, progress, type Occurrence, type ReplayItem } from "../replay.js";
import type { Ctx } from "./ctx.js";
import type { ProfileRepo } from "./profile.js";
import { SEED_QUALITY } from "../../seed/quality.js";

const LIBRARY = LibrarySchema.parse(JSON.parse(readFileSync(new URL("../../seed/transcripts.json", import.meta.url), "utf8")));
const LOOKBACK = 3 * 3_600_000; // how long an ended replay stays viewable (Lắng nghe, call drawer)
const iso = (t: number) => new Date(t).toISOString();
/** The first `n` lines of a replay, each with the time it is said on the replay's timeline. */
const timed = (o: Occurrence, n: number) => o.item.lines.slice(0, n).map((l, k) => ({ ...l, at: iso(o.startedAt + o.at[k]!) }));

/** Outbound replays only where a planned call could reach the merchant now: no DNC / holdout / suspected fraud; unless incident, shop open, under the 30-day cap
 * (recovery is not counted) and inside the call window for the call's purpose. Inbound = the merchant calls in. */
/** A replay that says how many days the SIM has left ("SIM còn năm ngày"), or is a SIM-expiry call. */
const SIM_DAYS = /(?:còn|sau)\s+(?:\d+|một|hai|ba|bốn|năm|sáu|bảy|tám|chín|mười)\s+ngày/i;
export const talksSimDays = (i: ReplayItem) => i.trigger === "sim_expiring" || i.lines.some(l => /SIM|hạn/i.test(l.text) && SIM_DAYS.test(l.text));

export function replayAllowed(o: Occurrence, p: MerchantProfile, at: Date, rules: RuleConfig): boolean {
  const { direction, trigger } = o.item;
  // feedback 29/11: the call must not contradict Merchant 360, so a SIM-days script plays only for a merchant whose SIM really expires within the anomaly window
  if (talksSimDays(o.item) && p.device.simExpiresInDays > rules.anomaly.simExpiringDays) return false;
  if (direction === "inbound") return true;
  if (outboundExclusion(p)) return false;
  if (trigger === "incident") return true;
  return !(p.shopClosed && p.shopClosed.until > at.toISOString()) && inCallWindow(new Date(o.startedAt), rules, trigger)
    && (trigger === "recovery" || proactiveCalls30d(p, at) < rules.maxProactiveCalls30d);
}

/** F8: replayed calls on the live board, shown like real ones. Never written to a merchant's history: a replay is not a contact, so it neither shows in Merchant 360 / Nhật ký nor
 * counts toward (or bypasses) the 30-day cap; an ended one stays viewable from the schedule for LOOKBACK. */
export function replayRepo({ now }: Ctx, profile: ProfileRepo, cfg: () => RuleConfig, library: ReplayItem[] = LIBRARY) {
  let memo: { n: number; ls: ReturnType<typeof lanes> } | undefined;
  const plan = () => { const n = envNum(process.env.REPLAY_ACTIVE, 8); return (memo?.n === n ? memo : memo = { n, ls: lanes(library, n) }).ls; };

  return {
    /** Replayed calls on the line now, minus merchants already on a real call (`busy`). */
    live(busy: Set<string>): LiveCall[] {
      const t = now().getTime(), at = new Date(t), rules = cfg(), on = liveAt(plan(), t).filter(o => !busy.has(o.item.merchantId));
      if (!on.length) return [];
      const ps = new Map(profile.many(on.map(o => o.item.merchantId)).map(p => [p.id, p]));
      return on.flatMap(o => {
        const m = ps.get(o.item.merchantId); if (!m || !replayAllowed(o, m, at, rules)) return [];
        const p = progress(o.item, o.at, t - o.startedAt);
        return [{ id: o.id, merchantId: o.item.merchantId, storeName: m.storeName, group: m.segment?.group ?? null, direction: o.item.direction, trigger: o.item.trigger,
          reason: o.item.reason, startedAt: iso(o.startedAt), turns: p.turns, lastLine: o.item.lines[p.shown - 1] ?? null, state: p.state }];
      });
    },
    /** Merchants on a replayed call now: background traffic picks someone else. */
    busy: () => new Set(liveAt(plan(), now().getTime()).map(o => o.item.merchantId)),
    /** A replayed call still on the line, with the lines spoken so far, or one that hung up within LOOKBACK (whole call + stored Enrich). */
    view(id: string): CallView | undefined {
      const t = now().getTime(), o = liveAt(plan(), t).find(x => x.id === id);
      if (!o) {
        const e = endedIn(plan(), t - LOOKBACK, t).find(x => x.id === id), i = e?.item, group = i && profile.get(i.merchantId)?.segment?.group;
        if (!e || !i || !group) return undefined;
        const enrich = { issue: i.issue, actionTaken: i.actionTaken, selfResolved: i.selfServiceOutcome === "succeeded", ...(i.selfServiceOutcome ? { selfServiceOutcome: i.selfServiceOutcome } : {}),
          needsHuman: i.needsHuman, summary: i.summary, sentiment: i.sentiment, satisfaction1to5: i.satisfaction1to5, doNotCallRequested: false, ...(SEED_QUALITY[i.id] && { quality: SEED_QUALITY[i.id] }) };
        return { seq: progress(i, e.at, Infinity).turns, ended: true, closed: false, transcript: timed(e, i.lines.length), finished: { enrich, groupBefore: group, groupAfter: group }, enrich, merchantId: i.merchantId,
          direction: i.direction, trigger: i.trigger, reason: i.reason, startedAt: iso(e.startedAt), actions: i.tools.map(tool => ({ tool, input: undefined, result: undefined })),
          quality: SEED_QUALITY[i.id] ?? null };
      }
      const p = progress(o.item, o.at, t - o.startedAt);
      return { seq: p.turns, ended: false, closed: false, transcript: timed(o, p.shown), merchantId: o.item.merchantId, direction: o.item.direction,
        trigger: o.item.trigger, reason: o.item.reason, startedAt: iso(o.startedAt), actions: [] };
    }
  };
}
export type ReplayRepo = ReturnType<typeof replayRepo>;
