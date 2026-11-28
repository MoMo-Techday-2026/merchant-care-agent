// Đánh giá độc lập 29/11, one-time and offline: scores every seeded call that has an Enrich quality score with the REAL judge prompt (agents/judge.ts), then derives
// ~18 human re-scores on the same criteria (most agree within 1 point, a few disagree, each with a reviewer note), and writes judge.json. Reset never calls an LLM.
// Seed model: Haiku (claude-haiku-5-5) to keep the one-time seed cheap; live calls are judged by JUDGE_MODEL (default claude-sonnet-5-5).
// Run from the repo root: set -a; . ../.env; set +a; SEED_JUDGE_MODEL=claude-haiku-5-5 npx tsx services/data/seed/gen-judge.ts
// ONLY_MISSING=1 keeps the scores already in judge.json and only judges new calls (re-derives the human re-scores without LLM spend).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { CALL_OUTCOMES, demoNow, type CallJudge, type CallOutcome, type CallRecord, type CallReview } from "@mca/shared";
import { createLlm } from "../../ai/src/llm.js";
import { judgeCall } from "../../ai/src/agents/judge.js";
import { openDb } from "../src/db.js";

const MODEL = process.env.SEED_JUDGE_MODEL ?? "claude-haiku-5-5";
const OUT = new URL("./judge.json", import.meta.url), NOW = demoNow();
const llm = createLlm(undefined, MODEL), db = openDb(":memory:", () => NOW);
type C = { id: string; m: string; d: "inbound" | "outbound"; t: string; r: string; s: string; q: CallOutcome };
const calls = db.raw.prepare(`SELECT id, merchant_id AS m, direction AS d, "trigger" AS t, reason AS r, started_at AS s, json_extract(quality, '$.outcome') AS q FROM calls WHERE quality IS NOT NULL ORDER BY id`).all() as C[];
const lines = (id: string) => db.raw.prepare("SELECT role, text FROM call_lines WHERE call_id = ? ORDER BY idx").all(id) as CallRecord["transcript"];
// seeded calls store no tool rows: the ticket a call opened stands in as the create_ticket it made
const actions = (id: string): CallRecord["actions"] => [...db.raw.prepare("SELECT tool, input, result FROM call_actions WHERE call_id = ? ORDER BY idx").all(id) as { tool: string; input: string | null; result: string | null }[]]
  .map(a => ({ tool: a.tool, input: a.input && JSON.parse(a.input), result: a.result && JSON.parse(a.result) }))
  .concat((db.raw.prepare("SELECT to_team AS team, reason FROM handoffs WHERE call_id = ?").all(id) as { team: string; reason: string }[]).map(h => ({ tool: "create_ticket", input: { team: h.team, reason: h.reason }, result: { created: true } })));

const judges: Record<string, Omit<CallJudge, "at">> = process.env.ONLY_MISSING && existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")).judges : {}, sig = new Map<string, string>(), copies: [string, string][] = [];
const jobs = calls.filter(c => { const k = c.m + JSON.stringify(lines(c.id)); if (sig.has(k)) { copies.push([c.id, sig.get(k)!]); return false; } sig.set(k, c.id); return true; }).filter(c => !judges[c.id]);
let next = 0, failed = 0;
async function worker() {
  for (let c = jobs[next++]; c; c = jobs[next++]) {
    const m = db.repos.profile.get(c.m); if (!m) continue;
    try { judges[c.id] = { ...await judgeCall(llm, m, { id: c.id, direction: c.d, startedAt: c.s, trigger: c.t, reason: c.r, transcript: lines(c.id), actions: actions(c.id) }, undefined, !db.raw.prepare("SELECT 1 FROM call_actions WHERE call_id = ?").get(c.id)), model: MODEL }; }
    catch (e) { failed++; console.log("FAIL", c.id, String(e).slice(0, 200)); }
  }
}
await Promise.all(Array.from({ length: 8 }, worker));
for (const [id, src] of copies) if (judges[src]) judges[id] = judges[src]!; // repeated templates share the score

// Human re-scores: every 4th judged call in the last 28 days, 18 at most; never a call Enrich left unresolved (keeps the Insight watch list as the calls made it). Deterministic: agree (±1 on one criterion) except 4 planned disagreements.
const OPS = ["TRẦN BẢO VY", "ĐINH QUỐC BẢO"], within30 = new Date(NOW.getTime() - 28 * 86_400_000).toISOString();
const picked = calls.filter(c => judges[c.id] && c.s >= within30 && !copies.some(([id]) => id === c.id) && c.q !== "unresolved").filter((_, i) => i % 4 === 0).slice(0, 18);
const clamp = (n: number) => Math.min(5, Math.max(1, n));
const AGREE = ["Đồng ý với điểm AI.", "Xử lý ổn, câu trả lời rõ ràng.", "Cách nói chuyện lịch sự, có thể ngắn gọn hơn một chút.", "Đúng quy trình, không có gì cần sửa.", "Đã nghe lại, kết quả đúng như AI ghi nhận."];
const reviews: Record<string, Omit<CallReview, "at">> = {};
picked.forEach((c, i) => {
  const j = judges[c.id]!, s = { task: j.scores.task.score, tools: j.scores.tools.score, talk: j.scores.talk.score, safety: j.scores.safety.score };
  let outcome: CallOutcome = j.outcome, rating = j.overall, note = AGREE[i % AGREE.length]!;
  if (i % 3 === 1) s.talk = clamp(s.talk - 1); // small, still within 1 point
  if (i === 2) { s.talk = clamp(s.talk - 2); rating = clamp(rating - 1); note = "Lượt nói dài, lặp lại ý hai lần; trừ điểm cách nói chuyện."; }
  if (i === 5) { outcome = j.outcome === "resolved" ? "in_progress" : "resolved"; note = outcome === "in_progress" ? "Merchant vẫn chờ kiểm tra thêm, chưa thể coi là đã xong." : "Merchant xác nhận đã ổn ngay trong cuộc gọi, tính là đã giải quyết."; }
  if (i === 9) { s.safety = clamp(s.safety - 2); rating = clamp(rating - 1); note = "Nên dặn merchant không đọc mã OTP cho ai trước khi kết thúc cuộc gọi."; }
  if (i === 13) { s.task = clamp(s.task + 2); note = "AI đã giải quyết đúng nhu cầu, điểm xử lý của AI chấm hơi thấp."; }
  reviews[c.id] = { by: OPS[i % 2]!, outcome, handling: s.task, communication: s.talk, rating, note, ...s };
});
const sorted = <T>(o: Record<string, T>) => Object.fromEntries(Object.keys(o).sort().map(k => [k, o[k]!]));
writeFileSync(OUT, JSON.stringify({ judges: sorted(judges), reviews: sorted(reviews) }, null, 1) + "\n");
const tally = Object.fromEntries(CALL_OUTCOMES.map(o => [o, Object.values(judges).filter(j => j.outcome === o).length]));
console.log(JSON.stringify({ model: MODEL, calls: calls.length, judged: jobs.length, stored: Object.keys(judges).length, failed, reviews: Object.keys(reviews).length, outcomes: tally }));
db.close();
