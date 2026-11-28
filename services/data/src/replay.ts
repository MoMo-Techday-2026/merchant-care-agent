// F8 replayed traffic: a pure function of (wall clock, transcript library, REPLAY_ACTIVE) says which library calls are on the line now and how far
// each has got. Every server instance computes the same board: no background process, no cross-instance state, no LLM.
import { createHash } from "node:crypto";
import { z } from "zod";
import type { LiveCall } from "@mca/shared";
import { HERO_IDS } from "../seed/heroes.js";

export const REPLAY_TOOLS = ["get_device_status", "get_recent_transactions", "get_open_incident", "search_kb", "verify_caller", "remote_reset_device",
  "send_self_service_link", "schedule_fo", "add_to_do_not_call", "handoff_human", "end_call"] as const;
export const ReplayItemSchema = z.object({
  id: z.string().regex(/^T-\d{3}$/), merchantId: z.string().regex(/^M-[A-Z0-9]{6}$/), direction: z.enum(["inbound", "outbound"]),
  trigger: z.string().min(1).max(60), reason: z.string().min(3).max(300),
  lines: z.array(z.object({ role: z.enum(["agent", "merchant"]), text: z.string().trim().min(1).max(400) })).min(4).max(24)
    .refine(ls => ls[0]!.role === "agent" && ls.some(l => l.role === "merchant"), "agent first, merchant speaks"),
  tools: z.array(z.enum(REPLAY_TOOLS)).max(12),
  issue: z.enum(["payment_status", "soundbox", "account_hkd", "complaint", "none"]), actionTaken: z.string().max(300),
  selfServiceOutcome: z.enum(["not_attempted", "succeeded", "failed"]), needsHuman: z.boolean(), summary: z.string().trim().min(3).max(300),
  sentiment: z.enum(["positive", "neutral", "negative"]), satisfaction1to5: z.number().int().min(1).max(5).nullable(),
});
export type ReplayItem = z.infer<typeof ReplayItemSchema>;
export const LibrarySchema = z.array(ReplayItemSchema).refine(l => new Set(l.map(i => i.id)).size === l.length, "unique ids");

// Same pacing as a listener hears it (hub listen.ts): an agent line is read out (~14 chars/s), a merchant line is "typed" 35 ms/char within 0.8–3 s.
export const speakMs = (text: string) => 800 + 70 * text.length;
export const typingMs = (text: string) => Math.min(3000, Math.max(800, 35 * text.length));
const CONNECT_MS = 1500, HANGUP_MS = 800;
const EPOCH = Date.UTC(2026, 10, 1);
const h32 = (s: string) => createHash("sha256").update(s).digest().readUInt32BE(0);

/** Ms from pick-up when each line is spoken, and when the call hangs up. The agent "thinks" 1–2.5 s after a merchant line. */
export function timeline(item: ReplayItem): { at: number[]; end: number } {
  let t = CONNECT_MS;
  const at = item.lines.map((l, i) => {
    if (l.role === "merchant") t += typingMs(l.text);
    else if (i > 0 && item.lines[i - 1]!.role === "merchant") t += 1000 + h32(`${item.id}:${i}`) % 1500;
    const shown = t;
    if (l.role === "agent") t += speakMs(l.text);
    return shown;
  });
  return { at, end: t + HANGUP_MS };
}

/** Lines spoken by `elapsed` ms, turns as the server counts them (one per agent reply), and the board state (same meaning as a real call's). */
export function progress(item: ReplayItem, at: number[], elapsed: number): { shown: number; turns: number; state: LiveCall["state"] } {
  const shown = at.filter(a => a <= elapsed).length, last = item.lines[shown - 1], next = item.lines[shown];
  const turns = item.lines.slice(0, shown).filter((l, i, a) => l.role === "agent" && (i === 0 || a[i - 1]!.role === "merchant")).length;
  const state = last?.role === "agent" && elapsed < at[shown - 1]! + speakMs(last.text) ? "agent" : next?.role === "merchant" ? "merchant" : "processing";
  return { shown, turns, state };
}

interface Slot { item: ReplayItem; at: number[]; start: number; end: number }
export interface Lane { slots: Slot[]; cycle: number; phase: number }
/** `n` lanes play back to back, each looping forever. All calls of one merchant sit in one lane, so a merchant is never on two calls at once. Heroes never. */
export function lanes(library: ReplayItem[], n: number): Lane[] {
  const byMerchant = new Map<string, ReplayItem[]>();
  for (const item of [...library].sort((a, b) => a.id.localeCompare(b.id))) if (!HERO_IDS.has(item.merchantId)) byMerchant.set(item.merchantId, [...byMerchant.get(item.merchantId) ?? [], item]);
  const groups = [...byMerchant.values()].map(items => ({ items, load: items.reduce((s, i) => s + timeline(i).end, 0) })).sort((a, b) => b.load - a.load || a.items[0]!.id.localeCompare(b.items[0]!.id));
  const bins = Array.from({ length: Math.max(0, Math.min(Math.floor(n) || 0, groups.length)) }, () => ({ groups: [] as ReplayItem[][], load: 0 }));
  if (!bins.length) return [];
  for (const g of groups) { const b = bins.reduce((min, x) => x.load < min.load ? x : min); b.groups.push(g.items); b.load += g.load; }
  return bins.map((b, lane) => {
    const order = Array.from({ length: Math.max(...b.groups.map(g => g.length)) }, (_, r) => b.groups.flatMap(g => g[r] ? [g[r]] : [])).flat(); // round robin across merchants
    let t = 0;
    const slots = order.map(item => { const { at, end } = timeline(item), slot = { item, at, start: t, end: t + end }; t = slot.end + 1500 + h32(`${item.id}:gap`) % 4500; return slot; });
    return { slots, cycle: t, phase: h32(`lane:${lane}`) % t };
  });
}

export interface Occurrence { id: string; key: string; item: ReplayItem; at: number[]; startedAt: number; endedAt: number }
/** Deterministic UUID per (library call, cycle): looks like any other call id; `key` is the idempotency key of its history row. */
const uuid = (key: string) => {
  const h = createHash("sha256").update(`replay:${key}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${(8 | (parseInt(h[16]!, 16) & 3)).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const occurrence = (lane: Lane, slot: Slot, k: number): Occurrence => {
  const base = EPOCH + k * lane.cycle - lane.phase, key = `${slot.item.id}:${k}`;
  return { id: uuid(key), key, item: slot.item, at: slot.at, startedAt: base + slot.start, endedAt: base + slot.end };
};
/** Calls on the line at `t` (ms), at most one per lane. */
export function liveAt(ls: Lane[], t: number): Occurrence[] {
  return ls.flatMap(l => {
    const x = t - EPOCH + l.phase, k = Math.floor(x / l.cycle), pos = x - k * l.cycle, slot = l.slots.find(s => s.start <= pos && pos < s.end);
    return slot ? [occurrence(l, slot, k)] : [];
  });
}
/** Calls that hung up in (from, to]. */
export function endedIn(ls: Lane[], from: number, to: number): Occurrence[] {
  return ls.flatMap(l => l.slots.flatMap(s => {
    const out: Occurrence[] = [];
    for (let k = Math.floor((from - EPOCH + l.phase - s.end) / l.cycle); ; k++) {
      const o = occurrence(l, s, k);
      if (o.endedAt > to) break;
      if (o.endedAt > from) out.push(o);
    }
    return out;
  })).sort((a, b) => a.endedAt - b.endedAt);
}
