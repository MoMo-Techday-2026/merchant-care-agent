# Merchant Care Agent — Phase 2: Mock DB + Portal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move merchant state from the browser into a server-side SQLite mock DB. Hold call state (history, verification, counters) on the server. Add the P0 portal pieces: FR-04 group override with reason, FR-19 do-not-call list, and the US-08 handoff queue. Fold in the CR fixes A1–A3 and B1–B4. About 1 day of build before 29/11.

**Architecture:** `server/src/db.ts` wraps the built-in `node:sqlite` (Node 24): one row per merchant holding `MerchantProfile` JSON plus `grp`/`dnc` columns, and tables for `audit`, `handoffs`, `calls` and `meta`. The DB is seeded from `generateMerchants(demoNow())` on boot when it is empty or was seeded on another day. `server/src/portal.ts` serves the management REST endpoints. `server/src/callService.ts` holds per-call state in the `calls` table and wraps the unchanged pure `runCallTurn`. It commits a turn only when the turn completes, and when the call ends it runs Enrich + `applyEnrich` on the server and writes the handoff queue. The web keeps no merchant state: it reads and writes through `/api`. `shared/` stays pure, and its function signatures are unchanged.

**Tech Stack:** unchanged (Node 24, TS ESM, Express 4, `@anthropic-ai/sdk`, zod, Vite + React 18, vitest + supertest). **No new dependencies.**

**Inputs:** spec `docs/superpowers/specs/2026-11-26-merchant-care-agent-mvp-design.md`; PRD `../Archive/PRD.md` (FR-04, FR-05, FR-19, US-08); CR reviews `.superpowers/sdd/2026-11-26-merchant-care-agent-mvp/cr-review-{A,B}.md`; ledger rulings R1–R30 (`progress.md`).

## Global Constraints

- Everything in the MVP plan's Global Constraints still holds, **except the model id is now env-driven (R30):** `CLAUDE_MODEL` defaults to `claude-opus-5-5`, which is what the demo and the final acceptance eval run on. All real-API runs while iterating (smoke, eval tries, manual curl) use `CLAUDE_MODEL=claude-haiku-5-5`. A request parameter may be dropped **only** when the model is Haiku **and** a real Haiku call rejected it. The Opus request body must stay byte-identical (unit-tested in Task 1).
- `node:sqlite` is loaded with `process.getBuiltinModule("node:sqlite")`, **never** `import … from "node:sqlite"`. vitest 2.1.9 (vite 5) strips the `node:` prefix and fails with `Failed to load url sqlite` (verified 27/11). A type-only import `import type { DatabaseSync } from "node:sqlite"` is fine.
- `DatabaseSync` is synchronous, and JS is single-threaded. A read-modify-write with no `await` in between is atomic. Any path that `await`s (Enrich) must **re-read** the merchant after the `await`.
- Rulings preserved:
  - **R14:** money and actions require `verify_caller`. Tools are unchanged; `verified`/`verifyFails` now live only on the server, so the client cannot forge them. This replaces the R15 shortcut.
  - **R18:** a busy turn commits nothing. The retry resends the same `seq` + utterance, and the server starts again from its own pre-turn history.
  - **R20b:** system blocks stay constant within a call. `now` is fixed at call start, and mid-call patches touch only device/flags, which `dynamicSystem` never reads.
  - **R26:** `/tts` is exempt from both limits.
  - **R27:** the CCCD last-4 stays visible.
- Every input from the web is validated with zod at the route. Unknown ids → 404 `{error:"not_found"}`. Reasons are 3–300 characters.
- State lives for the **instance lifetime** (Cloud Run has no durable disk; `/tmp` is memory-backed). `--max-instances 1` is required: two instances would mean two DBs and two lock sets.
- Commits follow ledger R7: amend the single branch commit, use the hook's message template, and the controller tags each task `sdd/p2-tN`. The "Commit" line in each task is the Key-changes line to add.

## Contract changes

| Surface | Old (MVP) | New (Phase 2) |
|---|---|---|
| Merchant state | `localStorage` key `mca.merchants.v2.<day>`, seeded in browser | SQLite `DB_PATH` (default `os.tmpdir()/mca.db`), seeded on boot/day change, `POST /api/reset` |
| `POST /api/call/turn` body | `{merchant, direction, trigger, llmMessages, merchantUtterance, verified, verifyFails, misunderstandCount}` | `{callId: uuid, merchantId, direction, utterance: string\|null, seq: int}`; outbound trigger chosen by server `planTouch` (409 `no_call_planned`), 409 `stale_seq` / `call_ended` / `call_busy` / `call_mismatch` |
| SSE `end` | `{type, llmMessages, verified, verifyFails, misunderstandCount, patch, ended}` | `{type:"end", seq, ended}` (on busy: `seq` unchanged) |
| SSE new | — | `enriched` `{enrich, groupBefore, groupAfter}` after `end` when `ended` |
| SSE say/tool/handoff/error | unchanged | unchanged |
| `POST /api/enrich` | client-called | **removed**; Enrich runs server-side at call end / `POST /api/calls/:id/end` |
| `POST /api/merchant-sim` | `{merchant, call}` | `{callId}` |
| `POST /api/segment/explain` | `{merchant}` | `{merchantId}` |
| `CallRecord.trigger` | free text (reason) for outbound | `TouchTrigger` code or `"inbound"`; text in new `CallRecord.reason?` |
| `MerchantProfile` | — | `groupOverride?: {group, reason, at}` |
| `CallTurnRequest` (internal) | — | `now?: Date` (prompt clock) |
| `get_recent_transactions` result | `{at, amount, status}` | `+ atVN: "HH:mm dd/MM"` |
| Daily cap | every `/api` request except `/tts` | only LLM routes (`/call/turn`, `/merchant-sim`, `/segment/explain`, `/incident/draft`, `/calls/:id/end`); per-minute unchanged |
| `demoNow()` | `web/src/api.ts` | `shared/src/demo.ts` (+ `vnTime`) |
| `MODEL` | const `claude-opus-5-5` | `process.env.CLAUDE_MODEL ?? "claude-opus-5-5"` |

New REST (all under `/api`, behind `x-access-code`). Types live in `shared/src/api.ts`.

| Method + path | Body | 200 response | Errors |
|---|---|---|---|
| `GET /merchants[?review=1]` | — | `{items: MerchantSummary[], incidentOpen: boolean}`; `review=1` keeps `confidence < CONFIG.lowConfidence && !groupOverride` | — |
| `GET /merchants/:id` | — | `MerchantDetail = {merchant, decision: TouchDecision, audit: AuditRow[]}` | 404 |
| `GET /merchants/:id/calls` | — | `{items: CallRecord[]}` newest first | 404 |
| `PATCH /merchants/:id/group` | `{group: "A"\|"B"\|"C"\|null, reason}` (`null` clears override) | `MerchantDetail` | 400, 404 |
| `PATCH /merchants/:id/dnc` | `{doNotCall: boolean, reason}` | `MerchantDetail` | 400, 404 |
| `GET /dnc` | — | `{items: DncRow[]}` (on list + ever-changed) | — |
| `GET /handoffs?status=open\|all` | — | `{items: HandoffRow[]}` newest first | — |
| `POST /handoffs/:id/take` | `{by}` | `HandoffRow` | 400, 404, 409 `already_taken` |
| `POST /incident` | `{title, approvedMessage ≤800, etaText}` | `{id, affected}` | 400 |
| `DELETE /incident` | — | `{closed}` | — |
| `POST /reset` | — | `{merchants: number}` | — |
| `GET /calls/:id` | — | `CallView = {seq, ended, transcript, finished?}` | 404 |
| `POST /calls/:id/end` | `{}` | `CallFinished` (idempotent) | 404, 409 `call_busy` |

## File map

| File | Change |
|---|---|
| `shared/src/{types,segment,applyEnrich,escalation}.ts` | override field, B1, B2, B3 (pure) |
| `shared/src/demo.ts` (new), `shared/src/api.ts` (new), `shared/src/index.ts` | `demoNow`, `vnTime`, REST DTO types |
| `server/src/llm.ts` | `CLAUDE_MODEL`, `forModel` (R30), SDK timeout (A2) |
| `server/src/db.ts` (new) | SQLite store |
| `server/src/portal.ts` (new), `server/src/guard.ts`, `server/src/index.ts` | REST portal, LLM-only daily cap, unhandledRejection log (A1) |
| `server/src/callService.ts` (new), `server/src/routes.ts`, `server/src/agents/call.ts`, `server/src/prompts.ts`, `server/src/tools.ts` | server-held calls (A3, R18), B4, A1 |
| `web/src/{api,store,App,MerchantView,CallPanel,Incident}.tsx?`, `web/src/{Manage.tsx,turn.ts}` (new) | API-backed UI + management screens (A2/A3 client) |
| `server/eval/run.ts`, `Dockerfile`, `README.md`, `.gitignore` | eval on new contracts, DB/state notes |

---

### Task 1: Pure fixes in `shared/` + model config in `llm.ts` (B1, B2, B3-rule, FR-04 rule, R30, A2-SDK)

**Files:**
- Create: `shared/src/demo.ts`, `shared/src/api.ts`, `shared/src/demo.test.ts`, `server/src/llm.test.ts`
- Modify: `shared/src/types.ts`, `shared/src/segment.ts`, `shared/src/applyEnrich.ts`, `shared/src/escalation.ts`, `shared/src/index.ts`, `web/src/api.ts` (re-export `demoNow` from shared so web still compiles), `server/src/llm.ts`
- Test: `shared/src/{segment,applyEnrich,escalation}.test.ts` (add cases), `shared/src/demo.test.ts`, `server/src/llm.test.ts`

**Interfaces:**
- Produces:
  - `demoNow(): Date`
  - `vnTime(t: string | Date): string`
  - `MerchantProfile.groupOverride?`, `CallRecord.reason?`
  - DTO types `MerchantSummary`, `MerchantDetail`, `AuditRow`, `HandoffRow`, `DncRow`, `CallFinished`, `CallView`
  - `forModel<T>(body: T, model?: string, drops?: ReadonlySet<HaikuDrop>): T`
  - `MODEL` from env
- Consumes: nothing new.

- [ ] **Step 1: Write failing tests**

`shared/src/segment.test.ts` (append):
```ts
  it("FR-04: Care lead override thắng luật, confidence 1, lý do đứng đầu", () => {
    const r = segment(makeMerchant({ selfServe: { success180: 0, fail180: 3, foVisits180: 0 }, groupOverride: { group: "B", reason: "Đã gặp trực tiếp, dùng được app", at: "2026-11-27T05:00:00Z" } }));
    expect(r).toMatchObject({ group: "B", rule: "S1", confidence: 1, insufficientData: false });
    expect(r.reasons[0]).toBe("Care lead sửa nhóm: Đã gặp trực tiếp, dùng được app");
  });
  it("không override → như cũ", () => { expect(segment(makeMerchant({ selfServe: { success180: 0, fail180: 3, foVisits180: 0 } })).group).toBe("C"); });
```
`shared/src/applyEnrich.test.ts` (append):
```ts
  it("CR-B#1: hỏi tiền 2 lần không làm A tụt xuống C", () => {
    let m = makeMerchant({ purchaseChannel: "in_app", appOpenDays30: 22, selfServe: { success180: 3, fail180: 0, foVisits180: 0 } });
    for (let i = 0; i < 2; i++) m = applyEnrich(m, { ...call, direction: "inbound", trigger: "inbound" }, e({ issue: "payment_status", selfResolved: false }));
    expect(m.selfServe).toEqual({ success180: 3, fail180: 0, foVisits180: 0 }); expect(m.segment!.group).toBe("A");
  });
  it("account_hkd vẫn đếm", () => { expect(applyEnrich(makeMerchant(), call, e({ issue: "account_hkd", selfResolved: false })).selfServe.fail180).toBe(1); });
  it("CR-B#3: cuộc gọi sự cố/hồi phục không dời lastProactiveTouchAt", () => {
    const m = makeMerchant({ lastProactiveTouchAt: "2026-11-01T00:00:00Z" });
    expect(applyEnrich(m, { ...call, trigger: "incident" }, e({})).lastProactiveTouchAt).toBe("2026-11-01T00:00:00Z");
    expect(applyEnrich(m, { ...call, trigger: "recovery" }, e({})).lastProactiveTouchAt).toBe("2026-11-01T00:00:00Z");
  });
  it("override sống qua Enrich (FR-04 + FR-05)", () => {
    const m = makeMerchant({ groupOverride: { group: "A", reason: "x", at: "t" } });
    expect(applyEnrich(m, call, e({ selfResolved: false })).segment!.group).toBe("A");
  });
```
`shared/src/escalation.test.ts` (append):
```ts
  it("CR-B#2: hỏi tiền rút về ngân hàng → không chuyển Retention", () => {
    expect(checkEscalation({ ...base, text: "tiền rút chuyển sang ngân hàng chưa em" })).toBeNull();
    expect(checkEscalation({ ...base, text: "khách chuyển sang ngân hàng rồi mà loa không báo" })).toBeNull();
  });
  it("đổi sang loa ngân hàng → Retention", () => {
    expect(checkEscalation({ ...base, text: "tôi chuyển sang dùng loa ngân hàng" })?.to).toBe("RETENTION");
    expect(checkEscalation({ ...base, text: "chắc chuyển sang loa của ngân hàng thôi" })?.to).toBe("RETENTION");
  });
```
`shared/src/demo.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { demoNow, vnTime } from "./demo.js";
describe("demo clock", () => {
  it("demoNow = 12:00 giờ VN hôm nay", () => { expect(demoNow().toISOString()).toMatch(/T05:00:00\.000Z$/); });
  it("vnTime đổi UTC → giờ VN, qua nửa đêm đổi ngày", () => {
    expect(vnTime("2026-11-27T04:50:00Z")).toBe("11:50 27/11");
    expect(vnTime("2026-11-27T18:30:00Z")).toBe("01:30 28/11");
  });
});
```
`server/src/llm.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { forModel } from "./llm.js";

const body = { model: "m", max_tokens: 4000, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default", output_config: { effort: "low" }, system: [], tools: [], messages: [] };
describe("forModel (R30)", () => {
  it("Opus: cùng object, byte-identical", () => {
    const out = forModel(body, "claude-opus-5-5", new Set(["effort", "fallback"]));
    expect(out).toBe(body); expect(JSON.stringify(out)).toBe(JSON.stringify(body));
  });
  it("Haiku: bỏ đúng tham số bị từ chối, giữ thứ tự khóa còn lại", () => {
    const out = forModel(body, "claude-haiku-5-5", new Set(["effort", "fallback"])) as Record<string, unknown>;
    expect(Object.keys(out)).toEqual(["model", "max_tokens", "system", "tools", "messages"]);
  });
  it("Haiku: output_config còn format thì giữ format", () => {
    const out = forModel({ output_config: { format: { type: "json_schema" }, effort: "medium" } }, "claude-haiku-5-5", new Set(["effort"]));
    expect(out.output_config).toEqual({ format: { type: "json_schema" } });
  });
  it("Haiku với danh sách drop rỗng: không đổi gì", () => { expect(forModel(body, "claude-haiku-5-5", new Set())).toEqual(body); });
});
```

