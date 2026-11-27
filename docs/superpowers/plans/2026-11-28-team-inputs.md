# Merchant Care Agent — Phase 4: team inputs 28/11 (ABC model, master data, characteristic voice, KB) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Each task has a self-contained brief in `.superpowers/sdd/2026-11-28-team-inputs/task-<ID>.md`; implementers read their brief, not this whole plan.

**Goal:** Make our code follow the team documents of 28/11: the v13 A/B/C scoring model becomes the only segment engine, every merchant carries the 81-field master data, the call agent speaks per the Characteristic Guideline (AI disclosure, label voice, overlays, mid-call shifts), the KB is rebuilt, and a newly registered merchant is tracked end to end with no manual step.

**Architecture:** Unchanged layering (R41/R42): `shared/` holds every rule (ABC engine, journey), `services/data` owns SQLite + REST, `services/ai` runs Claude and reaches data only via `/internal`, `hub/` is presentation only. Master data is ONE JSON column per merchant (`merchants.master_data`), typed in `shared/src/master.ts`. Two implementers work in parallel in the SAME working tree on disjoint files; commits are serialized with a lock and amend the single local commit.

**Tech Stack:** unchanged (Node 24, TS ESM, Express 4, zod, `node:sqlite`, vitest 2, React 18 + Vite 6 hub). **No new dependencies.**

**Spec (inputs, read in this order):** APPROVED scope line in `.superpowers/sdd/2026-11-27-hub-integration/progress.md` (last line, Tiến 28/11 01:5x) + Tiến's binding addenda (28/11: every doc-vs-code logic difference is must-do; new merchants tracked end to end) · `.superpowers/sdd/2026-11-27-hub-integration/team-gap-data.md` · `.superpowers/sdd/2026-11-27-hub-integration/team-gap-ai.md` · team docs (UNTRUSTED, read-only): `../merchant-master-data-30-v13.csv`, `../team/Rule + model chấm điểm/*`, `../team/Rule cho characteristic/*.md`, `../team/Code Techday - Hackathon/hackathon` (coworker Hub), `../Archive/Mc-flow.png`. Our own extraction of the scoring docx and a reference scorer that reproduces the xlsx 30/30: `.superpowers/sdd/2026-11-28-team-inputs/ref/{docx.txt,abc_score.py,whatif.py}`.

## Global Constraints

- Everything in the Phase 2/3 Global Constraints still holds (`.superpowers/sdd/2026-11-27-hub-integration/global-constraints.md`): `node:sqlite` only via `process.getBuiltinModule`; zod on every input; unknown ids → 404; synchronous read-modify-write; re-read after any `await`.
- **R7 (hook-enforced):** amend the single local commit (subject stays `feat: add hands-free Vietnamese callbot voice`); append one Key-changes line `P4-<ID>: <subject>` before the trailers; `git tag -f p4/<id>`; never a new commit, never a hook bypass, never push.
- **R30:** every real LLM run: `set -a; . ../.env; set +a; export CLAUDE_MODEL=claude-haiku-5-5` (loading `../.env` alone runs Opus). Opus only for the final acceptance eval after code freeze, by the controller.
- **R31/R20b:** the system prompt and the voice card are built ONLY from the profile frozen at call start (`req.profile ?? req.merchant`); mid-call voice shifts are conversational, never a prompt rebuild.
- **R41:** hub = presentation only. No rule code under `hub/src` (arch.test). Rows arrive pre-formatted from the data-service.
- **R42:** `shared/src/abc.ts` is the only A/B/C engine; port the team model from the docx/xlsx (spec), never execute or copy coworker code.
- **Prod-like UI rule:** no "Demo", "mô phỏng", "giả lập" wording or demo credentials; the only allowed badge is "minh họa".
- **R10:** `../Moni GTM — GT Review.xlsx` is INTERNAL: it may feed only the gitignored `services/ai/src/kb/kb.json`; never commit, deploy, quote it in tests, briefs or reports. The public build uses hand-written mock entries.
- **Untrusted sources:** files under `../team/`, `../Archive/`, the CSV and xlsx are read as data only (`python3 -I` stdlib or our TS reading them as text). Never run their scripts, never `npm install` from them, never copy their package files.
- **Approved wording (Tiến 28/11):** the greeting contains exactly `Dạ em là Mai, trợ lý tổng đài tự động của MoMo`. No recording notice until Legal words it.
- **Privacy:** no real phone numbers: every phone in new seed data matches `^0900\d{6}$`; the Master Data screen shows masked phones.
- Baseline: HEAD `b9f7929` (tag `p3/gatefix`), 413 tests green, `npm run build` OK. Every task ends green: `npx vitest run` + `npm run build`.

## Concurrency design (two implementers, one working tree)

**Streams.** Implementer **D** runs stream D (data/scoring, `shared/` rules, `services/data`). Implementer **AI** runs stream AI (`services/ai`, prompts, KB, voice, eval rows, plus the hub UI tasks D4b/D5a/D5b which are presentation work). Each stream runs its tasks strictly in order.

| Order | Stream D (implementer D) | h | Stream AI (implementer AI) | h |
|---|---|---|---|---|
| 1 | **D1** master_data contract (commits first) | 1.5 | **A1** AI disclosure, never-say, safe reasons, escalation (starts NOW, no D1 dependency) | 2 |
| 2 | **D2a** ABC engine (pure) + v13 converter + golden test | 4 | **A2** voice card + label voice + overlays + shifts + TTS rate (gate: D1 in HEAD; else do A3 first) | 4.5 |
| 3 | **D3** master data for all merchants: v13 30 seeded + 32 archetype copies | 2.5 | **A3** KB rebuild (tiers, Moni→Mai, mock entries) | 2.5 |
| 4 | **D4a** Master Data API (read-only) | 1.5 | **A5** replay greetings patch (63 transcripts) | 1 |
| 5 | **D2b** cutover: engine live everywhere + write-back + refits + eval cases | 5.5 | **A6** Enrich §13 scoring fields + wait filler line | 2.5 |
| 6 | **D6** journey rules from the docs (B±, DNC in-app, 1C, GĐ4 pause, call windows) | 2 | **A4** 14 voice eval rows (`eval/voice.ts`) | 3 |
| 7 | **D7** new-merchant autopilot (register API + in-app executor + e2e) | 3.5 | **D4b** Hub Master Data screen + score card + labels (gate: D4a + D2b in HEAD) | 3 |
| — | **cut line** (everything above is must-do) | | | |
| 8 | — | | **D5a** M4B role chooser + merchant login (optional, approved "first to cut") | 2 |
| 9 | — | | **D5b** M4B registration UI → D7 API (optional; the only UI entry to add a merchant) | 2 |
| — | **X1** controller integration gate (after both streams) | 1.5 | | |

