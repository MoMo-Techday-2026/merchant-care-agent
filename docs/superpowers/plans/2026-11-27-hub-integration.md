# Merchant Care Agent — Phase 3: Hub UI on a layered backend (data-service + ai-service) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Lộc's "Merchant Care Hub" becomes the only operator UI, as a presentation-only SPA. All data and rules move behind two services: a **data-service** that owns a designed SQLite schema, a repository layer, the rule engine (our `shared/`, set to the R39 values) and a REST API, and an **ai-service** that runs the Claude agent and reaches data only through the data-service API. A gateway (nginx) serves the Hub build and routes `/api/v1/*` to data and `/api/ai/*` to ai. Dataset = Lộc's 29 merchants + our 3 heroes (R40). Deadline 29/11/2026 23:59.

**Budget (honest):** the full R41 scope estimates at **~22 h** (realistically more once review rounds are added). **Full scope, no cuts (Tiến 27/11):** all 8 tasks, every item below stays in. The only reductions are the ones already listed under "Cut line" (6 Hub screens hidden, non-P0 writes read-only, decisions computed instead of stored). The former `[16h-cut]` items (Dashboard coverage, Incident Console page, idempotency keys) are **in scope**.

**Architecture:**

```
                         browser (Hub SPA: pages/components only; react-query cache)
                                         │  x-access-code on every /api call
                                         ▼
               ┌──────────── hub (nginx: static dist + path proxy = gateway) ────────────┐
               │  /            → hub/dist (SPA fallback to index.html)                    │
               │  /api/ai/*    → AI_URL   (SSE: proxy_buffering off)                      │
               │  /api/v1/*    → DATA_URL                                                 │
               │  /internal/*  → 404 (never proxied)                                      │
               └──────────────────────────────┬─────────────────────┬────────────────────┘
                                              │                     │
             ┌────────────────────────────────▼───┐   ┌─────────────▼──────────────────────────┐
             │ ai-service  (services/ai)          │   │ data-service  (services/data)          │
             │ guard: access code, per-min,       │   │ guard: access code, per-min writes     │
             │   daily LLM cap                    │   │ /api/v1/*  public REST (UI)            │
             │ callService (locks, R18, R31)      │──▶│ /internal/v1/* x-internal-token (ai)   │
             │ agents/ (call, enrich, sim,        │   │ repos/ → SQLite (migrations/*.sql)     │
             │   incidentDraft, segmentExplain)   │   │ rules: @mca/shared (segment, planTouch,│
             │ DataPort = HTTP client to data     │   │   checkEscalation, applyEnrich, SLA)   │
             │ (tests: httpPort → in-proc app)│   │ seed: loc29.json + heroes              │
             └───────────────┬────────────────────┘   └────────────────────────────────────────┘
                             ▼
                      Anthropic API (CLAUDE_MODEL)
```

- **UI ↔ data:** plain REST under `/api/v1`. The UI never computes a group, a touch, a handoff or an SLA: every derived field arrives in a view DTO.
- **UI ↔ ai:** only the LLM endpoints (`/api/ai/calls/turn` SSE, `/calls/:id/end`, `/merchant-sim`, `/segment/explain`, `/incidents/draft`, `/tts`). Call resync (`GET /api/v1/calls/:id`) reads the data-service.
- **ai ↔ data:** `/internal/v1/*` with `x-internal-token`. The ai-service holds no DB handle; call state (`agentState`) is an opaque JSON column owned by the ai-service but stored by the data-service.
- **Why a gateway and not "UI calls ai directly":** one origin (no CORS, one access-code header), and the hub deployable is config-only nginx, so it adds no app code. Data and ai each keep their own guard, so a direct hit on either service URL is still gated.
- **Why rules stay in `shared/` (R42):** our engine is tested and has an eval. The Hub's `src/lib/*` is reference only. Its values (`docs/prd-change-checklist.md`) go into `CONFIG`. Only the data-service calls the engine at runtime; the ai-service reads rule values from the agent context. Eval also runs the engine, on the 40-merchant seed.

**Tech Stack:** unchanged (Node 24, TS ESM, Express 4, `@anthropic-ai/sdk`, zod, `node:sqlite`, vitest 2 + supertest). The Hub keeps its own React 18 + Vite 6 + react-query + zustand + recharts deps. New in the image only: `nginx:1.27-alpine` for the gateway. **No new deps in `services/*` or `shared/`; the Hub keeps its own (reviewed), plus `"@mca/shared": "*"` for type imports.** The Hub drops `@faker-js/faker`, drizzle and wrangler.

**Inputs:** ledger rulings R1–R42 (`.superpowers/sdd/2026-11-26-…/progress.md`, `.superpowers/sdd/2026-11-27-mock-db-portal/progress.md`); Hub review `.superpowers/sdd/hub-review.md` (M1–M6, S1–S8); Hub values `Archive/hackathon/hackathon/docs/prd-change-checklist.md`; PRD `../Archive/PRD.md` (FR-04, FR-05, FR-14, FR-19, FR-21, FR-22, US-08).

## Global Constraints

- Everything in the Phase 2 plan's Global Constraints still holds: `node:sqlite` only via `process.getBuiltinModule`; synchronous read-modify-write; re-read after any `await`; zod on every input; reasons 3–300 characters; unknown ids → 404 `{error:"not_found"}`; `--max-instances 1` per service (SQLite file + in-process locks).
- **R30:** real-API runs while iterating use `CLAUDE_MODEL=claude-haiku-5-5`. Opus (`claude-opus-5-5`, the default) runs only the final acceptance eval (Task 8). The Opus request body stays byte-identical (the existing `llm.test.ts` moves unchanged).
- **R41 layering, enforced by a test (Task 5):** nothing under `hub/src` imports `@mca/shared` at runtime (type-only imports are allowed), and `hub/src/lib`, `hub/src/mocks` and `hub/src/services` contain no rule code. `services/ai` never imports `node:sqlite` or `services/data/**`.
- **R42:** do not port Hub logic verbatim (`src/lib/*`, `api.ts` internals, `mocks/*`, `server/incidents.ts`). Read it for intent, then implement on our domain. Hub UI (pages, components, CSS, copy, assets) is authoritative and is edited only where it read logic or mock data.
- **Untrusted source:** Task 1 copies the Hub source and its `package.json` only. Never copy its `node_modules`, lockfile or scripts. `npm install` runs from our root against the public registry. Before the first install, check every Hub dependency name/version in review (all are mainstream packages; review §Not checked).
- Rulings preserved: **R14** (verify before money/actions; the Hub regex bot is deleted), **R18** (busy turn commits nothing, same `seq` retry), **R20b/R31** (system prompt constant within a call: profile + rule values frozen at call start), **R26** (`/tts` exempt from limits), **R27** (CCCD last-4 visible on Merchant 360), **R32** (one shared DB: Reset/incident affect every viewer; README), **M4** (incident writes behind `x-access-code` + per-minute limit; PIC = named actor, see Risks), **M5** (every hand-written or non-derivable number carries the `minh họa` badge or is hidden; list in §"Fields the Hub needs that our domain lacks").
- **R7:** amend the single branch commit; each task's "Commit" line is the Key-changes line. Stage this plan file in the first amend.
- **Clock:** one demo clock, `demoNow()` (today 12:00 VN). Lộc's seed timestamps are stored as offsets from his `ANCHOR` (2026-11-25 14:30 +07) and re-based on `demoNow()` at seed time. This fixes review S7. The Hub's `now()` (T5) adds the skew between the browser clock and `serverNow` from the first `/merchants` response, so "x giờ trước" and SLA countdowns agree with the server's `overdue`. (I1) At runtime the data clock starts at `demoNow()` when the process boots and advances with elapsed time (`demoClock()`), so calling hours hold at any wall time and handoffs can go overdue.

## Contract changes

| Surface | Old (Phase 2, `server/`) | New (Phase 3) |
|---|---|---|
| Deployables | 1 (`server` serves `web/dist` + `/api`) | 3: `hub` (nginx), `data-service`, `ai-service` |
| Primary UI | `web/` | `hub/`. `web/` is deleted in T5 (its `sse/turn/voice` modules move into `hub/src/services/`); fallback = image tag `p2/final` (no port) |
| Merchant storage | `merchants.json` blob per row | normalized tables (see Data model); `MerchantProfile` is assembled by `repos/profile.ts` |
| Rule values | `CONFIG` const: 5.000.000đ, S2 off, ≤2 / ≥10 app days, drop 50 %, window 8–20 | `CONFIG` defaults = R39 (table below); runtime values from the `settings` table, editable in Cấu hình; every engine function takes `cfg: RuleConfig = CONFIG` |
| `POST /api/call/turn` | data-holding server | `POST /api/ai/calls/turn` (same body, same SSE events) |
| `GET /api/calls/:id`, `POST /api/calls/:id/end` | server | `GET /api/v1/calls/:id` (data), `POST /api/ai/calls/:id/end` (ai) |
| `/merchant-sim`, `/segment/explain`, `/incident/draft`, `/tts` | `/api/…` | `/api/ai/merchant-sim`, `/api/ai/segment/explain`, `/api/ai/incidents/draft`, `/api/ai/tts` |
| Portal REST (`/merchants`, `/dnc`, `/handoffs`, `/incident`, `/reset`) | `/api/…` | `/api/v1/…`, reshaped as view DTOs (§API) |
| Incidents | broadcast-all `POST/DELETE /api/incident` | scoped incidents with PIC approval + status lifecycle + version (§API) |
| Handoff queue | `handoffs` (no SLA) | `handoffs` + team, SLA due, escalation (FR-21), notification log |
| Hero ids | `M-000001..3` | `M-H00001..3` everywhere (live seed, eval seed, `personas.json`) |
| `TouchTrigger` | 9 codes | + `battery_low` |
| `MerchantProfile` | — | `+ lastNegativeAt?`, `+ salutation?`, `+ province?`, `+ industry?` |
| Daily cap | all LLM POSTs on one server | ai-service only; data-service has no LLM |