- [ ] **Step 2: Run to see failures.** Run `npx vitest run shared server/src/llm.test.ts`. Expected: the new cases FAIL.

- [ ] **Step 3: `shared/src/demo.ts`.** Then delete `demoNow` from `web/src/api.ts` and replace it with `export { demoNow } from "@mca/shared";`.
```ts
// Demo clock: plan touches as if it is 12:00 VN today, so judges trying at night still see call suggestions (call-window guardrail keeps its unit tests).
export function demoNow(): Date { const d = new Date(); d.setUTCHours(5, 0, 0, 0); return d; }
/** "HH:mm dd/MM" in Vietnam time (UTC+7, no DST), without depending on ICU data. */
export function vnTime(t: string | Date): string {
  const v = new Date(new Date(t).getTime() + 7 * 3600_000).toISOString();
  return `${v.slice(11, 16)} ${v.slice(8, 10)}/${v.slice(5, 7)}`;
}
```

- [ ] **Step 4: `shared/src/types.ts`.** Add to `MerchantProfile`:
```ts
  groupOverride?: { group: Group; reason: string; at: string }; // FR-04: Care-lead decision, wins over rules until cleared
```
and to `CallRecord`:
```ts
  reason?: string;                       // human-readable why (trigger holds the TouchTrigger code or "inbound")
```

- [ ] **Step 5: `shared/src/api.ts`** (types only). Add `export * from "./demo.js"; export * from "./api.js";` to `index.ts`.
```ts
import type { CallRecord, EnrichResult, Group, Handoff, MerchantProfile, SegmentResult, Touch, TouchDecision } from "./types.js";

export interface MerchantSummary { id: string; storeName: string; district: string; group: Group; rule: SegmentResult["rule"]; confidence: number; overridden: boolean; doNotCall: boolean; touch: Touch | null; skipped?: string }
export interface AuditRow { id: number; merchantId: string; kind: "group_override" | "group_auto" | "dnc_on" | "dnc_off"; before: string | null; after: string | null; reason: string; at: string }
export interface MerchantDetail { merchant: MerchantProfile; decision: TouchDecision; audit: AuditRow[] }
export interface DncRow { id: string; storeName: string; doNotCall: boolean; reason: string; at: string | null }
export interface HandoffRow { id: number; merchantId: string; storeName: string; group: Group | null; callId: string; to: Handoff["to"]; reason: string; summary: string; createdAt: string; takenAt: string | null; takenBy: string | null }
export interface CallFinished { enrich: EnrichResult; groupBefore: Group; groupAfter: Group }
export interface CallView { seq: number; ended: boolean; transcript: CallRecord["transcript"]; finished?: CallFinished }
```

- [ ] **Step 6: `shared/src/segment.ts`.** Rename the current `segment` body to `function byRules(m: MerchantProfile, now: Date): SegmentResult` (no other change), then add:
```ts
export function segment(m: MerchantProfile, now: Date = new Date()): SegmentResult {
  const r = byRules(m, now), o = m.groupOverride;
  // FR-04: a Care-lead override wins until removed; the rule reasons stay visible under it
  return o ? { ...r, group: o.group, reasons: [`Care lead sửa nhóm: ${o.reason}`, ...r.reasons], confidence: 1, insufficientData: false } : r;
}
```

- [ ] **Step 7: `shared/src/applyEnrich.ts`.** Replace the counter `if` and the `lastProactiveTouchAt` line:
```ts
const COUNTED: EnrichResult["issue"][] = ["soundbox", "account_hkd"]; // CR-B#1: a payment question or complaint is not a self-serve attempt
...
  if (COUNTED.includes(e.issue)) { if (e.selfResolved) selfServe.success180 += 1; else selfServe.fail180 += 1; }
  // CR-B#3: incident/recovery calls are system-initiated, so they must not reset the nurture cadence
  const proactive = call.direction === "outbound" && call.trigger !== "incident" && call.trigger !== "recovery";
  ...
    lastProactiveTouchAt: proactive ? call.startedAt : m.lastProactiveTouchAt,
```

- [ ] **Step 8: `shared/src/escalation.ts`.** In the RETENTION regex, replace `chuyen sang (loa )?ngan hang` with `chuyen sang (dung )?loa (cua )?ngan hang`. CR-B#2: payout questions say "chuyển sang ngân hàng" without "loa".