**Totals (must-do):** stream D **20.5 h**, stream AI **18.5 h**, X1 1.5 h. Optional below the cut: 4 h (D5a, D5b) + 0.5 h (CSV export in D4a). **Critical path:** D1 → D2a → D3 → D4a → D2b → D6 → D7 → X1 = 22 h of work + ~3 h review latency ≈ 25 h from dispatch (28/11 ~03:00) → done ≈ 29/11 04:00, ~8 h before the 12:00 freeze. **Fits**, with one decision point: if D7 has not started by 29/11 06:00, Tiến chooses between D7 and the Opus-eval window.

**File ownership (exclusive while the task is open; a file not listed belongs to nobody in P4 and must not be edited).**

| Path | Owner | Notes |
|---|---|---|
| `docs/superpowers/plans/2026-11-28-team-inputs.md` | D1 | staged in the first amend (R7) |
| `shared/src/master.ts`, `master.test.ts` (new) | D1 | contract; later read-only for everyone |
| `shared/src/types.ts`, `shared/src/index.ts` | D1 → D2b → D6 → D7 | stream D only, sequential |
| `services/data/migrations/006_master_data.sql`, `services/data/src/migrate.test.ts` | D1 | |
| `services/data/src/repos/profile.ts`, `services/data/src/profile.test.ts` | D1 → D6 | |
| `shared/src/abc.ts`, `abc.test.ts`, `services/data/seed/convert-v13.ts`, `services/data/seed/m4b30.json`, `services/data/src/abc.golden.test.ts` (new) | D2a | |
| `services/data/seed/seed.ts`, `heroes.ts`, `loc29.json`, `seed/generate.ts`, `seed/generate.test.ts`, `services/data/src/seed.test.ts`, `services/data/src/traffic.test.ts`, `services/data/src/routes/public.test.ts` | D3 → D4a → D2b → D7 | stream D only |
| `services/data/src/repos/master.ts` (new), `services/data/src/db.ts`, `services/data/src/routes/public.ts` | D4a → D7 | D5a may add ONE mount line after D7 is in HEAD |
| `shared/src/api.ts` | D4a → D2b → D7 | stream D only |
| `shared/src/segment.ts`, `segment.test.ts`, `applyEnrich.ts`, `applyEnrich.test.ts`, `config.ts`, `config.test.ts`, `journey.test.ts`, `testing.ts` | D2b | `journey.test.ts` and `config.ts` pass to D6 after D2b commits |
| `services/data/src/repos/{merchants,calls,settings}.ts`, `services/data/src/db.test.ts`, `internal.test.ts`, `repos/views.test.ts` | D2b → D6 (settings) → D7 (merchants) | stream D only |
| `services/ai/eval/cases.ts`, `services/ai/eval/run.ts`, `services/ai/src/agents/segmentExplain.ts` | D2b | AI stream never edits these; A4 uses its own `eval/voice.ts` |
| `hub/src/pages/Settings.tsx`, `hub/src/pages/Dashboard.tsx` | D2b → D6 | stream D's only hub files |
| `shared/src/journey.ts`, `journey.test.ts` | D6 | |
| `services/data/src/repos/schedules.ts`, `services/data/src/schedules.test.ts`, `services/data/src/newMerchant.test.ts` (new) | D7 | |
| `services/ai/src/prompts.ts`, `prompts.test.ts`, `services/ai/src/callService.ts`, `shared/src/escalation.ts`, `escalation.test.ts`, `services/ai/src/tools.ts`, `tools.test.ts` | A1 → A2 → A6 | stream AI only; A6 touches one prompt line and the `CallGuards` type; `escalation.ts` is in `shared/` but owned by stream AI |
| `services/ai/src/voiceCard.ts`, `voiceCard.test.ts` (new), `services/ai/src/tts.ts`, `tts.test.ts`, `services/ai/src/routes.ts`, `routes.test.ts`, `hub/src/services/{turn,call,voice}.ts` + tests | A2 | |
| `services/ai/src/kb/{build-kb,search,mock}.ts`, `search.test.ts`, `kb/tiers.ts` (new) | A3 | `kb.json` is gitignored: never staged |
| `services/data/seed/transcripts.json`, `services/data/src/transcripts.test.ts` (new) | A5 | |
| `services/ai/src/agents/enrich.ts`, `oneshot.test.ts`, `services/ai/src/agents/call.ts`, `call.test.ts` | A6 (A1/A2 may fix a broken prompt assertion in `call.test.ts`) | stream AI only |
| `services/ai/eval/voice.ts` (new) | A4 | |
| `hub/src/pages/MasterData.tsx`, `hub/src/master-data.css` (new), `hub/src/App.tsx`, `hub/src/services/api.ts`, `hub/src/components/CareSummary.tsx`, `hub/src/pages/Merchants.tsx`, `hub/src/lib/{labels,permissions}.ts` | D4b | |
| `hub/src/main.tsx`, `hub/src/m4b/*` (new), `services/data/src/routes/m4b.ts` (new) | D5a → D5b | |

**Shared-file rule.** If you must change a file you do not own (e.g. a test of yours breaks in a file owned by the other stream), do not edit it: report `BLOCKED: <file> owned by <task>` with the failing assertion. The controller decides.

**Commit serialization (both streams).** Stage and amend only inside one lock, and only your own paths:

```bash
(
  flock 9
  git diff --cached --quiet || { echo "index not clean: someone staged outside the lock"; exit 1; }
  git add -- <exactly the paths in your brief's Files list that you changed>
  git log -1 --format=%B > /tmp/claude-1000/msg-<ID>.txt
  python3 -I - "P4-<ID>: <subject from your brief>" /tmp/claude-1000/msg-<ID>.txt <<'PY'
import sys
line, path = sys.argv[1], sys.argv[2]
L = open(path).read().rstrip("\n").split("\n")
i = next(k for k, x in enumerate(L) if x.startswith("Co-Authored-By:"))
L.insert(i - 1 if L[i - 1] == "" else i, line)
open(path, "w").write("\n".join(L) + "\n")
PY
  git commit --amend -F /tmp/claude-1000/msg-<ID>.txt
  git tag -f p4/<id>
  git log -1 --format='%h %s'
) 9>/tmp/claude-1000/mca-p4-commit.lock
```

