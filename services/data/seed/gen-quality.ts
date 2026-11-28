// Chất lượng 29/11, one-time and offline: scores every seeded call (loc29 CALL-…) and replay library call (T-…) with the REAL Enrich prompt, writes quality.json.
// The JSON is committed seed data: reset and replay never call an LLM. Doubles as the Haiku eval of the scoring rules (agreement with the library's own labels is printed).
// Run from the repo root: set -a; . ../.env; set +a; AUTO_MODEL=claude-haiku-5-5 npx tsx services/data/seed/gen-quality.ts   (ONLY_MISSING=1: score only calls with no entry yet)
import { readFileSync, writeFileSync } from "node:fs";
import { demoNow, type CallQuality, type CallRecord } from "@mca/shared";
import { createLlm } from "../../ai/src/llm.js";
import { enrichCall } from "../../ai/src/agents/enrich.js";
import { openDb } from "../src/db.js";
import { LibrarySchema } from "../src/replay.js";
import { loc29 } from "./seed.js";
import library from "./transcripts.json" with { type: "json" };

const MODEL = process.env.AUTO_MODEL ?? "claude-haiku-5-5";
const OUT = new URL("./quality.json", import.meta.url), NOW = demoNow();
const llm = createLlm(undefined, MODEL), db = openDb(":memory:", () => NOW);
type Job = { key: string; call: CallRecord; merchantId: string; expect?: { needsHuman: boolean; sentiment: string } };

const lib = LibrarySchema.parse(library);
const jobs: Job[] = lib.map(i => ({ key: i.id, merchantId: i.merchantId, expect: { needsHuman: i.needsHuman, sentiment: i.sentiment },
  call: { id: i.id, direction: i.direction, startedAt: NOW.toISOString(), trigger: i.trigger, reason: i.reason, transcript: i.lines, actions: i.tools.map(tool => ({ tool, input: undefined, result: undefined })) } }));
// loc29 calls repeat a few templates: one score per (merchant, transcript); calls with no merchant line never connected and get no score
const dup = new Map<string, string>();
for (const m of loc29().merchants) for (const c of m.calls) {
  if (!c.lines.some(l => l.role === "merchant")) continue;
  const sig = m.id + JSON.stringify(c.lines.map(l => [l.role, l.text]));
  if (dup.has(sig)) { dup.set(c.id, dup.get(sig)!); continue; }
  dup.set(sig, c.id);
  jobs.push({ key: c.id, merchantId: m.id, call: { id: c.id, direction: c.direction, startedAt: NOW.toISOString(), trigger: c.trigger, reason: c.reason, transcript: c.lines.map(({ role, text }) => ({ role, text })), actions: [] } });
}

// callHistoryExtra (CALL-X…): read back from the seeded DB, so the scored transcript is exactly the stored one
for (const c of db.raw.prepare("SELECT id, merchant_id AS m, direction AS d, \"trigger\" AS t, reason AS r FROM calls WHERE id LIKE 'CALL-X%' ORDER BY id").all() as { id: string; m: string; d: "inbound" | "outbound"; t: string; r: string }[])
  jobs.push({ key: c.id, merchantId: c.m, call: { id: c.id, direction: c.d, startedAt: NOW.toISOString(), trigger: c.t, reason: c.r, actions: [],
    transcript: db.raw.prepare("SELECT role, text FROM call_lines WHERE call_id = ? ORDER BY idx").all(c.id) as CallRecord["transcript"] } });
const kept: Record<string, CallQuality> = process.env.ONLY_MISSING ? JSON.parse(readFileSync(OUT, "utf8")) : {};
if (process.env.ONLY_MISSING) jobs.splice(0, jobs.length, ...jobs.filter(j => !kept[j.key]));
const out: Record<string, CallQuality> = { ...kept }, agree = { handed: 0, handedInProgress: 0, sentiment: 0, n: 0 };
let next = 0, failed = 0;
async function worker() {
  for (let j = jobs[next++]; j; j = jobs[next++]) {
    const m = db.repos.profile.get(j.merchantId);
    if (!m) { console.log("skip (no merchant)", j.key); continue; }
    try {
      const e = await enrichCall(llm, m, j.call);
      out[j.key] = e.quality!;
      if (j.expect) {
        agree.n++;
        if (j.expect.needsHuman) { agree.handed++; if (e.quality!.outcome === "in_progress") agree.handedInProgress++; } // a handed-off call is never "resolved" (waiting on an incident fix is in progress too)
        if (e.sentiment === j.expect.sentiment) agree.sentiment++;
      }
    } catch (err) { failed++; console.log("FAIL", j.key, String(err).slice(0, 200)); }
  }
}
await Promise.all(Array.from({ length: 8 }, worker));
for (const [id, src] of dup) if (id.startsWith("CALL-") && !src.startsWith("M-") && out[src]) out[id] = out[src]; // repeated templates share the score
const sorted = Object.fromEntries(Object.keys(out).sort().map(k => [k, out[k]!]));
writeFileSync(OUT, JSON.stringify(sorted, null, 1) + "\n");
const topics: Record<string, number> = {};
for (const q of Object.values(sorted)) topics[q.topic] = (topics[q.topic] ?? 0) + 1;
console.log(JSON.stringify({ model: MODEL, jobs: jobs.length, scored: Object.keys(sorted).length, failed,
  libraryAgreement: { handedOffIsInProgress: `${agree.handedInProgress}/${agree.handed}`, sentiment: `${agree.sentiment}/${agree.n}` }, topics }, null, 1));
db.close();