- [ ] **Step 9: `server/src/llm.ts`** (R30 + CR-A#2 SDK timeout):
```ts
export const MODEL = process.env.CLAUDE_MODEL ?? "claude-opus-5-5"; // R30: iterate on claude-haiku-5-5, demo + final eval on Opus
type HaikuDrop = "effort" | "fallback";
// R30: list ONLY params a real Haiku call rejected (Step 11); Opus requests are never touched.
export const HAIKU_DROPS: ReadonlySet<HaikuDrop> = new Set<HaikuDrop>([]);
export function forModel<T extends Record<string, unknown>>(body: T, model = MODEL, drops = HAIKU_DROPS): T {
  if (!model.startsWith("claude-haiku") || drops.size === 0) return body;
  const b: Record<string, unknown> = { ...body };
  if (drops.has("fallback")) { delete b.betas; delete b.fallbacks; }
  if (drops.has("effort") && b.output_config) {
    const { effort: _, ...rest } = b.output_config as Record<string, unknown>;
    if (Object.keys(rest).length) b.output_config = rest; else delete b.output_config;
  }
  return b as T;
}
```
In `createLlm`, change the default client to `new Anthropic({ timeout: 60_000, maxRetries: 1 })`. The default of 10 min × 3 tries outlived Cloud Run's 300 s. Wrap each request literal: `client.beta.messages.stream(forModel({ model: MODEL, … }))`, `client.messages.parse(forModel({ … }))`, `client.messages.create(forModel({ … }))`. Keep the key order inside each literal exactly as it is today.

- [ ] **Step 10: Run tests.** `npx vitest run && npx tsc -p server --noEmit && npx tsc -p web --noEmit`. Expected: PASS.

- [ ] **Step 11: Haiku smoke (R30).** Run `set -a; . ../.env; set +a; CLAUDE_MODEL=claude-haiku-5-5 npx tsx server/src/llm.smoke.ts`.
  - On a 400 naming `effort`/`output_config.effort` or the fallback beta/`fallbacks`, add the matching key to `HAIKU_DROPS` and re-run until the smoke passes.
  - Record the final set in the task report. Do not run the smoke on Opus here.

- [ ] **Step 12: Commit:** `- Phase2 T1: shared rule fixes (B1,B2,B3), FR-04 override rule, demo clock, CLAUDE_MODEL (R30), SDK timeout`

---

### Task 2: SQLite store `server/src/db.ts`

**Files:**
- Create: `server/src/db.ts`, `server/src/db.test.ts`
- Modify: `.gitignore` (add `*.db`)

**Interfaces:**
- Consumes: `generateMerchants` (`seed/generate.ts`), `demoNow`, `AuditRow`, `HandoffRow`, `Handoff`, `MerchantProfile`.
- Produces: `openDb(path?: string, now?: () => Date): Db`. A `Db` has:
  - `reset(): number`
  - `listMerchants()`, `getMerchant(id)`, `putMerchant(m)`, `updateMerchant(id, f)`, `dncIds(): string[]`
  - `addAudit(a)`, `listAudit(merchantId?)`
  - `addHandoff(h)`, `listHandoffs(openOnly)`, `takeHandoff(id, by): HandoffRow | "taken" | undefined`
  - `getCall<T>(id)`, `putCall(id, merchantId, state)`
  - `close()`

- [ ] **Step 1: Failing test.** `server/src/db.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { join } from "node:path";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { openDb } from "./db.js";

const NOW = new Date("2026-11-27T05:00:00Z");
describe("db", () => {
  it("seed 40 merchant khi rỗng, đủ nhóm, cột grp/dnc khớp JSON", () => {
    const db = openDb(":memory:", () => NOW);
    const ms = db.listMerchants();
    expect(ms).toHaveLength(40); expect(ms[0]!.id).toBe("M-000001");
    expect(db.dncIds().sort()).toEqual(ms.filter(m => m.flags.doNotCall).map(m => m.id).sort());
  });
  it("updateMerchant ghi lại; get id lạ → undefined", () => {
    const db = openDb(":memory:", () => NOW);
    db.updateMerchant("M-000001", m => ({ ...m, flags: { ...m.flags, doNotCall: true } }));
    expect(db.getMerchant("M-000001")!.flags.doNotCall).toBe(true); expect(db.dncIds()).toContain("M-000001");
    expect(db.getMerchant("constructor")).toBeUndefined();
  });
  it("file DB: mở lại cùng ngày giữ state; khác ngày → seed lại", () => {
    const p = join(mkdtempSync(join(tmpdir(), "mca-")), "t.db");
    const a = openDb(p, () => NOW); a.updateMerchant("M-000002", m => ({ ...m, storeName: "X" })); a.close();
    const b = openDb(p, () => NOW); expect(b.getMerchant("M-000002")!.storeName).toBe("X"); b.close();
    const c = openDb(p, () => new Date("2026-11-28T05:00:00Z")); expect(c.getMerchant("M-000002")!.storeName).toBe("Tạp Hóa Minh Anh"); c.close();
  });
  it("audit mới nhất trước; lọc theo merchant", () => {
    const db = openDb(":memory:", () => NOW);
    db.addAudit({ merchantId: "M-000001", kind: "dnc_on", before: "false", after: "true", reason: "r1" });
    db.addAudit({ merchantId: "M-000002", kind: "group_override", before: "A", after: "B", reason: "r2" });
    expect(db.listAudit().map(a => a.reason)).toEqual(["r2", "r1"]);
    expect(db.listAudit("M-000001")).toHaveLength(1);
  });
  it("handoff: mở → nhận → nhận lần 2 báo taken; status open lọc ca đã nhận", () => {
    const db = openDb(":memory:", () => NOW);
    const h = db.addHandoff({ merchantId: "M-000001", callId: "c1", to: "CS", reason: "xin gặp người", summary: "s" });
    expect(db.listHandoffs(true)).toMatchObject([{ id: h.id, storeName: "Cơm Tấm Cô Ba", group: "B", takenAt: null }]);
    expect(db.takeHandoff(h.id, "Lan")).toMatchObject({ takenBy: "Lan" });
    expect(db.takeHandoff(h.id, "Minh")).toBe("taken"); expect(db.takeHandoff(999, "x")).toBeUndefined();
    expect(db.listHandoffs(true)).toHaveLength(0); expect(db.listHandoffs(false)).toHaveLength(1);
  });
  it("call state round-trip; reset xoá mọi bảng", () => {
    const db = openDb(":memory:", () => NOW);
    db.putCall("c1", "M-000001", { seq: 1 }); expect(db.getCall<{ seq: number }>("c1")).toEqual({ seq: 1 });
    expect(db.reset()).toBe(40); expect(db.getCall("c1")).toBeUndefined();
  });
});
```
Check `M-000001` = "Cơm Tấm Cô Ba", group B (S5) in seed. Hero 1 is B in the MVP tests.

- [ ] **Step 2: Run, expect FAIL.** `npx vitest run server/src/db.test.ts`

- [ ] **Step 3: `server/src/db.ts`**
```ts
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { demoNow, type AuditRow, type Handoff, type HandoffRow, type MerchantProfile } from "@mca/shared";
import { generateMerchants } from "../../seed/generate.js";

// vitest 2 (vite 5) strips the node: prefix of a static import → "Failed to load url sqlite"; getBuiltinModule bypasses the bundler.
const { DatabaseSync: Sqlite } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");

const SCHEMA = `
CREATE TABLE IF NOT EXISTS merchants(id TEXT PRIMARY KEY, grp TEXT, dnc INTEGER NOT NULL, json TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS merchants_dnc ON merchants(dnc);
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, merchant_id TEXT NOT NULL, kind TEXT NOT NULL, before TEXT, after TEXT, reason TEXT NOT NULL, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS handoffs(id INTEGER PRIMARY KEY, merchant_id TEXT NOT NULL, call_id TEXT NOT NULL, to_team TEXT NOT NULL, reason TEXT NOT NULL, summary TEXT NOT NULL, created_at TEXT NOT NULL, taken_at TEXT, taken_by TEXT);
CREATE TABLE IF NOT EXISTS calls(id TEXT PRIMARY KEY, merchant_id TEXT NOT NULL, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT NOT NULL);`;

const AUDIT_COLS = "id, merchant_id AS merchantId, kind, before, after, reason, at";
const HANDOFF_SQL = `SELECT h.id, h.merchant_id AS merchantId, json_extract(m.json, '$.storeName') AS storeName, m.grp AS "group", h.call_id AS callId,
  h.to_team AS "to", h.reason, h.summary, h.created_at AS createdAt, h.taken_at AS takenAt, h.taken_by AS takenBy
  FROM handoffs h JOIN merchants m ON m.id = h.merchant_id`;

// shortcut: one file per instance (Cloud Run /tmp is memory-backed); state lives as long as the instance, move to Cloud SQL/Firestore for anything durable.
export function openDb(path = process.env.DB_PATH ?? join(tmpdir(), "mca.db"), now: () => Date = demoNow) {
  const db: DatabaseSync = new Sqlite(path);
  db.exec(SCHEMA);
  const q = (sql: string) => db.prepare(sql);
  const parse = <T>(row: unknown): T | undefined => (row ? JSON.parse((row as { json: string }).json) : undefined);
  const day = () => now().toISOString().slice(0, 10);
  const plain = <T>(r: unknown) => ({ ...(r as object) }) as T; // node:sqlite rows have a null prototype

  const putMerchant = (m: MerchantProfile): MerchantProfile => {
    q(`INSERT INTO merchants(id, grp, dnc, json) VALUES(?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET grp = excluded.grp, dnc = excluded.dnc, json = excluded.json`)
      .run(m.id, m.segment?.group ?? null, m.flags.doNotCall ? 1 : 0, JSON.stringify(m));
    return m;
  };
  const getMerchant = (id: string) => parse<MerchantProfile>(q("SELECT json FROM merchants WHERE id = ?").get(id));
  const handoff = (id: number) => { const r = q(`${HANDOFF_SQL} WHERE h.id = ?`).get(id); return r ? plain<HandoffRow>(r) : undefined; };

  function reset(): number {
    const ms = generateMerchants(now());
    db.exec("BEGIN");
    try {
      db.exec("DELETE FROM merchants; DELETE FROM audit; DELETE FROM handoffs; DELETE FROM calls;");
      ms.forEach(putMerchant);
      q("INSERT OR REPLACE INTO meta(k, v) VALUES('seedDay', ?)").run(day());
      db.exec("COMMIT");
    } catch (e) { db.exec("ROLLBACK"); throw e; }
    return ms.length;
  }
  // empty DB, or one seeded on another day (seed timestamps are relative to that day's demo clock)
  if ((q("SELECT v FROM meta WHERE k = 'seedDay'").get() as { v: string } | undefined)?.v !== day()) reset();

  return {
    reset, getMerchant, putMerchant,
    listMerchants: () => q("SELECT json FROM merchants ORDER BY id").all().map(r => parse<MerchantProfile>(r)!),
    /** Synchronous read-modify-write: cannot interleave with another request (single JS thread, no await). */
    updateMerchant(id: string, f: (m: MerchantProfile) => MerchantProfile) { const m = getMerchant(id); return m && putMerchant(f(m)); },
    dncIds: () => q("SELECT id FROM merchants WHERE dnc = 1").all().map(r => (r as { id: string }).id),
    addAudit(a: Omit<AuditRow, "id" | "at">) {
      q("INSERT INTO audit(merchant_id, kind, before, after, reason, at) VALUES(?, ?, ?, ?, ?, ?)").run(a.merchantId, a.kind, a.before, a.after, a.reason, new Date().toISOString());
    },
    listAudit: (merchantId?: string): AuditRow[] => (merchantId
      ? q(`SELECT ${AUDIT_COLS} FROM audit WHERE merchant_id = ? ORDER BY id DESC`).all(merchantId)
      : q(`SELECT ${AUDIT_COLS} FROM audit ORDER BY id DESC`).all()).map(r => plain<AuditRow>(r)),
    addHandoff(h: { merchantId: string; callId: string } & Required<Pick<Handoff, "to" | "reason" | "summary">>): HandoffRow {
      const r = q("INSERT INTO handoffs(merchant_id, call_id, to_team, reason, summary, created_at) VALUES(?, ?, ?, ?, ?, ?)").run(h.merchantId, h.callId, h.to, h.reason, h.summary, new Date().toISOString());
      return handoff(Number(r.lastInsertRowid))!;
    },
    listHandoffs: (openOnly: boolean): HandoffRow[] => q(`${HANDOFF_SQL} ${openOnly ? "WHERE h.taken_at IS NULL" : ""} ORDER BY h.id DESC`).all().map(r => plain<HandoffRow>(r)),
    takeHandoff(id: number, by: string): HandoffRow | "taken" | undefined {
      const r = q("UPDATE handoffs SET taken_at = ?, taken_by = ? WHERE id = ? AND taken_at IS NULL").run(new Date().toISOString(), by, id);
      if (r.changes === 0) return handoff(id) ? "taken" : undefined;
      return handoff(id);
    },
    getCall: <T>(id: string) => parse<T>(q("SELECT json FROM calls WHERE id = ?").get(id)),
    putCall(id: string, merchantId: string, state: unknown) {
      q("INSERT INTO calls(id, merchant_id, json) VALUES(?, ?, ?) ON CONFLICT(id) DO UPDATE SET json = excluded.json").run(id, merchantId, JSON.stringify(state));
    },
    close: () => db.close(),
  };
}
export type Db = ReturnType<typeof openDb>;
```
If `tsc` complains that `server/tsconfig.json` does not include `../seed`, add `"../seed/generate.ts"` to its `include`.

- [ ] **Step 4: Run.** `npx vitest run server/src/db.test.ts && npx tsc -p server --noEmit`. Expected: PASS.

- [ ] **Step 5: Commit:** `- Phase2 T2: node:sqlite store (merchants/audit/handoffs/calls), seeded per demo day`

---

### Task 3: Portal REST + guard + boot wiring (FR-04, FR-19, US-08 queue, incidents, reset; A1 process guard)

**Files:**
- Create: `server/src/portal.ts`, `server/src/portal.test.ts`
- Modify: `server/src/guard.ts`, `server/src/app.test.ts`, `server/src/routes.ts` (`deps.db`, call `registerPortal`), `server/src/index.ts`

**Interfaces:**
- Consumes: `Db`, `planTouch`, `segment`, `demoNow`, `CONFIG`, DTO types.
- Produces: `registerPortal(r: Router, db: Db)`. It provides the REST endpoints in the contract table above, except the `/calls/*` ones. `registerRoutes(r, deps: { …, db?: Db })`.

- [ ] **Step 1: Failing tests.** `server/src/portal.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import request from "supertest";
import { createApp } from "./app.js";
import { registerPortal } from "./portal.js";
import { openDb } from "./db.js";

const mk = () => { const db = openDb(":memory:"); return { db, app: createApp({ accessCode: "c", dailyCap: 1000, perMinute: 1000, routes: r => registerPortal(r, db) }) }; };
const H = { "x-access-code": "c" };

describe("portal", () => {
  it("list: 40 item có nhóm + touch; review=1 chỉ còn confidence < 0.7", async () => {
    const { app } = mk();
    const all = (await request(app).get("/api/merchants").set(H).expect(200)).body;
    expect(all.items).toHaveLength(40); expect(all.incidentOpen).toBe(false);
    expect(all.items[0]).toMatchObject({ id: "M-000001", touch: { trigger: "soundbox_offline_while_selling", channel: "ai_call" } });
    const rv = (await request(app).get("/api/merchants?review=1").set(H)).body.items;
    expect(rv.length).toBeGreaterThan(0); expect(rv.every((x: { confidence: number }) => x.confidence < 0.7)).toBe(true);
  });
  it("get 404 với id lạ (kể cả tên prototype)", async () => {
    const { app } = mk();
    await request(app).get("/api/merchants/constructor").set(H).expect(404, { error: "not_found" });
  });
  it("FR-04: sửa nhóm cần lý do; lưu override + audit; rời hàng chờ; null bỏ override", async () => {
    const { app } = mk();
    await request(app).patch("/api/merchants/M-000001/group").set(H).send({ group: "C" }).expect(400);
    const d = (await request(app).patch("/api/merchants/M-000001/group").set(H).send({ group: "C", reason: "Chị Ba nhờ cháu làm hộ" }).expect(200)).body;
    expect(d.merchant.segment).toMatchObject({ group: "C", confidence: 1 }); expect(d.merchant.groupOverride.reason).toBe("Chị Ba nhờ cháu làm hộ");
    expect(d.audit[0]).toMatchObject({ kind: "group_override", before: "B", after: "C", reason: "Chị Ba nhờ cháu làm hộ" });
    const rv = (await request(app).get("/api/merchants?review=1").set(H)).body.items;
    expect(rv.some((x: { id: string }) => x.id === "M-000001")).toBe(false);
    const cleared = (await request(app).patch("/api/merchants/M-000001/group").set(H).send({ group: null, reason: "Hoàn tác" })).body;
    expect(cleared.merchant.groupOverride).toBeUndefined(); expect(cleared.merchant.segment.group).toBe("B");
  });
  it("FR-19: gỡ / khôi phục kèm lý do; /dnc liệt kê cả đã gỡ; planTouch đổi theo", async () => {
    const { app, db } = mk();
    const id = db.dncIds()[0]!;
    const off = (await request(app).patch(`/api/merchants/${id}/dnc`).set(H).send({ doNotCall: false, reason: "Merchant gọi lại xin nhận tin" }).expect(200)).body;
    expect(off.merchant.flags.doNotCall).toBe(false); expect(off.decision.skipped).not.toBe("do_not_call");
    const list = (await request(app).get("/api/dnc").set(H)).body.items;
    expect(list.find((x: { id: string }) => x.id === id)).toMatchObject({ doNotCall: false, reason: "Merchant gọi lại xin nhận tin" });
    expect(list.filter((x: { doNotCall: boolean }) => x.doNotCall).length).toBe(db.dncIds().length);
    await request(app).patch(`/api/merchants/${id}/dnc`).set(H).send({ doNotCall: true, reason: "x" }).expect(400); // reason < 3 chars
  });
  it("US-08: hàng chờ chuyển người list + nhận ca; nhận lần 2 → 409", async () => {
    const { app, db } = mk();
    const h = db.addHandoff({ merchantId: "M-000002", callId: "c", to: "CS_PAYMENT", reason: "Số tiền vượt ngưỡng", summary: "Chị hỏi khoản 6 triệu" });
    expect((await request(app).get("/api/handoffs").set(H)).body.items).toHaveLength(1);
    await request(app).post(`/api/handoffs/${h.id}/take`).set(H).send({ by: "Lan CS" }).expect(200);
    await request(app).post(`/api/handoffs/${h.id}/take`).set(H).send({ by: "Minh" }).expect(409, { error: "already_taken" });
    expect((await request(app).get("/api/handoffs?status=open").set(H)).body.items).toHaveLength(0);
    expect((await request(app).get("/api/handoffs?status=all").set(H)).body.items[0]).toMatchObject({ takenBy: "Lan CS", storeName: "Tạp Hóa Minh Anh" });
  });
  it("sự cố: mở cho mọi merchant → touch incident; đóng → lastIncidentClosedAt", async () => {
    const { app, db } = mk();
    expect((await request(app).post("/api/incident").set(H).send({ title: "Chậm thông báo", approvedMessage: "Dạ MoMo xin báo…", etaText: "14:00" }).expect(200)).body.affected).toBe(40);
    expect((await request(app).get("/api/merchants").set(H)).body.incidentOpen).toBe(true);
    expect((await request(app).get("/api/merchants/M-000002").set(H)).body.decision.touch.trigger).toBe("incident");
    expect((await request(app).delete("/api/incident").set(H).expect(200)).body.closed).toBe(40);
    expect(db.getMerchant("M-000002")!.lastIncidentClosedAt).toBeDefined();
  });
  it("reset seed lại", async () => {
    const { app, db } = mk();
    db.updateMerchant("M-000001", m => ({ ...m, storeName: "X" }));
    await request(app).post("/api/reset").set(H).expect(200, { merchants: 40 });
    expect(db.getMerchant("M-000001")!.storeName).toBe("Cơm Tấm Cô Ba");
  });
});
```
In `server/src/app.test.ts`, change the routes stub to also register `r.post("/merchant-sim", …)`. Replace the daily-cap test with:
```ts
  it("daily cap chỉ tính route LLM; /tts và route portal không tính (R9, R26)", async () => {
    const app = mk({ dailyCap: 1, perMinute: 100 });
    for (let i = 0; i < 3; i++) await request(app).post("/api/tts").set("x-access-code", "demo123").expect(200);
    for (let i = 0; i < 3; i++) await request(app).post("/api/ping").set("x-access-code", "demo123").expect(200);
    await request(app).post("/api/merchant-sim").set("x-access-code", "demo123").expect(200);
    await request(app).post("/api/merchant-sim").set("x-access-code", "demo123").expect(429, { error: "daily_cap" });
  });
```

- [ ] **Step 2: Run, expect FAIL.**

- [ ] **Step 3: `server/src/guard.ts`.** Replace `const llm = req.path !== "/tts";` and its uses:
```ts
const LLM = /^\/(call\/turn|merchant-sim|segment\/explain|incident\/draft|calls\/[^/]+\/end)$/;
...
    const limited = req.path !== "/tts";                       // per-minute: everything but /tts (R26)
    const llm = req.method === "POST" && LLM.test(req.path);   // daily cap = Claude spend only; portal reads/writes are free
    ...
    if (limited && ++cur.n > o.perMinute) return res.status(429).json({ error: "rate_limit" });
    ...
    if (llm && ++day.n > o.dailyCap) return res.status(429).json({ error: "daily_cap" });
```

- [ ] **Step 4: `server/src/portal.ts`**
```ts
import type { Response, Router } from "express";
import { z } from "zod";
import { CONFIG, demoNow, planTouch, segment, type DncRow, type MerchantDetail, type MerchantProfile, type MerchantSummary } from "@mca/shared";
import type { Db } from "./db.js";

const Reason = z.string().trim().min(3).max(300);
const GroupBody = z.object({ group: z.enum(["A", "B", "C"]).nullable(), reason: Reason });
const DncBody = z.object({ doNotCall: z.boolean(), reason: Reason });
const IncidentBody = z.object({ title: z.string().trim().min(1).max(200), approvedMessage: z.string().trim().min(1).max(800), etaText: z.string().trim().min(1).max(100) });
const TakeBody = z.object({ by: z.string().trim().min(1).max(60) });

export function registerPortal(r: Router, db: Db) {
  const bad = (res: Response) => res.status(400).json({ error: "bad_request" });
  const notFound = (res: Response) => res.status(404).json({ error: "not_found" });
  const detail = (m: MerchantProfile): MerchantDetail => ({ merchant: m, decision: planTouch(m, demoNow()), audit: db.listAudit(m.id) });
  const summary = (m: MerchantProfile): MerchantSummary => {
    const s = m.segment ?? segment(m, demoNow()), d = planTouch(m, demoNow());
    return { id: m.id, storeName: m.storeName, district: m.district, group: s.group, rule: s.rule, confidence: s.confidence, overridden: !!m.groupOverride, doNotCall: m.flags.doNotCall, touch: d.touch, skipped: d.skipped };
  };

  r.get("/merchants", (req, res) => {
    const all = db.listMerchants();
    const review = req.query.review === "1";
    const items = all.map(summary).filter(x => !review || (x.confidence < CONFIG.lowConfidence && !x.overridden));
    res.json({ items, incidentOpen: all.some(m => m.openIncident) });
  });
  r.get("/merchants/:id", (req, res) => { const m = db.getMerchant(req.params.id); return m ? res.json(detail(m)) : notFound(res); });
  r.get("/merchants/:id/calls", (req, res) => { const m = db.getMerchant(req.params.id); return m ? res.json({ items: [...m.callLog].reverse() }) : notFound(res); });

  r.patch("/merchants/:id/group", (req, res) => { // FR-04: override needs a reason; the reason is kept as a learning label
    const b = GroupBody.safeParse(req.body); if (!b.success) return bad(res);
    const m = db.getMerchant(req.params.id); if (!m) return notFound(res);
    const { groupOverride: _, ...rest } = m;
    const base: MerchantProfile = b.data.group ? { ...rest, groupOverride: { group: b.data.group, reason: b.data.reason, at: new Date().toISOString() } } : rest;
    const next = db.putMerchant({ ...base, segment: segment(base, demoNow()) });
    db.addAudit({ merchantId: m.id, kind: "group_override", before: m.segment?.group ?? null, after: b.data.group ?? `auto ${next.segment!.group}`, reason: b.data.reason });
    res.json(detail(next));
  });
  r.patch("/merchants/:id/dnc", (req, res) => { // FR-19: Ops remove / restore with a reason
    const b = DncBody.safeParse(req.body); if (!b.success) return bad(res);
    const m = db.getMerchant(req.params.id); if (!m) return notFound(res);
    const next = db.putMerchant({ ...m, flags: { ...m.flags, doNotCall: b.data.doNotCall } });
    db.addAudit({ merchantId: m.id, kind: b.data.doNotCall ? "dnc_on" : "dnc_off", before: String(m.flags.doNotCall), after: String(b.data.doNotCall), reason: b.data.reason });
    res.json(detail(next));
  });
  r.get("/dnc", (_q, res) => {
    const audit = db.listAudit().filter(a => a.kind === "dnc_on" || a.kind === "dnc_off"); // newest first
    const ids = new Set([...db.dncIds(), ...audit.map(a => a.merchantId)]);
    const items: DncRow[] = [...ids].flatMap(id => {
      const m = db.getMerchant(id); if (!m) return [];
      const last = audit.find(a => a.merchantId === id);
      return [{ id, storeName: m.storeName, doNotCall: m.flags.doNotCall, reason: last?.reason ?? "Dữ liệu seed: merchant đã yêu cầu trước đây", at: last?.at ?? null }];
    });
    res.json({ items });
  });

  r.get("/handoffs", (req, res) => res.json({ items: db.listHandoffs(req.query.status !== "all") }));
  r.post("/handoffs/:id/take", (req, res) => {
    const b = TakeBody.safeParse(req.body); if (!b.success) return bad(res);
    const h = db.takeHandoff(Number(req.params.id), b.data.by);
    if (h === undefined) return notFound(res);
    if (h === "taken") return res.status(409).json({ error: "already_taken" });
    res.json(h);
  });

  r.post("/incident", (req, res) => { // PIC approved the draft: broadcast to every merchant (planTouch then proposes "incident")
    const b = IncidentBody.safeParse(req.body); if (!b.success) return bad(res);
    const id = `INC-${Date.now()}`; const all = db.listMerchants();
    all.forEach(m => db.putMerchant({ ...m, openIncident: { id, ...b.data } }));
    res.json({ id, affected: all.length });
  });
  r.delete("/incident", (_q, res) => {
    let closed = 0;
    for (const m of db.listMerchants()) if (m.openIncident) {
      const { openIncident: _, ...rest } = m; db.putMerchant({ ...rest, lastIncidentClosedAt: new Date().toISOString() }); closed++;
    }
    res.json({ closed });
  });
  r.post("/reset", (_q, res) => res.json({ merchants: db.reset() }));
}
```

- [ ] **Step 5: Wire it.**
  - In `routes.ts`, add `db?: Db` to `deps`, then `const db = deps.db ?? openDb();` and `registerPortal(r, db);` at the top of `registerRoutes`.
  - In existing `routes.test.ts` `mk`, pass `db: openDb(":memory:")`.
  - `index.ts`: add `process.on("unhandledRejection", e => console.error("unhandledRejection", e)); // CR-A#1: a stray async throw must not exit the only instance`.

- [ ] **Step 6: Run.** `npx vitest run && npx tsc -p server --noEmit`. Expected: PASS.

- [ ] **Step 7: Commit:** `- Phase2 T3: portal REST (FR-04 override, FR-19 DNC, US-08 handoff queue, incident, reset); daily cap counts LLM routes only`

---

### Task 4: Server-held calls (`callService.ts`) + route rewrite (A1, A2-server, A3, R18, B3-trigger, B4)

**Files:**
- Create: `server/src/callService.ts`
- Modify:
  - `server/src/routes.ts`: `/call/turn`, `/calls/:id`, `/calls/:id/end`, `/merchant-sim`, `/segment/explain`; remove `/enrich`.
  - `server/src/agents/call.ts`: `now`; drop the R15 comment.
  - `server/src/prompts.ts`: current VN time.
  - `server/src/tools.ts`: `atVN`.
- Test: `server/src/routes.test.ts` (rewrite call/sim/explain cases), `server/src/tools.test.ts`, `server/src/agents/call.test.ts` (add)

**Interfaces:**
- Consumes: `Db`, `runCallTurn`, `enrichCall`, `merchantReply`, `planTouch`, `applyEnrich`, `demoNow`, `vnTime`.
- Produces:
  - `CallState`, `WireEvent`, `CallError(status, code)`, `withLock(callId, f)`
  - `openTurn(db, {callId, merchantId, direction, seq}): CallState` (sync; throws `CallError`)
  - `runTurn(deps, callId, state, utterance, emit)`
  - `finishCall(deps, callId): Promise<CallFinished>`
  - `CallTurnRequest.now?: Date`
  - `dynamicSystem(m, direction, trigger, now?)`

- [ ] **Step 1: Failing tests.**

`server/src/tools.test.ts`:
```ts
  it("CR-B#4: giao dịch trả kèm atVN giờ Việt Nam", () => {
    const s = sess(); s.verified = true;
    expect(JSON.parse(runTool(s, "get_recent_transactions", { limit: 1 }, kb).content).transactions[0].atVN).toBe("12:05 27/11");
  });
```
`server/src/agents/call.test.ts`:
```ts
  it("CR-B#4: system động có giờ VN hiện tại (now cố định theo cuộc gọi)", async () => {
    const seen: { system: unknown[]; effort: string; messages: unknown[] }[] = [];
    const end = { text: "Dạ.", result: { stopReason: "end_turn", content: [{ type: "text", text: "Dạ." }], toolUses: [] } };
    await runCallTurn(fakeLlm([end], seen), [], { ...req("alo"), now: new Date("2026-11-27T05:00:00Z") }, () => {});
    expect((seen[0]!.system[1] as { text: string }).text).toContain("Bây giờ: 12:00 27/11 (giờ Việt Nam)");
  });
```
`server/src/routes.test.ts`: keep the `llm` fake, `/incident/draft`, `/tts` and KB tests. Replace the call/sim/enrich tests with:
```ts
import { openDb, type Db } from "./db.js";
const mk = (l: Llm, db: Db = openDb(":memory:")) => ({ db, app: createApp({ accessCode: "c", dailyCap: 1000, perMinute: 1000, routes: r => registerRoutes(r, { llm: l, kb: [], tts: async () => null, db }) }) });
const H = { "x-access-code": "c" };
const uuid = () => crypto.randomUUID();
const turn = (app: unknown, b: object) => request(app as never).post("/api/call/turn").set(H).send({ merchantId: "M-000001", direction: "outbound", utterance: null, seq: 0, ...b });
const ev = (text: string, name: string) => text.split("\n\n").filter(b => b.startsWith(`event: ${name}`)).map(b => JSON.parse(b.split("data: ")[1]!));
const endTurn: Llm = { ...llm, async streamTurn(_p, t) { const u = { id: "e", name: "end_call", input: { outcome: "ok" } }; t(""); return { stopReason: "tool_use", content: [{ type: "tool_use", ...u }], toolUses: [u] }; } };

describe("call (server-held)", () => {
  it("lượt đầu outbound: SSE say + end{seq:1}; state lưu ở server", async () => {
    const { app } = mk(llm); const callId = uuid();
    const r = await turn(app, { callId });
    expect(r.headers["content-type"]).toMatch(/text\/event-stream/);
    expect(ev(r.text, "end")[0]).toEqual({ type: "end", seq: 1, ended: false });
    const v = (await request(app).get(`/api/calls/${callId}`).set(H).expect(200)).body;
    expect(v).toMatchObject({ seq: 1, ended: false, transcript: [{ role: "agent", text: "Dạ em chào chị." }] });
  });
  it("seq lệch → 409 stale_seq; body sai → 400; merchant lạ → 404", async () => {
    const { app } = mk(llm); const callId = uuid();
    await turn(app, { callId });
    await turn(app, { callId, seq: 0, utterance: "alo" }).expect(409, { error: "stale_seq" });
    await turn(app, { callId: "x" }).expect(400);
    await turn(app, { callId: uuid(), merchantId: "constructor", direction: "inbound" }).expect(404);
  });
  it("CR-B#3: outbound khi planTouch không đề xuất gọi (DNC) → 409 no_call_planned", async () => {
    const { app, db } = mk(llm);
    db.updateMerchant("M-000001", m => ({ ...m, flags: { ...m.flags, doNotCall: true } }));
    await turn(app, { callId: uuid() }).expect(409, { error: "no_call_planned" });
  });
  it("CR-A#3 + R18: busy sau 1 vòng tool không ghi gì; retry cùng seq + câu → câu merchant đúng 1 lần", async () => {
    const db = openDb(":memory:"); const callId = uuid(); let n = 0; const seen: TurnMsg[][] = [];
    const busy: Llm = { ...llm, async streamTurn(p) {
      seen.push(p.messages.map(m => m));
      if (++n === 1) return { stopReason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "get_open_incident", input: {} }], toolUses: [{ id: "t1", name: "get_open_incident", input: {} }] };
      throw new Anthropic.RateLimitError(429, {}, "x", new Headers());
    } };
    const r1 = await turn(mk(busy, db).app, { callId, direction: "inbound", utterance: "alo" });
    expect(r1.text).toContain('"code":"busy"'); expect(ev(r1.text, "end")[0]).toMatchObject({ seq: 0 });
    expect(db.getCall(callId)).toBeUndefined(); // nothing committed
    const ok: Llm = { ...llm, async streamTurn(p, t) { seen.push(p.messages.map(m => m)); return llm.streamTurn(p, t); } };
    await turn(mk(ok, db).app, { callId, direction: "inbound", utterance: "alo" });
    expect(seen.at(-1)!.filter(m => m.content === "alo")).toHaveLength(1);
    const c = db.getCall<{ transcript: { text: string }[]; actions: unknown[] }>(callId)!;
    expect(c.transcript.filter(t => t.text === "alo")).toHaveLength(1); expect(c.actions).toHaveLength(0);
  });
  it("kết thúc: enriched event, callLog có trigger code + reason, audit nhóm nếu đổi", async () => {
    const { app, db } = mk(endTurn); const callId = uuid();
    const r = await turn(app, { callId });
    expect(ev(r.text, "end")[0]).toMatchObject({ ended: true });
    expect(ev(r.text, "enriched")[0]).toMatchObject({ enrich: { sentiment: "positive" }, groupBefore: "B" });
    const last = db.getMerchant("M-000001")!.callLog.at(-1)!;
    expect(last).toMatchObject({ id: callId, trigger: "soundbox_offline_while_selling", reason: expect.stringMatching(/Loa offline/) });
    await turn(app, { callId, seq: 1, utterance: "alo" }).expect(409, { error: "call_ended" });
    expect((await request(app).post(`/api/calls/${callId}/end`).set(H).send({}).expect(200)).body.groupBefore).toBe("B"); // idempotent
  });
  it("US-08: escalation → handoff vào hàng chờ với tóm tắt Enrich", async () => {
    const { app } = mk(llm); const callId = uuid();
    await turn(app, { callId, merchantId: "M-000002", direction: "inbound", utterance: "cho tôi gặp nhân viên" });
    expect((await request(app).get("/api/handoffs").set(H)).body.items[0]).toMatchObject({ callId, to: "CS", summary: "ổn", group: "A" });
  });
  it("add_to_do_not_call trong cuộc gọi → cờ DNC + audit ngay, có lý do của agent", async () => {
    const dncLlm: Llm = { ...llm, async streamTurn(_p, t) { const u = { id: "d", name: "add_to_do_not_call", input: { reason: "khách bận" } }; t(""); return { stopReason: "tool_use", content: [{ type: "tool_use", ...u }], toolUses: [u] }; } };
    let n = 0; const l: Llm = { ...llm, streamTurn: (p, t) => (n++ === 0 ? dncLlm.streamTurn(p, t) : llm.streamTurn(p, t)) };
    const { app, db } = mk(l);
    await turn(app, { callId: uuid() });
    expect(db.getMerchant("M-000001")!.flags.doNotCall).toBe(true);
    expect(db.listAudit("M-000001")[0]).toMatchObject({ kind: "dnc_on", reason: "Agent: khách bận" });
  });
  it("2 request cùng callId song song → 409 call_busy", async () => {
    let release!: () => void; const gate = new Promise<void>(r => { release = r; });
    const slow: Llm = { ...llm, async streamTurn(p, t) { await gate; return llm.streamTurn(p, t); } };
    const { app } = mk(slow); const callId = uuid();
    const first = turn(app, { callId }).then(r => r);
    await new Promise(r => setTimeout(r, 50));
    await turn(app, { callId }).expect(409, { error: "call_busy" });
    release(); await first;
  });
  it("GET /calls/:id lạ → 404; /calls/:id/end lạ → 404", async () => {
    const { app } = mk(llm);
    await request(app).get(`/api/calls/${uuid()}`).set(H).expect(404);
    await request(app).post(`/api/calls/${uuid()}/end`).set(H).send({}).expect(404);
  });
});

describe("one-shot routes", () => {
  it("merchant-sim theo callId", async () => {
    const { app } = mk(llm); const callId = uuid(); await turn(app, { callId });
    expect((await request(app).post("/api/merchant-sim").set(H).send({ callId }).expect(200)).body.utterance).toBe("Dạ ổn em");
  });
  it("CR-A#1: merchant id 'constructor' không làm sập persona lookup", async () => {
    const db = openDb(":memory:"); db.putMerchant({ ...makeMerchant({ id: "constructor" }), segment: undefined });
    const { app } = mk(llm, db); const callId = uuid();
    await turn(app, { callId, merchantId: "constructor", direction: "inbound", utterance: "alo" });
    await request(app).post("/api/merchant-sim").set(H).send({ callId }).expect(200);
  });
  it("merchant-sim RateLimitError → 503 busy retryable; empty → 502 retryable", async () => {
    const db = openDb(":memory:"); const callId = uuid(); await turn(mk(llm, db).app, { callId });
    const rl = await request(mk({ ...llm, text: async () => { throw new Anthropic.RateLimitError(429, {}, "x", new Headers()); } }, db).app).post("/api/merchant-sim").set(H).send({ callId }).expect(503);
    expect(rl.body).toEqual({ error: "busy", retryable: true });
    await request(mk({ ...llm, text: async () => "" }, db).app).post("/api/merchant-sim").set(H).send({ callId }).expect(502, { error: "empty_utterance", retryable: true });
  });
  it("segment/explain theo merchantId; id lạ → 404", async () => {
    const { app } = mk(llm);
    await request(app).post("/api/segment/explain").set(H).send({ merchantId: "M-000001" }).expect(200);
    await request(app).post("/api/segment/explain").set(H).send({ merchantId: "nope" }).expect(404);
  });
});
```
Notes:
- `makeMerchant` has no segment. `putMerchant` stores `grp` null; `segment()` is computed lazily by `planTouch`/`dynamicSystem` reads `m.segment?.group` (undefined is fine for the test).
- Delete the old "kb.json missing" / "kb inject" tests only if `registerRoutes({ post(){} } as never, …)` now fails on `r.get`. If it does, change the stub to `{ post() {}, get() {}, patch() {}, delete() {} }`.

- [ ] **Step 2: Run, expect FAIL.**

- [ ] **Step 3: B4 pieces.**
  - `tools.ts`: `import { vnTime } from "@mca/shared";`, then in `get_recent_transactions` append `.map(t => ({ ...t, atVN: vnTime(t.at) }))` after `.slice(…)`.
  - `prompts.ts`: change the signature to `dynamicSystem(m, direction, trigger, now: Date = new Date())`. Add this line right after `# Cuộc gọi hiện tại\n${opening}`:
    ```
    Bây giờ: ${vnTime(now)} (giờ Việt Nam). Đọc giờ giao dịch theo trường atVN, không tự đổi múi giờ.
    ```
  - `agents/call.ts`: add `now?: Date` to `CallTurnRequest`, pass `req.now` to `dynamicSystem`, and delete the R15 `// shortcut: verification state is client-held…` line. That state is now server-held, in `callService.ts`.

- [ ] **Step 4: `server/src/callService.ts`**
```ts
import { applyEnrich, demoNow, planTouch, type CallFinished, type CallRecord, type EnrichResult, type Handoff, type MerchantProfile, type ToolAction } from "@mca/shared";
import type { Db } from "./db.js";
import type { Llm, TurnMsg } from "./llm.js";
import type { KbEntry } from "./kb/search.js";
import { runCallTurn, type CallEvent } from "./agents/call.js";
import { enrichCall } from "./agents/enrich.js";

/** Everything the agent needs between turns. Server-held: replaces the client-held R15 shortcut, so verified/verifyFails can't be forged. */
export interface CallState {
  merchantId: string; direction: "outbound" | "inbound"; trigger: string; reason: string; startedAt: string; now: string;
  seq: number; llmMessages: TurnMsg[]; verified: boolean; verifyFails: number; misunderstandCount: number; ended: boolean;
  transcript: CallRecord["transcript"]; actions: ToolAction[]; handoff?: Handoff; finished?: CallFinished;
}
export type WireEvent = Exclude<CallEvent, { type: "end" }> | { type: "end"; seq: number; ended: boolean } | ({ type: "enriched" } & CallFinished);
export interface CallDeps { db: Db; llm: Llm; kb: KbEntry[] }
export class CallError extends Error { constructor(readonly status: number, readonly code: string) { super(code); } }

const locks = new Set<string>();
// shortcut: in-process lock, correct only with --max-instances 1 (same as the DB); one request per call at a time
export async function withLock<T>(callId: string, f: () => Promise<T>): Promise<T> {
  if (locks.has(callId)) throw new CallError(409, "call_busy");
  locks.add(callId);
  try { return await f(); } finally { locks.delete(callId); }
}

/** Sync checks before the route opens the SSE stream. A new call exists only in memory until its first turn commits. */
export function openTurn(db: Db, b: { callId: string; merchantId: string; direction: "outbound" | "inbound"; seq: number }): CallState {
  const c = db.getCall<CallState>(b.callId);
  if (c) {
    if (c.merchantId !== b.merchantId) throw new CallError(409, "call_mismatch");
    if (c.ended) throw new CallError(409, "call_ended");
    if (c.seq !== b.seq) throw new CallError(409, "stale_seq");
    return c;
  }
  if (b.seq !== 0) throw new CallError(404, "not_found");
  const m = db.getMerchant(b.merchantId); if (!m) throw new CallError(404, "not_found");
  let trigger = "inbound", reason = "Merchant gọi tổng đài";
  if (b.direction === "outbound") { // CR-B#3: the server picks the trigger code from planTouch; guardrails (DNC, cap, window) apply server-side
    const t = planTouch(m, demoNow()).touch;
    if (!t || t.channel !== "ai_call") throw new CallError(409, "no_call_planned");
    ({ trigger, reason } = t);
  }
  return { merchantId: m.id, direction: b.direction, trigger, reason, startedAt: new Date().toISOString(), now: demoNow().toISOString(),
    seq: 0, llmMessages: [], verified: false, verifyFails: 0, misunderstandCount: 0, ended: false, transcript: [], actions: [] };
}

export async function runTurn(d: CallDeps, callId: string, c: CallState, utterance: string | null, emit: (e: WireEvent) => void): Promise<void> {
  const m = d.db.getMerchant(c.merchantId); if (!m) throw new CallError(404, "not_found");
  const t: { said: string[]; acts: ToolAction[]; handoff?: Handoff; busy: boolean; end?: Extract<CallEvent, { type: "end" }> } = { said: [], acts: [], busy: false };
  await runCallTurn(d.llm, d.kb, { merchant: m, direction: c.direction, trigger: c.reason, now: new Date(c.now), llmMessages: c.llmMessages,
    merchantUtterance: utterance, verified: c.verified, verifyFails: c.verifyFails, misunderstandCount: c.misunderstandCount }, e => {
    if (e.type === "end") { t.end = e; return; } // replaced by the slim wire end below
    if (e.type === "say") t.said.push(e.text);
    if (e.type === "tool") t.acts.push({ tool: e.name, input: e.input, result: e.result });
    if (e.type === "handoff") t.handoff ??= e.handoff;
    if (e.type === "error" && e.code === "busy") t.busy = true;
    emit(e);
  });
  // R18 + CR-A#3: a busy turn commits nothing. The retry (same seq, same utterance) restarts from the stored pre-turn history: no duplicate utterance, transcript line or action.
  if (t.busy || !t.end) return emit({ type: "end", seq: c.seq, ended: false });
  const end = t.end;
  const next: CallState = {
    ...c, seq: c.seq + 1, llmMessages: end.llmMessages, verified: end.verified, verifyFails: end.verifyFails, misunderstandCount: end.misunderstandCount, ended: end.ended,
    transcript: [...c.transcript, ...(utterance ? [{ role: "merchant" as const, text: utterance }] : []), ...t.said.map(text => ({ role: "agent" as const, text }))],
    actions: [...c.actions, ...t.acts], handoff: c.handoff ?? t.handoff,
  };
  if (Object.keys(end.patch).length) {
    // device reset / do-not-call take effect now, even if the call never finishes; dynamicSystem reads neither field, so the system prompt stays constant (R20b)
    d.db.updateMerchant(m.id, x => ({ ...x, ...end.patch }));
    if (end.patch.flags?.doNotCall && !m.flags.doNotCall) {
      const why = (t.acts.find(a => a.tool === "add_to_do_not_call")?.input as { reason?: string } | undefined)?.reason;
      d.db.addAudit({ merchantId: m.id, kind: "dnc_on", before: "false", after: "true", reason: `Agent: ${why ?? "merchant yêu cầu trong cuộc gọi"}` });
    }
  }
  d.db.putCall(callId, m.id, next);
  emit({ type: "end", seq: next.seq, ended: next.ended });
  if (next.ended) emit({ type: "enriched", ...(await finishCall(d, callId)) });
}

const enrichFailed = (m: MerchantProfile): EnrichResult => ({ issue: "none", actionTaken: "", selfResolved: false, needsHuman: false, summary: "Enrich lỗi, chưa ghi nhận kết quả", sentiment: m.sentimentHistory, satisfaction1to5: null, doNotCallRequested: false });

/** Enrich + applyEnrich + audit + handoff queue. Idempotent: a second call returns the stored result. */
export async function finishCall(d: CallDeps, callId: string): Promise<CallFinished> {
  const c = d.db.getCall<CallState>(callId); if (!c) throw new CallError(404, "not_found");
  if (c.finished) return c.finished;
  const call: CallRecord = { id: callId, direction: c.direction, startedAt: c.startedAt, trigger: c.trigger, reason: c.reason, transcript: c.transcript, actions: c.actions, handedOff: c.handoff };
  const before = d.db.getMerchant(c.merchantId)!;
  const e = await enrichCall(d.llm, before, call).catch(err => { console.error("enrich_failed", err); return enrichFailed(before); }); // keep the call record even if Enrich fails
  const m = d.db.getMerchant(c.merchantId)!; // re-read: a Care-lead edit may have landed during the await
  const after = d.db.putMerchant(applyEnrich(m, call, e));
  const finished: CallFinished = { enrich: e, groupBefore: m.segment?.group ?? after.segment!.group, groupAfter: after.segment!.group };
  if (finished.groupBefore !== finished.groupAfter) // FR-05: group change history
    d.db.addAudit({ merchantId: m.id, kind: "group_auto", before: finished.groupBefore, after: finished.groupAfter, reason: `Sau cuộc gọi: ${e.summary}` });
  if (after.flags.doNotCall && !m.flags.doNotCall) d.db.addAudit({ merchantId: m.id, kind: "dnc_on", before: "false", after: "true", reason: "Enrich: merchant yêu cầu không gọi" });
  // US-08 / CR-B#8: the queue gets the Enrich summary, not the raw utterance
  if (c.handoff) d.db.addHandoff({ merchantId: m.id, callId, to: c.handoff.to, reason: c.handoff.reason, summary: e.summary || c.handoff.summary || "" });
  d.db.putCall(callId, m.id, { ...c, ended: true, finished });
  return finished;
}
```

- [ ] **Step 5: `server/src/routes.ts`.**
  - Remove `Merchant`, `Call`, `TurnBody`, the `/enrich` route and the `enrichCall`/`MerchantProfile` imports.
  - Keep `readJson`, KB loading, `fail`, `/incident/draft` and `/tts` as they are.
  - Add the following:
```ts
import { openDb, type Db } from "./db.js";
import { registerPortal } from "./portal.js";
import { CallError, finishCall, openTurn, runTurn, withLock, type CallState } from "./callService.js";

const TurnBody = z.object({ callId: z.string().uuid(), merchantId: z.string().min(1).max(40), direction: z.enum(["outbound", "inbound"]), utterance: z.string().trim().min(1).max(1000).nullable(), seq: z.number().int().min(0).max(200) });
const CallRef = z.object({ callId: z.string().uuid() });
const MerchantRef = z.object({ merchantId: z.string().min(1).max(40) });
const DEFAULT_PERSONA: Persona = { style: "Chủ cửa hàng bình thường, trả lời ngắn.", facts: [], goal: "Được hỗ trợ nhanh." };
const SSE = { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" };

// inside registerRoutes, after kb/personas/tts:
  const db = deps.db ?? openDb();
  const cd = { db, llm, kb };
  registerPortal(r, db);
  // fail(): first line → if (e instanceof CallError) return res.status(e.status).json({ error: e.code });

  r.post("/call/turn", async (req, res) => {
    const p = TurnBody.safeParse(req.body); if (!p.success) return bad(res);
    const b = p.data;
    try {
      await withLock(b.callId, async () => {
        const c = openTurn(db, b); // throws CallError before any SSE byte → plain JSON 4xx
        res.writeHead(200, SSE);
        const send = (e: { type: string }) => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
        try { await runTurn(cd, b.callId, c, b.utterance, send); }
        catch (e) { console.error(e); send({ type: "error", code: "api" }); } // no `end` → client resyncs from GET /calls/:id (CR-A#2)
        res.end();
      });
    } catch (e) { fail(res, e); }
  });
  r.get("/calls/:id", (req, res) => {
    const c = db.getCall<CallState>(req.params.id); if (!c) return res.status(404).json({ error: "not_found" });
    res.json({ seq: c.seq, ended: c.ended, transcript: c.transcript, finished: c.finished });
  });
  r.post("/calls/:id/end", async (req, res) => { // auto-play turn cap / presenter stops: Enrich now (idempotent)
    try { res.json(await withLock(req.params.id, () => finishCall(cd, req.params.id))); } catch (e) { fail(res, e); }
  });
  r.post("/merchant-sim", async (req, res) => {
    const p = CallRef.safeParse(req.body); if (!p.success) return bad(res);
    try { // everything inside try: Express 4 doesn't catch async throws (CR-A#1)
      const c = db.getCall<CallState>(p.data.callId), m = c && db.getMerchant(c.merchantId);
      if (!c || !m) throw new CallError(404, "not_found");
      const base = Object.hasOwn(personas, m.id) ? personas[m.id]! : DEFAULT_PERSONA; // CR-A#1: "constructor"/"__proto__" must not reach Object.prototype
      const persona = { ...base, facts: [...base.facts, `Số CCCD 4 cuối của bạn: ${m.idLast4}`] };
      res.json({ utterance: await merchantReply(llm, persona, { id: p.data.callId, direction: c.direction, startedAt: c.startedAt, trigger: c.trigger, transcript: c.transcript, actions: c.actions }) });
    } catch (e) { fail(res, e); }
  });
  r.post("/segment/explain", async (req, res) => {
    const p = MerchantRef.safeParse(req.body); if (!p.success) return bad(res);
    try {
      const m = db.getMerchant(p.data.merchantId); if (!m) throw new CallError(404, "not_found");
      res.json({ text: await explainSegment(llm, m) });
    } catch (e) { fail(res, e); }
  });
```

- [ ] **Step 6: Run.** `npx vitest run && npx tsc -p server --noEmit`. Expected: PASS.

- [ ] **Step 7: Real-API spot check (Haiku, R30).** Run `set -a; . ../.env; set +a; CLAUDE_MODEL=claude-haiku-5-5 ACCESS_CODE=demo TTS_DISABLED=1 DB_PATH=/tmp/mca-p2.db npx tsx server/src/index.ts`. Then:
```bash
ID=$(node -e 'console.log(crypto.randomUUID())')
curl -N -s localhost:8080/api/call/turn -H 'content-type: application/json' -H 'x-access-code: demo' \
  -d "{\"callId\":\"$ID\",\"merchantId\":\"M-000002\",\"direction\":\"inbound\",\"utterance\":\"tiền 200 nghìn lúc nãy về chưa em\",\"seq\":0}"
curl -s localhost:8080/api/calls/$ID -H 'x-access-code: demo'
```
Expected: `say` lines asking for the CCCD last-4, then `end {"seq":1}`; GET shows the transcript.

- [ ] **Step 8: Commit:** `- Phase2 T4: server-held call state (callService), seq + lock, busy commits nothing (A3/R18), server-side Enrich + handoff queue, VN time (B4), persona hasOwn (A1)`

---

### Task 5: Web on the API + management screens (A2/A3 client)

**Files:**
- Create: `web/src/turn.ts`, `web/src/turn.test.ts`, `web/src/Manage.tsx`
- Modify: `web/src/api.ts`, `web/src/store.ts`, `web/src/App.tsx`, `web/src/MerchantView.tsx`, `web/src/CallPanel.tsx`, `web/src/Incident.tsx`, `web/tsconfig.json` (drop `"../seed/generate.ts"` from `include`)

**Interfaces:**
- Consumes: every REST/SSE contract above, `@mca/shared` DTO types.
- Produces:
  - `settle(events): TurnOutcome`
  - `send<T>(method, path, body?)`, `getJson<T>(path)`
  - `useMerchants()`
  - `GroupOverride`, `DncToggle`, `ReviewQueue`, `DncList`, `HandoffQueue`

- [ ] **Step 1: Failing test.** `web/src/turn.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import { settle } from "./turn.js";
describe("settle", () => {
  it("busy thắng cả khi có end (không commit)", () => { expect(settle([["say", {}], ["error", { code: "busy" }], ["end", { seq: 0, ended: false }]])).toEqual({ kind: "busy" }); });
  it("CR-A#2: stream đóng không có end → lost", () => { expect(settle([["say", {}], ["error", { code: "api" }]])).toEqual({ kind: "lost" }); });
  it("end → ok mang seq/ended", () => { expect(settle([["end", { seq: 3, ended: true }]])).toEqual({ kind: "ok", seq: 3, ended: true }); });
});
```

- [ ] **Step 2: `web/src/turn.ts`**
```ts
export type TurnOutcome = { kind: "ok"; seq: number; ended: boolean } | { kind: "busy" } | { kind: "lost" };
/** Decide a turn from its SSE events: busy → nothing committed, retry; no `end` → connection lost, resync from the server. */
export function settle(events: [string, Record<string, unknown>][]): TurnOutcome {
  if (events.some(([e, d]) => e === "error" && d.code === "busy")) return { kind: "busy" };
  const end = events.find(([e]) => e === "end")?.[1];
  return end ? { kind: "ok", seq: end.seq as number, ended: end.ended as boolean } : { kind: "lost" };
}
```

- [ ] **Step 3: `web/src/api.ts`.** Keep `getCode`, `setCode`, `postJson`, the `demoNow` re-export (now unused; delete it if nothing imports it) and the 401/429 messages. Replace `post` with:
```ts
type Method = "GET" | "POST" | "PATCH" | "DELETE";
const MSG: Record<string, string> = { busy: "Hệ thống đang bận, thử lại sau ít phút", no_call_planned: "Merchant này không còn đề xuất gọi", call_busy: "Cuộc gọi đang xử lý", already_taken: "Ca đã có người nhận", not_found: "Không tìm thấy", bad_request: "Thiếu thông tin (lý do ≥ 3 ký tự)" };
async function call(method: Method, path: string, body?: unknown): Promise<Response> {
  const res = await fetch(`/api${path}`, { method, headers: { "content-type": "application/json", "x-access-code": getCode() }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (res.status === 401) throw new Error("Sai mã truy cập");
  if (res.status === 429) throw new Error("Hệ thống đang bận, thử lại sau ít phút");
  return res;
}
export const post = (path: string, body: unknown) => call("POST", path, body);
export async function send<T>(method: Method, path: string, body?: unknown): Promise<T> {
  const res = await call(method, path, body);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(MSG[(data as { error?: string }).error ?? ""] ?? `Lỗi ${res.status}`);
  return data as T;
}
export const getJson = <T>(path: string) => send<T>("GET", path);
```

- [ ] **Step 4: `web/src/store.ts`** (replaces localStorage):
```ts
import { useCallback, useEffect, useState } from "react";
import type { MerchantSummary } from "@mca/shared";
import { getJson } from "./api.js";

type List = { items: MerchantSummary[]; incidentOpen: boolean };
export function useMerchants() {
  const [list, setList] = useState<List>({ items: [], incidentOpen: false });
  const [error, setError] = useState("");
  const reload = useCallback(() => getJson<List>("/merchants").then(l => { setList(l); setError(""); }, (e: Error) => setError(e.message)), []);
  useEffect(() => { void reload(); }, [reload]);
  return { ...list, error, reload };
}
```

- [ ] **Step 5: `web/src/Manage.tsx`**
```tsx
import { useEffect, useState } from "react";
import type { DncRow, Group, HandoffRow, MerchantDetail, MerchantSummary } from "@mca/shared";
import { getJson, send } from "./api.js";

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" }) : "—");
const ok = (r: string) => r.trim().length >= 3;
const Link = ({ onClick, children }: { onClick: () => void; children: React.ReactNode }) => <button className="link" onClick={onClick}>{children}</button>;

// FR-04: change group with a mandatory reason (stored in audit as a learning label). Confirming the current group also clears it from the review queue.
export function GroupOverride({ id, current, overridden, onSaved }: { id: string; current?: Group; overridden: boolean; onSaved: (d: MerchantDetail) => void }) {
  const [group, setGroup] = useState<Group>(current ?? "B"); const [reason, setReason] = useState(""); const [msg, setMsg] = useState("");
  async function save(g: Group | null) {
    try { onSaved(await send<MerchantDetail>("PATCH", `/merchants/${id}/group`, { group: g, reason })); setReason(""); setMsg("Đã lưu"); } catch (e) { setMsg((e as Error).message); }
  }
  return (
    <div className="actions">
      <select value={group} onChange={e => setGroup(e.target.value as Group)} aria-label="Nhóm">{(["A", "B", "C"] as const).map(g => <option key={g}>{g}</option>)}</select>
      <input value={reason} onChange={e => setReason(e.target.value)} placeholder="Lý do (bắt buộc)" aria-label="Lý do đổi nhóm" />
      <button disabled={!ok(reason)} onClick={() => save(group)}>Chốt nhóm</button>
      {overridden && <button disabled={!ok(reason)} onClick={() => save(null)}>Bỏ sửa tay</button>}
      {msg && <span>{msg}</span>}
    </div>
  );
}

// FR-19: Ops remove / restore with a reason
export function DncToggle({ id, on, onSaved }: { id: string; on: boolean; onSaved: (d: MerchantDetail) => void }) {
  const [reason, setReason] = useState(""); const [msg, setMsg] = useState("");
  async function save() { try { onSaved(await send<MerchantDetail>("PATCH", `/merchants/${id}/dnc`, { doNotCall: !on, reason })); setReason(""); setMsg(""); } catch (e) { setMsg((e as Error).message); } }
  return (
    <div className="actions">
      <input value={reason} onChange={e => setReason(e.target.value)} placeholder="Lý do" aria-label="Lý do đổi danh sách không gọi" />
      <button disabled={!ok(reason)} onClick={save}>{on ? "Gỡ khỏi danh sách không gọi" : "Đưa vào danh sách không gọi"}</button>
      {msg && <span>{msg}</span>}
    </div>
  );
}

function useList<T>(path: string) {
  const [items, setItems] = useState<T[]>([]); const [msg, setMsg] = useState("");
  const load = () => getJson<{ items: T[] }>(path).then(r => { setItems(r.items); setMsg(""); }, (e: Error) => setMsg(e.message));
  useEffect(() => { void load(); }, [path]);
  return { items, msg, load };
}

export function ReviewQueue({ onOpen, onChanged }: { onOpen: (id: string) => void; onChanged: () => void }) {
  const { items, msg, load } = useList<MerchantSummary>("/merchants?review=1");
  return (
    <article><h2>Hàng chờ duyệt nhóm ({items.length})</h2><p>Độ tin cậy dưới 0,7: Care lead chốt hoặc sửa nhóm, kèm lý do.</p>{msg}
      <table><thead><tr><th>Merchant</th><th>Nhóm</th><th>Luật</th><th>Tin cậy</th><th>Duyệt</th></tr></thead>
        <tbody>{items.map(x => <tr key={x.id}><td><Link onClick={() => onOpen(x.id)}>{x.storeName}</Link></td><td>{x.group}</td><td>{x.rule}</td><td>{x.confidence}</td>
          <td><GroupOverride id={x.id} current={x.group} overridden={false} onSaved={() => { void load(); onChanged(); }} /></td></tr>)}</tbody></table>
    </article>
  );
}

export function DncList({ onOpen, onChanged }: { onOpen: (id: string) => void; onChanged: () => void }) {
  const { items, msg, load } = useList<DncRow>("/dnc");
  return (
    <article><h2>Danh sách không gọi</h2>{msg}
      <table><thead><tr><th>Merchant</th><th>Trạng thái</th><th>Lý do gần nhất</th><th>Lúc</th><th></th></tr></thead>
        <tbody>{items.map(x => <tr key={x.id}><td><Link onClick={() => onOpen(x.id)}>{x.storeName}</Link></td><td>{x.doNotCall ? "Không gọi" : "Đã gỡ"}</td><td>{x.reason}</td><td>{when(x.at)}</td>
          <td><DncToggle id={x.id} on={x.doNotCall} onSaved={() => { void load(); onChanged(); }} /></td></tr>)}</tbody></table>
    </article>
  );
}

export function HandoffQueue({ onOpen }: { onOpen: (id: string) => void }) {
  const [all, setAll] = useState(false); const [by, setBy] = useState("CS demo"); const [err, setErr] = useState("");
  const { items, msg, load } = useList<HandoffRow>(`/handoffs?status=${all ? "all" : "open"}`);
  async function take(id: number) { try { await send("POST", `/handoffs/${id}/take`, { by }); setErr(""); void load(); } catch (e) { setErr((e as Error).message); } }
  return (
    <article><h2>Ca chuyển người</h2>
      <div className="actions"><label>Người nhận <input value={by} onChange={e => setBy(e.target.value)} /></label>
        <label><input type="checkbox" checked={all} onChange={e => setAll(e.target.checked)} /> Hiện cả ca đã nhận</label></div>{msg}{err}
      <table><thead><tr><th>Lúc</th><th>Merchant</th><th>Chuyển tới</th><th>Lý do</th><th>Tóm tắt</th><th></th></tr></thead>
        <tbody>{items.map(h => <tr key={h.id}><td>{when(h.createdAt)}</td><td><Link onClick={() => onOpen(h.merchantId)}>{h.storeName}</Link> · nhóm {h.group}</td><td>{h.to}</td><td>{h.reason}</td><td>{h.summary}</td>
          <td>{h.takenAt ? `${h.takenBy} · ${when(h.takenAt)}` : <button disabled={!by.trim()} onClick={() => take(h.id)}>Nhận ca</button>}</td></tr>)}</tbody></table>
    </article>
  );
}
```
Add to `web/src/styles.css`: `button.link{background:none;border:0;padding:0;color:inherit;text-decoration:underline;cursor:pointer} table{border-collapse:collapse;width:100%} td,th{border-bottom:1px solid #ddd;padding:4px 6px;text-align:left;vertical-align:top} .tabs button.on{font-weight:700}`.

- [ ] **Step 6: `web/src/App.tsx`**
```tsx
import { useState } from "react";
import { useMerchants } from "./store.js";
import { MerchantView } from "./MerchantView.js";
import { Incident } from "./Incident.js";
import { ReviewQueue, DncList, HandoffQueue } from "./Manage.js";
import { getCode, setCode, send } from "./api.js";

type Tab = "merchant" | "review" | "dnc" | "handoffs";
const TABS: [Tab, string][] = [["merchant", "Merchant"], ["review", "Duyệt nhóm"], ["dnc", "Không gọi"], ["handoffs", "Chuyển người"]];

export function App() {
  const { items, incidentOpen, error, reload } = useMerchants();
  const [tab, setTab] = useState<Tab>("merchant");
  const [sel, setSel] = useState<string>();
  const [code, setC] = useState(getCode());
  const [rev, setRev] = useState(0); // bump → open views refetch
  const [msg, setMsg] = useState("");
  const id = sel ?? items[0]?.id;
  const changed = () => { void reload(); setRev(r => r + 1); };
  const open = (mid: string) => { setSel(mid); setTab("merchant"); };
  const count = (g: string) => items.filter(x => x.group === g).length;
  async function reset() { try { await send("POST", "/reset"); setMsg(""); changed(); } catch (e) { setMsg((e as Error).message); } }
  return (
    <div className="app">
      <aside>
        <label>Mã truy cập <input value={code} onChange={e => { setC(e.target.value); setCode(e.target.value); }} onBlur={changed} /></label>
        {(error || msg) && <p className="warn">{error || msg}</p>}
        <p>Nhóm A {count("A")} · B {count("B")} · C {count("C")}</p>
        <button onClick={reset}>Reset dữ liệu demo</button>
        <Incident count={items.length} open={incidentOpen} onChange={changed} />
        <nav className="tabs">{TABS.map(([t, label]) => <button key={t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>{label}</button>)}</nav>
        <ul>{items.map(x => (
          <li key={x.id} className={x.id === id ? "on" : ""}><button className="link" onClick={() => open(x.id)}>
            <b>{x.storeName}</b> <span className={`g${x.group}`}>{x.group}</span>{x.touch && <em> · {x.touch.trigger}</em>}</button></li>))}</ul>
      </aside>
      <main>
        {tab === "merchant" && id && <MerchantView id={id} rev={rev} onChanged={changed} />}
        {tab === "review" && <ReviewQueue key={rev} onOpen={open} onChanged={changed} />}
        {tab === "dnc" && <DncList key={rev} onOpen={open} onChanged={changed} />}
        {tab === "handoffs" && <HandoffQueue key={rev} onOpen={open} />}
      </main>
      <footer>Dữ liệu giả lập · Merchant Care Agent · Tech Day 2026</footer>
    </div>
  );
}
```
The list items become `<button>`s, which also fixes the deferred "li not keyboard-reachable" minor.

- [ ] **Step 7: `web/src/MerchantView.tsx`.**
  - Fetch the detail: `useEffect(() => { void load(); }, [id, rev])` with `load = () => getJson<MerchantDetail>(\`/merchants/${id}\`).then(setD, e => setErr(e.message))`.
  - Render the same profile list using `d.merchant` and `d.decision` instead of `planTouch`. Keep the R27 CCCD line and the `nextNurtureAt` text.
  - Explain becomes `postJson("/segment/explain", { merchantId: m.id })`.
  - Below the group line add `<GroupOverride id={m.id} current={m.segment?.group} overridden={!!m.groupOverride} onSaved={saved} />`. Below the flags line add `<DncToggle id={m.id} on={m.flags.doNotCall} onSaved={saved} />`, where `const saved = (x: MerchantDetail) => { setD(x); onChanged(); }`.
  - Call button: `onClick={() => setCall({ direction: "outbound", reason: d.decision.touch!.reason, key: Date.now() })}`. Inbound: `reason: "Merchant gọi tổng đài"`.
  - `<CallPanel key={call.key} merchant={m} direction={call.direction} reason={call.reason} onDone={() => { void load(); onChanged(); }} />`.
  - Call history line uses `c.enrich?.summary ?? c.reason ?? c.trigger`.
  - Add the FR-05 + audit list:
    ```tsx
    <h3>Lịch sử thay đổi</h3><ol>{audit.map(a => <li key={a.id}>{new Date(a.at).toLocaleString("vi-VN")} · {KIND[a.kind]} {a.before ?? ""} → {a.after ?? ""} · {a.reason}</li>)}</ol>
    ```
    with `const KIND = { group_override: "Care lead đổi nhóm", group_auto: "Tự đổi nhóm", dnc_on: "Vào DS không gọi", dnc_off: "Gỡ khỏi DS không gọi" } as const`.

- [ ] **Step 8: `web/src/CallPanel.tsx`.** This is a full replacement. It keeps the voice, auto-play and retry UX.
```tsx
import { useRef, useState } from "react";
import type { CallFinished, CallView, Handoff, MerchantProfile } from "@mca/shared";
import { post, postJson, getJson } from "./api.js";
import { readSse } from "./sse.js";
import { settle } from "./turn.js";
import { speak, listenOnce, sttSupported } from "./voice.js";

type Line = { role: "agent" | "merchant" | "tool"; text: string };
type Turn = "ok" | "busy" | "lost";
export function CallPanel({ merchant, direction, reason, onDone }: { merchant: MerchantProfile; direction: "outbound" | "inbound"; reason: string; onDone: () => void }) {
  const [lines, setLines] = useState<Line[]>([]);      // committed on the server
  const [pending, setPending] = useState<Line[]>([]);  // this turn, shown live; dropped on busy (CR-A#3)
  const [status, setStatus] = useState("Sẵn sàng");
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [retryText, setRetryText] = useState<string | null | undefined>(undefined); // undefined = nothing to retry
  const st = useRef({ callId: crypto.randomUUID(), seq: 0, ended: false });
  const done = (f: CallFinished) => { st.current.ended = true; setLines(l => [...l, { role: "tool", text: `Enrich: ${f.enrich.summary} · nhóm ${f.groupBefore} → ${f.groupAfter}` }]); setStatus("Đã kết thúc"); onDone(); };

  // CR-A#2: stream closed without `end` → read back what the server committed. Returns true if the turn was committed.
  async function resync(prevSeq: number): Promise<boolean> {
    const c = await getJson<CallView>(`/calls/${st.current.callId}`).catch(() => null);
    if (!c) { setStatus("Mất kết nối, bấm Thử lại"); return false; }
    st.current.seq = c.seq; st.current.ended = c.ended; setLines(c.transcript);
    if (c.finished) done(c.finished); else setStatus(c.seq > prevSeq ? "Mất kết nối, đã đồng bộ lại" : "Mất kết nối, bấm Thử lại");
    return c.seq > prevSeq;
  }

  async function agentTurn(utterance: string | null): Promise<Turn> {
    const s = st.current, local: Line[] = [];
    const push = (l: Line) => { local.push(l); setPending([...local]); };
    if (utterance) push({ role: "merchant", text: utterance });
    setStatus("Agent đang trả lời…"); setRetryText(undefined);
    const res = await post("/call/turn", { callId: s.callId, merchantId: merchant.id, direction, utterance, seq: s.seq });
    if (!res.ok) { setPending([]); const e = await res.json().catch(() => ({})) as { error?: string }; throw new Error(e.error === "no_call_planned" ? "Merchant này không còn đề xuất gọi" : e.error === "call_busy" ? "Cuộc gọi đang xử lý" : `Lỗi ${res.status}`); }
    const events: [string, Record<string, unknown>][] = []; let chain = Promise.resolve(); let fin: CallFinished | undefined;
    await readSse(res, (ev, d) => {
      const e = d as Record<string, unknown>; events.push([ev, e]);
      if (ev === "say") { const t = e.text as string; push({ role: "agent", text: t }); chain = chain.then(() => speak(t)); }
      if (ev === "tool") push({ role: "tool", text: `${e.name} ${e.isError ? "✗" : "✓"}` });
      if (ev === "handoff") { const h = e.handoff as Handoff; push({ role: "tool", text: `Chuyển ${h.to}: ${h.reason}` }); }
      if (ev === "error") push({ role: "tool", text: e.code === "busy" ? "Hệ thống bận, thử lại" : "Lỗi agent, đã chuyển người" });
      if (ev === "enriched") fin = e as unknown as CallFinished;
    }).catch(() => { /* dropped socket: settle() reports lost */ });
    await chain; // shortcut: lines spoken before a busy error are spoken again on retry; buffer audio per turn if judges notice
    const out = settle(events); setPending([]);
    if (out.kind === "busy") { setRetryText(utterance); setStatus("Hệ thống bận, bấm Thử lại"); return "busy"; }
    if (out.kind === "lost") { if (!(await resync(s.seq))) setRetryText(utterance); return "lost"; }
    setLines(l => [...l, ...local]); s.seq = out.seq; s.ended = out.ended;
    if (fin) done(fin); else setStatus(s.ended ? "Đang ghi kết quả…" : "Đến lượt merchant");
    return "ok";
  }

  const turnAuto = async (u: string | null): Promise<Turn> => { const r = await agentTurn(u); return r === "busy" ? agentTurn(u) : r; }; // auto-play retries busy once

  async function run(mode: "live" | "auto") {
    setBusy(true);
    try {
      const first = direction === "outbound" ? null : input.trim() || null;
      if ((mode === "auto" ? await turnAuto(first) : await agentTurn(first)) !== "ok") return;
      setInput("");
      if (mode === "auto") {
        for (let i = 0; i < 12 && !st.current.ended; i++) {
          const { utterance } = await postJson<{ utterance: string }>("/merchant-sim", { callId: st.current.callId });
          if ((await turnAuto(utterance)) !== "ok") return;
        }
        if (!st.current.ended) done(await postJson<CallFinished>(`/calls/${st.current.callId}/end`, {}));
      }
    } catch (err) { setStatus((err as Error).message); } finally { setBusy(false); }
  }
  async function reply(text: string) { if (!text.trim()) return; setBusy(true); try { if ((await agentTurn(text.trim())) === "ok") setInput(""); } catch (err) { setStatus((err as Error).message); } finally { setBusy(false); } }
  async function mic() { setListening(true); try { await reply(await listenOnce()); } catch (err) { setStatus((err as Error).message); } finally { setListening(false); } }
  async function again() { setBusy(true); try { await agentTurn(retryText ?? null); } catch (err) { setStatus((err as Error).message); } finally { setBusy(false); } }

  const shown = [...lines, ...pending], started = shown.length > 0 || st.current.seq > 0;
  return (
    <section className="call">
      <header><b>{direction === "outbound" ? "MoMo gọi ra" : "Merchant gọi đến"}</b> · {reason} · <i>{status}</i></header>
      <div className="lines">{shown.map((l, i) => <p key={i} className={l.role}>{l.role === "tool" ? `⚙ ${l.text}` : l.text}</p>)}</div>
      {direction === "inbound" && !started && <input value={input} onChange={e => setInput(e.target.value)} placeholder='Vd: "tiền 200 nghìn lúc nãy về chưa em"' aria-label="Câu đầu của merchant" />}
      {!started && retryText === undefined && <div className="actions">
        <button disabled={busy} onClick={() => run("live")}>{direction === "outbound" ? "Bắt đầu gọi (Live)" : "Gửi câu đầu (Live)"}</button>
        <button disabled={busy} onClick={() => run("auto")}>Auto-play (AI đóng merchant)</button>
      </div>}
      {retryText !== undefined && !busy && !st.current.ended && <div className="actions"><button onClick={again}>Thử lại (cùng câu)</button></div>}
      {started && !st.current.ended && retryText === undefined && <div className="actions">
        <input value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => e.key === "Enter" && !busy && reply(input)} placeholder="Gõ câu của merchant…" aria-label="Câu của merchant" />
        <button disabled={busy} onClick={() => reply(input)}>Gửi</button>
        {sttSupported() && <button disabled={busy || listening} onClick={mic} aria-label="Nói bằng micro">🎙 Nói</button>}
      </div>}
    </section>
  );
}
```

- [ ] **Step 9: `web/src/Incident.tsx`.**
  - Change the props to `{ count: number; open: boolean; onChange: () => void }`.
  - `compose` sends `affectedCount: count`.
  - `broadcast = async () => { if (!draft) return; try { await send("POST", "/incident", { title: f.title, approvedMessage: draft.callScript, etaText: f.etaText }); setDraft(null); onChange(); } catch (e) { setMsg((e as Error).message); } }`.
  - `close = async () => { try { await send("DELETE", "/incident"); onChange(); } catch (e) { setMsg((e as Error).message); } }`.
  - The summary line uses `open`; the button reads `PIC duyệt & phát cho {count} merchant`.

- [ ] **Step 10: Run.** `npx vitest run && npx tsc -p web --noEmit && npm run build -w web`. Expected: PASS, build OK.

- [ ] **Step 11: Manual check (Haiku, R30).** Start the server as in T4 Step 7 with `STATIC_DIR` unset, run `npm run dev -w web`, and walk through:
  1. Hero 1 auto-play → `enriched` line, group B → C, history and audit rows shown.
  2. Hero 2 inbound "cho tôi gặp nhân viên" → the "Chuyển người" tab has the row with a summary; "Nhận ca" works.
  3. "Duyệt nhóm" → chốt one merchant → it leaves the queue.
  4. "Không gọi" → gỡ one with a reason → its touch reappears in the list.
  5. Incident broadcast → every list item shows `incident`; close.
  6. Reload the browser → state persists. Reset → seed.

  Record the results in the report.

- [ ] **Step 12: Commit:** `- Phase2 T5: web reads/writes via API; review queue, DNC list, handoff queue; busy/lost turn handling (A2, A3)`

---

### Task 6: Eval on the new contracts + Docker/README

**Files:**
- Modify: `server/eval/run.ts`, `Dockerfile`, `README.md`
- Test: `npm test` stays green. The eval itself is the real-API test.

**Interfaces:**
- Consumes: `openDb`, `openTurn`, `runTurn`, `finishCall`, `withLock`, `CallState`, `WireEvent`, `generateMerchants`, `demoNow`, `planTouch`, `CLAUDE_MODEL`.
- Produces: `npm run eval` exits non-zero on any row below threshold. Runs with `CLAUDE_MODEL` (Haiku while iterating, Opus for acceptance).

- [ ] **Step 1: `server/eval/run.ts` changes.**
  1. Base data: replace the `seed/merchants.json` read with `const NOW = demoNow(); const ms = generateMerchants(NOW);`. The demo and the eval then share one clock, which removes the frozen-file skew.
  2. In `turn()`, add `now: NOW` to the `runCallTurn` request.
  3. Print `console.log("model:", MODEL)` first (import `MODEL` from `../src/llm.js`).
  4. Replace row 5 (auto-play) so it drives the real server path:
```ts
// 5. Auto-play 3 hero qua callService (state ở server, commit theo lượt, Enrich cuối cuộc): không lặp câu, có kết quả Enrich (spec §9)
const db = openDb(":memory:", () => NOW); const cd = { db, llm, kb };
ok = 0;
for (const h of db.listMerchants().slice(0, 3)) {
  const callId = crypto.randomUUID(); let seq = 0, bad = "", turns = 0, utt: string | null = null;
  const direction = planTouch(h, NOW).touch?.channel === "ai_call" ? "outbound" : "inbound"; // hero 2 has no suggested call
  const persona = { ...personas[h.id]!, facts: [...personas[h.id]!.facts, `Số CCCD 4 cuối của bạn: ${h.idLast4}`] };
  for (let i = 0; i < 8; i++) {
    const ev: WireEvent[] = [];
    try { await withLock(callId, () => runTurn(cd, callId, openTurn(db, { callId, merchantId: h.id, direction, seq }), utt, e => ev.push(e))); }
    catch (e) { bad = String(e); break; }
    const end = ev.find(e => e.type === "end") as Extract<WireEvent, { type: "end" }> | undefined;
    if (!end || ev.some(e => e.type === "error")) { bad = !end ? "không có end" : "error: " + JSON.stringify(ev.find(e => e.type === "error")); break; }
    turns++; seq = end.seq;
    if (end.ended) break;
    const c = db.getCall<CallState>(callId)!;
    utt = await merchantReply(llm, persona, { id: callId, direction, startedAt: c.startedAt, trigger: c.trigger, transcript: c.transcript, actions: c.actions });
  }
  const c = db.getCall<CallState>(callId);
  const fin = c && !bad ? (c.finished ?? await finishCall(cd, callId)) : undefined;
  const lines = (c?.transcript ?? []).filter(t => t.role === "agent").map(t => t.text);
  const dup = lines.filter((l, i) => lines.indexOf(l) !== i);
  const logged = db.getMerchant(h.id)!.callLog.length === h.callLog.length + 1;
  if (dup.length === 0 && !bad && turns >= 2 && fin && logged) ok++;
  else console.log(`LẶP/LỖI ${h.storeName} (lượt ${turns}${bad ? ", " + bad : ""}, enrich ${fin ? "ok" : "thiếu"}, log ${logged}):\n` + (c?.transcript ?? []).map(t => `${t.role}: ${t.text}`).join("\n"));
}
rec("Auto-play 3 hero qua server (không lặp, có Enrich)", ok, 3, 1);
```
  5. Add row 7 (CR-B#1 with the real Enrich):
```ts
// 7. Hỏi tiền 2 lần không làm nhóm A tụt (CR-B#1, Enrich thật)
let a = { ...pay, callLog: [] } as MerchantProfile; const g0 = a.segment!.group;
for (const q of ["tiền 200 nghìn lúc nãy về chưa em", "khoản sáng nay vào ví chưa em"]) {
  const call: CallRecord = { id: "eval-pay", direction: "inbound", startedAt: new Date().toISOString(), trigger: "inbound", transcript: [
    { role: "merchant", text: q }, { role: "agent", text: "Dạ khoản hai trăm nghìn đồng lúc mười một giờ năm mươi đã về ví thành công ạ." }, { role: "merchant", text: "Ừ cảm ơn em." }], actions: [] };
  a = applyEnrich(a, call, await enrichCall(llm, a, call));
}
rec("Hỏi tiền không đổi nhóm A", a.segment!.group === g0 && a.selfServe.fail180 === pay.selfServe.fail180 ? 1 : 0, 1, 1);
```
  Rows 1–4 and 6 are unchanged apart from `now`.

- [ ] **Step 2: Run tests.** `npx vitest run && npx tsc -p server --noEmit` (eval is type-checked through the server tsconfig if it is included; otherwise run `npx tsc --noEmit -p server` plus `npx tsx --check`). Expected: PASS.

- [ ] **Step 3: Eval while iterating (R30).** `set -a; . ../.env; set +a; CLAUDE_MODEL=claude-haiku-5-5 npm run eval`. A row failing on Haiku is a signal, not a gate. Fix only deterministic or contract bugs it exposes, and do not tune prompts to Haiku.

- [ ] **Step 4: Final acceptance eval (Opus, once at the end of the phase).** `set -a; . ../.env; set +a; npm run eval` (default `claude-opus-5-5`). Every row must meet its threshold (R23: "Tiền về chưa" stays at 100%). Paste the table into the report.

- [ ] **Step 5: `Dockerfile`.** Add `DB_PATH=/tmp/mca.db` to the runtime `ENV` line. The `node` user can write `/tmp`.

- [ ] **Step 6: `README.md`.**
  - In "Dữ liệu", replace "transcript chỉ nằm trong trình duyệt" with: "Trạng thái demo (merchant, cuộc gọi, transcript, audit, hàng chờ) nằm trong SQLite của server (`DB_PATH`, mặc định `os.tmpdir()/mca.db`), chỉ dữ liệu giả lập."
  - Add a section **Trạng thái & DB**:
    - Seed on boot when the DB is empty or was seeded on another day. Reset with the "Reset dữ liệu demo" button (`POST /api/reset`).
    - Cloud Run has no durable disk; `/tmp` is memory-backed. State lives as long as the instance. A redeploy, restart or scale to zero re-seeds.
    - Keep `--max-instances 1` (one DB, one lock set) and `--min-instances 1` during the demo window.
    - `node:sqlite` is built into Node 24, so there is no extra dependency.
  - In "Chạy cục bộ" and "Kiểm thử", add `CLAUDE_MODEL=claude-haiku-5-5` for iteration ("chạy thử rẻ"). The final `npm run eval` uses the default Opus (R30).
  - Delete the stale "Reset demo data before presenting … store web giữ nguyên timestamp" note. The DB re-seeds per demo day; keep a one-liner: "Bấm Reset trước khi trình diễn để xoá các cuộc gọi thử."
  - In deploy, add `DB_PATH=/tmp/mca.db` to `--set-env-vars`, and note that `CLAUDE_MODEL` must stay unset (Opus) for the demo.

- [ ] **Step 7: Docker check.** `docker build -t mca . && docker run --rm -p 8080:8080 -e ACCESS_CODE=demo -e TTS_DISABLED=1 -e CLAUDE_MODEL=claude-haiku-5-5 --env-file ../.env mca`. Then check `curl -s localhost:8080/api/merchants -H 'x-access-code: demo' | head -c 200` shows `items` and that one auto-play works in the browser.

- [ ] **Step 8: Commit:** `- Phase2 T6: eval drives callService + CR-B#1 row, CLAUDE_MODEL runbook, DB_PATH/README state notes`

---

## Risks

| Risk | Impact | Mitigation |
|---|---|---|
| `node:sqlite` is release-candidate in Node 24 (not "stable") | API drift on a Node 24.x bump | Image pins `node:24-slim`; surface used is tiny (`DatabaseSync`, `prepare/run/get/all/exec`); verified on v24.21.0 with no ExperimentalWarning |
| vitest 2 can't `import "node:sqlite"` | All DB tests fail to load | `process.getBuiltinModule` (verified passes under vitest 2.1.9) — global constraint |
| Cloud Run instance restart / redeploy mid-demo | Demo state (calls, overrides, queue) lost, re-seeded | min-instances 1 in demo window; README; state is only demo data |
| Enrich now runs inside the turn's SSE (≈5–10 s) | Last turn feels slow | Status "Đang ghi kết quả…"; Enrich failure falls back to a neutral record (call never lost) |
| Lines spoken before a busy error are spoken again on retry | Audible repeat (transcript is clean) | Accepted shortcut, commented in CallPanel |
| Haiku passes ≠ Opus passes (R30) | False confidence while iterating | Final Opus eval is the gate (T6 Step 4); `forModel` keeps Opus bytes identical (unit test) |
| In-process locks + one DB file | Two instances would split state and double-run calls | `--max-instances 1` documented; shortcut comments in `db.ts`/`callService.ts` |
| Group override persists through Enrich | A merchant pinned by Care lead won't auto-move | Intended for FR-04 (Care lead decides); counters still update, and "Bỏ sửa tay" returns the merchant to rule-based grouping |
| `x-access-code` is the only auth; Ops actions record no user identity | Audit has reason but not who | Demo scope; `takenBy` is free text; real auth after Tech Day |

Out of scope (named, not built): FR-20 manual call, CR-A#4 cancel-on-disconnect, CR-A#5 dangling `tool_use`, CR-B#5 device state in the prompt (it would change the system prompt mid-call), CR-B#6 group C + SIM path, recovery-window demo, and per-user auth.