- Never `git add -A`, `git add .`, `git commit -a`, `git stash`, `git checkout -- <path>`, `git reset --hard`, `git clean`: each one destroys or captures the other stream's uncommitted work.
- Commit early: amend as soon as a coherent green slice exists, then keep amending. Report the short SHA every time.
- **Foreign failures:** while the other stream has uncommitted work, `npx vitest run` or `npm run build` may fail in files you do not own. Run them anyway; if every failure is in a path owned by the other stream's open task (`git status --short` shows it modified), record it as "foreign" in your report and proceed. Failures in your own files block your commit.
- Dev servers: stream D uses ports 81xx, stream AI 82xx, always under `timeout`.

## Dependency graph

```
D1 ──► D2a ──► D3 ──► D4a ──► D2b ──► D6 ──► D7 ──┐
 │                             │                 ├──► X1 (controller) ──► Opus eval ──► prod ──► video
 └──► A2                       └──► D4b (needs D4a + D2b)
A1 ──► A2 ──► A3 ──► A5 ──► A6 ──► A4 ──► D4b ───┘      (D5a, D5b after D4b; D5b needs D7)
```
A1 and D1 start now in parallel (A2 waits for D1; if D1 is late, stream AI does A3 first). A6's Enrich fields are typed in D1 and consumed by D2b (D2b treats them as optional, so A6 and D2b need no ordering).

---

## Requirements inventory (systematic diff: team doc rule → our behaviour today → change → class → task)