**R39 values (from Lộc's checklist) → `CONFIG`:**

| Key | Phase 2 | Phase 3 default | Source |
|---|---|---|---|
| `amountHandoffThreshold` | 5 000 000 | **1 000 000** | checklist "Khoản tiền vượt 1.000.000đ" |
| `useAgeRule` / `ageThreshold` | false / 65 | **true** / 65 | R39 (pilot needs legal; demo on) |
| `rareAppDays` (S2) | 2 (hard-coded) | **1** | checklist "≤1 ngày mở / 30 ngày" |
| `frequentAppDays` (S4) | 10 (hard-coded) | **14** | checklist "≥14 ngày / 30 ngày" |
| `failureThreshold` / `successThreshold` / `foThreshold` / `historyDays` | 2 / 2 / 1 / 180 (hard-coded) | same, now in `CONFIG` | checklist §3 |
| `cadenceDays` | 60 / 30 / 7 | 60 / 30 / 7 **+ `negativeRetryDays: 14`** | checklist §4 (replaces the fixed-7-days shortcut) |
| `sentiment` | stored scalar | **3 latest touches in 180 days**: any negative → negative; ≥2 and all positive → positive; else neutral | checklist "Sentiment" |
| `recoveryWindowHours` | 24–72 | 24–72 | same |
| `lifecycle` | map 2 d / first txn 3 d | same | same |
| `anomaly` | SIM ≤7 d, drop ratio 0.5 | SIM ≤7 d, **`txnDropPct: 40`**, **`batteryLowPct: 20`** (new trigger) | checklist §5 |
| `callWindow` | 08–20 | **08–21** | Hub quiet hours 21:00–08:00 |
| `maxProactiveCalls30d` | 2 | **2** (Hub has 4: rejected, PRD FR-14) | R39 exception |
| `slaMinutes` (new) | — | CS_PAYMENT 30, RISK 15, CS 120, RETENTION 1440, FO 2880, TELESALE 240, incident P1 15 | checklist §10 = PRD PIC table |
| `lowConfidence` | 0.7 | 0.7 (Hub's 0.55-for-all-B is review S4: not adopted) | ours |

## Data model (migration `services/data/migrations/001_init.sql`)

Designed from our domain (`MerchantProfile`, `CallRecord`, `Handoff`, `EnrichResult`) plus what the kept Hub screens read. `→` = foreign key. Aggregates (`selfServe`, `sentimentHistory`, `appOpenDays30`, txn stats) are **derived in `repos/profile.ts`**, not stored, except `app_open_days30`. That one is an ingested metric: we have no app-event stream.

| Table | Key columns | Notes |
|---|---|---|
| `schema_migrations` | `version PK`, `applied_at` | runner applies `migrations/NNN_*.sql` in order |
| `meta` | `k PK`, `v` | `seedDay` |
| `users` | `id PK`, `name`, `email`, `role` (OPS_TEAM/TELESALE/FIELD_SALE/ADMIN), `team`, `region`, `active` | seeded from Hub demo users; the role switch stays client-side (N2, labelled) |
| `merchants` | `id PK`, `store_name`, `owner_name`, `salutation`, `phone`, `phone_masked`, `id_last4`, `industry`, `province`, `district`, `address`, `owner_birth_year`, `purchase_channel` (in_app/sale/marketplace), `app_open_days30`, `purchased_at`, `delivered_at`, `mapped_at`, `first_txn_at`, `churned_at`, `owner_user_id → users`, `created_at` | lifecycle columns replace Hub `milestones`; `stage` is derived (`shared/stage.ts`) |
| `merchant_flags` | `(merchant_id → merchants, flag) PK`, `set_at`, `reason` | flag ∈ `do_not_call`, `holdout`, `suspected_fraud`, `high_value`, `open_complaint`, `churn_intent` |
| `group_overrides` | `merchant_id PK → merchants`, `grp`, `reason`, `by`, `at` | FR-04 |
| `care_events` | `id PK`, `merchant_id →`, `at`, `kind` (self_success / guidance_failed / fo_visit), `source_call_id → calls NULL`, `note` | `selfServe.*180` = counts inside `historyDays` |
| `devices` | `id PK`, `merchant_id →`, `serial`, `model`, `connection` (SIM/WIFI), `online`, `offline_since`, `battery_pct`, `sim_provider`, `sim_expires_at`, `firmware`, `last_heartbeat_at` | `MerchantProfile.device` = worst device: any offline → offline |
| `transactions` | `id PK`, `merchant_id →`, `at`, `amount`, `status` (success/pending/failed); index `(merchant_id, at)` | Lộc's daily ledger is broken into 35.000đ receipts at seed time; daily charts use `GROUP BY date(at)` |
| `calls` | `id PK`, `merchant_id →`, `direction`, `trigger`, `reason`, `started_at`, `ended_at`, `seq`, `ended`, `agent_state` (JSON, ai-owned, opaque), `issue`, `action_taken`, `self_resolved`, `needs_human`, `summary`, `sentiment`, `satisfaction`, `dnc_requested`, `group_before`, `group_after`, `finished_at`, `source` (live/seed) | Enrich result as columns |
| `call_lines` | `(call_id →, idx) PK`, `role` (agent/merchant), `text`, `at` | transcript |
| `call_actions` | `(call_id →, idx) PK`, `tool`, `input` JSON, `result` JSON | tool calls (R14 evidence) |
| `touchpoints` | `id PK`, `merchant_id →`, `at`, `channel` (ai_call/in_app/soundbox/telesale/field), `trigger`, `proactive`, `counts_toward_cap`, `outcome`, `sentiment` (positive/neutral/negative NULL), `summary`, `call_id → calls NULL`, `incident_id → incidents NULL` | cap, cadence, sentiment and coverage all read this; it replaces `callLog` |
| `handoffs` | `id PK`, `merchant_id →`, `call_id → calls NULL`, `incident_id NULL`, `to_team` (Handoff.to or `INCIDENT_P1`), `reason`, `summary`, `created_at`, `sla_due_at`, `escalate_to`, `taken_at`, `taken_by`, `escalated_at`, `done_at`, `status` (open/taken/done) | FR-21 + US-08; the Telesale/FO queues are filters on `to_team` |
| `handoff_notifications` | `id PK`, `handoff_id →`, `at`, `recipients` JSON, `message` | escalation log (the Hub shows 2 recipients) |
| `incidents` | `id PK`, `title`, `description`, `severity` (P1–P4), `system`, `status`, `scope` JSON (provinces/models/providers/merchantIds), `eta_text`, `approved_message`, `soundbox_text`, `inapp_title`, `inapp_body`, `created_by`, `created_at`, `updated_at`, `version`, `idempotency_key UNIQUE NULL`, `started_at`, `mitigated_at`, `resolved_at`, `closed_at` | statuses: PENDING_APPROVAL → NOTIFYING → MITIGATED → RESOLVED → FOLLOWING_UP → CLOSED; REJECTED; CHANGES_REQUESTED keeps PENDING_APPROVAL |
| `incident_merchants` | `(incident_id →, merchant_id →) PK` | resolved from scope at approval |
| `incident_events` | `id PK`, `incident_id →`, `at`, `by`, `action` (created/approve/reject/changes/status), `from_status`, `to_status`, `reason` | approvals + timeline in one table |
| `audit` | `id PK`, `at`, `actor`, `entity` (merchant/settings/incident/handoff), `entity_id`, `action` (group_override/group_auto/dnc_on/dnc_off/settings_update/…), `before`, `after`, `reason` | merges our audit and the Hub's `AuditLog` |
| `settings` | `key PK` (`rules`), `value` JSON (`RuleConfig`), `updated_at`, `updated_by` | single row; zod-validated |

Dropped on purpose (named, not built): Hub `decisions` (touches are computed by `planTouch` on read), `routing_rules`, `playbooks`, `action_requests`, `comms`, `feed`, `sendLogs`, `incidentCareObservations`, Trust/Risk columns.

## Fields the Hub needs that our domain lacks

| Hub field / widget | Screen | Treatment |
|---|---|---|
| `trust.*`, `churnRisk.*`, legacy `segment` (LOYAL/…), trust history | Merchant 360 cards, Dashboard | **hidden** (spec §11.1, checklist §7–8 already retire them) |
| `stage` (ORDERED…CHURNED) | Merchants list, Dashboard funnel | **computed**: `stageOf(profile, now)` from lifecycle + 7/30-day txns |
| `stats.txn7d`, `txnAvg28d`, `lastTxnAt` | Merchants list, Merchant 360 | **computed** (SQL over `transactions`) |
| `careData.events` (screens used, auth failures), tickets, reopen counts, errors, A/B score contributions | CareSummary | **hidden**. We show rule, reasons, confidence, counters from `care_events` |
| per-call `churnSignals`, `sentimentTimeline`, `riskBefore/After`, `captured` | CallDrawer | **hidden**. Per-call sentiment + satisfaction come from Enrich (computed) |
| playbooks + `statsToday` | AI Call Center → Playbooks tab | **hidden** (tab removed) |
| incident `progress.notify.called/connected` | Incidents | **computed** from `touchpoints.incident_id` |
| incident `soundboxPlayed`, `inappOpened`, follow-up `avgSatisfaction` | Incidents | `soundboxPlayed` / `inappOpened`: **minh họa** badge (no device/app telemetry); `avgSatisfaction`: computed from `touchpoints` where present, else "—" |
| "Churn sau incident: được chăm sóc vs Holdout", trust recovery curve (M5) | Dashboard, Analytics | **hidden** (Analytics page removed); the Dashboard KPI card shows **minh họa** + "kịch bản dựng sẵn" |
| PRD KPIs: coverage 30 days, A/B/C distribution, open/overdue handoffs, time-to-first-touch after incident | Dashboard | **computed** in `GET /api/v1/views/dashboard` |
| merchant map / geodata | MerchantMap | **hidden** (component removed) |
| action requests (AR-*) | ActionRequests page | **hidden** (page removed; G5: the agent never executes paid actions) |
| comms templates, Insights accuracy/week | Comms, Insights | **hidden** (pages removed) |
| `notes` | Merchant 360 | **hidden** [cut] |

## API contracts

All JSON. Public routes need `x-access-code`. Errors: `400 {error:"bad_request"}`, `404 {error:"not_found"}`, `409 {error:<code>}`, `401 {error:"access_code"}`, `429 {error:"rate_limit"|"daily_cap"}`. DTO types live in `shared/src/api.ts` (both services). **DTO field names follow the Hub's `types/domain.ts` wherever a kept screen reads them** (`stage`, `stats.{txn7d,txnAvg28d,lastTxnAt}`, `flags: MerchantFlag[]`, `careOverride`); every value is still computed on the server. The Hub imports them as `import type` only. This table is the OpenAPI-style contract. A generated spec is out of scope.

### UI ↔ data-service (`/api/v1`)

| Method + path | Body / query | 200 response | Errors |
|---|---|---|---|
| `GET /merchants` | `?review=1&group=A\|B\|C&q=` | `{items: MerchantRow[], serverNow}` | — |
| `GET /merchants/lookup` | `?q=` (id, phone, or last 3 phone digits) | `{items: {id, storeName, phoneMasked}[]}` (≤5) | — |
| `GET /merchants/:id` | — | `Merchant360` | 404 |
| `PATCH /merchants/:id/group` | `{group: "A"\|"B"\|"C"\|null, reason, by}` | `Merchant360` | 400, 404 |
| `PATCH /merchants/:id/dnc` | `{doNotCall, reason, by}` | `Merchant360` | 400, 404 |
| `GET /dnc` | — | `{items: DncRow[]}` | — |
| `GET /calls` | `?merchantId=&limit≤100` | `{items: CallSummary[]}` newest first | — |
| `GET /calls/:id` | — | `CallView = {seq, ended, transcript, finished?, merchantId, direction, trigger, reason, startedAt, actions, enrich?}` | 404 |
| `GET /handoffs` | `?status=open\|all&team=` | `{items: HandoffRow[]}` (escalation applied on read) | — |
| `POST /handoffs/:id/take` | `{by}` | `HandoffRow` | 400, 404, 409 `already_taken` |
| `POST /handoffs/:id/done` | `{by, note}` | `HandoffRow` | 400, 404, 409 `not_taken` |
| `GET /incidents` | — | `{items: IncidentView[], serverNow}` | — |
| `GET /incidents/catalog` | — | `{systems, severities, provinces, models, providers, actors: {id,name}[], merchants: {id, storeName, province, area, models, providers}[]}` (the console previews scope client-side as presentation filtering; the server resolves scope at approval) | — |
| `POST /incidents` | `IncidentInput {title, description, severity, system, scope, etaText?, approvedMessage, soundboxText, inapp:{title,body}, by}` + header `Idempotency-Key` | `IncidentView` (PENDING_APPROVAL) | 400, 409 `duplicate` (same key, different body) |
| `POST /incidents/:id/approve` | `{action: approve\|reject\|changes, expectedVersion, by, reason?, message?}` | `IncidentView` | 400, 404, 409 `version_conflict`/`bad_transition`/`self_approval` |
| `POST /incidents/:id/status` | `{status: MITIGATED\|RESOLVED\|FOLLOWING_UP\|CLOSED, expectedVersion, by}` | `IncidentView` | 400, 404, 409 |
| `GET /settings` | — | `{rules: RuleConfig, updatedAt, updatedBy}` | — |
| `PUT /settings` | `{rules: RuleConfig, reason, by}` | same | 400 |
| `GET /views/dashboard` | — | `DashboardView` | — |
| `GET /users` | — | `{items: User[]}` | — |
| `POST /reset` | — | `{merchants}` | — |

Key DTOs (in `shared/src/api.ts`):
```ts
export interface MerchantRow { id: string; storeName: string; ownerName: string; salutation: string; phoneMasked: string; industry: string; province: string; district: string;
  stage: Stage; group: Group; rule: SegmentResult["rule"]; confidence: number; needsReview: boolean; overridden: boolean; careOverride: Group | null; flags: MerchantFlag[]; // Hub names: DO_NOT_CALL, HOLDOUT, …
  sentiment: Sentiment; touch: Touch | null; skipped?: string; lastTouchAt: string | null; stats: { txn7d: number; txnAvg28d: number; lastTxnAt: string | null }; openIncidentId: string | null; openHandoffs: number }
export interface Merchant360 { merchant: MerchantProfile; row: MerchantRow; segment: SegmentResult; decision: TouchDecision; nextNurtureAt: string | null;
  devices: DeviceView[]; txnDaily: { date: string; count: number; amount: number }[]; touchpoints: TouchpointView[]; calls: CallSummary[];
  handoffs: HandoffRow[]; incidents: IncidentView[]; audit: AuditRow[] }
export interface HandoffRow { id: number; merchantId: string; storeName: string; group: Group | null; callId: string | null; to: Handoff["to"] | "INCIDENT_P1";
  team: string; reason: string; summary: string; createdAt: string; slaDueAt: string; escalateTo: string; overdue: boolean; escalatedAt: string | null;
  takenAt: string | null; takenBy: string | null; doneAt: string | null; notifications: { at: string; recipients: string[]; message: string }[] }
export interface DashboardView { groups: Record<Group, number>; review: number; coverage30: { cared: number; eligible: number }; handoffs: { open: number; overdue: number };
  incidentsActive: number; touchesPlanned: { ai_call: number; in_app: number }; illustrative: { churnCaredVsHoldout: { cared: number; holdout: number } } }
```

### UI ↔ ai-service (`/api/ai`)

Bodies are unchanged from Phase 2. Only the paths move.

| Method + path | Body | Response |
|---|---|---|
| `POST /calls/turn` | `{callId: uuid, merchantId, direction, utterance: string\|null, seq}` | SSE `say`/`tool`/`handoff`/`error`/`end {seq, ended}`/`enriched {enrich, groupBefore, groupAfter}`; 4xx JSON before the stream: 404, 409 `stale_seq`/`call_ended`/`call_busy`/`call_mismatch`/`no_call_planned` |
| `POST /calls/:id/end` | `{}` | `CallFinished` (idempotent), 404, 409 `call_busy` |
| `POST /merchant-sim` | `{callId}` | `{utterance}` |
| `POST /segment/explain` | `{merchantId}` | `{text}` |
| `POST /incidents/draft` | `{incident:{title, description, etaText}, affectedCount}` | `{approvedMessage, soundboxText, inapp}` (existing `draftIncident` result) |
| `POST /tts` | `{text}` | `audio/mpeg` or 204 |

### ai-service → data-service (`/internal/v1`, header `x-internal-token: $INTERNAL_TOKEN`)

| Method + path | Body | 200 response | Errors |
|---|---|---|---|
| `GET /agent-context/:merchantId?direction=` | — | `AgentContext = {profile: MerchantProfile, plan: Touch \| null, skipped?: string, rules: RuleConfig, now: string}` | 404 |
| `POST /calls/:id/start` | `{merchantId}` | Outbound call reserved at sequence 0 | 404, 409 `no_call_planned` |
| `POST /agent-context/:merchantId/dnc` | `{reason}` | `{doNotCall:true}` | 404 |
| `GET /calls/:id` | — | `{merchantId, seq, ended, agentState: unknown, finished?: CallFinished}` | 404 |
| `PUT /calls/:id/turn` | `TurnCommit = {expectedSeq, merchantId, direction, trigger, reason, startedAt, agentState, lines: {role,text}[], actions: ToolAction[], ended, patch: {deviceReset?: true, doNotCall?: {reason}}}` | `{seq}` | 409 `stale_seq`, 409 `call_ended` |
| `POST /calls/:id/finish` | `{enrich: EnrichResult, enrichFailed: boolean, handoff?: Handoff}` | `CallFinished` (idempotent) | 404 |

Data-service reserves the outbound attempt in the same transaction as the merchant call-plan check. Retries with the same call ID reuse the reservation. The turn transaction commits transcript, tool actions, device changes and any handoff before AI announces the transfer. Opt-out is idempotent and takes effect before Enrich, including on a busy or mixed handoff turn.

`POST /finish` runs one transaction. It assembles the profile, calls `applyEnrich` (reused, unchanged semantics), then diffs before and after into rows:
- a `care_events` row per selfServe delta;
- a `touchpoints` row with sentiment, `proactive = direction==="outbound" && trigger ∉ {incident, recovery}`, and `counts_toward_cap`;
- DNC flag + audit;
- a `group_auto` audit when the group changed;
- the handoff summary on the queue row created at turn commit, preserving the promised SLA;
- the Enrich columns on `calls`.

## Cut line (applied)

- Hidden routes and nav (`VITE_FULL_NAV` unset): `/analytics`, `/insights`, `/comms`, `/action-requests`, `/ai-calls/playbooks/:id`, `/dev/components`; the MerchantMap component; the Orchestrator "rules" tab.
- Read-only in the UI (buttons removed): rule editor, playbook editor, QA marks, bulk care, notes, `viewPhone` (phone shows masked; ADMIN sees full from DTO), users editor, incident templates toggle, `mockTick`, Care-policy proposal review, Telesale result form (replaced by "Đã xong" + note).
- Orchestrator ("Agent tổng") = review queue (`?review=1`) + planned touches from `MerchantRow.touch`. No stored decisions.
- **No further cuts (Tiến 27/11):** the Dashboard keeps coverage; the `/incident-console` page stays; idempotency keys stay. Settings stays fully editable.

## File map

| File | Change |
|---|---|
| `hub/**` (new, copied) | Hub UI; `src/lib/{care,scoring,journey,handoff,orchestrator,conversation,analytics,prd-metrics,merchant-map,merchant-activity}.ts`, `src/mocks/**`, `src/services/incidents.ts`, `server/`, `tests/`, `db/`, `drizzle/`, `*.test.ts` deleted by T5; `src/services/api.ts` rewritten; `src/services/{sse,turn,voice}.ts` (+ tests) `git mv`d from `web/src` in T5; `src/services/call.ts` (new, T6) |
| `hub/nginx.conf.template`, `hub/tsconfig.json`, `hub/src/arch.test.ts` (new) | gateway; Hub tsconfig (excludes `*.test.ts`); layering test |
| `shared/src/{config,segment,journey,escalation,applyEnrich,types,api,index}.ts`, `shared/src/{sentiment,handoff,stage}.ts` (new) | R39 values + `cfg` param; sentiment, SLA, stage |
| `services/http/` (new pkg `@mca/http`) | `app.ts`, `guard.ts` (moved from `server/src`), `internal.ts` |
| `services/data/` (new pkg `@mca/data`) | `migrations/001_init.sql`, `src/{db,migrate,index}.ts`, `src/repos/{merchants,profile,calls,handoffs,incidents,settings,audit,views}.ts`, `src/routes/{public,internal}.ts`, `seed/{loc29.json,heroes.ts,seed.ts}`, `seed/export-hub.ts` (run once in T4, deleted in T5) |
| `services/ai/` (new pkg `@mca/ai`) | moved from `server/src`: `llm.ts`, `prompts.ts`, `tools.ts`, `tts.ts`, `kb/`, `agents/`, `callService.ts`, `routes.ts`, `index.ts`, `eval/`; new `dataPort.ts`, `data.testkit.ts` (in-process data app for tests/eval) |
| `server/` | deleted (moved) |
| `web/` | deleted in T5 (call modules moved to `hub/src/services/`) |
| `seed/generate.ts`, `seed/personas.json` | hero ids `M-H0000x` |
| `Dockerfile`, `docker-compose.yml` (new), `README.md`, `package.json`, `vitest.config.ts`, `.gitignore`, `.gcloudignore` | 3 targets, compose, docs; ignore files re-pointed to `services/ai/src/kb/kb.json` (T3) |

---

### Task 1: Vendor the Hub + workspace + gateway (Hub still on its in-browser mock) — 1.5 h

The demo works at the end of this task: the Hub UI runs from our repo, unchanged, behind nginx. Our old server still serves `/api` for now.

**Files:**
- Create: `hub/` (copied), `hub/nginx.conf.template`, `hub/vite.config.ts` (rewritten), `hub/tsconfig.json` (modify the copied file: exclude tests)
- Modify: `package.json` (workspaces), `vitest.config.ts`, `.gitignore`
- Test: `npm run build -w hub` succeeds; manual load.

**Interfaces:** Produces the `@mca/hub` workspace; `npm run build -w hub` → `hub/dist`.

- [ ] **Step 1: Copy (from the repo root):**
```bash
SRC=../Archive/hackathon/hackathon
rsync -a --exclude node_modules --exclude dist --exclude .wrangler --exclude .git --exclude __MACOSX --exclude qa \
  --exclude .openai --exclude tsconfig.tsbuildinfo --exclude package-lock.json --exclude scripts --exclude server \
  --exclude db --exclude drizzle --exclude drizzle.config.ts --exclude tests --exclude docs/merchant-care-hub-ui-spec.md \
  "$SRC"/ hub/
```
  Keep `hub/docs/prd-change-checklist.md` (it is the R39 value source).
- [ ] **Step 2: `hub/package.json`:** set `"name": "@mca/hub"`. Scripts become `{"dev": "vite", "build": "tsc -p tsconfig.json && vite build"}`. Remove `drizzle-kit`, `drizzle-orm`, `esbuild`, `wrangler`, `vitest` (root vitest runs hub tests) from devDependencies. Keep `@faker-js/faker` until T5 (T4's export needs it). Add `"@mca/shared": "*"` to `dependencies` (type imports from T5 on).
  **`hub/tsconfig.json`:** set `"exclude": ["src/**/*.test.ts"]` (the rsync drops `tests/`, so `api.test.ts` would fail `tsc` on `../../tests/incident-fixture`; vitest still runs the tests).
- [ ] **Step 3: `hub/vite.config.ts`:**
```ts
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// dev: same paths as the nginx gateway
export default defineConfig({ plugins: [react()], base: "/", server: { port: 5173, proxy: {
  "/api/ai": { target: "http://127.0.0.1:8082", changeOrigin: true },
  "/api/v1": { target: "http://127.0.0.1:8081", changeOrigin: true } } } });
```
- [ ] **Step 4: Root `package.json`:** `"workspaces": ["shared", "server", "web", "hub"]`. Root `build` script: `npm run build -w hub && npm run build -w web`. `vitest.config.ts` `include` += `"hub/src/**/*.test.ts"`. In this task, exclude the Hub's own tests: `exclude: ["hub/src/lib/**", "hub/src/mocks/**", "hub/src/services/**"]` (they are deleted in T5).
- [ ] **Step 5: Install + build:** `npm install` (root) then `npm run build -w hub`. If `tsc` fails on Hub code, fix only type errors (note each in the report). Do not change logic.
  **One logic exception (temporary, deleted with `api.ts` in T5):** in `hub/src/services/api.ts` `snapshot()`, make the shared-incidents fetch non-fatal: `const remote = await getSharedIncidents().catch(() => ({ incidents: [], serverTime: "" }));` (nothing serves `/api/incidents` in T1, and `useData()` would otherwise render `ErrorState` on every page).
- [ ] **Step 6: `hub/nginx.conf.template`** (nginx:alpine runs envsubst on `/etc/nginx/templates/*.template`):
```nginx
server {
  listen ${PORT};
  root /usr/share/nginx/html;
  location = /healthz { return 200 'ok'; }
  location /internal/ { return 404; }
  location /api/ai/ {
    proxy_pass ${AI_URL};            # e.g. http://ai:8082  (NO trailing slash/path on AI_URL and DATA_URL: `proxy_pass https://x/` would rewrite /api/ai/... to /...)
    proxy_set_header Host $proxy_host; proxy_ssl_server_name on;
    proxy_set_header X-Forwarded-For $http_x_forwarded_for;   # pass the Cloud Run LB's value through unchanged
    proxy_http_version 1.1; proxy_buffering off; proxy_read_timeout 120s;   # SSE call turns
  }
  location /api/ {
    proxy_pass ${DATA_URL};
    proxy_set_header Host $proxy_host; proxy_ssl_server_name on;
    proxy_set_header X-Forwarded-For $http_x_forwarded_for;   # same: req.ip must be the real client (S14)
  }
  location / { try_files $uri /index.html; }
}
```
  Both services set `trust proxy` to 2 hops behind the gateway on Cloud Run (LB + nginx), see T8.
- [ ] **Step 7: Manual check:** `npm run dev -w hub`. Every page loads with its mock data; the incidents list is empty until T7 (the `.catch` above). `/incident-console` shows no shared incidents (expected until T7).
- [ ] **Step 8: Commit:** `- Phase3 T1: vendor Lộc's Hub as hub/ workspace (UI only, Cloudflare/D1 dropped), nginx gateway template`

---

### Task 2: R39 rule values in `shared/` (single engine, `cfg` param) — 2 h

**Files:**
- Create: `shared/src/sentiment.ts`, `shared/src/handoff.ts`, `shared/src/stage.ts`, matching `*.test.ts`
- Modify: `shared/src/{config,segment,journey,escalation,applyEnrich,types,index}.ts`, `shared/src/{config,segment,journey,escalation}.test.ts`, `seed/generate.ts`, `seed/personas.json`, `seed/generate.test.ts`, `server/src/prompts.ts`, `server/src/agents/call.ts` (SLA text from the table), `server/eval/cases.ts`, every test that names `M-000001..3`
- Test: shared unit tests, `npx tsc -p server --noEmit`, Haiku eval row 1.

**Interfaces:**
- Produces: `type RuleConfig` (mutable shape of `CONFIG`), `segment(m, now, cfg?)`, `planTouch(m, now, cfg?)`, `checkEscalation(i, cfg?)`, `sentimentFrom(touches, now, cfg?)`, `slaFor(to, cfg?) → {minutes, team, escalateTo}`, `stageOf(m, now)`, `TouchTrigger` + `"battery_low"`, `MerchantProfile.lastNegativeAt?/salutation?/province?/industry?`.
- Consumes: nothing new.

- [ ] **Step 1: `config.ts`** — replace with:
```ts
export const CONFIG = {
  useAgeRule: true, ageThreshold: 65, rareAppDays: 1,        // R39: S2 on for the demo (PRD: legal before pilot)
  failureThreshold: 2, foThreshold: 1, successThreshold: 2, frequentAppDays: 14, historyDays: 180,
  callWindow: { startHour: 8, endHour: 21 },
  maxProactiveCalls30d: 2,                                     // PRD FR-14 (Hub's 4 rejected, R39)
  cadenceDays: { positive: 60, neutral: 30, negative: 7 }, negativeRetryDays: 14,
  sentiment: { windowDays: 180, latest: 3 },
  amountHandoffThreshold: 1_000_000,
  maxCallMinutes: 4, lowConfidence: 0.7,
  lifecycle: { mapReminderDays: 2, firstTxnCheckDays: 3 },
  recoveryWindowHours: { min: 24, max: 72 },
  anomaly: { simExpiringDays: 7, txnDropPct: 40, batteryLowPct: 20 },
  slaMinutes: { CS_PAYMENT: 30, RISK: 15, CS: 120, RETENTION: 1440, FO: 2880, TELESALE: 240, INCIDENT_P1: 15 },
};
export type RuleConfig = typeof CONFIG;
```
- [ ] **Step 2: Engine functions take `cfg: RuleConfig = CONFIG`** and read only `cfg`:
  - `segment.ts`: `ageRule = cfg.useAgeRule && age >= cfg.ageThreshold && m.appOpenDays30 <= cfg.rareAppDays`; `inAppActive = in_app && appOpenDays30 >= cfg.frequentAppDays`; `fail180 >= cfg.failureThreshold || foVisits180 >= cfg.foThreshold`; `success180 >= cfg.successThreshold`; near-threshold checks become `fail180 === cfg.failureThreshold`, `success180 === cfg.successThreshold`, `appOpenDays30 <= cfg.frequentAppDays + 1`, `appOpenDays30 === cfg.frequentAppDays - 1`. Reason texts use the cfg numbers.
  - `journey.ts`:
    - txn drop: `last7 < (last30 / 30) * 7 * (1 - cfg.anomaly.txnDropPct / 100)`; reason "Giao dịch 7 ngày giảm ≥ 40% so với thói quen".
    - new `battery_low` after `sim_expiring`: `m.device.batteryPct <= cfg.anomaly.batteryLowPct` → "Pin loa còn ≤ 20%".
    - nurturing cadence: `const neg = m.sentimentHistory === "negative"; const retry = neg && m.lastNegativeAt && m.lastProactiveTouchAt && m.lastProactiveTouchAt > m.lastNegativeAt; const cadence = retry ? cfg.negativeRetryDays : cfg.cadenceDays[m.sentimentHistory];`
    - delete the fixed-7-days `shortcut:` comment.
    - `nextNurtureAt(m, cfg?)` uses the same cadence.
  - `escalation.ts`: `i.amount > cfg.amountHandoffThreshold`.
  - `applyEnrich.ts`: pass `cfg` through to `segment`.
- [ ] **Step 3: New pure helpers:**
```ts
// sentiment.ts — checklist: 3 latest experiences in 180 days
export function sentimentFrom(t: { at: string; sentiment: Sentiment | null }[], now: Date, cfg: RuleConfig = CONFIG): { value: Sentiment; lastNegativeAt?: string } {
  const win = t.filter(x => x.sentiment && now.getTime() - new Date(x.at).getTime() <= cfg.sentiment.windowDays * 86400000).sort((a, b) => b.at.localeCompare(a.at));
  const last = win.slice(0, cfg.sentiment.latest);
  const value: Sentiment = last.some(x => x.sentiment === "negative") ? "negative" : last.length >= 2 && last.every(x => x.sentiment === "positive") ? "positive" : "neutral";
  return { value, lastNegativeAt: win.find(x => x.sentiment === "negative")?.at };
}
// handoff.ts — PRD PIC table (FR-21)
const TEAM: Record<keyof RuleConfig["slaMinutes"], [string, string]> = { CS_PAYMENT: ["CS thanh toán", "Trưởng nhóm CS"], RISK: ["Risk", "Trưởng nhóm Risk"], CS: ["CS", "Trưởng nhóm CS"],
  RETENTION: ["Retention", "Trưởng nhóm Retention"], FO: ["FO khu vực", "Quản lý FO vùng"], TELESALE: ["Telesale", "Trưởng nhóm CS"], INCIDENT_P1: ["Ops trực", "Trưởng ca Ops"] };
export const slaFor = (to: keyof RuleConfig["slaMinutes"], cfg: RuleConfig = CONFIG) => ({ minutes: cfg.slaMinutes[to], team: TEAM[to][0], escalateTo: TEAM[to][1] });
export const slaText = (min: number) => min < 60 ? `trong ${min} phút` : `trong ${min / 60} giờ`;
// stage.ts — Hub lifecycle label from our lifecycle + txns
export function stageOf(m: MerchantProfile, now: Date): Stage { /* no deliveredAt → ORDERED; !mappedAt → UNMAPPED; !firstTxnAt → MAPPED_NO_TXN;
  firstTxn ≤ 7d → ACTIVATED; churnedAt → CHURNED; 0 txns 30d → DORMANT; txn_drop trigger → AT_RISK; else ACTIVE */ }
```
  Add `Stage` to `types.ts`. Add optional `lifecycle.deliveredAt?` and `lifecycle.churnedAt?` (`stageOf` reads both).
  In `call.ts`, the `SLA` record → `slaText(slaFor(to).minutes)` (TELESALE becomes "trong 4 giờ" instead of "trong hôm nay": accepted, matches the table).
- [ ] **Step 4: Prompt uses call-time rules (R31):** `staticSystem(kbText, rules: RuleConfig = CONFIG)` reads `rules.amountHandoffThreshold` / `rules.maxCallMinutes`. `CallTurnRequest` gains `rules?: RuleConfig`, which is passed to `staticSystem` and `checkEscalation`. `CallState` stores `rules` frozen at `openTurn`. In this task `openTurn` sets `rules: CONFIG`; T3 reads them from the agent context.
- [ ] **Step 5: Hero ids:** `seed/generate.ts` heroes → `M-H00001` (Cơm Tấm Cô Ba), `M-H00002` (Tạp Hóa Minh Anh), `M-H00003` (Trà Sữa Mây). Re-key `seed/personas.json`. `sed -i 's/M-00000\([123]\)\b/M-H0000\1/g'` over `server/src/*.test.ts`, `seed/*.test.ts`, `server/eval/*.ts`. Check each hit by hand: some tests use `M-000002` as "any merchant".
- [ ] **Step 6: Tests** (append/replace):
```ts
// config.test.ts — R39 values are the defaults
it("R39 defaults", () => { expect(CONFIG).toMatchObject({ useAgeRule: true, rareAppDays: 1, frequentAppDays: 14, amountHandoffThreshold: 1_000_000,
  maxProactiveCalls30d: 2, callWindow: { startHour: 8, endHour: 21 }, negativeRetryDays: 14, anomaly: { txnDropPct: 40, batteryLowPct: 20 } }); });
// segment.test.ts
it("S2: ≥65 tuổi và mở app ≤1 ngày → C", () => expect(segment(makeMerchant({ ownerBirthYear: 1955, appOpenDays30: 1, selfServe: { success180: 1, fail180: 0, foVisits180: 0 } }), NOW).rule).toBe("S2"));
it("S2 không áp khi mở app 2 ngày", () => expect(segment(makeMerchant({ ownerBirthYear: 1955, appOpenDays30: 2, selfServe: { success180: 1, fail180: 0, foVisits180: 0 } }), NOW).rule).not.toBe("S2"));
it("S4 cần ≥14 ngày", () => { expect(segment(makeMerchant({ purchaseChannel: "in_app", appOpenDays30: 13, selfServe: { success180: 1, fail180: 0, foVisits180: 0 } }), NOW).group).toBe("B");
  expect(segment(makeMerchant({ purchaseChannel: "in_app", appOpenDays30: 14, selfServe: { success180: 1, fail180: 0, foVisits180: 0 } }), NOW).rule).toBe("S4"); });
it("cfg tắt tuổi → bỏ S2", () => expect(segment(makeMerchant({ ownerBirthYear: 1955, appOpenDays30: 0, selfServe: { success180: 1, fail180: 0, foVisits180: 0 } }), NOW, { ...CONFIG, useAgeRule: false }).rule).not.toBe("S2"));
// escalation.test.ts
it("1.000.001đ → CS_PAYMENT, 1.000.000đ thì không", () => { expect(checkEscalation({ ...base, amount: 1_000_001 })?.to).toBe("CS_PAYMENT"); expect(checkEscalation({ ...base, amount: 1_000_000 })).toBeNull(); });
// journey.test.ts
it("gọi được tới 20:59, 21:00 thì ngoài khung", ...);   // vnHour 20 → ai_call; 21 → skipped outside_call_window
it("pin ≤20% → battery_low", ...);
it("giảm 40% → txn_drop; giảm 30% thì không", ...);
it("tiêu cực: lần đầu sau 7 ngày, đã gọi lại sau tiêu cực → 14 ngày", ...);
it("trần 2 cuộc/30 ngày vẫn giữ (FR-14)", ...);          // existing cap test, unchanged expectation
// sentiment.test.ts: [neg, pos, pos] → negative; [pos, pos] → positive; [pos] → neutral; neg 200 days ago ignored
// handoff.test.ts: slaFor("CS_PAYMENT").minutes === 30; slaText(30) === "trong 30 phút"; slaText(120) === "trong 2 giờ"
```
  Replace the old `config.test.ts` assertions (`useAgeRule false`, `5_000_000`). Update every test whose expectation depended on 20:00, ≤2 days, ≥10 days or the 0.5 ratio. List each changed test in the report.
- [ ] **Step 7: Re-derive eval labels (R39, documented).** `SEGMENT_CASES` labels are human labels. A label changes only when the new written rule says so. Run `npx tsx -e` with a print of each case under the new `CONFIG`, then:
  - "Mua in-app, mở app 11 ngày, tự xử lý 1" → **B** (S4 now needs ≥14; S3 needs 2 successes).
  - Any case whose `neutral` + patch has age ≥65 and `appOpenDays30 ≤ 1`: re-label to C only if the description names the elderly owner. Otherwise add `ownerBirthYear: 1990` to its patch, so the case keeps testing what its description says.
  - Add two cases: "Chủ 70 tuổi, mở app 1 ngày, 1 lần tự xử lý" → C, "Chủ 70 tuổi, mở app 5 ngày, 1 lần tự xử lý" → B.
  - Add a header comment in `cases.ts`: `// R39 (27/11): labels re-derived for S4 ≥14 days and S2 on (≤1 day); changed: <list>`.
  - Thresholds unchanged.
- [ ] **Step 8: Run:** `npx vitest run && npx tsc -p server --noEmit && npx tsc -p web --noEmit` → PASS. Then `CLAUDE_MODEL=claude-haiku-5-5 EVAL_ONLY= npm run eval` and paste rows 1 and 2 (row 1 deterministic; row 2 checks the 1M prompt text did not break "tiền về chưa").
- [ ] **Step 9: Commit:** `- Phase3 T2: R39 rule values in shared CONFIG (1M handoff, S2 ≤1d on, S4 ≥14d, 40% drop, battery, 8–21 window, sentiment 3-latest/180d, 14d negative retry, SLA table), cfg param, hero ids M-H0000x, eval labels re-derived`

---

### Task 3: Split `server/` into `services/data` + `services/ai` behind the internal API (same behaviour, old schema) — 3 h

Move code, don't rewrite it. Data keeps the Phase 2 `db.ts` (merchant JSON rows) in this task so the split is testable alone. T4 swaps the storage.

**Files:**
- Create: `services/http/{package.json,tsconfig.json,src/app.ts,src/guard.ts,src/internal.ts}` (moved app/guard), `services/data/{package.json,tsconfig.json,src/index.ts,src/routes/public.ts,src/routes/internal.ts}`, `services/ai/{package.json,tsconfig.json,src/dataPort.ts,src/data.testkit.ts}`
- Move (`git mv`): `server/src/{db.ts,db.test.ts,portal.ts,portal.test.ts}` → `services/data/src/` (`portal.ts` → `routes/public.ts`); `server/src/{llm*,prompts.ts,tools*,tts.ts,kb/,agents/,callService.ts,routes*.ts,index.ts}` + `server/eval/` → `services/ai/src/` and `services/ai/eval/`; `server/src/app.test.ts` → `services/http/src/`
- Modify: `.gitignore`, `.gcloudignore`, `services/ai/src/kb/build-kb.ts`, `vitest.config.ts`, root `package.json` workspaces (`["shared","services/http","services/data","services/ai","web","hub"]`), scripts (`eval` → `tsx services/ai/eval/run.ts`, `kb` path)
- Test: all moved tests green; new `services/data/src/internal.test.ts`, `services/ai/src/dataPort.test.ts`.

**Interfaces:**
- Produces:
```ts
// services/ai/src/dataPort.ts
export interface AgentContext { profile: MerchantProfile; plan: Touch | null; skipped?: string; rules: RuleConfig; now: string }
export interface StoredCall { merchantId: string; seq: number; ended: boolean; agentState: AgentState; finished?: CallFinished }
export interface TurnCommit { expectedSeq: number; merchantId: string; direction: "outbound" | "inbound"; trigger: string; reason: string; startedAt: string;
  agentState: AgentState; lines: CallRecord["transcript"]; actions: ToolAction[]; ended: boolean; patch: { deviceReset?: true; doNotCall?: { reason: string } } }
export interface DataPort {
  context(merchantId: string, direction: "outbound" | "inbound"): Promise<AgentContext | null>;
  getCall(id: string): Promise<StoredCall | null>;
  commitTurn(id: string, t: TurnCommit): Promise<{ seq: number }>;         // throws CallError(409, "stale_seq"|"call_ended")
  finish(id: string, f: { enrich: EnrichResult; enrichFailed: boolean; handoff?: Handoff }): Promise<CallFinished>;
  transcript(id: string): Promise<{ transcript: CallRecord["transcript"]; actions: ToolAction[]; trigger: string; direction: "outbound" | "inbound"; startedAt: string } | null>;
}
export type AgentState = { profile: MerchantProfile; rules: RuleConfig; now: string; llmMessages: TurnMsg[]; verified: boolean; verifyFails: number; misunderstandCount: number; handoff?: Handoff };
export function httpPort(baseUrl: string, token: string): DataPort;   // fetch + x-internal-token; 404 → null; 409 → CallError
```
  There is **no in-memory port** (it would duplicate the data-service `finish` logic). `services/ai` tests and eval run `httpPort` against the real data app in process:
```ts
// services/ai/src/data.testkit.ts (skipped by the T5 arch test; may import the data app)
export async function startData(now: () => Date): Promise<{ port: DataPort; db: Db; close(): void }>;  // openDb(":memory:", now) → createDataApp(...).listen(0) → httpPort(`http://127.0.0.1:${p}`, "t")
```
- Consumes: `@mca/shared` (`RuleConfig`, T2).

- [ ] **Step 0: path fixes after the moves (do these in the same step as the `git mv`s).**
  - `.gitignore`: `server/src/kb/kb.json` → `services/ai/src/kb/kb.json`; `.gcloudignore:2` `!server/src/kb/kb.json` → `!services/ai/src/kb/kb.json`. `git mv` carries the untracked `kb.json` to the new path, where it would no longer be ignored (R10).
  - `kb/build-kb.ts:7` xlsx path: one more `../`; `eval/run.ts:15` kb path likewise.
  - `services/data/src/db.ts` imports `../../../seed/generate.js` (one more `../`).
  - `services/http` gets a `tsconfig.json` (same shape as the other packages) and is included in `npx tsc -p services/http --noEmit`.
- [ ] **Step 1: `@mca/http`.** Move `app.ts` and `guard.ts`. `guard()` gains an option `llm?: RegExp` (daily cap applies only when set). Data passes none; ai passes the Phase 2 regex re-rooted to `^\/(calls\/turn|merchant-sim|segment\/explain|incidents\/draft|calls\/[^/]+\/end)$`. `createApp` drops `staticDir` (the gateway serves the UI), adds `mount: string` (`"/api/v1"` or `"/api/ai"`) and an optional `internal?: (r) => void` mounted at `/internal/v1` behind `internal.ts`:
```ts
export const internalAuth = (token: string): RequestHandler => (req, res, next) =>
  token && req.header("x-internal-token") === token ? next() : res.status(401).json({ error: "internal_token" });
```
  `INTERNAL_TOKEN` is required at boot by both services (throw if missing, like `ACCESS_CODE`). Internal routes skip the access-code guard and the per-minute limit.
- [ ] **Step 2: callService on the port.** Edit `callService.ts` in place:
  - `CallDeps = { port: DataPort; llm; kb }`.
  - `openTurn` becomes `async`: a stored call → the same `call_mismatch` / `call_ended` / `stale_seq` checks (from `StoredCall`). New call → `const ctx = await port.context(merchantId, direction)` (null → 404). Outbound → `ctx.plan?.channel === "ai_call"` or 409 `no_call_planned`. Then build the state with `profile: ctx.profile`, `rules: ctx.rules`, `now: ctx.now` (R31: frozen).
  - `runTurn`: `const live = (await port.context(c.merchantId, c.direction))!.profile` before the turn (tools read live device/flags, as in Phase 2). It passes `rules: c.agentState.rules` into `runCallTurn`. Commit = `port.commitTurn(callId, {...})` built from the same fields the old `next` had, with `patch: { deviceReset: end.patch.device ? true : undefined, doNotCall: end.patch.flags?.doNotCall && !live.flags.doNotCall ? { reason: why } : undefined }`. A busy turn still commits nothing (R18).
  - `finishCall`: `port.getCall` → if `finished` return it. Else `port.transcript` → Enrich (`enrichFailed` fallback I1 unchanged) → `port.finish(...)`.
  - `withLock` stays in-process.
- [ ] **Step 3: `routes.ts` (ai)** personas: `../../../seed/personas.json` (from `services/ai/src`), and **throw at boot if missing** (like the KB check); `eval/run.ts:71` gets the same `../../../seed/personas.json`. Keeps `/calls/turn` (renamed from `/call/turn`), `/calls/:id/end`, `/merchant-sim` (reads `port.transcript` + `port.context`), `/segment/explain` (`port.context(id,"inbound").profile`), `/incidents/draft`, `/tts`. Delete `GET /calls/:id` (moves to data). Delete `registerPortal`/`openDb` from ai.
- [ ] **Step 4: Data internal routes (`routes/internal.ts`)** over the Phase 2 `Db`:
  - `GET /agent-context/:id` → `const d = planTouch(m, demoNow(), rules); res.json({ profile: m, plan: d.touch, skipped: d.skipped, rules, now: demoNow().toISOString() })`, with `rules = settings.get()` (`plan`, not `touch`, matches `AgentContext` and the test below). In T3 that is `CONFIG`, because the settings table comes in T4.
  - `GET /calls/:id`.
  - `PUT /calls/:id/turn`: one `db.tx`. Seq check: stored `seq !== expectedSeq` → 409 `stale_seq`; ended → 409 `call_ended`. then apply the patch (`deviceReset` → `device.soundboxOnline=true, offlineSinceDays=0`; `doNotCall` → **re-check `flags.doNotCall` inside this tx** (the ai-service read `live` before its LLM await), and only if not yet set write the flag + `dnc_on` audit "Agent: …"), then store the call with the appended transcript/actions.
  - `POST /calls/:id/finish`: the Phase 2 `finishCall` transaction body, unchanged, with `e` from the body.
  - Public `GET /calls/:id` moves here (`CallView`).
- [ ] **Step 5: Tests.**
  - Move `routes.test.ts` to ai. The app is built on `const kit = await startData(() => NOW)` (`httpPort` against the real in-process data app), not on an in-memory port. Assertions that read `db.getMerchant(...)`, `db.getCall`, `db.listAudit` read `kit.db` directly; the assertions on `GET /api/calls/:id` and `/api/handoffs` hit the data app at `/api/v1/…`. R18, US-08, I1 and FR-19 keep their meaning. Fix paths `/api/call/turn` → `/api/ai/calls/turn`.
  - New `services/data/src/internal.test.ts`:
```ts
const app = createDataApp({ db: openDb(":memory:", () => NOW), accessCode: "x", internalToken: "t" });
const I = { "x-internal-token": "t" };
it("internal cần token", async () => { await request(app).get("/internal/v1/agent-context/M-H00001").expect(401); });
it("/internal không qua access code public", async () => { await request(app).get("/api/v1/merchants").set(I).expect(401); });
it("agent-context: profile + plan + rules", async () => {
  const b = (await request(app).get("/internal/v1/agent-context/M-H00001?direction=outbound").set(I).expect(200)).body;
  expect(b.profile.id).toBe("M-H00001"); expect(b.plan.channel).toBe("ai_call"); expect(b.rules.amountHandoffThreshold).toBe(1_000_000);
});
it("turn commit: seq + DNC audit trong 1 tx; seq cũ → 409", async () => {
  const body = { expectedSeq: 0, merchantId: "M-H00001", direction: "inbound", trigger: "inbound", reason: "r", startedAt: NOW.toISOString(), agentState: {}, lines: [{ role: "merchant", text: "đừng gọi nữa" }], actions: [], ended: true, patch: { doNotCall: { reason: "khách bận" } } };
  expect((await request(app).put("/internal/v1/calls/c1/turn").set(I).send(body).expect(200)).body.seq).toBe(1);
  await request(app).put("/internal/v1/calls/c1/turn").set(I).send(body).expect(409);
  expect((await request(app).get("/api/v1/dnc").set("x-access-code", "x")).body.items[0]).toMatchObject({ id: "M-H00001", doNotCall: true });
});
it("finish idempotent", async () => { /* 2nd POST /finish deep-equals the 1st body; `SELECT count(*) FROM handoffs WHERE call_id = ?` = 1 */ });
```
  - New `services/ai/src/dataPort.test.ts`: `startData(...)` (`httpPort` against the data app listening on port 0). One full turn with a stub LLM (reuse the `routes.test.ts` stub) → `GET /api/v1/calls/:id` shows the transcript. This is the contract test for both ports.
- [ ] **Step 6: Run** `npx vitest run && npx tsc -p services/data --noEmit && npx tsc -p services/ai --noEmit` → PASS. Run Haiku smoke (`services/ai/src/llm.smoke.ts`) once with both services up (`DATA_URL=http://127.0.0.1:8081`). Check `git check-ignore services/ai/src/kb/kb.json` prints the path (R10).
- [ ] **Step 7: Commit:** `- Phase3 T3: split server into data-service (REST + internal API) and ai-service (Claude agent via DataPort, no DB access); @mca/http guard/app/internal token`

---

### Task 4: Designed schema, migrations, repositories, seed (Lộc's 29 + 3 heroes) — 4 h

**Files:**
- Create: `services/data/migrations/001_init.sql`, `services/data/src/migrate.ts`, `services/data/src/repos/{merchants,profile,calls,handoffs,incidents,settings,audit}.ts`, `services/data/seed/{export-hub.ts,loc29.json,heroes.ts,seed.ts}`, tests `services/data/src/{migrate,profile,seed}.test.ts`
- Modify: `services/data/src/db.ts` (now: open + migrate + `tx` + repo wiring; default path `join(tmpdir(), "mca-p3.db")`, not the Phase 2 `mca.db`), `routes/{public,internal}.ts` (call repos), `shared/src/api.ts` (DTOs: `MerchantRow`, `Merchant360`, `HandoffRow`, `DashboardView`, `DeviceView`, `TouchpointView`, `IncidentView`, `User`, `MerchantFlag`)
- Delete: the Phase 2 JSON-row schema (`merchants.json` column, `calls.json`)

**Interfaces:**
- Produces: `openDb(path, now) → { tx, reset, repos: { merchants, profile, calls, handoffs, incidents, settings, audit } }`; `profile.get(id) → MerchantProfile | undefined` (assembled), `profile.list()`; `settings.get(): RuleConfig`, `settings.put(rules, by, reason)`.
- Consumes: T2 engine (`segment`, `planTouch`, `sentimentFrom`, `stageOf`, `slaFor`).

- [ ] **Step 1: `001_init.sql`.** One `CREATE TABLE` per row of §Data model, with `FOREIGN KEY … ON DELETE CASCADE` on child tables, `CHECK` constraints on enums (`grp IN ('A','B','C')`, `status IN (…)`, `sentiment IN ('positive','neutral','negative')`), indexes `transactions(merchant_id, at)`, `touchpoints(merchant_id, at)`, `care_events(merchant_id, at)`, `handoffs(status, sla_due_at)`, `calls(merchant_id, started_at)`. `PRAGMA foreign_keys = ON` is executed by `openDb` (per connection), not in the file.
- [ ] **Step 2: `migrate.ts`** (≈15 lines): create `schema_migrations`; read `migrations/*.sql` sorted; apply each unapplied file in `tx`; insert its version. Test: applying twice is a no-op; `schema_migrations` has `001`.
- [ ] **Step 3: `repos/profile.ts`: the assembler (the only place a `MerchantProfile` is built).**
```ts
export function profileOf(db: DatabaseSync, id: string, now: Date, cfg: RuleConfig): MerchantProfile | undefined
```
  It reads:
  - the merchant row and its flags (`do_not_call` / `holdout` / `suspected_fraud`); `contactPreference.doNotCall` (if the seed carries it) is OR-ed into `flags.doNotCall`;
  - the override → `groupOverride`;
  - `care_events` inside `cfg.historyDays` → `selfServe` counts;
  - devices → worst device (`soundboxOnline = all online`; `offlineSinceDays = floor((now - min offline_since)/day)`; `simExpiresInDays` = min; `batteryPct` = min);
  - transactions with `at >= now − 30 d` (not "last 200": Lộc's ledger is 10–29 receipts/day, so 200 rows cover ~7–10 days and `txn_drop`/`AT_RISK` could never trigger);
  - the active incident affecting the merchant (status NOTIFYING/MITIGATED, via `incident_merchants`) → `openIncident {id, title, approvedMessage, etaText}`;
  - the latest `resolved_at` → `lastIncidentClosedAt`;
  - `touchpoints` → `sentimentFrom(...)` (`sentimentHistory`, `lastNegativeAt`), `lastProactiveTouchAt` (latest proactive), and `callLog` (the last 10 touchpoints with `call_id`, mapped to `CallRecord` with `trigger`, `direction`, `startedAt`, `enrich.summary`);
  - lifecycle columns.

  Then it sets `segment = segment(p, now, cfg)`.
  Tests (`profile.test.ts`, seeded in-memory):
  - DNC flag row → `flags.doNotCall`;
  - 2 `guidance_failed` events in 180 days + 1 at 200 days → `fail180 === 2`;
  - a touchpoint list [neg 3d, pos 10d] → `sentimentHistory "negative"`, `lastNegativeAt` = 3d;
  - two devices, one offline → `soundboxOnline false`;
  - an override row → `segment.group` = override.
- [ ] **Step 4: Other repos** (thin SQL, each ≤ 60 lines):
  - `merchants`: `rows(now, cfg, filter)` → `MerchantRow[]`. Built from `profileOf` + `planTouch` + `stageOf` + txn7d/avg28d SQL + `openHandoffs` count; `needsReview = confidence < cfg.lowConfidence && !overridden`. Also `lookup(q)`, `setGroup`, `setDnc`, all writing audit.
  - `calls`: `get`, `view`, `commitTurn`, `finish`, `list`. `finish` = assemble profile → `applyEnrich` → diff into rows (§API ai→data).
  - `handoffs`: `add(h)` sets `sla_due_at`/`escalate_to` from `slaFor`. `list(openOnly, team?, now)` first runs `escalateOverdue(now)`: an open row whose `sla_due_at < now` and `escalated_at IS NULL` gets `escalated_at` + a notification `{recipients: [team, escalateTo], message: "<id> quá SLA chưa nhận; tự leo thang."}`, inside `tx`, once. Also `take`, `done`.
  - `incidents`: T7.
  - `settings`: `get()` = row JSON merged over `CONFIG` (new keys get defaults); `put` validates with the zod schema `RuleConfigSchema` (ints, ranges: `maxProactiveCalls30d` 1–2 theo FR-14, `amountHandoffThreshold` 100k–50M, hours 0–23 with `startHour < endHour`) and writes an audit row with before/after.
  - `audit`: `add`, `list(entity?, id?)`.
- [ ] **Step 5: Seed export (run once, dev only).** `services/data/seed/export-hub.ts` imports `../../../hub/src/mocks/db.ts` and writes `loc29.json` in **our** domain shape. It is a reviewed mapping, not a port of the Hub's rules:

| Hub source | Our row |
|---|---|
| `Merchant.{id,storeName,ownerName,salutation,phoneMasked,industry,province,area,address,birthYear}` | `merchants.*` (`area` → `district`); `phone` = `"09" + id digits` (fake); `id_last4` = `String(1000 + (n * 7919) % 9000)` |
| `milestones.{orderedAt,deliveredAt,mappedAt,firstTxnAt,churnedAt}` | `purchased_at` (= orderedAt), `delivered_at`, `mapped_at`, `first_txn_at`, `churned_at` |
| `careData.purchasedInApp` / `Device.order.channel` | `purchase_channel` (`in_app` / `sale` / `marketplace` for ECOM+PARTNER) |
| distinct `careData.events` OPEN days in 30d (anchor) | `app_open_days30` |
| `careData.learning` GUIDANCE_FAILED / SELF_SUCCESS / FO_REQUIRED, + `careData.events` SELF_RESET/MONI/CHANGE_ACCOUNT/FAQ SUCCESS | `care_events` guidance_failed / self_success / fo_visit (keep `at`) |
| `flags`, `contactPreference.doNotCall` | `merchant_flags` (DO_NOT_CALL (either source), HOLDOUT, HIGH_VALUE, OPEN_COMPLAINT, CHURN_INTENT; SUSPENDED → suspected_fraud; INCIDENT_AFFECTED dropped: derived from incidents) |
| `careOverride` | `group_overrides` |
| `devices` | `devices` (sim expiry, battery, online, last heartbeat; `offline_since` = last heartbeat when offline) |
| `transactionsFor(m)` daily ledger (90 d) | `loc29.json` keeps `{offsetMin, count, amount}` per day; `seed.ts` expands to `transactions`: `count` receipts of 35.000đ per day at deterministic minutes (09:00 + k·(600/count) min), status success |
| `touchpoints` | `touchpoints` (channel lower-cased, `proactive`, `outcome`, `summary`, `sentiment` from `careData.sentiments` by `sourceCallId`, else null) |
| `calls` (history) | `calls` (source `seed`) + `call_lines` (speaker AI → agent, MERCHANT → merchant; HUMAN_AGENT dropped) |
| `incidents` (5) | `incidents` + `incident_merchants` + `incident_events` (timeline); the message maps to `approved_message` = `message.aiScript`, `soundbox_text`, inapp |
| `tasks` with `handoff` | `handoffs` (kind → `to_team`: PAYMENT→CS_PAYMENT, FRAUD→RISK, COMPLAINT→CS, HKD→CS, RETENTION→RETENTION, FIELD_HELP→FO, GENERAL→TELESALE, P1_INCIDENT→INCIDENT_P1) |
| `users` (demo-users) | `users` |

  Every timestamp becomes `{"offsetMin": <minutes from ANCHOR 2026-11-25T14:30+07>}`. `seed.ts` re-bases offsets on `demoNow()`. Store the **daily ledger** in `loc29.json` as `{offsetMin, count, amount}` per day; `seed.ts` expands it into receipts (keeps the JSON small instead of ≈52 k receipts). Run it with `npx tsx services/data/seed/export-hub.ts` from the root (the Hub's own faker; it reads Hub code but runs none of its scripts). Commit `loc29.json` (the reviewed JSON is the artifact). `export-hub.ts` is **deleted in T5** with `hub/src/mocks/`; keep it out of `services/data/tsconfig.json`.
- [ ] **Step 6: `heroes.ts`** — hand-written rows for `M-H00001..3`, from `generateMerchants` heroes (same storeName/owner/idLast4/transactions/selfServe as care_events/device) plus Hub-shape fields:

| id | salutation / phoneMasked | province / district / industry | devices | touchpoints | why (demo beat) |
|---|---|---|---|---|---|
| M-H00001 Cơm Tấm Cô Ba | chị Ba / 09xx xxx 801 | TP.HCM / Q.3 / FNB | MD711 SIM Viettel, offline since 2 d, battery 60 | 1 ai_call 40 d ago neutral | outbound "loa offline nhưng vẫn bán" (B) |
| M-H00002 Tạp Hóa Minh Anh | chị Minh Anh / 09xx xxx 802 | TP.HCM / Bình Thạnh / GROCERY | Y6W WIFI online, battery 90 | 2 proactive positive (20 d, 50 d) | inbound "tiền 200k về chưa" (A) |
| M-H00003 Trà Sữa Mây | chị Mây / 09xx xxx 803 | TP.HCM / Thủ Đức / FNB | Y6G SIM Mobifone online, SIM 5 d, battery 30 | 1 negative 9 d ago | outbound SIM expiring, group C, elder S1 |

  These avoid Lộc's personas, whose ids are `M-000001..6`, so both sets stay distinct.
- [ ] **Step 7: `seed.ts` + `reset`.** `reset()` deletes child tables first (order: children → `merchants`/`users`; `owner_user_id` has no CASCADE), all in `tx`, then and inserts users → merchants (29 + 3) → children. It writes `meta.seedDay`, and also writes `settings.rules` = `CONFIG` if absent. Settings survive reset (Ops edits stay).
  `seed.test.ts`:
  - 32 merchants; `M-H00001` profile `segment.group === "B"` and its `planTouch(...).touch.trigger === "soundbox_offline_while_selling"`;
  - `M-H00002` newest transaction amount 200000;
  - every FK satisfied (`PRAGMA foreign_key_check` empty);
  - print the A/B/C distribution of Lộc's 29 under R39 in the test log, and paste it into the report → **tell Lộc which of his merchants changed group** (R40).
- [ ] **Step 8: Rewire routes** (`public.ts`, `internal.ts`) from the Phase 2 `Db` methods to the repos. Re-point the moved Phase 2 portal tests at the new seed ids (`M-H00001` instead of `M-000001`) and the new DTO shapes. The FR-04 / FR-19 / US-08 assertions keep their meaning. Re-point `services/ai/src/routes.test.ts` reads (`kit.db`) at the repos too.
  **New public routes owned by this task** (DTOs in `shared/src/api.ts`; each gets one supertest): `GET /merchants/lookup`, `GET /calls?merchantId=&limit`, `GET /handoffs?status=&team=`, `POST /handoffs/:id/done`, `GET /settings`, `PUT /settings`, `GET /users`. (`/views/dashboard` is T5, incident routes T7.)
- [ ] **Step 9: Run** `npx vitest run && npx tsc -p services/data --noEmit` → PASS.
- [ ] **Step 10: Commit:** `- Phase3 T4: data-service normalized SQLite schema (SQL migrations, repositories, profile assembler), seed = Lộc's 29 (exported once to our domain) + heroes M-H00001..3`

---

### Task 5: Data views + Hub `api.ts` → thin HTTP client; remove all logic from the UI — 4.5 h

**Files:**
- Create: `services/data/src/repos/views.ts` (+ test), `hub/src/services/http.ts`, `hub/src/arch.test.ts`, `hub/src/lib/careLabels.ts`
- Move (`git mv`): `web/src/{sse,turn,voice}.ts` and `web/src/{sse,turn,voice}.test.ts` → `hub/src/services/` (fix import paths only; T6 builds `call.ts` on them)
- Modify: `hub/src/services/api.ts` (rewrite), `hub/src/App.tsx` (nav cut + access-code gate + Reset), `hub/src/lib/format.ts` (`now = () => new Date(Date.now() + skew)`, `skew` = `Date.parse(serverNow) − Date.now()` captured from `/merchants` and `/incidents` responses), root `package.json` (drop `web` from `workspaces` and from the `build` script), `vitest.config.ts` (drop the web globs and the T1 Hub `exclude`), pages/components that imported logic: `CareSummary`, `CareRouting`, `Handoffs`, `CallDrawer`, `ui.tsx`, `Dashboard`, `Merchants`, `Orchestrator`, `Queues`, `Settings`, `Incidents` (full: imports of `createIncident/approveIncident/changeIncident/toggleIncidentTemplate`; remove the template-toggle button), `IncidentConsole` (import switch off `services/incidents`), `ConversationPanel` (drop imports of `lib/conversation`, `lib/care`, `startSupportSession/simulateReply/finishSupportSession`; render the existing empty-state copy; T6 fills it), `AiCalls` (history tab; default tab `'playbooks'` → `'live'`), `Orchestrator` (check its default tab `'routing'` against the removed "rules" tab)
- Delete: `hub/src/lib/{care,scoring,journey,handoff,orchestrator,conversation,analytics,prd-metrics,merchant-map,merchant-activity}.ts`, `hub/src/mocks/`, `hub/src/services/{incidents.ts,api.test.ts}`, `services/data/seed/export-hub.ts`, `web/` (whole workspace; fallback = tag `p2/final`), `hub/src/**/*.test.ts` of deleted modules, `hub/src/components/MerchantMap.tsx`, `hub/src/pages/{Analytics,Insights,Comms,ActionRequests}.tsx`; drop `@faker-js/faker` from `hub/package.json`

**Interfaces:**
- Produces: `GET /api/v1/views/dashboard`; Hub `api.ts` exports now over HTTP: the same mutation names the kept pages call, plus **`useData()`** (same name and return shape `{merchants, handoffs, incidents, users, settings}` as before, now composed from the per-resource queries) so page edits shrink to the ~40 logic call sites in the table below.
- Consumes: T4 repos; `shared/src/api.ts` DTOs (`import type`).

- [ ] **Step 1: `views.ts` → `DashboardView`** computed from repos: `groups` from `rows()`; `review` count; `coverage30` = merchants not holdout with ≥1 proactive touchpoint (successful outcome) in 30 days / not-holdout count; `handoffs` open/overdue; `incidentsActive`; `touchesPlanned` by channel; `illustrative.churnCaredVsHoldout` = the two constants from Lộc's dashboard, **only** under the `illustrative` key. Test: totals match `rows()`; overdue counts after advancing `now` past an SLA.
- [ ] **Step 2: `hub/src/services/http.ts`:**
```ts
const code = () => sessionStorage.getItem("mca.code") ?? "";
export class HttpError extends Error { constructor(readonly status: number, readonly code: string) { super(code); } }
export async function http<T>(path: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(path, { ...init, headers: { "Content-Type": "application/json", "x-access-code": code(), ...init.headers } });
  const body = r.status === 204 ? null : await r.json().catch(() => null);
  if (!r.ok) throw new HttpError(r.status, body?.error ?? "http_" + r.status);
  return body as T;
}
export const get = <T>(p: string) => http<T>(p);
export const send = <T>(method: string, p: string, b?: unknown, h?: Record<string, string>) => http<T>(p, { method, body: b === undefined ? undefined : JSON.stringify(b), headers: h });
```
  `App.tsx`: on a 401, show the access-code prompt (reuse the `web/` gate copy "Mã truy cập"), store the code in `sessionStorage`. Add a "Reset dữ liệu demo" button (Admin role) → `POST /api/v1/reset` + invalidate all queries.
- [ ] **Step 3: Rewrite `api.ts`** (≈ 150 lines; this also deletes T1's temporary `.catch` in `snapshot()`). Hooks over react-query keys per resource, not one `database` snapshot, and `useData()` composing them:
```ts
export const useMerchants = (q: { review?: boolean; group?: Group } = {}) => useQuery({ queryKey: ["merchants", q], queryFn: () => get<{ items: MerchantRow[] }>(`/api/v1/merchants?${qs(q)}`), refetchInterval: 10_000 });
export const useMerchant = (id: string) => useQuery({ queryKey: ["merchant", id], queryFn: () => get<Merchant360>(`/api/v1/merchants/${id}`) });
export const useHandoffs = (team?: string) => useQuery({ queryKey: ["handoffs", team], queryFn: () => get<{ items: HandoffRow[] }>(`/api/v1/handoffs?status=all${team ? `&team=${team}` : ""}`), refetchInterval: 5_000 });
export const useIncidents = () => useQuery({ queryKey: ["incidents"], queryFn: () => get<{ items: IncidentView[] }>("/api/v1/incidents"), refetchInterval: 5_000 });
export const useCalls = (merchantId?: string) => …; export const useSettings = () => …; export const useDashboard = () => …; export const useUsers = () => …;
export const overrideCareType = (id: string, group: Group | null, reason: string, by: string) => send<Merchant360>("PATCH", `/api/v1/merchants/${id}/group`, { group, reason, by });
export const setDoNotCall = (id: string, doNotCall: boolean, reason: string, by: string) => send<Merchant360>("PATCH", `/api/v1/merchants/${id}/dnc`, { doNotCall, reason, by });
export const acceptHandoff = (id: number, by: string) => send<HandoffRow>("POST", `/api/v1/handoffs/${id}/take`, { by });
export const completeHandoff = (id: number, by: string, note: string) => send<HandoffRow>("POST", `/api/v1/handoffs/${id}/done`, { by, note });
export const saveSettings = (rules: RuleConfig, reason: string, by: string) => send("PUT", "/api/v1/settings", { rules, reason, by });
export const lookupMerchant = (q: string) => get<{ items: { id: string; storeName: string; phoneMasked: string }[] }>(`/api/v1/merchants/lookup?q=${encodeURIComponent(q)}`);
// calls: T6 (services/call.ts)
export const useData = () => { const m = useMerchants(), h = useHandoffs(), i = useIncidents(), u = useUsers(), s = useSettings(); /* → { merchants, handoffs, incidents, users, settings } + isLoading/isError */ };
// incidents (moved here from T7 so the T5 build passes; routes return 404 until T7):
export const createIncident = (input: IncidentInput, key: string) => send<IncidentView>("POST", "/api/v1/incidents", input, { "Idempotency-Key": key });   // key = crypto.randomUUID() per form open
export const approveIncident = (id: string, version: number, action: "approve" | "reject" | "changes", by: string, reason?: string, message?: string) => send<IncidentView>("POST", `/api/v1/incidents/${id}/approve`, { action, expectedVersion: version, by, reason, message });
export const changeIncident = (id: string, version: number, status: string, by: string) => send<IncidentView>("POST", `/api/v1/incidents/${id}/status`, { status, expectedVersion: version, by });
export const useIncidentCatalog = () => useQuery({ queryKey: ["incident-catalog"], queryFn: () => get<IncidentCatalog>("/api/v1/incidents/catalog") });
export function useInvalidate() { const qc = useQueryClient(); return () => qc.invalidateQueries(); }
```
  Mutations call `useInvalidate()` after success (the pages already call a refresh). `by` = the current user's name from `useRoleStore` + `useUsers` (demo identity, see Risks).
- [ ] **Step 4: Page edits.** Rule: replace a logic call with a DTO field, and keep the JSX/CSS as it is.

| Was (UI logic) | Now (DTO) |
|---|---|
| `careFor(m, d, at).type/matchedRule/reasons/confidence/needsReview/overridden` | `row.group/rule`, `m360.segment.reasons/confidence`, `row.needsReview/overridden` |
| `sentimentFor`, `outboundCadence` | `row.sentiment`, `m360.nextNurtureAt` (cadence days shown from `useSettings().rules.cadenceDays`) |
| `journeyTriggers`, `decide`, `nextDecision`, `contextFor` | `row.touch` / `row.skipped`, `m360.decision` |
| `handoffPolicies[kind]` | `HandoffRow.team/slaDueAt/escalateTo/overdue/notifications` |
| `privateProfile(m, role)` | `phoneMasked` always; full phone only if `role === "ADMIN"` from `m360.merchant.phone` (still demo data) |
| `cohorts/careCoverage/taskQueue/prdMetrics` (Dashboard) | `useDashboard()`; the churn-vs-holdout card gets `<Badge>minh họa</Badge>` + subtitle "Kịch bản dựng sẵn, không phải số đo" |
| `transactionsFor` (charts) | `m360.txnDaily` |
| `callMetrics`, `incidentImpacts`, `capacityFor`, `notableQuotes`, `nextDecision` (from `lib/analytics`) | hidden (Analytics page removed) |
| `m.stage`, `m.stats.txn7d`, `m.flags.includes('DO_NOT_CALL')`, `m.careOverride` | unchanged: the DTO uses the Hub names (`useData().merchants.items` rows) |
| `d.merchants.find(...)` | `useMerchant(id)` |
| Trust/Churn Risk cards, legacy segment chip | removed |
| Settings form: `careRouting`, `outbound`, `paymentEscalationThreshold`, `triggerThresholds`, `guardrails` | one form over `RuleConfig` (field ↔ key mapping in a table at the top of `Settings.tsx`); trust weights / peak hours / actions sections removed; the cap field shows "PRD FR-14: 2 cuộc / 30 ngày"; save requires a reason (≥3 chars) |
| `careLabels/careColors/careTypes/careDefinitions/careChannels` constants | `hub/src/lib/careLabels.ts` (copied constants, no functions) |

  Remove the cut routes and nav entries (§Cut line). Any remaining button for a cut action is removed, not disabled-with-toast.
- [ ] **Step 5: `hub/src/arch.test.ts` (R41 enforcement):**
```ts
import { it, expect } from "vitest"; import { readFileSync, readdirSync, statSync } from "node:fs"; import { join } from "node:path";
const files = (d: string): string[] => readdirSync(d).flatMap(f => { const p = join(d, f); return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(p) ? [p] : []; });
const src = files("hub/src");
it("UI không import engine/DB", () => {
  for (const f of src) { const t = readFileSync(f, "utf8");
    expect(t, f).not.toMatch(/import (?!type )[^;]*from ["']@mca\/shared/);   // type-only imports allowed; no `^` so same-line imports are caught
    expect(t, f).not.toMatch(/mocks\/|lib\/(care|journey|orchestrator|scoring|handoff|conversation|analytics)['"]/); }
});
it("api.ts chỉ gọi HTTP", () => { expect(readFileSync("hub/src/services/api.ts", "utf8")).not.toMatch(/\bdb\.|faker|assessCare|segment\(|planTouch/); });
it("ai-service không chạm DB (test/testkit may import the data app)", () => { for (const f of files("services/ai/src").filter(f => !/\.(test|testkit)\.ts$/.test(f))) expect(readFileSync(f, "utf8"), f).not.toMatch(/node:sqlite|services\/data|openDb/); });
```
- [ ] **Step 6: Run** `npx vitest run && npm run build -w hub` → PASS (the build must pass here: T6/T7 files no longer import deleted modules). Manual (both services + `npm run dev -w hub`):
  - Merchants list shows 32 with A/B/C;
  - override with a reason → group + audit;
  - DNC toggle;
  - Settings: change the payment threshold → visible after reload in a second tab;
  - Dashboard numbers equal the list counts.
- [ ] **Step 7: Commit:** `- Phase3 T5: Hub is presentation-only: api.ts thin HTTP client over /api/v1 views, rule/mocks code removed from UI, non-P0 screens hidden, M5 minh họa badges, arch test`

---

### Task 6: Real Claude agent in the Hub call UI (replaces the regex bot) — 2.5 h

**Files:**
- Create: `hub/src/services/call.ts` (the `useCall` hook and CallPanel turn loop, built on `./sse`, `./turn`, `./voice`, which T5 moved from `web/src` with their tests; no copy)
- Modify: `hub/src/components/ConversationPanel.tsx` (T5 left it blank), `hub/src/pages/AiCalls.tsx` (live tab + inbound/outbound starters), `hub/src/components/CallDrawer.tsx` (reads `GET /api/v1/calls/:id`)

**Interfaces:**
- Consumes: `/api/ai/calls/turn` (SSE), `/api/ai/calls/:id/end`, `/api/ai/merchant-sim`, `/api/ai/tts`, `/api/v1/calls/:id`, `/api/v1/merchants/lookup`.
- Produces: `useCall()` hook: `{ start(merchantId, direction), say(text), autoplay(), stop(), lines, status, finished }`.

- [ ] **Step 1: `call.ts`.** `settle`, `finalizeStep`, `onRejected`, the SSE reader and `speak()` (8 s timeout, R37) already live in `hub/src/services/{sse,turn,voice}.ts` (moved in T5, tests included). Write `useCall()` with the CallPanel turn loop from the old `web/` panel (read it via `git show p2/final:web/src/…`): busy retry R18, lost → resync from `GET /api/v1/calls/:id`, R36 finalize. Use the new paths; add the `x-access-code` header via `http.ts`'s `code()`.
- [ ] **Step 2: `ConversationPanel`.** Keep the layout: header snapshot, transcript bubbles, input, transport toggle VOICE/CHAT.
  - Identify (inbound): `lookupMerchant(q)` → pick → `start(id, "inbound")` (first turn `utterance:null`, `seq:0`).
  - Outbound: enabled only when `row.touch?.channel === "ai_call"`. Otherwise show `row.skipped` (409 `no_call_planned` mapped to the same text).
  - Header snapshot from `useMerchant(id)`: group + rule, device, SIM, 3 latest txns **masked until verified** (amounts hidden; R14/G8: the snapshot is the operator's view, but the agent still verifies), open incident.
  - Bubbles: `say` → agent, typed/auto-play → merchant, `tool` → small gray chip (tool name), `handoff` → banner with team + SLA from the next `GET /api/v1/handoffs`.
  - VOICE: `speak()` each `say`. CHAT: text only.
  - Delete the "Kết quả cuộc gọi" form (result, sentiment, checkbox). The end card shows `enriched` (issue, summary, sentiment, satisfaction, group before → after).
  - Label: "MoMo Care AI · Claude" (drop "MOMO CARE AI" regex copy; review S1).
- [ ] **Step 3: Auto-play** button (heroes have personas): loop `POST /api/ai/merchant-sim {callId}` → `say(utterance)` until `ended` or 8 turns, then `POST /calls/:id/end` (same as `web/`).
- [ ] **Step 4: History tab / CallDrawer:** `useCalls()` list; the drawer renders `CallView` (transcript, tool actions, Enrich). The QA buttons are removed (cut).
- [ ] **Step 5: Run** `npx vitest run` (the moved `sse/turn/voice` tests pass) and `npm run build -w hub`. Real check with Haiku (`CLAUDE_MODEL=claude-haiku-5-5`):
  1. inbound M-H00002 "tiền 200 nghìn lúc nãy về chưa em" → asks CCCD → after the correct 4 digits, reads the amount and time;
  2. inbound "khách chuyển 2 triệu chưa về" → handoff CS_PAYMENT (1M rule) and the handoff appears in Giao ca with a 30-minute SLA;
  3. outbound M-H00001 auto-play → Enrich card;
  4. "đừng gọi nữa" → DNC on, Merchant 360 shows it.
  Record the results in the report.
- [ ] **Step 6: Commit:** `- Phase3 T6: Hub AI Call Center drives the real Claude agent over SSE (verify-before-money, handoff with SLA, Enrich card); regex bot removed`

---

### Task 7: Incidents on the data-service (PIC approval, lifecycle, Incident Console) — 2.5 h

**Files:**
- Create: `services/data/src/repos/incidents.ts` (+ `incidents.test.ts`), routes in `public.ts`
- Modify: `hub/src/pages/Incidents.tsx`, `hub/src/pages/IncidentConsole.tsx`, `hub/src/types/incident-contract.ts` (keep the types and `validateIncidentInput` copy rules; drop `matchingMerchants` → server)

**Interfaces:**
- Produces: the §API incident routes; (`api.ts` incident functions and the `IncidentConsole` import switch were done in T5.) `IncidentView = {id, title, description, severity, system, status, scope, etaText, approvedMessage, soundboxText, inapp, createdBy, createdAt, updatedAt, version, affectedCount, affectedMerchantIds, timeline: {at,label,by}[], progress: {called, connected, inappSent, soundboxPlayed /*minh họa*/, inappOpened /*minh họa*/}}`.
- Consumes: T4 schema; `/api/ai/incidents/draft` (UI calls it for the AI draft button).

- [ ] **Step 1: Repo rules** (from our domain + PRD FR-22, not from `server/incidents.ts`):
  - `create(input, key, by)`: validate (zod: title 6–180 (same as the client `validateIncidentInput`), message ≤800, scope arrays ≤20 items) and insert PENDING_APPROVAL, version 1. Event `created`. The same `Idempotency-Key` with the same body → the same incident; with a different body → 409 `duplicate`.
  - `approve(id, {action, expectedVersion, by, reason, message})`:
    - version mismatch → 409 `version_conflict`;
    - status ≠ PENDING_APPROVAL → 409 `bad_transition`;
    - `by === created_by` → 409 `self_approval` (PIC ≠ creator);
    - approve → resolve the scope to merchant ids (province / model / provider / explicit ids), insert `incident_merchants`, status NOTIFYING. P1 → one `handoffs` row `INCIDENT_P1` (15-minute SLA) on the first affected merchant;
    - reject → REJECTED (reason ≥3);
    - changes → stays PENDING_APPROVAL with the reason event.
  - `status(id, {status, expectedVersion, by})`: allowed `NOTIFYING→MITIGATED|RESOLVED`, `MITIGATED→RESOLVED`, `RESOLVED→FOLLOWING_UP`, `FOLLOWING_UP→CLOSED`; sets `*_at`. RESOLVED sets `resolved_at` (feeds `lastIncidentClosedAt` → recovery touch 24–72 h).
  - Every write bumps `version` and writes an `incident_events` row.
- [ ] **Step 2: Tests** (`incidents.test.ts`):
  - create → PENDING, an affected merchant has no `openIncident`;
  - approve by the creator → 409; approve by another actor → NOTIFYING; `profileOf(M in scope).openIncident.approvedMessage` = the approved text; `planTouch` → trigger `incident`;
  - stale version → 409;
  - P1 approve → one `INCIDENT_P1` handoff, due +15 min;
  - RESOLVED → `openIncident` gone; at now + 25 h `planTouch` → `recovery`;
  - idempotency duplicate → 409;
  - unscoped merchant unaffected.
- [ ] **Step 3: Hub.**
  - `api.ts` already has `createIncident` / `approveIncident` / `changeIncident` / `useIncidentCatalog` (T5); they start working once these routes exist. The console's scope preview reads `catalog.merchants` (client-side presentation filter; the server resolves scope at approval).
  - `Incidents.tsx` and `IncidentConsole.tsx` read `IncidentView`. The "AI soạn nội dung" button calls `/api/ai/incidents/draft` with `affectedCount` = the console's preview count, or 0 before approval (prompt context only).
  - The PIC selector is a dropdown from `catalog.actors` (demo identity). The UI shows "Người duyệt phải khác người tạo" from the 409.
  - Polling 5 s, as before.
- [ ] **Step 4: Run** `npx vitest run && npm run build -w hub`. Manual: create (Ops A) → approve (PIC B) → M-H00001 in scope gets an "incident" touch on Merchants; outbound call → agent reads the approved message; RESOLVED.
- [ ] **Step 5: Commit:** `- Phase3 T7: scoped incidents with PIC approval, version + idempotency, lifecycle on data-service; Incidents + Incident Console on REST (Worker/D1 removed)`

Full scope (Tiến 27/11): `IncidentConsole.tsx` and idempotency keys are in scope.

---

### Task 8: Eval on the split, Docker/compose/Cloud Run, README — 2 h

**Files:**
- Modify: `services/ai/eval/run.ts`, `Dockerfile`, `README.md`, `.gcloudignore` (re-check for per-target builds)
- Create: `docker-compose.yml`
- Test: `npm test`; Haiku eval while iterating; Opus acceptance eval (gate).

**Interfaces:** Consumes `startData` / `httpPort` (T3), `CONFIG`, `generateMerchants` (hero ids `M-H0000x`).

- [ ] **Step 1: Eval.**
  - Row 5 (auto-play) uses `const kit = await startData(() => NOW)` (real in-process data app, seeded with Lộc's 29 + heroes) and the `callService` API from T3 (`cd = { port: kit.port, llm, kb }`). The assertion "`callLog` grew by 1" reads `kit.db` (`profile.get(id).callLog.length` before/after).
  - The other rows are unchanged, except the R39 labels (T2) and `rules: CONFIG` in the direct `runCallTurn` calls.
  - Add row 8, "Chuyển CS thanh toán theo ngưỡng 1.000.000đ" (threshold 1): with a verified caller, "khách chuyển 2 triệu mà chưa thấy về" → a `handoff` event to `CS_PAYMENT`.
  - Print `model:` first (existing).
- [ ] **Step 2: Haiku (R30):** `set -a; . ../.env; set +a; CLAUDE_MODEL=claude-haiku-5-5 npm run eval`. Fix only contract/deterministic bugs.
- [ ] **Step 3: `Dockerfile`** — one file, three targets:
```dockerfile
FROM node:24-slim AS build
WORKDIR /app
COPY . .
RUN test -s services/ai/src/kb/kb.json && npm ci && npm run build -w hub
FROM node:24-slim AS node-base
WORKDIR /app
COPY --from=build --chown=node:node /app /app
USER node
ENV NODE_ENV=production
FROM node-base AS data
ENV PORT=8081 DB_PATH=/tmp/mca-p3.db
CMD ["node_modules/.bin/tsx", "services/data/src/index.ts"]
FROM node-base AS ai
ENV PORT=8082
CMD ["node_modules/.bin/tsx", "services/ai/src/index.ts"]
FROM nginx:1.27-alpine AS hub
COPY hub/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/hub/dist /usr/share/nginx/html
ENV PORT=8080
```
  The data image ships `services/data/migrations` and `seed/loc29.json` (inside the copied tree). The ai image never gets `DB_PATH`.
- [ ] **Step 4: `docker-compose.yml`:**
```yaml
services:
  data: { build: { context: ., target: data }, environment: [ACCESS_CODE, INTERNAL_TOKEN], ports: ["8081:8081"] }
  ai:   { build: { context: ., target: ai }, environment: [ACCESS_CODE, INTERNAL_TOKEN, ANTHROPIC_API_KEY, CLAUDE_MODEL, TTS_DISABLED, "DATA_URL=http://data:8081"], depends_on: [data] }
  hub:  { build: { context: ., target: hub }, environment: ["AI_URL=http://ai:8082", "DATA_URL=http://data:8081"], ports: ["8080:8080"], depends_on: [data, ai] }
```
  Check: `ACCESS_CODE=demo INTERNAL_TOKEN=$(openssl rand -hex 16) CLAUDE_MODEL=claude-haiku-5-5 docker compose --env-file ../.env up --build`. Then confirm:
  - `curl -s localhost:8080/api/v1/merchants -H 'x-access-code: demo' | head -c 200`;
  - `curl -s -o /dev/null -w '%{http_code}' localhost:8080/internal/v1/agent-context/M-H00001` → 404;
  - one auto-play in the browser.
- [ ] **Step 5: README** (Vietnamese, replaces the single-service sections):
  - Architecture diagram (copy from this plan).
  - The 3 services and their env vars: `ACCESS_CODE`, `INTERNAL_TOKEN` (shared secret, ai→data), `DATA_URL`, `AI_URL`, `CLAUDE_MODEL`, `DB_PATH`.
  - Local run (`npm run dev` per workspace or compose).
  - **Cloud Run:**
    - `gcloud run deploy --source .` always builds the **last** Dockerfile stage (nginx), so build and deploy **per target by image**: `docker build --target data -t $AR/mca-data . && docker push $AR/mca-data && gcloud run deploy mca-data --image $AR/mca-data …` (same for `ai`, `hub`), or a 3-step `cloudbuild.yaml`; deploy is still R4 (documented, not run);
    - deploy `data` and `ai` with `--max-instances 1 --min-instances 1` (demo window);
    - `ai` gets `DATA_URL=<data https url>`;
    - `hub` gets `AI_URL`/`DATA_URL` = the https URLs;
    - all three `--allow-unauthenticated` (access code + internal token are the gates; IAM-authenticated service-to-service is a named upgrade);
    - `trust proxy` = 2 hops on data/ai (LB + nginx); nginx passes the LB's `X-Forwarded-For` through unchanged (T1) so the per-minute limit keys on the client IP. After deploy, check `req.ip` once with a temporary `/healthz` debug line.
  - R32 shared-DB note. Rule values table (R39) and where to edit them (Cấu hình).
  - "Dữ liệu": 29 merchants from Lộc's Hub (exported once) + 3 heroes; the 40-merchant seed is used only by eval's engine rows (eval's call rows use the real seed).
  - The `minh họa` list (§Fields).
  - Fallback: `web/` = image tag `p2/final`.
- [ ] **Step 6: Opus acceptance (controller-run gate, R30):** `set -a; . ../.env; set +a; npm run eval` → every row meets its threshold; paste the table.
- [ ] **Step 7: Commit:** `- Phase3 T8: eval on DataPort (+1M handoff row), 3-target Dockerfile + compose, Cloud Run 3-service runbook, README architecture/rules/minh họa`

---

## Demo walkthrough after Phase 3

Run on the deployed hub URL (or compose), Reset first. Record each as ✅/❌ in the final report.

1. [ ] Open hub → access-code prompt → enter → Thống kê shows A/B/C distribution totalling 32, open handoffs, active incidents. The churn-vs-holdout card has the **minh họa** badge.
2. [ ] Merchants: 32 rows; filter "Cần duyệt" (review queue). Open **M-H00001 Cơm Tấm Cô Ba**: group B (S5) + reasons, device offline 2 days, next touch "Loa offline … → AI gọi", no Trust/Risk cards, CCCD last-4 visible (R27).
3. [ ] FR-04: change M-H00001 to C with reason "Chị Ba nhờ cháu làm" → group C, audit row. Clear the override → back to rules.
4. [ ] Cấu hình: values = R39 (1.000.000đ, S2 on ≤1 day, S4 ≥14, 8–21, cap 2/30 days). Change the threshold to 2.000.000 with a reason → a second browser tab shows it → change back.
5. [ ] AI Call Center → inbound → lookup "802" → **Tạp Hóa Minh Anh** → "tiền 200 nghìn lúc nãy về chưa em" → agent asks for CCCD → correct digits → reads "hai trăm nghìn đồng … giờ". Then "khách chuyển 2 triệu chưa về" → handoff to CS thanh toán, banner "trong 30 phút".
6. [ ] AI Call Center → Giao ca & SLA: the handoff from step 5 has team, due time and summary → "Nhận ca" → taken (409 if a second tab takes it too).
7. [ ] Outbound M-H00001 → Auto-play → ≤8 turns, no repeated line → Enrich card (issue, sentiment, satisfaction, group before → after); the history tab shows the call.
8. [ ] Inbound any merchant: "đừng gọi nữa" → DNC immediately; Merchant 360 shows Không gọi; DNC list has the reason "Agent: …".
9. [ ] Incidents: Ops A creates "Loa mất kết nối do nhà mạng" scope TP.HCM, P2 (AI draft button fills the message) → approve as Ops A → refused (PIC ≠ creator) → approve as PIC B → NOTIFYING. M-H00001's next touch = incident; an outbound call reads the approved message. Incident Console (`/incident-console`) shows the same incident. Mark RESOLVED.
10. [ ] Reset → 32 merchants, settings kept, calls/handoffs cleared.
11. [ ] Direct hits: `GET <data-url>/api/v1/merchants` without code → 401; `<hub>/internal/...` → 404; `<data-url>/internal/v1/...` without token → 401.

## Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Scope exceeds the 12–16 h budget (~22 h estimated) | Not done by 29/11 | Full scope, no cuts (Tiến 27/11); only the Cut-line items are hidden; demo works after T1, and again after T5 (data) and T6 (AI). Order means a stop at any task boundary still demos |
| Hub pages were AI-generated, dense one-line TSX; edits to remove logic break layout | Broken screens | Change data access only; keep JSX/CSS; manual page check after T5; hide (cut) any page that fights back rather than rewrite it |
| Two network hops per turn (ai → data context + commit) | +20–50 ms/turn on Cloud Run | Negligible vs the LLM; both services `min-instances 1` |
| `INTERNAL_TOKEN` is a shared secret, not IAM | A leaked token gives full data write | Not proxied by the gateway; rotate per deploy; IAM service-to-service named as an upgrade |
| PIC identity is a dropdown (no login) | "PIC ≠ creator" is enforceable only against honest users | Access code gates writes (M4); per-minute limit; audit records the actor; the README says demo identity |
| Seed export runs Lộc's mock module once (faker) | Untrusted code execution at dev time | Read `hub/src/mocks/*` before running; run under `tsx` from our root with our installed deps; output JSON committed and reviewed (size, ids); the mocks are deleted in T5 |
| Lộc's merchants regroup under our engine (R39/R42) | Lộc's screenshots no longer match | T4 prints the distribution; tell Lộc (R40) |
| Settings editable at runtime while a call is open | The prompt threshold would change mid-call | R31: rules frozen in `agentState` at call start; new values apply to new calls |
| SQLite on Cloud Run `/tmp` (memory-backed) + `max-instances 1` per service | State lost on restart; no horizontal scale | Same as Phase 2 (R32); min-instances during the demo window |
| Hub's Vite 6 / zod 4.6 / TS 5.7 next to our Vite 5 / TS 5.6 in one workspace | Install or hoisting conflicts | npm nests per-workspace versions; if `npm install` fails, pin the Hub to the versions we already use (vite 5) and note it |

**Out of scope (named, not built):** stored decisions and the routing-rule editor, playbooks, action requests, comms templates, Insights/Analytics pages, merchant map, notes, QA marking, real auth/roles, IAM service-to-service, OpenAPI generator, `web/` port to the new API, Trust/Risk scoring.