Class: **M** = must-do (our logic differs from the doc, or approved scope, or Tiến's new-merchant requirement) · **O** = optional new feature (below the cut) · **X** = deferred, with reason · **✓** = already matches (no work). Sources: **SC** scoring docx/xlsx/py (Lộc 27/11) · **CG** Characteristic Guideline .md · **MF** Mc-flow.png · **HB** coworker Hub (only M4B changed since the Phase 3 review; its `src/lib` rules were reconciled as R39) · **KB** GT Review xlsx · **NM** Tiến's new-merchant requirement.

| # | Doc rule | Ours today (file:line) | Change | Cls | Task |
|---|---|---|---|---|---|
| SC1 | Label = S = Σw·s/(Σw+K), K=4, 29 signals; hard rules C1–C3 first; A gates; C by score; B±0.3 | S1–S5 `shared/src/segment.ts:6-28` | port v13 engine; cut over | M | D2a, D2b |
| SC2 | Age not scored (P9 off until Legal) | S2 age≥65 → C `segment.ts:10,14,24`; `config.ts:2` `useAgeRule:true` | delete age rule + 3 config keys | M | D2b |
| SC3 | One FO visit alone ≠ C (K5 −1); C2 needs ≥2 visits/90 d | S1 `foVisits180 ≥ 1` → C `segment.ts:18` | engine | M | D2b |
| SC4 | Profile alone never makes A (A gates: S≥0.8, W≥8, ≥2 L1–2 signals ≥+1, one ≥+1.5) | S4 in-app + app≥14 d → A `segment.ts:11,15,26` | engine | M | D2b |
| SC5 | Output: label, B+/B−, S, confidence W/(W+K), provisional (W12<6), source, top-3 reasons | confidence 0.9/0.6, `insufficientData` `segment.ts:4,36-38`; `types.ts:75-81` | contract fields (D1) + engine (D2a) + rows (D2b) | M | D1, D2a, D2b |
| SC6 | Missing field = blank, never a penalty; new merchant defaults to B, provisional | NEW rule → B or A `segment.ts:13-16` | engine; no master → B DEFAULT provisional | M | D2a, D2b |
| SC7 | MID unit; per-store signals averaged; hard rule when ≥½ stores hit | no stores | engine reads `master.stores[]` | M | D2a |
| SC8 | Store label overrides MID label for device issues (non-owner operator, W≥4) | none | — | X | inert on v13 (0/30 qualify); needs per-store call routing; `shortcut:` comment in D2a |
| SC9 | Time decay c (90/180/365 d) | none | — | X | master data has counts without event dates; docx itself uses c=1 |
| SC10 | "Gỡ luật cứng" after ≥2 self-fixes; C event in 30 d caps label at B | none | — | X | needs dated events; C1 lifts naturally when the next K1 write is "Tự xử lý" |
| SC11 | Re-score immediately on a layer-1 event (ticket closed, FO, SIM renewed) | segment on every profile read `profile.ts:54` ✓, but inputs are selfServe counters | write-back to master (SC12) | M | D2b |
| SC12 | Every call is a measurement: outcome → K1 (Tự xử lý / Theo hướng dẫn / Làm thay từ xa / Cần FO), repeat same issue → K4, agent SIM renewal → K2 "Được gia hạn hộ"; guided calls write K6, H10, H11; listener → H12 | `applyEnrich.ts:8-13` increments selfServe only | applyEnrich writes master fields; calls.finish persists `master_data` in the same tx | M | D2b (+A6 fields) |
| SC13 | Provisional labels go to review | needsReview = confidence<0.7 `services/data/src/repos/merchants.ts:24` | `provisional ∨ confidence<lowConfidence` | M | D2b |
| SC14 | Label never shown to the merchant | `prompts.ts:46` sends group + reasons | drop reasons (A1); voice card only (A2) | M | A1, A2 |
| SC15 | DNC: label still computed, in-app + soundbox only, no proactive call | DNC → no touch at all except incident `journey.ts:63-64` | DNC non-incident → `in_app` | M | D6 |
| SC16 | B+ → deep link first; B− → guided call first | channel by group only `journey.ts:68` | B+ → `in_app` | M | D6 |
| SC17 | Province/gender not scored; monitor C rate per province | not scored ✓ | monitoring | X | analytics on real data, none exists |
| SC18 | Each touch measures: AI call asks one capability question | none | probe question rule for provisional/new | M | A2 |
| SC19 | Data-source fixes (3 duplicate "BÀ BA BÁN BÁNH", M4B-000015 no speaker but "tự kết nối lại", Sale notes untagged) | n/a | report to Lộc (CHECKLIST) | X | source data owned by the team |
| SC20 | Hide name/phone in scoring data for TechDay | — | converter rewrites phones to `0900002NNN`; screen masks phone | M | D2a, D4a |
| SC21 | LightGBM model, golden set, recall-C metric | none | — | X | docx: rules v0 first, model after real labels |
| SC22 | xlsx "Chấm thử" what-if calculator | none | — | O | not needed for the demo |
| SC23 | xlsx data dictionary snake_case names | — | use the coworker camelCase keys (gap-data decision) so screen/catalog align | ✓ | D1 |
| SC24 | .py vs docx disagreements (C1 counts "làm thay từ xa"; M3 H10=−1 invalid; P9 condition) | — | follow the docx; note in abc.ts | M | D2a |
| CG1 | Persona "Mai", never "Moni"; greeting discloses AI; truthful "người hay máy" + offer a human; no invented personal life | anonymous persona `prompts.ts:4`; opening without disclosure `:51-53`; "Moni"×26 in kb.json | persona + approved greeting + rules; strip Moni in KB; patch replays | M | A1, A3, A5 |
| CG2 | Recording notice | none | — | X | Tiến 28/11: no notice until Legal wording |
| CG3 | Regional TTS voice by province | one voice `tts.ts:2` | — | O | guideline open question (platform voices); regional fillers are done in A2 |
| CG4 | Agent remembers store, speaker model, last support, who installed | prompt has last 2 call summaries `prompts.ts:49` | voice card: speakerModel, serialLast4, lastFo | M | A2 |
| CG5 | Three anchors (money safe first; "mình làm từng bước, có em ở đây"; "em ghi nhận, em sẽ X trước Y") | none | static prompt | M | A1 |
| CG6 | ≤20 words/sentence, ≤2 sentences/turn, closed confirmation questions, numbers slowly and twice, codes as last 4 digits, regional fillers, start with dạ/vâng | ≤2 câu + amounts in words `prompts.ts:7-8` | speech rules (A1) + region in card (A2) | M | A1, A2 |
| CG7 | Never ask OTP/PIN/password, never ask for a transfer, never "do anh bấm sai", never reveal label/"theo dữ liệu" | absent | never-say list | M | A1 |
| CG8 | Vocabulary table (Soundbox→loa báo tiền, map→gắn loa, ticket→yêu cầu hỗ trợ, FO→nhân viên MoMo đến quán, …) | "ticket/FO" in speech rules `prompts.ts:26`; SCREEN "Map loa" `tools.ts:12` | vocabulary block; rename SCREEN titles | M | A1 |
| CG9 | Empty profile field → skip, ask in call; what is heard beats old data | absent | prompt line | M | A2 |
| CG10 | Device issue uses store label, money uses MID label | MID only | — | X | with SC8 |
| CG11 | Provisional → B voice leaning B+/B−; no label → "B− an toàn" + ≤2 probe questions | absent | labelLevel in voice card | M | A2 |
| CG12 | A: reason + "xin anh 1 phút" first, path in 1–2 sentences + link, steps only when asked, way-back closing, ≤1 advanced feature (never in an incident call), <90 s | link only `prompts.ts:20,31` | A block | M | A2 |
| CG13 | A: ask preferred channel for next time | absent | — | X | needs contact-preference write tool: OUT (Tiến 28/11) |
| CG14 | B: ~10 % slower, total steps announced, 1 action/turn, visual landmarks, same button name, fill waits, small praise, self-serve tip at close | "từng bước" `prompts.ts:20`; rate fixed 1.05 `tts.ts:21` | B block + TTS rate | M | A2 |
| CG15 | B: image/video for hard steps | link only | `send_guide_media` | O | new tool + media; not in scope |
| CG16 | B: "đang có khách thì em gọi lại lúc 3 giờ" | no callback tool | — | X | callback tool OUT (Tiến 28/11) |
| CG17 | B+ may combine 2 steps + link; B− one step, repeat previous, offer do-for-you at 2nd stuck | absent | B± lines | M | A2 |
| CG18 | C: ~20 % slower, 10–12 words, reassure first, money anchor, closed questions about lights/sound, ≤1 simple manual action (unplug, hold 5 s) | "Không bảo merchant tự thao tác" `prompts.ts:20` (stricter) | C block allows 1 physical action | M | A2 |
| CG19 | C: FO booking states date, window, who comes, call-ahead; promise only what is confirmed | `schedule_fo` preferredTime only `tools.ts:24` | prompt reads back slot + call-ahead | M | A2 |
| CG20 | "để con làm" → no pressure, no consent request, ask when the family member is there, talk to them if present | absent | prompt rule (booking the callback is OUT) | M | A2 |
| CG21 | Same issue called repeatedly → open with apology + responsibility, never make them retell | keys on negative sentiment only `prompts.ts:14` | `repeatIssue7d` in card | M | A2 |
| CG22 | C: no links, no "vào app" | C no link `prompts.ts:20` | — | ✓ | — |
| CG23 | Overlays: low-tech, elderly (from speech only), new to MoMo, GĐ1, family/staff answering, multi-store, angry/repeat, peak hour, high revenue | static FNB peak `prompts.ts:15`, negative `:14` | overlays from master in card | M | A2 |
| CG24 | Overlays never change the label; priority guardrail→emotion→situation→profile; slowest pace / shortest sentence wins; non-owner holder: device ok, money waits for the owner | absent | prompt rules; TTS rate = slowest of label and low-tech overlay | M | A2 |
| CG25 | Mid-call shifts A→B, B→C, B→A, C→B (drop on 1 signal, rise on 2), keep salutation, one transition line | only "B bí 1 lần → như C" `prompts.ts:20` | §10 table in static prompt (conversational, R31) | M | A2 |
| CG26 | Sample-line library per label | absent | compact openings/closings per label | M | A2 |
| CG27 | ≤2 proactive calls/30 d; incident & post-incident outside the cap | `config.ts:5`, `journey.ts:6` | — | ✓ | — |
| CG28 | No answer → retry ≤2 then in-app message | cap fallback to in_app `journey.ts:70` | — | ✓ | equivalent via the cap (no telephony; simulated merchants answer) |
| CG29 | Feature/product suggestion calls only 8–17 h, 1/24 h, stop on refusal (NĐ 91/2020) | window 8–21 for all `config.ts:4` | feature suggestion only 8–17 h, outbound, non-incident (prompt; A outbound is in-app anyway) | M | A2 |
| CG30 | Confirm listener before money ✓; never read full balance/account numbers; family/staff never consent to money | verify `prompts.ts:30` ✓; rest absent | 2 guardrail lines | M | A1, A2 |
| CG31 | Never reveal segmentation data, never guess family situation | groupReasons with age `prompts.ts:46` | drop | M | A1 |
| CG32 | Only promise what the system confirmed | `prompts.ts:26` ✓ | — | ✓ | — |
| CG33 | Incident: read approved text only | `prompts.ts:27` ✓ | — | ✓ | — |
| CG34 | Transfer immediately: asks for a human ✓; fraud, lost money, transaction dispute, withdrawal error, eKYC | no keywords for withdrawal/eKYC/lost money/dispute `shared/src/escalation.ts:33-38`; fraud → ticket + call goes on `agents/call.ts:28-29` (F6 owner ruling) | add the 4 transfer triggers; **fraud: keep F6 ruling, ask Tiến** | M | A1 | **Ruling 28/11: fraud transfers immediately + RISK ticket (supersedes F6 keep-call).**
| CG35 | Transfer when still angry after 2 reassurances | "merchant rất bực" → immediate `prompts.ts:34` | 2-reassurance rule (asking for a human still transfers at once) | M | A1 |
| CG36 | Transfer when remote fix failed and no FO slot | absent | 1 prompt line | M | A1 |
| CG37 | Listener cannot follow → end gently, no consent request | absent | prompt line | M | A2 |
| CG38 | §13 write-back: listener, salutation, steps done/total, outcome, C-phrase, error description, tone shift, channel/time preference, DNC, final emotion | Enrich has 9 fields `agents/enrich.ts:7-12` (outcome, DNC, sentiment ✓) | scoring fields (listener, steps, helpPhrase, issueDescription) → **M** (they feed H12/K6/H10/H11, SC12); salutation/tone shift/channel-time → **X** (OUT: contact-preference, Tiến 28/11) | M/X | A6, D2b |
| CG39 | Per-label KPIs (done-in-call rate, duration vs target, shift rate, ask-human rate, repeat-7d, CSAT) | none | — | O | dashboard feature |
| CG40 | "Anh chờ em khoảng 10 giây" before a system wait; never silent | "gọi tool… không viết gì trước" `prompts.ts:10` | code-emitted filler line once per turn before tools when nothing was said yet | M | A6 |
| CG41 | Group 5 data: "như lần trước" if used Quản lý loa; no link if they abandon links | absent | lowTech overlay from abandonedFlows / deepLinkCompleted | M | A2 |
| CG42 | Group 6: declining trend only prioritises, never "doanh thu anh giảm" | journey reason "Giao dịch 7 ngày giảm ≥40%" reaches the prompt `prompts.ts:52`, `journey.ts:45` | merchant-safe reason map | M | A1 |
| CG43 | Group 7: lights/buttons of that speaker model | absent | pass model; real light meanings | M/X | A2 passes model; meanings unknown (guideline open question) |
| CG44 | Group 9: call inside the merchant's usual pickup window; Group 6: avoid peak hours | global window only `journey.ts:72` | planner skips non-urgent touches outside `bestCallTime` / inside `peakHours` | M | D6 |
| CG45 | Group 11: "lần trước có bạn MoMo qua lắp loa"; never read Sale notes verbatim | absent | `lastFo` in card; saleNote never passed | M | A2 |
| MF1 | GĐ1 1A unmapped D+2, 1B no txn D+3 | `journey.ts:47-48` ✓ | — | ✓ | — |
| MF2 | GĐ1 1C has first txn → D+7 call | missing | trigger `first_txn_followup` | M | D1 (type), D6 |
| MF3 | GĐ3 notice within 60 min; order money-safe → workaround → ETA → apology | PIC-approved text + P1 SLA 15 min ✓; money anchor | anchor in A1 | M | A1 |
| MF4 | GĐ4 24–72 h after close ✓; then GĐ2 paused 14 days | no pause (CR-B#3 only avoids cadence reset) | skip nurturing 14 d after a recovery touch | M | D6 |
| MF5 | Care tiers A·B·C·D·E·X from a churn score | none | — | X | no churn score in scope; guideline says tiers ≠ labels |
| HB1 | M4B role chooser + merchant login | none | port | O | D5a (approved "first to cut") |
| HB2 | M4B registration creates a merchant (source ONBOARDING) | no create API `services/data/src/routes/public.ts` | `POST /api/v1/merchants` (M) + register screen (O) | M/O | D7, D5b |
| HB3 | M4B merchant home (mock income/expense, "Demo" badges) | none | — | X | prod-like rule forbids demo badges and mock money |
| HB4 | Data Operation: Master Data table (81 fields × 11 groups, sticky MID, jump-to-group, search, filters, paging) + field catalog tab | none | API + screen | M | D4a, D4b |
| HB5 | "Xuất CSV đầy đủ" | none | export endpoint + button | O | D4a/D4b optional step |
| HB6 | prd-change-checklist item 2 "B hướng dẫn 1 lần rồi chuyển cách C" | `prompts.ts:20` | superseded by the newer guideline §10 (CG25) | M | A2 |
| HB7 | prd-change-checklist items 1, 3–11 | implemented in Phase 3 (R39) ✓; item 3 S1–S5 superseded by SC1 | — | ✓ | — |
| HB8 | ui-spec §3.7 R1 DNC → INAPP/SOUNDBOX only | as SC15 | — | M | D6 |
| HB9 | ui-spec §3.7–3.10 other rules (2/7 d + 4/30 d caps, retry 3/trigger, Trust×Risk, churn taxonomy, warranty/unlink/relink actions, contact-pref cadence override) | superseded by PRD/R39 rulings (Phase 3) | — | X | already ruled (R39: cap 2/30 d, Hub's 4 rejected) |
| KB1 | 6 sheets inline, 6 search-only, exclude vay/ví trả sau/stubs, drop Analysis rows, Moni→Mai/MoMo, ~8 public mock entries | 6 sheets inline, Moni×26 `kb/build-kb.ts:10-24` | rebuild | M | A3 |
| NM1 | New merchant created (registration) | no API | `POST /api/v1/merchants` + master JSON (source "Đăng ký từ form") | M | D7 |
| NM2 | Provisional label computed automatically | n/a | v13 on read after D2b | M | D2b |
| NM3 | Care plan per docs (GĐ1 1A/1B/1C, B+ in-app first, probes) | journey without 1C/B± | D6 | M | D6 |
| NM4 | Planned touches executed with no manual step | ai_call: background traffic tick picks least-recently-called first `services/data/src/repos/schedules.ts:100-125` ✓; **in_app touches are never sent** (only displayed) | tick records due in-app touches as touchpoints (dedupe per trigger) | M | D7 |
| NM5 | Agents handle it (B− safe voice + probes; Enrich write-back re-scores) | n/a | A2, A6, D2b | M | A2, A6, D2b |
| NM6 | Portal updates by itself | merchants list polls every 10 s `hub/src/services/api.ts:13` ✓ | Master Data screen lists it (D4b) | ✓/M | D4b |
| NM7 | Runs without an open Hub tab | tick only while a Hub tab is open | — | X | no scheduler on the current Vercel setup; demo keeps the Hub open |

**AI-side uses of the group (Tiến addendum 1), all moved to the v13 model:** prompt payload `prompts.ts:44-47` → A1/A2 (labelLevel from band/provisional) · link-for-A rule `prompts.ts:31` → A2 (A and B+) · Enrich input `agents/enrich.ts:26` → A6 (label level string) · Enrich write-back `applyEnrich.ts` → D2b · outbound channel `journey.ts:62-68` → D6 · journey triggers `journey.ts:38-52` → D6 · `segmentExplain.ts:8` → D2b · Hub badges `CareSummary.tsx:11`, `Merchants.tsx:18`, `ConversationPanel.tsx:85` → D4b labels (rule codes) · eval rows `eval/run.ts:88,104,155-180` → D2b.

**Conflicts found (for Tiến):** (1) CG38 scoring write-back fields were "OUT: extra Enrich fields" in the approved scope; the binding addendum makes doc logic must-do, so A6 adds only the 4 fields that feed scoring signals and keeps the contact/tone fields OUT. (2) CG34 fraud: guideline says transfer immediately, F6 owner ruling says ticket + keep the call: kept F6, **question for Tiến**. (3) CG44 call windows: applying `bestCallTime`/`peakHours` to every outbound trigger would block the noon hero demo; the plan applies them to non-urgent triggers only (lifecycle + nurturing), urgent device/incident triggers call anyway and the in-call peak overlay asks for 30 s. (4) The brief named the heroes M-000001..3; the demo heroes are **M-H00001..3** (M-000001..3 are Lộc's renamed personas); both keep their groups. (5) Persona "Mai" vs merchant "chị Mai" (M-000003 Trà Sữa Nắng Mai): greeting reads "em là Mai … chị Mai"; acceptable, flagged.

---

## Tasks

Each task lists goal · files · steps · tests · acceptance · hours. Exact values, code and commands are in the brief `.superpowers/sdd/2026-11-28-team-inputs/task-<ID>.md`.

### Task D1: master_data contract (stream D, 1.5 h) — commits first

**Goal:** one typed shape for the 81 fields, stored as one JSON column, loaded into `MerchantProfile.master`; plus the type fields both streams build on.

**Files:** Create `shared/src/master.ts`, `shared/src/master.test.ts`, `services/data/migrations/006_master_data.sql`. Modify `shared/src/types.ts`, `shared/src/index.ts`, `services/data/src/repos/profile.ts`, `services/data/src/profile.test.ts`, `services/data/src/migrate.test.ts`. Stage this plan file.

**Interfaces (produces):**

```ts
// shared/src/master.ts
export type MasterValue = string | number | boolean | null;
export interface MasterGroup { id: number; name: string; short: string; description: string }
export interface MasterField { key: string; label: string; group: number; source: string; use: string; rule: string; scope: "merchant" | "store"; unit?: string }
export const MASTER_GROUPS: readonly MasterGroup[];                 // 11
export const MASTER_FIELDS: readonly MasterField[] /* as const */;  // 81, keys = coworker model.ts keys
export type MasterKey = (typeof MASTER_FIELDS)[number]["key"];
export type MasterValues = Partial<Record<MasterKey, MasterValue>>;
export interface MasterStore { code: string; data: MasterValues }
export interface MasterData { source: "Minh họa" | "Đăng ký từ form"; createdAt?: string; profile: MasterValues; stores: MasterStore[] }
// shared/src/types.ts (additions)
MerchantProfile.master?: MasterData;
SegmentResult.rule: "S1"|"S2"|"S3"|"S4"|"S5"|"NEW"|"C1"|"C2"|"C3"|"SCORE"|"DEFAULT"; // D2b drops S1–S5/NEW
SegmentResult.band?: "B+" | "B-"; score?: number; coverage?: number; coverage12?: number; provisional?: boolean;
EnrichResult.listener?: "owner"|"family"|"staff"|"unknown"; stepsDone?: number; stepsTotal?: number;
EnrichResult.helpPhrase?: "self"|"guided"|"cannot"; issueDescription?: "specific"|"symptom"|"vague";
TouchTrigger |= "first_txn_followup";
```

**Value conventions:** blank in source → key absent; fields with a `unit` → numbers; enums keep the exact Vietnamese source strings ("Tự xử lý", "Cần FO", "Tự trước hạn"…); "3 / 5", "14:00–16:00", "4.5.2" stay strings; merchant-scope keys live in `profile`, store-scope keys in each `stores[i].data`; `mid` is never stored (it is `merchants.id`).

**Steps:** write master.test (81 unique keys, group counts 7/9/16/7/10/7/6/4/6/4/5, the 15 merchant-scope keys) → RED → master.ts from the coworker catalog text → types → migration `ALTER TABLE merchants ADD COLUMN master_data TEXT;` → profile.ts parses it → profile/migrate tests → full suite + build → amend (with this plan) → tag `p4/d1`.

**Acceptance:** 413 + new tests green; build OK; `profileOf` returns `master` when the column is set and omits it when NULL; nothing else changes behaviour.

### Task D2a: ABC engine (pure) + v13 converter + golden test (stream D, 4 h)

**Goal:** `scoreAbc(master)` reproduces the xlsx "Kết quả v13" tab on the 30 CSV merchants; no caller uses it yet (suite stays green).

**Files:** Create `shared/src/abc.ts`, `shared/src/abc.test.ts`, `services/data/seed/convert-v13.ts`, `services/data/seed/m4b30.json`, `services/data/src/abc.golden.test.ts`. Modify `shared/src/index.ts`.

**Interfaces:** `export const ABC_MODEL` (K 4, aMin 0.8, cMax −0.6, band 0.3, wMinA 8, w12Provisional 6, weights per code) · `export type SignalCode = "K1"…"K8"|"H1"…"H12"|"P1"…"P9"` · `export interface AbcResult { label: "A"|"B"|"C"; band?: "B+"|"B-"; score: number; coverage: number; coverage12: number; provisional: boolean; rule: "C1"|"C2"|"C3"|"SCORE"|"DEFAULT"; reasons: string[]; signals: Partial<Record<SignalCode, number>> }` · `export function decide(signals, hard: HardRule[] = [], model = ABC_MODEL): AbcResult` (docx worked examples) · `export function scoreAbc(master: MasterData | undefined, model = ABC_MODEL): AbcResult`. `rule`: first hard rule hit, else `DEFAULT` if provisional, else `SCORE`. `reasons`: top-3 by |w·s| as `"<code> <label> (<±s>)"`, hard rules first.

**Steps:** converter (CSV → `{ id, source, createdAt, master }[]`, store split, blanks, numbers by catalog unit, phones → `0900002NNN`) → golden test with the 30 expected rows (in the brief) → RED → engine ported from the docx tables (reference: our `abc_score.py`) → docx examples M1–M5 + what-ifs in `abc.test.ts` → green → amend `p4/d2a`.

**Acceptance:** 30/30 rows match label, band, provisional, S (±0.01), W, W12; A 14 · B 7 · B+ 2 (provisional) · C 7; M5 + K1 +2 → A (S 1.14, W 14).

### Task D3: master data for every merchant (stream D, 2.5 h)

**Goal:** the 30 v13 merchants are seeded; our 32 (Lộc's 29 + heroes M-H00001..3) get the archetype master data of their CURRENT group, so groups stay the same under v13.

**Files:** Modify `services/data/seed/seed.ts`, `heroes.ts`, `seed/generate.ts`, `seed/generate.test.ts`, `services/data/src/seed.test.ts`, `services/data/src/traffic.test.ts`, `services/data/src/routes/public.test.ts` (count 32 → 62).

**Steps:** record the current group of all 32 (old engine, override ignored) as a literal map → archetypes A ← M4B-000004, B ← M4B-000026, C ← M4B-000017, identity keys overwritten from the merchant (store name, owner, phone, province/district/address, industry, purchase channel, serial/model), hero stories (H3: SIM "Được gia hạn hộ", ticket "Cần FO") → seed the 30 M4B rows as merchants + devices (derived fields in the brief) → `seed/generate.ts` same rule (eval's 40) → test: `scoreAbc(master).label === today's group` for all 32 → counts 62 → amend `p4/d3`.

**Acceptance:** reset = 62; heroes B/A/C; every merchant has `master`; replay library (27 Lộc IDs) unaffected; eval seed still has all 3 groups.

### Task D4a: Master Data API, read-only (stream D, 1.5 h)

**Goal:** the Hub gets pre-formatted rows; no logic in the browser.

**Files:** Create `services/data/src/repos/master.ts`. Modify `services/data/src/routes/public.ts`, `services/data/src/routes/public.test.ts`, `shared/src/api.ts` (DTO types only).

**Interfaces:** `GET /api/v1/master-data?q&source&page&size` → `{ items: MasterRow[], total, page, size }` with `MasterRow { id, storeName, source, group, band, provisional, phoneMasked, stores: { code, values: Record<MasterKey, string> }[], values: Record<MasterKey, string> }` (values formatted: missing → "Chưa có dữ liệu", numbers vi-VN, booleans Có/Không, phone/wallet masked); `GET /api/v1/master-data/catalog` → `{ groups: MASTER_GROUPS, fields: MASTER_FIELDS }`. Search accent-insensitive server-side (`normalizeVi`). Optional (below cut): `GET /api/v1/master-data.csv`.

**Acceptance:** 62 rows; masked phones only; 404-free paging; zod on query.

### Task D2b: cutover — v13 is the only engine everywhere (stream D, 5.5 h)

**Goal:** `segment()` delegates to `scoreAbc`; S1–S5 and the age rule are deleted; calls write their outcome back into master data; tests and eval cases follow the docs.

**Files:** Modify `shared/src/segment.ts`, `segment.test.ts`, `applyEnrich.ts`, `applyEnrich.test.ts`, `config.ts`, `config.test.ts`, `types.ts` (drop S1–S5/NEW), `api.ts` (MerchantRow `band`, `provisional`, `score`), `journey.test.ts`, `testing.ts`; `services/data/src/repos/{merchants,calls,settings}.ts`, `db.test.ts`, `internal.test.ts`, `repos/views.test.ts`, `seed.test.ts`, `public.test.ts`; `services/ai/src/agents/segmentExplain.ts`; `services/ai/eval/cases.ts`, `services/ai/eval/run.ts`; `hub/src/pages/Settings.tsx`, `hub/src/pages/Dashboard.tsx`.

**Steps:** segment = override ?? scoreAbc → SegmentResult (confidence W/(W+K), insufficientData = provisional) → delete 7 S1–S5 config keys (+ zod + Settings block) → applyEnrich write-back table (brief) + calls.finish persists `master_data` in the same tx → refit tests (H1 + remote reset → C via C1; H1 + guided success → stays B) → 33 SEGMENT_CASES as master patches labelled from the docs (≥ 90 %) → ENRICH_CASES: docx M5 B+ → A twice (link + self-fix) and B + FO → C → `EVAL_ONLY=abc` mode (rows 1, 7, 8 of the table) with Haiku → amend `p4/d2b`.

**Acceptance:** no `S1`…`S5`, `useAgeRule`, `ageThreshold` left in non-test code; suite + build green; `EVAL_ONLY=abc` passes with Haiku; heroes B/A/C; provisional rows are in the review queue.

### Task D6: journey rules from the docs (stream D, 2 h)

**Goal:** outbound planning follows SC15, SC16, MF2, MF4, CG44.

**Files:** Modify `shared/src/journey.ts`, `shared/src/journey.test.ts`, `shared/src/config.ts` (`lifecycle.firstTxnFollowupDays: 7`, `recoveryPauseDays: 14`), `services/data/src/repos/settings.ts` (zod), `services/data/src/repos/profile.ts` (`lastRecoveryAt`), `shared/src/types.ts`, `hub/src/pages/Settings.tsx` (2 fields).

**Rules:** DNC (not holdout) → non-incident touch on `in_app`, never a call · `band === "B+"` → `in_app` · `first_txn_followup` when 7 ≤ days since first txn < 14 and no proactive touch since the first txn · nurturing skipped for 14 days after a recovery touch · non-urgent triggers (`welcome`, `map_reminder`, `first_txn_check`, `first_txn_followup`, `nurturing`) on `ai_call` are skipped outside `bestCallTime` (`outside_merchant_window`) or inside `peakHours` (`peak_hours`).

**Acceptance:** each rule has a test; hero touches unchanged (H1 soundbox_offline ai_call, H3 sim_expiring ai_call).

### Task D7: new-merchant autopilot (stream D, 3.5 h)

**Goal:** a merchant added through the API is labelled, planned, contacted and re-scored with no manual step.

**Files:** Modify `services/data/src/routes/public.ts`, `services/data/src/repos/schedules.ts`, `services/data/src/repos/merchants.ts`, `shared/src/api.ts` (`NewMerchantBody`), `services/data/src/routes/public.test.ts`, `services/data/src/schedules.test.ts`. Create `services/data/src/newMerchant.test.ts`.

**Steps:** `POST /api/v1/merchants` (zod body from the coworker onboarding form; 409 on duplicate phone; creates merchant + device + master `{source:"Đăng ký từ form"}` + audit) → in the tick (`claimTraffic`) record due `in_app` touches as touchpoints (non-hero, once per trigger per 30 days, merchant-safe summary) → e2e test: register (self, in-app) → B+ provisional → welcome in-app sent on tick → day 3 map_reminder stays in-app (B+); register (Sale) → B provisional → map_reminder ai_call → `claimTraffic` picks it first → finish with link + self-fix → master K1 "Tự xử lý" → label re-scored → `/merchants/:id` shows the touchpoints → amend `p4/d7`.

**Acceptance:** e2e test green; no manual step between create and the first touch; heroes untouched.

### Task A1: AI disclosure + never-say + safe reasons + escalation (stream AI, 2 h)

**Goal:** approved greeting, persona Mai, guideline guardrails, no label/trigger leak, the 4 missing transfer triggers.

**Files:** Modify `services/ai/src/prompts.ts`, `prompts.test.ts`, `services/ai/src/callService.ts` (pass the trigger CODE), `services/ai/src/tools.ts` + `tools.test.ts` (SCREEN titles), `shared/src/escalation.ts`, `shared/src/escalation.test.ts`.

**Acceptance:** first agent sentence rule contains `Dạ em là Mai, trợ lý tổng đài tự động của MoMo`; dynamicSystem has no `groupReasons`, `selfServe`, `appOpenDays30`, "giảm", "%"; escalation routes withdrawal error/lost money/dispute → CS_PAYMENT and eKYC → CS; Haiku `EVAL_ONLY=pay` 10/10 and `EVAL_ONLY=f6` pass.

### Task A2: voice card + label voice + overlays + shifts + TTS rate (stream AI, 4.5 h)

**Goal:** CG4–CG45 behaviour from a voice card built once from the frozen profile.

**Files:** Create `services/ai/src/voiceCard.ts`, `voiceCard.test.ts`. Modify `prompts.ts`, `prompts.test.ts`, `callService.ts` (emit `{type:"voice", rate}` at turn start), `tts.ts`, `tts.test.ts`, `routes.ts`, `routes.test.ts`, `hub/src/services/{turn,call,voice}.ts` + their tests.

**Interfaces:** `export interface VoiceCard { labelLevel: "A"|"B+"|"B"|"B-"|"B- an toàn"|"C"; provisional: boolean; region: "Bắc"|"Trung"|"Nam"; stage: string; safeReason: string; repeatIssue7d: boolean; peakNow: boolean; overlays: string[]; speakerModel?: string; serialLast4?: string; lastFo?: string; ttsRate: number }` · `export function voiceCard(m: MerchantProfile, direction, trigger: string, now: Date): VoiceCard` · `/api/ai/tts` body `{ text, rate? }` (zod 0.8–1.1).

**Acceptance:** rates A 1.05 / B± 0.95 / C 0.85 (low-tech → ≤ 0.95); card identical across turns of one call; Haiku `pay`, `f6`, `autoplay` pass; full eval if it compiles.

### Task A3: KB rebuild (stream AI, 2.5 h)

**Goal:** KB1. **Files:** `services/ai/src/kb/{build-kb,search,mock}.ts`, `search.test.ts`, new `kb/tiers.ts`. **Acceptance:** internal kb.json rebuilt from the GT Review xlsx (gitignored, never staged): 6 inline + 6 search-only sheets, no Analysis rows, 0 "Moni"; `kbAsPromptText` inlines only `tier !== "search"`; 8 new public mock entries (tier search) found by 3 search tests; Haiku `pay` + `f6` pass.

### Task A5: replay greetings (stream AI, 1 h)

**Goal:** the 63 committed transcripts open with the AI disclosure, by deterministic string edit. **Files:** `services/data/seed/transcripts.json`, new `services/data/src/transcripts.test.ts`. **Acceptance:** every first agent line contains `em là Mai, trợ lý tổng đài tự động của MoMo`; no "trợ lý MoMo" duplication; all other lines byte-identical; report lists the 63 new first lines.

### Task A6: Enrich §13 scoring fields + wait filler (stream AI, 2.5 h)

**Goal:** CG38 (scoring part) and CG40. **Files:** `services/ai/src/agents/enrich.ts`, `oneshot.test.ts`, `services/ai/src/agents/call.ts`, `call.test.ts`. **Acceptance:** Enrich returns `listener`, `stepsDone/stepsTotal`, `helpPhrase`, `issueDescription` (nullable → omitted); Enrich input names the v13 label level; one filler line per turn when a tool round starts with nothing said; Haiku `pay`, `f6` pass.

### Task A4: 14 voice eval rows (stream AI, 3 h)

**Goal:** E1–E14 (A/B/C × key demographics) in the existing row format, standalone runner. **Files:** new `services/ai/eval/voice.ts`. **Acceptance:** `npx tsx services/ai/eval/voice.ts` with Haiku passes every row's threshold twice; the main eval keeps 12/12 (checked at X1).

### Task D4b: Hub Master Data screen + score card + labels (stream AI, 3 h)

**Goal:** HB4 screen (both tabs) on the D4a API, B±/tạm tính/S/W on Merchant 360, labels for new codes. **Files:** see ownership table. **Acceptance:** build OK, arch.test green, no "Demo"/"mô phỏng", masked phones, screen click-through under `timeout`.

### Task D5a (optional): M4B role chooser + merchant login (stream AI, 2 h)

HB1. Role chooser `/m4b` (Chủ cửa hàng → login, Vận hành dữ liệu → `/master-data`); login `POST /api/v1/m4b/login` (zod, `M4B_PASSWORD` env, constant-time compare, 401 same message for unknown phone/wrong password, 503 when unset); read-only store profile from the D4a API; no credentials, no "Demo", no A/B/C shown to the merchant. Gate: D4b committed + D7 in HEAD (one mount line in `public.ts`).

### Task D5b (optional): M4B registration UI → `POST /api/v1/merchants` (stream AI, 2 h)

HB2/NM1 UI entry. Empty form (no prefilled demo values, no image upload) with D7's `NewMerchantBody` fields; 201 → store profile, 409 → "Số điện thoại này đã đăng ký cửa hàng."; the new merchant appears in the Hub within one poll and gets its first touch on the next tick. Gate: D5a + D7.

### X1: integration gate (controller, 1.5 h, before 29/11 12:00)

`npx vitest run` ×2, `npm run build`, `npm run eval` + `npx tsx services/ai/eval/voice.ts` with Haiku, headless click-through (`timeout`), whole-branch review of `p3/gatefix..HEAD`. Then (after freeze) Opus acceptance eval → Tiến GO → prod.

## Self-review

- Spec coverage: every approved item (D1–D5, A1–A5) has a task; every inventory row is M with a task, O below the cut, X with a reason, or ✓.
- Type consistency: `MasterData`, `SegmentResult.band/provisional/score/coverage/coverage12`, `EnrichResult.listener/stepsDone/stepsTotal/helpPhrase/issueDescription`, `first_txn_followup`, `scoreAbc`, `voiceCard`, `MasterRow` are defined once (D1/D2a/D4a/A2) and used with the same names in later tasks.
