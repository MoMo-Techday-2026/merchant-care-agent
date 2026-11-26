# Merchant Care Agent MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Chạy thật vòng Profile → Segment → Call (voice) → Enrich trên dữ liệu giả lập, deploy lên Cloud Run với mã truy cập, trong 1 ngày.

**Architecture:** npm workspaces gồm `shared/` (kiểu dữ liệu + luật thuần, dùng chung), `server/` (Express, stateless, gọi Claude Messages API, SSE) và `web/` (Vite React tối giản làm host cho màn cuộc gọi; sau MVP chuyển tính năng sang UI Merchant Care Hub của Lộc). State merchant nằm ở localStorage trình duyệt; server nhận snapshot mỗi request.

**Tech Stack:** Node 24, TypeScript (ESM), Express 4, `@anthropic-ai/sdk`, `zod`, `xlsx` (SheetJS), `@google-cloud/text-to-speech`, Vite + React 18, vitest + supertest.

**Spec:** `docs/superpowers/specs/2026-11-26-merchant-care-agent-mvp-design.md` (requirement gốc: `../Archive/PRD.md`).

## Global Constraints

- Model: `claude-opus-5-5` cho mọi agent. Call Agent: `output_config.effort = "low"`; Enrich, Incident: `"medium"`; Segment explain, Merchant sim: `"low"`. Không gửi `thinking` (Opus 5.5 mặc định adaptive; `disabled` và `budget_tokens` bị 400). Không dùng `temperature`/`top_p`/`top_k`. Không prefill assistant. Không dùng `tool_choice` `any`/`tool` (400 trên Opus 5.5).
- Call Agent gọi qua `client.beta.messages.stream` với `betas: ["server-side-fallback-2026-07-01"]`, `fallbacks: "default"`; luôn kiểm `stop_reason` (`refusal` → không chạy tool, trả câu xin lỗi cố định và chuyển người).
- Lỗi API bắt theo lớp: `Anthropic.RateLimitError` → SSE `error {code:"busy"}`; `Anthropic.APIError` khác → `error {code:"api"}`; không so chuỗi thông báo lỗi.
- Tool của Call Agent: `eager_input_streaming: true`; server **luôn** kiểm input bằng zod trước khi chạy; input sai → `tool_result` `is_error: true`.
- Không dữ liệu merchant thật; seed giả lập. Không lưu audio. Key Claude/TTS chỉ ở server (env). Mọi `/api/*` cần header `x-access-code`.
- Giả định G1–G8 của spec nằm trong `shared/src/config.ts`, đổi được không cần sửa code luật.
- Câu agent nói: tiếng Việt, xưng "em", gọi "anh/chị", ≤ 2 câu mỗi lượt, không lặp lại cùng một câu trả lời trong một cuộc gọi.
- ESM: không dùng `__dirname`; dùng `fileURLToPath(import.meta.url)`.

---

## File map

| File | Trách nhiệm |
|---|---|
| `package.json`, `tsconfig.base.json`, `vitest.config.ts` | workspaces, cấu hình TS/test chung |
| `shared/src/types.ts` | kiểu dữ liệu (spec §5) |
| `shared/src/config.ts` | ngưỡng + cờ G1–G8 |
| `shared/src/segment.ts` | luật S1–S5 → `SegmentResult` |
| `shared/src/journey.ts` | 6 chặng + nhịp + guardrail → `TouchDecision` |
| `shared/src/escalation.ts` | luật chuyển người deterministic |
| `shared/src/applyEnrich.ts` | áp `EnrichResult` vào profile + tính lại nhóm |
| `seed/generate.ts` → `seed/merchants.json`, `seed/personas.json` | dữ liệu giả lập tất định |
| `server/src/kb/build-kb.ts` → `server/src/kb/kb.json` | KB từ `Ground truth soundbox.xlsx` |
| `server/src/app.ts`, `server/src/index.ts`, `server/src/guard.ts` | Express app, mã truy cập, rate limit |
| `server/src/llm.ts` | adapter Claude (stream turn, parse, create) — điểm duy nhất chạm SDK |
| `server/src/tools.ts` | định nghĩa + thực thi tool trên snapshot |
| `server/src/prompts.ts` | system prompt Call Agent (tĩnh + động) |
| `server/src/agents/call.ts` | vòng tool + chia câu + SSE events |
| `server/src/agents/{enrich,merchantSim,segmentExplain,incidentDraft}.ts` | các agent 1 lần gọi |
| `server/src/tts.ts` | Google Cloud TTS |
| `server/src/routes.ts` | các endpoint `/api/*` |
| `server/eval/cases.ts`, `server/eval/run.ts` | bộ eval PRD mục 7 |
| `web/src/*` | host UI: danh sách, hồ sơ, màn cuộc gọi, voice |
| `Dockerfile`, `.dockerignore`, `README.md` | build 1 image, hướng dẫn, nguồn dữ liệu |

---

### Task 1: Scaffold workspace + kiểu dữ liệu + config

**Files:**
- Create: `package.json`, `tsconfig.base.json`, `vitest.config.ts`, `.gitignore`, `shared/package.json`, `shared/tsconfig.json`, `shared/src/types.ts`, `shared/src/config.ts`, `shared/src/index.ts`
- Test: `shared/src/config.test.ts`

**Interfaces:**
- Produces: tất cả kiểu trong `types.ts`; hằng `CONFIG` trong `config.ts`; package `@mca/shared` export `*` từ `src/index.ts`.

- [ ] **Step 1: Tạo cấu hình workspace**

`package.json`
```json
{
  "name": "merchant-care-agent",
  "private": true,
  "type": "module",
  "workspaces": ["shared", "server", "web"],
  "scripts": {
    "test": "vitest run",
    "build": "npm run build -w web && npm run build -w server",
    "seed": "tsx seed/generate.ts",
    "kb": "tsx server/src/kb/build-kb.ts",
    "eval": "tsx server/eval/run.ts"
  },
  "devDependencies": {
    "tsx": "^4.19.0",
    "typescript": "^5.6.0",
    "vitest": "^2.1.0"
  }
}
```

`tsconfig.base.json`
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "esModuleInterop": true,
    "resolveJsonModule": true,
    "skipLibCheck": true,
    "outDir": "dist"
  }
}
```

`vitest.config.ts`
```ts
import { defineConfig } from "vitest/config";
export default defineConfig({ test: { include: ["shared/src/**/*.test.ts", "server/src/**/*.test.ts", "seed/**/*.test.ts"] } });
```

`.gitignore`
```
node_modules/
dist/
.env
*.log
```

`shared/package.json`
```json
{ "name": "@mca/shared", "version": "0.1.0", "type": "module", "main": "src/index.ts", "types": "src/index.ts" }
```

`shared/tsconfig.json`
```json
{ "extends": "../tsconfig.base.json", "include": ["src"] }
```

- [ ] **Step 2: Viết `shared/src/types.ts`**

```ts
export type Group = "A" | "B" | "C";
export type Sentiment = "positive" | "neutral" | "negative";
export type Channel = "in_app" | "ai_call";

export interface Transaction { at: string; amount: number; status: "success" | "pending" | "failed" }

export interface MerchantProfile {
  id: string;
  storeName: string;
  ownerName: string;
  phone: string;
  idLast4: string;                      // 4 số cuối CCCD giả lập, dùng cho verify_caller (G8)
  district: string;
  purchaseChannel: "in_app" | "sale" | "marketplace";
  appOpenDays30: number;
  selfServe: { success180: number; fail180: number; foVisits180: number };
  device: { soundboxOnline: boolean; offlineSinceDays: number; simExpiresInDays: number; batteryPct: number };
  lifecycle: { purchasedAt: string; mappedAt?: string; firstTxnAt?: string };
  transactions: Transaction[];
  openIncident?: { id: string; title: string; approvedMessage: string; etaText: string };
  lastIncidentClosedAt?: string;
  lastProactiveTouchAt?: string;
  sentimentHistory: Sentiment;
  flags: { doNotCall: boolean; holdout: boolean; suspectedFraud: boolean };
  ownerBirthYear?: number;
  segment?: SegmentResult;
  callLog: CallRecord[];
}

export interface SegmentResult {
  group: Group;
  rule: "S1" | "S2" | "S3" | "S4" | "S5" | "NEW";
  reasons: string[];
  confidence: number;
  insufficientData: boolean;
}

export interface ToolAction { tool: string; input: unknown; result: unknown }

export interface CallRecord {
  id: string;
  direction: "outbound" | "inbound";
  startedAt: string;
  trigger: string;
  transcript: { role: "agent" | "merchant"; text: string }[];
  actions: ToolAction[];
  enrich?: EnrichResult;
  handedOff?: Handoff;
}

export interface Handoff { to: "CS" | "CS_PAYMENT" | "RETENTION" | "RISK" | "TELESALE" | "FO"; reason: string; summary?: string }

export interface EnrichResult {
  issue: "payment_status" | "soundbox" | "account_hkd" | "complaint" | "none";
  actionTaken: string;
  selfResolved: boolean;
  needsHuman: boolean;
  summary: string;
  sentiment: Sentiment;
  satisfaction1to5: number | null;
  doNotCallRequested: boolean;
}

export type TouchTrigger =
  | "incident" | "recovery" | "soundbox_offline_while_selling" | "sim_expiring" | "txn_drop"
  | "welcome" | "map_reminder" | "first_txn_check" | "nurturing";

export interface Touch { trigger: TouchTrigger; channel: Channel; reason: string; countsTowardCap: boolean }
export interface TouchDecision { touch: Touch | null; skipped?: string }
```

- [ ] **Step 3: Viết `shared/src/config.ts`**

```ts
export const CONFIG = {
  useAgeRule: false,            // G4: tắt tuổi cho đến khi pháp chế duyệt
  ageThreshold: 65,
  callWindow: { startHour: 8, endHour: 20 },
  maxProactiveCalls30d: 2,      // G2
  cadenceDays: { positive: 60, neutral: 30, negative: 7, negativeFollowUp: 14 },
  amountHandoffThreshold: 5_000_000, // G7
  maxCallMinutes: 4,
  lowConfidence: 0.7,
  lifecycle: { mapReminderDays: 2, firstTxnCheckDays: 3 },
  recoveryWindowHours: { min: 24, max: 72 },
  anomaly: { simExpiringDays: 7, txnDropRatio: 0.5 },
} as const;
```

`shared/src/index.ts`
```ts
export * from "./types.js";
export * from "./config.js";
export * from "./segment.js";
export * from "./journey.js";
export * from "./escalation.js";
export * from "./applyEnrich.js";
```
(Các file `segment`, `journey`, `escalation`, `applyEnrich` được tạo ở Task 2–5; cho tới lúc đó tạm comment 4 dòng export này và bỏ comment khi tạo file.)

- [ ] **Step 4: Test config**

`shared/src/config.test.ts`
```ts
import { describe, it, expect } from "vitest";
import { CONFIG } from "./config.js";

describe("CONFIG", () => {
  it("giữ giả định G2, G4, G7", () => {
    expect(CONFIG.maxProactiveCalls30d).toBe(2);
    expect(CONFIG.useAgeRule).toBe(false);
    expect(CONFIG.amountHandoffThreshold).toBe(5_000_000);
  });
});
```

- [ ] **Step 5: Cài và chạy test**

Run: `npm install && npx vitest run shared/src/config.test.ts`
Expected: PASS (1 test)

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json tsconfig.base.json vitest.config.ts .gitignore shared
git commit -m "chore: scaffold workspace, shared types and config"
```

---

### Task 2: Luật phân nhóm `segment.ts` (FR-03, PRD Decision flow 1)

**Files:**
- Create: `shared/src/segment.ts`
- Test: `shared/src/segment.test.ts`

**Interfaces:**
- Consumes: `MerchantProfile`, `SegmentResult`, `CONFIG`
- Produces: `segment(m: MerchantProfile, now?: Date): SegmentResult`; helper test `makeMerchant(overrides): MerchantProfile` export từ `shared/src/testing.ts`.

- [ ] **Step 1: Helper tạo merchant cho test** — `shared/src/testing.ts`

```ts
import type { MerchantProfile } from "./types.js";

export function makeMerchant(o: Partial<MerchantProfile> = {}): MerchantProfile {
  return {
    id: "M-TEST", storeName: "Tiệm Test", ownerName: "Nguyễn Văn Test", phone: "0900000000", idLast4: "1234",
    district: "Q.1, TP.HCM", purchaseChannel: "sale", appOpenDays30: 5,
    selfServe: { success180: 0, fail180: 0, foVisits180: 0 },
    device: { soundboxOnline: true, offlineSinceDays: 0, simExpiresInDays: 90, batteryPct: 80 },
    lifecycle: { purchasedAt: "2026-06-01T00:00:00Z", mappedAt: "2026-06-02T00:00:00Z", firstTxnAt: "2026-06-03T00:00:00Z" },
    transactions: [], sentimentHistory: "neutral",
    flags: { doNotCall: false, holdout: false, suspectedFraud: false },
    callLog: [],
    ...o,
  };
}
```

- [ ] **Step 2: Viết test thất bại** — `shared/src/segment.test.ts`

```ts
import { describe, it, expect } from "vitest";
import { segment } from "./segment.js";
import { makeMerchant } from "./testing.js";

describe("segment", () => {
  it("S1: thất bại ≥2 lần → C", () => {
    const r = segment(makeMerchant({ selfServe: { success180: 3, fail180: 2, foVisits180: 0 } }));
    expect(r.group).toBe("C"); expect(r.rule).toBe("S1");
  });
  it("S1: từng cần FO → C (C xét trước A)", () => {
    const r = segment(makeMerchant({ selfServe: { success180: 5, fail180: 0, foVisits180: 1 } }));
    expect(r.group).toBe("C");
  });
  it("S3: tự xử lý ≥2 lần → A", () => {
    const r = segment(makeMerchant({ selfServe: { success180: 2, fail180: 1, foVisits180: 0 } }));
    expect(r.group).toBe("A"); expect(r.rule).toBe("S3");
  });
  it("S4: mua in-app và mở app ≥10 ngày → A", () => {
    const r = segment(makeMerchant({ purchaseChannel: "in_app", appOpenDays30: 12, selfServe: { success180: 1, fail180: 0, foVisits180: 0 } }));
    expect(r.group).toBe("A"); expect(r.rule).toBe("S4");
  });
  it("S5: còn lại → B", () => {
    const r = segment(makeMerchant({ selfServe: { success180: 1, fail180: 1, foVisits180: 0 } }));
    expect(r.group).toBe("B"); expect(r.rule).toBe("S5");
  });
  it("S2 tắt mặc định: chủ lớn tuổi không mở app vẫn không vào C bằng tuổi", () => {
    const r = segment(makeMerchant({ ownerBirthYear: 1950, appOpenDays30: 0, selfServe: { success180: 1, fail180: 0, foVisits180: 0 } }));
    expect(r.rule).not.toBe("S2");
  });
  it("merchant mới chưa có lịch sử → NEW, insufficientData, độ tin cậy thấp", () => {
    const r = segment(makeMerchant({ selfServe: { success180: 0, fail180: 0, foVisits180: 0 }, purchaseChannel: "sale" }));
    expect(r.rule).toBe("NEW"); expect(r.group).toBe("B");
    expect(r.insufficientData).toBe(true); expect(r.confidence).toBeLessThan(0.7);
  });
  it("merchant mới mua in-app, mở app nhiều → A nhưng vẫn insufficientData", () => {
    const r = segment(makeMerchant({ purchaseChannel: "in_app", appOpenDays30: 15 }));
    expect(r.group).toBe("A"); expect(r.insufficientData).toBe(true);
  });
  it("sát ngưỡng hạ độ tin cậy", () => {
    const r = segment(makeMerchant({ purchaseChannel: "in_app", appOpenDays30: 10, selfServe: { success180: 1, fail180: 0, foVisits180: 0 } }));
    expect(r.confidence).toBe(0.6);
  });
  it("luôn có lý do", () => {
    expect(segment(makeMerchant({ selfServe: { success180: 1, fail180: 1, foVisits180: 0 } })).reasons.length).toBeGreaterThan(0);
  });
});
```

- [ ] **Step 3: Chạy test để thấy fail**

Run: `npx vitest run shared/src/segment.test.ts`
Expected: FAIL — `Failed to resolve import "./segment.js"`

- [ ] **Step 4: Viết `shared/src/segment.ts`**

```ts
import { CONFIG } from "./config.js";
import type { MerchantProfile, SegmentResult } from "./types.js";

const HIGH = 0.9, LOW = 0.6;

export function segment(m: MerchantProfile, now: Date = new Date()): SegmentResult {
  const { success180, fail180, foVisits180 } = m.selfServe;
  const hasHistory = success180 + fail180 + foVisits180 > 0;
  const age = m.ownerBirthYear ? now.getFullYear() - m.ownerBirthYear : undefined;
  const ageRule = CONFIG.useAgeRule && age !== undefined && age >= CONFIG.ageThreshold && m.appOpenDays30 <= 2;
  const inAppActive = m.purchaseChannel === "in_app" && m.appOpenDays30 >= 10;

  if (!hasHistory) {
    if (ageRule) return res("C", "NEW", [`Chủ ví ≥ ${CONFIG.ageThreshold} tuổi, gần như không mở app`], true);
    if (inAppActive) return res("A", "NEW", ["Tự mua loa qua in-app", `Mở app ${m.appOpenDays30}/30 ngày`], true);
    return res("B", "NEW", ["Chưa có lịch sử tự xử lý; mặc định cần hỗ trợ"], true);
  }
  if (fail180 >= 2 || foVisits180 >= 1) {
    const reasons = [];
    if (fail180 >= 2) reasons.push(`Hướng dẫn thất bại ${fail180} lần/180 ngày`);
    if (foVisits180 >= 1) reasons.push(`Từng cần FO ${foVisits180} lần`);
    return res("C", "S1", reasons, false, fail180 === 2 && foVisits180 === 0);
  }
  if (ageRule) return res("C", "S2", [`Chủ ví ≥ ${CONFIG.ageThreshold} tuổi, gần như không mở app`], false);
  if (success180 >= 2) return res("A", "S3", [`Tự xử lý thành công ${success180} lần/180 ngày`], false, success180 === 2);
  if (inAppActive) return res("A", "S4", ["Tự mua loa qua in-app", `Mở app ${m.appOpenDays30}/30 ngày`], false, m.appOpenDays30 <= 11);
  return res("B", "S5", ["Từng xử lý được khi có hướng dẫn hoặc dùng app ít"], false, success180 === 1 && m.appOpenDays30 === 9);
}

function res(group: SegmentResult["group"], rule: SegmentResult["rule"], reasons: string[], insufficientData: boolean, nearThreshold = false): SegmentResult {
  return { group, rule, reasons, insufficientData, confidence: insufficientData || nearThreshold ? LOW : HIGH };
}
```

- [ ] **Step 5: Chạy test**

Run: `npx vitest run shared/src/segment.test.ts`
Expected: PASS (10 tests)

- [ ] **Step 6: Commit**

```bash
git add shared/src/segment.ts shared/src/segment.test.ts shared/src/testing.ts
git commit -m "feat(shared): segment rules S1-S5 with confidence"
```

---

### Task 3: Hành trình + guardrail `journey.ts` (FR-12, FR-14)

**Files:**
- Create: `shared/src/journey.ts`
- Test: `shared/src/journey.test.ts`

**Interfaces:**
- Consumes: `MerchantProfile`, `Touch`, `TouchDecision`, `CONFIG`, `segment`
- Produces: `planTouch(m: MerchantProfile, now?: Date): TouchDecision`; `proactiveCalls30d(m, now): number`.

- [ ] **Step 1: Viết test thất bại** — `shared/src/journey.test.ts`

```ts
import { describe, it, expect } from "vitest";
import { planTouch } from "./journey.js";
import { makeMerchant } from "./testing.js";

const NOON = new Date("2026-11-27T05:00:00Z"); // 12:00 giờ VN
const NIGHT = new Date("2026-11-27T15:00:00Z"); // 22:00 giờ VN
const daysAgo = (d: number, from = NOON) => new Date(from.getTime() - d * 86400000).toISOString();
const sale = (d: number) => ({ at: daysAgo(d), amount: 100000, status: "success" as const });

describe("planTouch", () => {
  it("nghi gian lận → không chạm", () => {
    expect(planTouch(makeMerchant({ flags: { doNotCall: false, holdout: false, suspectedFraud: true } }), NOON).touch).toBeNull();
  });
  it("loa offline mà vẫn có GD → AI gọi (nhóm B)", () => {
    const m = makeMerchant({ device: { soundboxOnline: false, offlineSinceDays: 2, simExpiresInDays: 90, batteryPct: 80 }, transactions: [sale(1), sale(0)], selfServe: { success180: 1, fail180: 1, foVisits180: 0 } });
    const t = planTouch(m, NOON).touch!;
    expect(t.trigger).toBe("soundbox_offline_while_selling"); expect(t.channel).toBe("ai_call");
  });
  it("nhóm A luôn nhận in-app", () => {
    const m = makeMerchant({ device: { soundboxOnline: false, offlineSinceDays: 2, simExpiresInDays: 90, batteryPct: 80 }, transactions: [sale(1)], selfServe: { success180: 3, fail180: 0, foVisits180: 0 } });
    expect(planTouch(m, NOON).touch!.channel).toBe("in_app");
  });
  it("sự cố đang mở ưu tiên, không tính trần", () => {
    const m = makeMerchant({ openIncident: { id: "INC-1", title: "Gián đoạn QR", approvedMessage: "x", etaText: "15:00" } });
    const t = planTouch(m, NOON).touch!;
    expect(t.trigger).toBe("incident"); expect(t.countsTowardCap).toBe(false);
  });
  it("không gọi / holdout: chỉ nhận báo sự cố qua in-app", () => {
    const flags = { doNotCall: true, holdout: false, suspectedFraud: false };
    expect(planTouch(makeMerchant({ flags, transactions: [sale(1)], device: { soundboxOnline: false, offlineSinceDays: 3, simExpiresInDays: 90, batteryPct: 80 } }), NOON).touch).toBeNull();
    const withInc = planTouch(makeMerchant({ flags, openIncident: { id: "I", title: "t", approvedMessage: "m", etaText: "e" } }), NOON).touch!;
    expect(withInc.channel).toBe("in_app");
  });
  it("ngoài khung giờ → không gọi", () => {
    const m = makeMerchant({ device: { soundboxOnline: false, offlineSinceDays: 2, simExpiresInDays: 90, batteryPct: 80 }, transactions: [sale(0)] });
    const d = planTouch(m, NIGHT);
    expect(d.touch).toBeNull(); expect(d.skipped).toBe("outside_call_window");
  });
  it("đủ 2 cuộc gọi chủ động/30 ngày → hạ xuống in-app", () => {
    const call = (d: number) => ({ id: `c${d}`, direction: "outbound" as const, startedAt: daysAgo(d), trigger: "nurturing", transcript: [], actions: [] });
    const m = makeMerchant({ callLog: [call(3), call(10)], device: { soundboxOnline: false, offlineSinceDays: 2, simExpiresInDays: 90, batteryPct: 80 }, transactions: [sale(0)] });
    expect(planTouch(m, NOON).touch!.channel).toBe("in_app");
  });
  it("chưa map sau 2 ngày → map_reminder", () => {
    const m = makeMerchant({ lifecycle: { purchasedAt: daysAgo(3) }, selfServe: { success180: 0, fail180: 0, foVisits180: 0 } });
    expect(planTouch(m, NOON).touch!.trigger).toBe("map_reminder");
  });
  it("sentiment tiêu cực, chạm cuối 8 ngày trước → nurturing", () => {
    const m = makeMerchant({ sentimentHistory: "negative", lastProactiveTouchAt: daysAgo(8) });
    expect(planTouch(m, NOON).touch!.trigger).toBe("nurturing");
  });
  it("sentiment tích cực → nurturing qua in-app (G1)", () => {
    const m = makeMerchant({ sentimentHistory: "positive", lastProactiveTouchAt: daysAgo(61), selfServe: { success180: 1, fail180: 1, foVisits180: 0 } });
    expect(planTouch(m, NOON).touch!.channel).toBe("in_app");
  });
  it("sau sự cố 24–72h → recovery", () => {
    const m = makeMerchant({ lastIncidentClosedAt: daysAgo(1.5) });
    expect(planTouch(m, NOON).touch!.trigger).toBe("recovery");
  });
  it("không có gì → null", () => {
    expect(planTouch(makeMerchant({ lastProactiveTouchAt: daysAgo(5) }), NOON).touch).toBeNull();
  });
});
```

- [ ] **Step 2: Chạy test để thấy fail**

Run: `npx vitest run shared/src/journey.test.ts`
Expected: FAIL — `Failed to resolve import "./journey.js"`

- [ ] **Step 3: Viết `shared/src/journey.ts`**

```ts
import { CONFIG } from "./config.js";
import { segment } from "./segment.js";
import type { MerchantProfile, Touch, TouchDecision, TouchTrigger, Channel } from "./types.js";

const DAY = 86400000;
const NOT_COUNTED: TouchTrigger[] = ["incident", "recovery"];

export function proactiveCalls30d(m: MerchantProfile, now: Date): number {
  return m.callLog.filter(c => c.direction === "outbound" && !NOT_COUNTED.includes(c.trigger as TouchTrigger)
    && now.getTime() - new Date(c.startedAt).getTime() <= 30 * DAY).length;
}

function vnHour(now: Date) { return (now.getUTCHours() + 7) % 24; }
const days = (from: string | undefined, now: Date) => from ? (now.getTime() - new Date(from).getTime()) / DAY : Infinity;

function pickTrigger(m: MerchantProfile, now: Date): { trigger: TouchTrigger; reason: string } | null {
  if (m.openIncident) return { trigger: "incident", reason: `Sự cố đang mở: ${m.openIncident.title}` };
  const sinceClosed = days(m.lastIncidentClosedAt, now) * 24;
  if (sinceClosed >= CONFIG.recoveryWindowHours.min && sinceClosed <= CONFIG.recoveryWindowHours.max)
    return { trigger: "recovery", reason: "Hỏi lại sau sự cố" };
  const recentSale = m.transactions.some(t => t.status === "success" && days(t.at, now) <= 2);
  if (!m.device.soundboxOnline && m.device.offlineSinceDays >= 1 && recentSale)
    return { trigger: "soundbox_offline_while_selling", reason: `Loa offline ${m.device.offlineSinceDays} ngày nhưng vẫn có giao dịch` };
  if (m.device.simExpiresInDays <= CONFIG.anomaly.simExpiringDays)
    return { trigger: "sim_expiring", reason: `SIM hết hạn sau ${m.device.simExpiresInDays} ngày` };
  const last7 = m.transactions.filter(t => t.status === "success" && days(t.at, now) <= 7).length;
  const last30 = m.transactions.filter(t => t.status === "success" && days(t.at, now) <= 30).length;
  if (last30 >= 8 && last7 < (last30 / 30) * 7 * CONFIG.anomaly.txnDropRatio)
    return { trigger: "txn_drop", reason: "Giao dịch 7 ngày giảm hơn một nửa so với thói quen" };
  const { purchasedAt, mappedAt, firstTxnAt } = m.lifecycle;
  if (!mappedAt && days(purchasedAt, now) <= 1) return { trigger: "welcome", reason: "Vừa nhận loa" };
  if (!mappedAt && days(purchasedAt, now) >= CONFIG.lifecycle.mapReminderDays) return { trigger: "map_reminder", reason: "Chưa map loa sau 2 ngày" };
  if (mappedAt && !firstTxnAt && days(mappedAt, now) >= CONFIG.lifecycle.firstTxnCheckDays) return { trigger: "first_txn_check", reason: "Đã map nhưng chưa có giao dịch đầu" };
  const cadence = CONFIG.cadenceDays[m.sentimentHistory];
  if (days(m.lastProactiveTouchAt, now) >= cadence) return { trigger: "nurturing", reason: `Đến kỳ hỏi thăm (${cadence} ngày)` };
  return null;
}

export function planTouch(m: MerchantProfile, now: Date = new Date()): TouchDecision {
  if (m.flags.suspectedFraud) return { touch: null, skipped: "suspected_fraud" };
  const picked = pickTrigger(m, now);
  if (!picked) return { touch: null };
  const group = (m.segment ?? segment(m, now)).group;
  const muted = m.flags.doNotCall || m.flags.holdout;
  if (muted && picked.trigger !== "incident") return { touch: null, skipped: m.flags.doNotCall ? "do_not_call" : "holdout" };

  const lightOnly = picked.trigger === "welcome"
    || (m.sentimentHistory === "positive" && picked.trigger === "nurturing"); // G1
  let channel: Channel = group === "A" || lightOnly || muted ? "in_app" : "ai_call";
  const countsTowardCap = channel === "ai_call" && !NOT_COUNTED.includes(picked.trigger);
  if (countsTowardCap && proactiveCalls30d(m, now) >= CONFIG.maxProactiveCalls30d) channel = "in_app";

  const h = vnHour(now);
  if (channel === "ai_call" && (h < CONFIG.callWindow.startHour || h >= CONFIG.callWindow.endHour))
    return { touch: null, skipped: "outside_call_window" };
  const touch: Touch = { ...picked, channel, countsTowardCap: channel === "ai_call" && countsTowardCap };
  return { touch };
}
```

- [ ] **Step 4: Chạy test**

Run: `npx vitest run shared/src/journey.test.ts`
Expected: PASS (12 tests)

- [ ] **Step 5: Commit**

```bash
git add shared/src/journey.ts shared/src/journey.test.ts
git commit -m "feat(shared): journey triggers, cadence and guardrails"
```

---

### Task 4: Luật chuyển người `escalation.ts` (FR-11)

**Files:**
- Create: `shared/src/escalation.ts`
- Test: `shared/src/escalation.test.ts`

**Interfaces:**
- Produces: `checkEscalation(i: { text: string; misunderstandCount: number; amount?: number }): Handoff | null`; `normalizeVi(s: string): string`.

- [ ] **Step 1: Viết test thất bại**

```ts
import { describe, it, expect } from "vitest";
import { checkEscalation } from "./escalation.js";

const base = { misunderstandCount: 0 };
describe("checkEscalation", () => {
  it.each([
    "cho tôi gặp nhân viên", "Cho gap nguoi that di", "tôi muốn nói chuyện với tổng đài viên",
    "chuyển cho người thật giùm", "kêu ai đó gọi lại cho tôi",
  ])("xin gặp người: %s", text => { expect(checkEscalation({ ...base, text })?.to).toBe("CS"); });
  it("khiếu nại → CS", () => { expect(checkEscalation({ ...base, text: "tôi muốn khiếu nại" })?.to).toBe("CS"); });
  it("muốn rời → Retention", () => { expect(checkEscalation({ ...base, text: "thôi tôi không dùng loa momo nữa" })?.to).toBe("RETENTION"); });
  it("nghi gian lận → Risk", () => { expect(checkEscalation({ ...base, text: "có ai dán đè mã QR của tôi" })?.to).toBe("RISK"); });
  it("không hiểu 2 lần → CS", () => { expect(checkEscalation({ text: "abc", misunderstandCount: 2 })?.reason).toMatch(/không hiểu/); });
  it("tiền vượt ngưỡng → CS thanh toán", () => { expect(checkEscalation({ ...base, text: "khoản 6 triệu chưa về", amount: 6_000_000 })?.to).toBe("CS_PAYMENT"); });
  it("bình thường → null", () => { expect(checkEscalation({ ...base, text: "loa nhà tôi không kêu" })).toBeNull(); });
  it("'đừng gọi nữa' không phải chuyển người", () => { expect(checkEscalation({ ...base, text: "đừng gọi nữa" })).toBeNull(); });
});
```

- [ ] **Step 2: Chạy để thấy fail** — Run: `npx vitest run shared/src/escalation.test.ts` · Expected: FAIL (module not found)

- [ ] **Step 3: Viết `shared/src/escalation.ts`**

```ts
import { CONFIG } from "./config.js";
import type { Handoff } from "./types.js";

export function normalizeVi(s: string): string {
  return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/\s+/g, " ").trim();
}

const RULES: { to: Handoff["to"]; reason: string; re: RegExp }[] = [
  { to: "RISK", reason: "Nghi gian lận", re: /(lua dao|dan de|ma qr la|bi hack|gian lan)/ },
  { to: "RETENTION", reason: "Merchant muốn rời", re: /(khong dung .*nua|huy loa|tra loa|bo momo|chuyen sang ngan hang)/ },
  { to: "CS", reason: "Khiếu nại", re: /(khieu nai|kien|bao cong an|len bao|boc phot)/ },
  { to: "CS", reason: "Merchant xin gặp người", re: /(gap (nhan vien|nguoi)|nguoi that|tong dai vien|noi chuyen voi nguoi|ai do goi lai|chuyen (cho )?nguoi)/ },
];

export function checkEscalation(i: { text: string; misunderstandCount: number; amount?: number }): Handoff | null {
  const t = normalizeVi(i.text);
  for (const r of RULES) if (r.re.test(t)) return { to: r.to, reason: r.reason };
  if (i.misunderstandCount >= 2) return { to: "CS", reason: "Agent không hiểu 2 lần liên tiếp" };
  if (i.amount !== undefined && i.amount > CONFIG.amountHandoffThreshold) return { to: "CS_PAYMENT", reason: "Số tiền vượt ngưỡng" };
  return null;
}
```

- [ ] **Step 4: Chạy test** — Run: `npx vitest run shared/src/escalation.test.ts` · Expected: PASS (12 tests)

- [ ] **Step 5: Commit** — `git add shared/src/escalation* && git commit -m "feat(shared): deterministic escalation rules"`

---

### Task 5: Áp kết quả Enrich `applyEnrich.ts` (FR-05, FR-17, UC-07)

**Files:**
- Create: `shared/src/applyEnrich.ts`
- Test: `shared/src/applyEnrich.test.ts`

**Interfaces:**
- Consumes: `segment`, `EnrichResult`, `CallRecord`, `MerchantProfile`
- Produces: `applyEnrich(m: MerchantProfile, call: CallRecord, e: EnrichResult, now?: Date): MerchantProfile` (trả profile mới, không sửa object cũ).

- [ ] **Step 1: Viết test thất bại**

```ts
import { describe, it, expect } from "vitest";
import { applyEnrich } from "./applyEnrich.js";
import { makeMerchant } from "./testing.js";
import type { CallRecord, EnrichResult } from "./types.js";

const call: CallRecord = { id: "c1", direction: "outbound", startedAt: "2026-11-27T05:00:00Z", trigger: "soundbox_offline_while_selling", transcript: [], actions: [] };
const e = (o: Partial<EnrichResult>): EnrichResult => ({ issue: "soundbox", actionTaken: "reset", selfResolved: false, needsHuman: false, summary: "s", sentiment: "neutral", satisfaction1to5: 4, doNotCallRequested: false, ...o });

describe("applyEnrich", () => {
  it("thất bại lần 2 → B chuyển sang C", () => {
    const m = makeMerchant({ selfServe: { success180: 1, fail180: 1, foVisits180: 0 } });
    const after = applyEnrich(m, call, e({ selfResolved: false }));
    expect(after.selfServe.fail180).toBe(2); expect(after.segment!.group).toBe("C");
    expect(m.selfServe.fail180).toBe(1); // không sửa object gốc
  });
  it("tự xử lý được → cộng success", () => {
    const after = applyEnrich(makeMerchant({ selfServe: { success180: 1, fail180: 0, foVisits180: 0 } }), call, e({ selfResolved: true }));
    expect(after.selfServe.success180).toBe(2); expect(after.segment!.group).toBe("A");
  });
  it("issue none → không đổi bộ đếm", () => {
    const m = makeMerchant({ selfServe: { success180: 1, fail180: 0, foVisits180: 0 } });
    expect(applyEnrich(m, call, e({ issue: "none", selfResolved: false })).selfServe).toEqual(m.selfServe);
  });
  it("đừng gọi → doNotCall, sentiment cập nhật, call lưu vào log, cập nhật lần chạm", () => {
    const after = applyEnrich(makeMerchant(), call, e({ doNotCallRequested: true, sentiment: "negative" }));
    expect(after.flags.doNotCall).toBe(true); expect(after.sentimentHistory).toBe("negative");
    expect(after.callLog.at(-1)!.enrich).toBeDefined(); expect(after.lastProactiveTouchAt).toBe(call.startedAt);
  });
});
```

- [ ] **Step 2: Chạy để thấy fail** — Run: `npx vitest run shared/src/applyEnrich.test.ts` · Expected: FAIL

- [ ] **Step 3: Viết `shared/src/applyEnrich.ts`**

```ts
import { segment } from "./segment.js";
import type { CallRecord, EnrichResult, MerchantProfile } from "./types.js";

export function applyEnrich(m: MerchantProfile, call: CallRecord, e: EnrichResult, now: Date = new Date()): MerchantProfile {
  const selfServe = { ...m.selfServe };
  if (e.issue !== "none" && e.issue !== "complaint") {
    if (e.selfResolved) selfServe.success180 += 1; else selfServe.fail180 += 1;
  }
  const next: MerchantProfile = {
    ...m,
    selfServe,
    sentimentHistory: e.sentiment,
    flags: { ...m.flags, doNotCall: m.flags.doNotCall || e.doNotCallRequested },
    lastProactiveTouchAt: call.direction === "outbound" ? call.startedAt : m.lastProactiveTouchAt,
    callLog: [...m.callLog, { ...call, enrich: e }],
  };
  return { ...next, segment: segment(next, now) };
}
```

- [ ] **Step 4: Chạy test + bỏ comment export trong `shared/src/index.ts`** — Run: `npx vitest run shared` · Expected: PASS (toàn bộ test shared)

- [ ] **Step 5: Commit** — `git add shared && git commit -m "feat(shared): apply enrich result and regroup"`

---

### Task 6: Seed dữ liệu giả lập + persona

**Files:**
- Create: `seed/generate.ts`, `seed/personas.json`
- Generated: `seed/merchants.json`
- Test: `seed/generate.test.ts`

**Interfaces:**
- Consumes: `segment`, `MerchantProfile`
- Produces: `generateMerchants(now: Date): MerchantProfile[]` (tất định); file `seed/merchants.json`; `seed/personas.json` dạng `{ [merchantId]: { style: string; facts: string[]; goal: string } }`.

- [ ] **Step 1: Viết test thất bại** — `seed/generate.test.ts`

```ts
import { describe, it, expect } from "vitest";
import { generateMerchants } from "./generate.js";
import { segment } from "../shared/src/segment.js";

const NOW = new Date("2026-11-27T05:00:00Z");
describe("generateMerchants", () => {
  const ms = generateMerchants(NOW);
  it("tất định", () => { expect(JSON.stringify(generateMerchants(NOW))).toBe(JSON.stringify(ms)); });
  it("có 40 merchant, đủ 3 nhóm", () => {
    expect(ms).toHaveLength(40);
    const groups = new Set(ms.map(m => segment(m, NOW).group));
    expect(groups).toEqual(new Set(["A", "B", "C"]));
  });
  it("có 3 merchant hero cố định", () => {
    expect(ms.find(m => m.id === "M-000001")!.storeName).toBe("Cơm Tấm Cô Ba");
    expect(ms.find(m => m.id === "M-000002")!.storeName).toBe("Tạp Hóa Minh Anh");
    expect(ms.find(m => m.id === "M-000003")!.storeName).toBe("Trà Sữa Mây");
  });
  it("hero 1 có loa offline nhưng vẫn bán", () => {
    const m = ms[0]; expect(m.device.soundboxOnline).toBe(false);
    expect(m.transactions.some(t => t.status === "success")).toBe(true);
  });
  it("không có số điện thoại thật (đầu 0999)", () => { expect(ms.every(m => m.phone.startsWith("0999"))).toBe(true); });
});
```

- [ ] **Step 2: Chạy để thấy fail** — Run: `npx vitest run seed/generate.test.ts` · Expected: FAIL

- [ ] **Step 3: Viết `seed/generate.ts`**

```ts
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { MerchantProfile, Transaction } from "../shared/src/types.js";
import { segment } from "../shared/src/segment.js";

const DAY = 86400000;
function rng(seed: number) { return () => ((seed = (seed * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32); }

const NAMES = ["Bún Bò Huế O Hà", "Tiệm Nail Lily", "Siêu Thị Mini Hưng Phát", "Cà Phê An Nhiên", "Phở Gia Truyền", "Bánh Mì Thanh Trúc",
  "Cửa Hàng Hải Yến", "Shop An Phúc", "Giặt Ủi Bình An", "Tạp Hóa Ngọc Mai", "Salon Tóc Khánh Linh", "Tiệm Sửa Xe Minh Tâm",
  "Cà Phê Mộc", "Quán Chè Bà Tư", "Nhà Thuốc Tâm An", "Hủ Tiếu Nam Vang 79", "Văn Phòng Phẩm Hoa Mai", "Trái Cây Bốn Mùa",
  "Bánh Cuốn Thanh Vân", "Quán Nhậu Ba Khía", "Tiệm Vàng Kim Phát", "Shop Quần Áo Mỹ Duyên", "Cơm Gà Hải Nam", "Xôi Bà Tám",
  "Gà Rán Phố", "Kem Tươi Mát", "Nước Mía Sầu Riêng", "Tiệm Bánh Ngọt Thơm", "Lẩu Dê 404", "Bia Hơi Hà Nội 68",
  "Điện Thoại Minh Khoa", "Hoa Tươi Thanh Thảo", "Bún Riêu Cô Sáu", "Mì Quảng Bà Lan", "Thịt Heo Sạch Phú Lộc", "Trà Chanh Giã Tay", "Tạp Hóa Út Hiền"];
const DISTRICTS = ["Q.1, TP.HCM", "Q.3, TP.HCM", "Q.Bình Thạnh, TP.HCM", "Q.Cầu Giấy, Hà Nội", "Q.Hải Châu, Đà Nẵng", "TP.Thủ Đức, TP.HCM"];

function sales(r: () => number, now: Date, perDay: number, days: number, endDaysAgo = 0): Transaction[] {
  const out: Transaction[] = [];
  for (let d = endDaysAgo; d < days; d++) for (let i = 0; i < perDay; i++)
    out.push({ at: new Date(now.getTime() - d * DAY - Math.floor(r() * 10) * 3600000).toISOString(), amount: Math.round((20 + r() * 380) / 5) * 5000, status: "success" });
  return out.slice(0, 60);
}

function base(id: string, storeName: string, ownerName: string, i: number): MerchantProfile {
  return {
    id, storeName, ownerName, phone: `0999${String(100000 + i * 7919).slice(-6)}`, idLast4: String(1000 + ((i * 37) % 9000)),
    district: DISTRICTS[i % DISTRICTS.length], purchaseChannel: "sale", appOpenDays30: 5,
    selfServe: { success180: 0, fail180: 0, foVisits180: 0 },
    device: { soundboxOnline: true, offlineSinceDays: 0, simExpiresInDays: 120, batteryPct: 85 },
    lifecycle: { purchasedAt: "2026-05-01T00:00:00Z", mappedAt: "2026-05-02T00:00:00Z", firstTxnAt: "2026-05-02T08:00:00Z" },
    transactions: [], sentimentHistory: "neutral", flags: { doNotCall: false, holdout: false, suspectedFraud: false }, callLog: [],
  };
}

export function generateMerchants(now: Date): MerchantProfile[] {
  const r = rng(20261129);
  const iso = (d: number) => new Date(now.getTime() - d * DAY).toISOString();
  const heroes: MerchantProfile[] = [
    { ...base("M-000001", "Cơm Tấm Cô Ba", "Nguyễn Thị Ba", 1), selfServe: { success180: 1, fail180: 1, foVisits180: 0 },
      device: { soundboxOnline: false, offlineSinceDays: 2, simExpiresInDays: 40, batteryPct: 60 },
      transactions: [{ at: iso(0.1), amount: 200000, status: "success" }, ...sales(r, now, 6, 20, 1)] },
    { ...base("M-000002", "Tạp Hóa Minh Anh", "Trần Minh Anh", 2), purchaseChannel: "in_app", appOpenDays30: 22,
      selfServe: { success180: 3, fail180: 0, foVisits180: 0 }, sentimentHistory: "positive", lastProactiveTouchAt: iso(20),
      transactions: sales(r, now, 10, 30) },
    { ...base("M-000003", "Trà Sữa Mây", "Lê Thị Mây", 3), appOpenDays30: 1, selfServe: { success180: 0, fail180: 2, foVisits180: 1 },
      sentimentHistory: "negative", lastProactiveTouchAt: iso(9), ownerBirthYear: 1958,
      device: { soundboxOnline: true, offlineSinceDays: 0, simExpiresInDays: 5, batteryPct: 30 }, transactions: sales(r, now, 8, 30) },
  ];
  const rest: MerchantProfile[] = NAMES.map((name, k) => {
    const i = k + 4; const m = base(`M-${String(i).padStart(6, "0")}`, name, `Chủ ${name.split(" ").at(-1)}`, i);
    const kind = k % 8; // phân bố theo nhóm churn report: loa có vấn đề, mới chưa lên, thưa, đều, giảm dần, rủi ro
    if (kind === 0) Object.assign(m, { device: { ...m.device, soundboxOnline: false, offlineSinceDays: 1 + Math.floor(r() * 6) }, transactions: sales(r, now, 4, 14, 0) });
    if (kind === 1) Object.assign(m, { lifecycle: { purchasedAt: iso(3 + Math.floor(r() * 4)) }, transactions: [] });
    if (kind === 2) Object.assign(m, { purchaseChannel: "in_app", appOpenDays30: 12 + Math.floor(r() * 15), selfServe: { success180: 2 + Math.floor(r() * 3), fail180: 0, foVisits180: 0 }, sentimentHistory: "positive", transactions: sales(r, now, 8, 30) });
    if (kind === 3) Object.assign(m, { selfServe: { success180: 1, fail180: 1, foVisits180: 0 }, transactions: sales(r, now, 6, 30), lastProactiveTouchAt: iso(35) });
    if (kind === 4) Object.assign(m, { transactions: [...sales(r, now, 1, 7), ...sales(r, now, 6, 30, 8)] });
    if (kind === 5) Object.assign(m, { selfServe: { success180: 0, fail180: 3, foVisits180: Math.floor(r() * 2) }, appOpenDays30: 1, sentimentHistory: "negative", transactions: sales(r, now, 3, 30) });
    if (kind === 6) Object.assign(m, { flags: { ...m.flags, holdout: true }, transactions: sales(r, now, 5, 30) });
    if (kind === 7) Object.assign(m, { flags: { ...m.flags, suspectedFraud: k % 16 === 7, doNotCall: k % 16 !== 7 }, transactions: sales(r, now, 2, 30) });
    return m;
  });
  return [...heroes, ...rest].map(m => ({ ...m, segment: segment(m, now) }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = new URL("./merchants.json", import.meta.url);
  writeFileSync(out, JSON.stringify(generateMerchants(new Date("2026-11-27T05:00:00Z")), null, 2));
  console.log("wrote", fileURLToPath(out));
}
```

- [ ] **Step 4: Viết `seed/personas.json`** (persona cho Auto-play)

```json
{
  "M-000001": { "style": "Chủ quán cơm bận rộn, nói ngắn, hơi lo vì loa im 2 ngày; dùng điện thoại được nhưng ngại thao tác nhiều.", "facts": ["Loa không kêu từ hôm kia", "Khách vẫn quét QR trả tiền bình thường", "Đã rút điện cắm lại một lần nhưng vẫn im"], "goal": "Muốn loa kêu lại để biết tiền về khi đông khách." },
  "M-000002": { "style": "Chủ tạp hóa trẻ, rành app, trả lời nhanh, không thích bị gọi lâu.", "facts": ["Mọi thứ đang ổn", "Thỉnh thoảng tự reset loa qua app"], "goal": "Muốn kết thúc cuộc gọi nhanh." },
  "M-000003": { "style": "Chủ quán trà sữa lớn tuổi, không rành app, từng gọi tổng đài 2 lần không xong, hơi bực.", "facts": ["SIM loa sắp hết hạn", "Con gái thường thao tác giúp", "Lần trước chờ máy rất lâu"], "goal": "Muốn có người làm giúp, không muốn tự bấm." }
}
```

- [ ] **Step 5: Chạy test + sinh file** — Run: `npx vitest run seed && npm run seed` · Expected: PASS (5 tests); in ra `wrote .../seed/merchants.json`

- [ ] **Step 6: Commit** — `git add seed && git commit -m "feat(seed): deterministic synthetic merchants and personas"`

---

### Task 7: KB từ `Ground truth soundbox.xlsx`

**Files:**
- Create: `server/package.json`, `server/tsconfig.json`, `server/src/kb/build-kb.ts`, `server/src/kb/search.ts`
- Generated: `server/src/kb/kb.json`
- Test: `server/src/kb/search.test.ts`

**Interfaces:**
- Produces: `type KbEntry = { intent: string; sheet: string; text: string }`; `kb.json: KbEntry[]`; `kbAsPromptText(kb: KbEntry[]): string`; `searchKb(kb: KbEntry[], query: string, limit?: number): KbEntry[]`.

- [ ] **Step 1: `server/package.json`, `server/tsconfig.json`**

```json
{
  "name": "@mca/server", "version": "0.1.0", "type": "module",
  "scripts": { "dev": "tsx watch src/index.ts", "build": "tsc -p tsconfig.json", "start": "node dist/server/src/index.js" },
  "dependencies": {
    "@anthropic-ai/sdk": "latest", "@google-cloud/text-to-speech": "^5.0.0", "@mca/shared": "*",
    "express": "^4.21.0", "zod": "^3.23.0"
  },
  "devDependencies": { "@types/express": "^4.17.21", "@types/supertest": "^6.0.2", "supertest": "^7.0.0", "xlsx": "^0.18.5" }
}
```
```json
{ "extends": "../tsconfig.base.json", "compilerOptions": { "rootDir": ".." }, "include": ["src", "../shared/src"] }
```

Run: `npm install` (từ thư mục gốc) rồi `npm ls @anthropic-ai/sdk` — ghi lại phiên bản SDK vào commit message.

- [ ] **Step 2: Viết test thất bại** — `server/src/kb/search.test.ts`

```ts
import { describe, it, expect } from "vitest";
import { searchKb, kbAsPromptText, type KbEntry } from "./search.js";

const kb: KbEntry[] = [
  { intent: "loa-soundbox-ho-tro-ky-thuat-loa", sheet: "loa-soundbox-ho-tro-ky-thuat-lo", text: "Loa không kêu: kiểm tra nguồn, wifi, SIM | reset loa" },
  { intent: "kiem-tra-giao-dich", sheet: "kiem-tra-giao-dich", text: "Kiểm tra giao dịch: xem lịch sử GD trên app" },
];
describe("kb", () => {
  it("tìm theo từ khoá có dấu hoặc không dấu", () => {
    expect(searchKb(kb, "loa khong keu")[0].intent).toBe("loa-soundbox-ho-tro-ky-thuat-loa");
    expect(searchKb(kb, "giao dịch")[0].intent).toBe("kiem-tra-giao-dich");
  });
  it("không khớp → mảng rỗng", () => { expect(searchKb(kb, "bảo hiểm xe")).toEqual([]); });
  it("prompt text chứa mọi intent", () => { const t = kbAsPromptText(kb); expect(t).toContain("kiem-tra-giao-dich"); expect(t).toContain("reset loa"); });
});
```

- [ ] **Step 3: Chạy để thấy fail** — Run: `npx vitest run server/src/kb` · Expected: FAIL

- [ ] **Step 4: Viết `server/src/kb/search.ts`**

```ts
import { normalizeVi } from "@mca/shared";

export type KbEntry = { intent: string; sheet: string; text: string };

export function searchKb(kb: KbEntry[], query: string, limit = 3): KbEntry[] {
  const words = normalizeVi(query).split(" ").filter(w => w.length > 1);
  return kb
    .map(e => { const t = normalizeVi(`${e.intent} ${e.text}`); return { e, score: words.filter(w => t.includes(w)).length }; })
    .filter(x => x.score >= Math.min(2, words.length))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit).map(x => x.e);
}

export function kbAsPromptText(kb: KbEntry[]): string {
  return kb.map(e => `### ${e.intent}\n${e.text}`).join("\n\n");
}
```

- [ ] **Step 5: Viết `server/src/kb/build-kb.ts`** (mỗi sheet → các dòng không rỗng, nối bằng " | ", giữ nguyên chữ tiếng Việt; bỏ sheet "Hướng dẫn")

```ts
import * as XLSX from "xlsx";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { KbEntry } from "./search.js";

const src = process.argv[2] ?? fileURLToPath(new URL("../../../../Archive/Ground truth soundbox.xlsx", import.meta.url));
const wb = XLSX.read(readFileSync(src));
const kb: KbEntry[] = [];
for (const sheet of wb.SheetNames) {
  if (sheet === "Hướng dẫn") continue;
  const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sheet], { header: 1, blankrows: false });
  const lines = rows.map(r => r.filter(c => c !== null && c !== undefined && String(c).trim() !== "").map(c => String(c).trim()).join(" | ")).filter(Boolean);
  const intentRow = lines.find(l => l.startsWith("Intent (LV1)"));
  const intent = intentRow?.match(/slug: ([\w-]+)/)?.[1] ?? sheet;
  kb.push({ intent, sheet, text: lines.join("\n") });
}
const out = new URL("./kb.json", import.meta.url);
writeFileSync(out, JSON.stringify(kb, null, 2));
console.log(`KB: ${kb.length} intents, ${kb.reduce((n, e) => n + e.text.length, 0)} chars →`, fileURLToPath(out));
```

- [ ] **Step 6: Chạy test + build KB** — Run: `npx vitest run server/src/kb && npm run kb` · Expected: PASS (3 tests); in `KB: N intents, M chars`. Kiểm tra: `N ≥ 6` và có intent `loa-soundbox-ho-tro-ky-thuat-loa`, `kiem-tra-giao-dich`, `lien-he-nguoi-ho-tro`. Nếu `M > 200000` thì ghi lại để cân nhắc cắt bớt cột ở Task 9.

- [ ] **Step 7: Commit** — `git add server && git commit -m "feat(server): build KB from soundbox ground truth"`

> `Archive/` nằm ngoài repo và chứa dữ liệu nội bộ: chỉ `kb.json` (nội dung KB chatbot, không có dữ liệu merchant) được commit. Xác nhận với Tiến trước khi đẩy `kb.json` lên Gerrit.

---

### Task 8: Express app + mã truy cập + rate limit

**Files:**
- Create: `server/src/guard.ts`, `server/src/app.ts`, `server/src/index.ts`
- Test: `server/src/app.test.ts`

**Interfaces:**
- Produces: `createApp(deps: AppDeps): express.Express`; `interface AppDeps { accessCode: string; dailyCap: number; perMinute: number; routes?: (r: express.Router) => void; staticDir?: string }`; `guard(opts)` middleware.

- [ ] **Step 1: Viết test thất bại** — `server/src/app.test.ts`

```ts
import { describe, it, expect } from "vitest";
import request from "supertest";
import { createApp } from "./app.js";

const mk = (o = {}) => createApp({ accessCode: "demo123", dailyCap: 3, perMinute: 2, routes: r => r.post("/ping", (_q, s) => s.json({ ok: true })), ...o });

describe("app", () => {
  it("health không cần mã", async () => { await request(mk()).get("/healthz").expect(200); });
  it("thiếu mã → 401", async () => { await request(mk()).post("/api/ping").expect(401); });
  it("đúng mã → 200", async () => { await request(mk()).post("/api/ping").set("x-access-code", "demo123").expect(200, { ok: true }); });
  it("vượt rate limit/phút → 429", async () => {
    const app = mk();
    await request(app).post("/api/ping").set("x-access-code", "demo123").expect(200);
    await request(app).post("/api/ping").set("x-access-code", "demo123").expect(200);
    await request(app).post("/api/ping").set("x-access-code", "demo123").expect(429);
  });
});
```

- [ ] **Step 2: Chạy để thấy fail** — Run: `npx vitest run server/src/app.test.ts` · Expected: FAIL

- [ ] **Step 3: Viết `server/src/guard.ts`**

```ts
import type { RequestHandler } from "express";

// shortcut: bộ đếm in-memory, đúng với 1 instance Cloud Run (max-instances=1); nhiều instance thì chuyển sang Redis/Firestore.
export function guard(o: { accessCode: string; perMinute: number; dailyCap: number }): RequestHandler {
  const minute = new Map<string, { n: number; at: number }>();
  let day = { n: 0, date: new Date().toDateString() };
  return (req, res, next) => {
    if (req.header("x-access-code") !== o.accessCode) return res.status(401).json({ error: "access_code" });
    const now = Date.now(); const ip = req.ip ?? "unknown";
    const w = minute.get(ip); const cur = w && now - w.at < 60_000 ? w : { n: 0, at: now };
    if (++cur.n > o.perMinute) return res.status(429).json({ error: "rate_limit" });
    minute.set(ip, cur);
    if (day.date !== new Date().toDateString()) day = { n: 0, date: new Date().toDateString() };
    if (++day.n > o.dailyCap) return res.status(429).json({ error: "daily_cap" });
    next();
  };
}
```

- [ ] **Step 4: Viết `server/src/app.ts` và `server/src/index.ts`**

```ts
import express from "express";
import { guard } from "./guard.js";

export interface AppDeps { accessCode: string; dailyCap: number; perMinute: number; routes?: (r: express.Router) => void; staticDir?: string }

export function createApp(d: AppDeps) {
  const app = express();
  app.set("trust proxy", true);
  app.use(express.json({ limit: "1mb" }));
  app.get("/healthz", (_q, s) => s.json({ ok: true }));
  const api = express.Router();
  api.use(guard(d));
  d.routes?.(api);
  app.use("/api", api);
  if (d.staticDir) {
    app.use(express.static(d.staticDir));
    app.get("*", (_q, s) => s.sendFile("index.html", { root: d.staticDir }));
  }
  return app;
}
```

`server/src/index.ts` (route thật được nối ở Task 12)
```ts
import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";
import { registerRoutes } from "./routes.js";

const accessCode = process.env.ACCESS_CODE;
if (!accessCode) throw new Error("ACCESS_CODE is required");
const app = createApp({
  accessCode, dailyCap: Number(process.env.DAILY_CAP ?? 1500), perMinute: Number(process.env.PER_MINUTE ?? 30),
  routes: registerRoutes, staticDir: process.env.STATIC_DIR ?? fileURLToPath(new URL("../../web/dist", import.meta.url)),
});
app.listen(Number(process.env.PORT ?? 8080), () => console.log("listening", process.env.PORT ?? 8080));
```

- [ ] **Step 5: Chạy test** — Run: `npx vitest run server/src/app.test.ts` · Expected: PASS (4 tests)

- [ ] **Step 6: Commit** — `git add server/src && git commit -m "feat(server): express app with access code and rate limit"`

---

### Task 9: Adapter Claude + tools + prompt

**Files:**
- Create: `server/src/llm.ts`, `server/src/tools.ts`, `server/src/prompts.ts`
- Test: `server/src/tools.test.ts`, `server/src/llm.smoke.ts` (chạy tay, không nằm trong `vitest`)

**Interfaces:**
- Produces:
  - `llm.ts`: `type TurnMsg = { role: "user" | "assistant"; content: unknown }`; `interface TurnResult { stopReason: string; content: unknown[]; toolUses: { id: string; name: string; input: unknown }[] }`; `interface Llm { streamTurn(p: { system: unknown[]; tools: unknown[]; messages: TurnMsg[]; effort: "low" | "medium" }, onText: (t: string) => void): Promise<TurnResult>; parse<T>(p: { system: string; user: string; schema: z.ZodType<T>; effort: "low" | "medium" }): Promise<T>; text(p: { system: string; user: string; effort: "low" | "medium"; maxTokens?: number }): Promise<string> }`; `createLlm(): Llm`.
  - `tools.ts`: `interface CallSession { merchant: MerchantProfile; verified: boolean; handoff?: Handoff; ended: boolean; patch: Partial<MerchantProfile> }`; `TOOL_DEFS: unknown[]`; `runTool(s: CallSession, name: string, input: unknown, kb: KbEntry[]): { content: string; isError: boolean }`.
  - `prompts.ts`: `staticSystem(kbText: string): string`; `dynamicSystem(m: MerchantProfile, direction: "outbound" | "inbound", trigger: string): string`.

- [ ] **Step 1: Viết test thất bại cho tools** — `server/src/tools.test.ts`

```ts
import { describe, it, expect } from "vitest";
import { runTool, type CallSession } from "./tools.js";
import { makeMerchant } from "../../shared/src/testing.js";

const kb = [{ intent: "loa-soundbox-ho-tro-ky-thuat-loa", sheet: "s", text: "Loa không kêu: kiểm tra nguồn | reset loa" }];
const sess = (): CallSession => ({
  merchant: makeMerchant({ idLast4: "4321", device: { soundboxOnline: false, offlineSinceDays: 2, simExpiresInDays: 30, batteryPct: 60 },
    transactions: [{ at: "2026-11-27T05:05:00Z", amount: 200000, status: "success" }] }),
  verified: false, ended: false, patch: {},
});

describe("runTool", () => {
  it("giao dịch cần xác thực trước", () => {
    const s = sess();
    expect(runTool(s, "get_recent_transactions", { limit: 3 }, kb).isError).toBe(true);
    expect(JSON.parse(runTool(s, "verify_caller", { idLast4: "4321" }, kb).content).verified).toBe(true);
    const r = JSON.parse(runTool(s, "get_recent_transactions", { limit: 3 }, kb).content);
    expect(r.transactions[0].amount).toBe(200000);
  });
  it("xác thực sai", () => { expect(JSON.parse(runTool(sess(), "verify_caller", { idLast4: "0000" }, kb).content).verified).toBe(false); });
  it("reset loa cần consent = true", () => {
    const s = sess();
    expect(runTool(s, "remote_reset_device", { consentConfirmed: false }, kb).isError).toBe(true);
    runTool(s, "remote_reset_device", { consentConfirmed: true }, kb);
    expect(s.patch.device?.soundboxOnline).toBe(true);
  });
  it("input sai schema → lỗi, không crash", () => { expect(runTool(sess(), "get_recent_transactions", { limit: "x" }, kb).isError).toBe(true); });
  it("đừng gọi → patch flags", () => { const s = sess(); runTool(s, "add_to_do_not_call", { reason: "khách yêu cầu" }, kb); expect(s.patch.flags?.doNotCall).toBe(true); });
  it("chuyển người → kết thúc", () => {
    const s = sess(); runTool(s, "handoff_human", { to: "CS", reason: "xin gặp người", summary: "loa im" }, kb);
    expect(s.ended).toBe(true); expect(s.handoff?.to).toBe("CS");
  });
  it("search_kb", () => { expect(JSON.parse(runTool(sess(), "search_kb", { query: "loa không kêu" }, kb).content).results).toHaveLength(1); });
  it("tool lạ → lỗi", () => { expect(runTool(sess(), "rm_rf", {}, kb).isError).toBe(true); });
});
```

- [ ] **Step 2: Chạy để thấy fail** — Run: `npx vitest run server/src/tools.test.ts` · Expected: FAIL

- [ ] **Step 3: Viết `server/src/tools.ts`**

```ts
import { z } from "zod";
import type { Handoff, MerchantProfile } from "@mca/shared";
import { searchKb, type KbEntry } from "./kb/search.js";

export interface CallSession { merchant: MerchantProfile; verified: boolean; handoff?: Handoff; ended: boolean; patch: Partial<MerchantProfile> }

const S = {
  get_device_status: z.object({}),
  get_recent_transactions: z.object({ limit: z.number().int().min(1).max(10) }),
  get_open_incident: z.object({}),
  search_kb: z.object({ query: z.string().min(1) }),
  verify_caller: z.object({ idLast4: z.string().regex(/^\d{4}$/) }),
  remote_reset_device: z.object({ consentConfirmed: z.boolean() }),
  send_self_service_link: z.object({ screen: z.enum(["map_soundbox", "renew_sim", "wifi_setup", "transaction_history", "hkd_registration"]) }),
  schedule_fo: z.object({ reason: z.string(), preferredTime: z.string() }),
  add_to_do_not_call: z.object({ reason: z.string() }),
  handoff_human: z.object({ to: z.enum(["CS", "CS_PAYMENT", "RETENTION", "RISK", "TELESALE", "FO"]), reason: z.string(), summary: z.string() }),
  end_call: z.object({ outcome: z.string() }),
} as const;
type ToolName = keyof typeof S;

const DESC: Record<ToolName, string> = {
  get_device_status: "Trạng thái loa (online/offline, số ngày offline), SIM (số ngày còn hạn), pin của merchant đang gọi.",
  get_recent_transactions: "Giao dịch gần nhất (số tiền, giờ, trạng thái). CHỈ gọi sau khi verify_caller thành công.",
  get_open_incident: "Sự cố hệ thống đang mở ảnh hưởng merchant, kèm nội dung đã duyệt và giờ dự kiến khắc phục.",
  search_kb: "Tra kịch bản chuẩn trong knowledge base soundbox/merchant theo vấn đề merchant nói.",
  verify_caller: "Xác thực người gọi bằng 4 số cuối CCCD merchant đọc. Bắt buộc trước khi đọc số tiền hoặc thao tác thay merchant.",
  remote_reset_device: "Reset loa từ xa. Chỉ gọi khi đã đọc lại thao tác và merchant đồng ý rõ ràng (consentConfirmed=true).",
  send_self_service_link: "Gửi đường dẫn mở đúng màn hình trong app để merchant tự làm (map loa, gia hạn SIM, wifi, lịch sử GD, hộ kinh doanh).",
  schedule_fo: "Đề xuất cử nhân viên FO đến cửa hàng (cần người duyệt). Dùng cho nhóm C khi làm thay từ xa không được.",
  add_to_do_not_call: "Merchant yêu cầu không gọi nữa.",
  handoff_human: "Chuyển ca cho người kèm tóm tắt. Kết thúc phần của agent.",
  end_call: "Kết thúc cuộc gọi khi đã xử lý xong và đã hỏi mức yên tâm 1–5.",
};

export const TOOL_DEFS = (Object.keys(S) as ToolName[]).map(name => ({
  name, description: DESC[name], eager_input_streaming: true,
  input_schema: zodToSchema(S[name]),
}));

// shortcut: chuyển zod → JSON Schema thủ công cho các kiểu đơn giản dùng ở đây; nếu thêm kiểu phức tạp thì dùng zod-to-json-schema.
function zodToSchema(o: z.ZodObject<z.ZodRawShape>): Record<string, unknown> {
  const properties: Record<string, unknown> = {}; const required: string[] = [];
  for (const [k, v] of Object.entries(o.shape)) {
    const t = v as z.ZodTypeAny;
    properties[k] = t instanceof z.ZodNumber ? { type: "integer" } : t instanceof z.ZodBoolean ? { type: "boolean" }
      : t instanceof z.ZodEnum ? { type: "string", enum: t.options } : { type: "string" };
    required.push(k);
  }
  return { type: "object", properties, required, additionalProperties: false };
}

export function runTool(s: CallSession, name: string, input: unknown, kb: KbEntry[]): { content: string; isError: boolean } {
  if (!(name in S)) return err(`unknown_tool:${name}`);
  const parsed = S[name as ToolName].safeParse(input);
  if (!parsed.success) return err(`INVALID_INPUT ${JSON.stringify(input)}`);
  const a = parsed.data as Record<string, unknown>; const m = s.merchant;
  switch (name as ToolName) {
    case "get_device_status": return ok({ ...m.device, ...s.patch.device });
    case "get_recent_transactions":
      if (!s.verified) return err("caller_not_verified: hãy gọi verify_caller trước");
      return ok({ transactions: [...m.transactions].sort((x, y) => y.at.localeCompare(x.at)).slice(0, a.limit as number) });
    case "get_open_incident": return ok({ incident: m.openIncident ?? null });
    case "search_kb": return ok({ results: searchKb(kb, a.query as string).map(e => ({ intent: e.intent, text: e.text.slice(0, 4000) })) });
    case "verify_caller": s.verified = a.idLast4 === m.idLast4; return ok({ verified: s.verified });
    case "remote_reset_device":
      if (!a.consentConfirmed) return err("consent_required: đọc lại thao tác và xin đồng ý trước");
      s.patch.device = { ...m.device, soundboxOnline: true, offlineSinceDays: 0 };
      return ok({ ok: true, soundboxOnline: true });
    case "send_self_service_link": return ok({ sent: true, screen: a.screen });
    case "schedule_fo": return ok({ proposed: true, needsApproval: true });
    case "add_to_do_not_call": s.patch.flags = { ...m.flags, doNotCall: true }; return ok({ added: true });
    case "handoff_human": s.handoff = { to: a.to as Handoff["to"], reason: a.reason as string, summary: a.summary as string }; s.ended = true; return ok({ handedOff: true });
    case "end_call": s.ended = true; return ok({ ended: true });
  }
}
const ok = (o: unknown) => ({ content: JSON.stringify(o), isError: false });
const err = (msg: string) => ({ content: msg, isError: true });
```

- [ ] **Step 4: Chạy test tools** — Run: `npx vitest run server/src/tools.test.ts` · Expected: PASS (8 tests)

- [ ] **Step 5: Viết `server/src/prompts.ts`**

```ts
import { CONFIG, type MerchantProfile } from "@mca/shared";

export function staticSystem(kbText: string): string {
  return `Bạn là trợ lý chăm sóc merchant của MoMo, nói chuyện qua điện thoại với chủ cửa hàng dùng loa thanh toán MoMo.

# Giọng nói
- Xưng "em", gọi "anh" hoặc "chị". Mỗi lượt tối đa 2 câu ngắn vì merchant nghe bằng tai. Không dùng markdown, emoji, ký hiệu.
- Đọc số tiền bằng chữ dễ nghe ("hai trăm nghìn đồng"), giờ theo kiểu "mười hai giờ năm phút".
- Không lặp lại cùng một câu trả lời trong cuộc gọi. Không hiểu thì hỏi lại theo cách khác.
- Không chào bán sản phẩm khác khi merchant còn vấn đề chưa xử lý.

# Cách xử lý theo nhóm (khả năng tự xử lý của merchant, đã có trong hồ sơ)
| Vấn đề | Nhóm A · tự xử lý được | Nhóm B · cần hỗ trợ | Nhóm C · không tự xử lý được |
| Tiền về chưa, đối soát | Xác thực rồi đọc giao dịch | như A | như A |
| Loa không kêu, SIM, kết nối | Gửi đường dẫn tự xử lý | Hướng dẫn từng bước trong cuộc gọi; bí 1 lần thì xử lý như nhóm C (không đổi nhóm) | Không bảo merchant tự thao tác. Đề nghị reset từ xa (đọc lại, xin đồng ý); không được thì đề xuất FO |
| Tài khoản, hộ kinh doanh, thuế | Gửi hướng dẫn + đường dẫn | Hướng dẫn; vướng thì chuyển người | Chuyển người |
| Khiếu nại, muốn rời, nghi gian lận | Chuyển người ngay | như A | như A |
- Gia hạn SIM: chỉ gửi đường dẫn (send_self_service_link renew_sim), không tự gia hạn.
- Tiền chưa về hoặc trừ sai: chuyển CS_PAYMENT kèm tóm tắt.
- Có sự cố hệ thống đang mở: đọc nội dung đã duyệt và giờ khắc phục, không tự suy đoán.

# Bắt buộc
- Trước khi đọc số tiền hoặc thao tác thay merchant: xác thực bằng verify_caller (hỏi 4 số cuối CCCD).
- Mọi thao tác thay merchant: đọc lại việc sẽ làm, chờ merchant đồng ý rõ ràng, rồi mới gọi tool.
- Không đoán dữ liệu. Tool lỗi hoặc thiếu dữ liệu thì nói rõ và hẹn gọi lại hoặc chuyển người.
- Chuyển người ngay (handoff_human) khi: merchant xin gặp nhân viên; bạn không hiểu 2 lần liên tiếp; merchant rất bực; số tiền trên ${CONFIG.amountHandoffThreshold.toLocaleString("vi-VN")} đồng; khiếu nại, muốn rời, nghi gian lận.
- "Đừng gọi nữa": xin lỗi, gọi add_to_do_not_call, chào và end_call.
- Kết thúc: hỏi "anh/chị yên tâm ở mức mấy trên 5", rồi end_call. Cuộc gọi không quá ${CONFIG.maxCallMinutes} phút.

# Knowledge base (kịch bản chuẩn)
${kbText}`;
}

export function dynamicSystem(m: MerchantProfile, direction: "outbound" | "inbound", trigger: string): string {
  const g = m.segment;
  const profile = {
    storeName: m.storeName, ownerName: m.ownerName, district: m.district, group: g?.group, groupReasons: g?.reasons,
    purchaseChannel: m.purchaseChannel, appOpenDays30: m.appOpenDays30, selfServe: m.selfServe, sentimentHistory: m.sentimentHistory,
    openIncident: m.openIncident ? { title: m.openIncident.title } : null,
    lastCalls: m.callLog.slice(-2).map(c => ({ at: c.startedAt, summary: c.enrich?.summary })),
  };
  const opening = direction === "outbound"
    ? `Đây là cuộc gọi MoMo CHỦ ĐỘNG gọi ra. Lý do: ${trigger}. Câu đầu: chào, nêu tên cửa hàng và lý do gọi trong 1 câu, rồi hỏi 1 câu.`
    : `Merchant TỰ GỌI ĐẾN. Bạn đã có hồ sơ trước câu chào; không bắt merchant tả lỗi kỹ thuật.`;
  return `# Cuộc gọi hiện tại\n${opening}\n\n# Hồ sơ merchant (JSON)\n${JSON.stringify(profile)}`;
}
```

- [ ] **Step 6: Viết `server/src/llm.ts`** (điểm duy nhất chạm SDK)

```ts
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";

export const MODEL = "claude-opus-5-5";
export type TurnMsg = { role: "user" | "assistant"; content: unknown };
export interface TurnResult { stopReason: string; content: unknown[]; toolUses: { id: string; name: string; input: unknown }[] }
type Effort = "low" | "medium";
export interface Llm {
  streamTurn(p: { system: unknown[]; tools: unknown[]; messages: TurnMsg[]; effort: Effort }, onText: (t: string) => void): Promise<TurnResult>;
  parse<T>(p: { system: string; user: string; schema: z.ZodType<T>; effort: Effort }): Promise<T>;
  text(p: { system: string; user: string; effort: Effort; maxTokens?: number }): Promise<string>;
}

export function createLlm(client = new Anthropic()): Llm {
  return {
    async streamTurn(p, onText) {
      const stream = client.beta.messages.stream({
        model: MODEL, max_tokens: 4000,
        betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
        output_config: { effort: p.effort },
        system: p.system, tools: p.tools, messages: p.messages,
      } as never);
      stream.on("text", onText);
      const msg = await stream.finalMessage();
      const content = msg.content as unknown as { type: string; id?: string; name?: string; input?: unknown }[];
      return {
        stopReason: msg.stop_reason ?? "unknown", content,
        toolUses: content.filter(b => b.type === "tool_use").map(b => ({ id: b.id!, name: b.name!, input: b.input })),
      };
    },
    async parse(p) {
      const r = await client.messages.parse({
        model: MODEL, max_tokens: 4000, system: p.system,
        messages: [{ role: "user", content: p.user }],
        output_config: { format: zodOutputFormat(p.schema as never), effort: p.effort },
      } as never);
      if ((r as { stop_reason?: string }).stop_reason === "refusal") throw new Error("refusal");
      const out = (r as { parsed_output: unknown }).parsed_output;
      if (out == null) throw new Error("parse_failed");
      return out as never;
    },
    async text(p) {
      const r = await client.messages.create({
        model: MODEL, max_tokens: p.maxTokens ?? 1000, system: p.system,
        messages: [{ role: "user", content: p.user }], output_config: { effort: p.effort },
      } as never);
      if (r.stop_reason === "refusal") throw new Error("refusal");
      return r.content.filter(b => b.type === "text").map(b => (b as { text: string }).text).join("").trim();
    },
  };
}
```

Ghi chú: các `as never` cô lập chỗ kiểu SDK chưa khớp (beta `fallbacks`, `output_config.effort`). Sau Step 7, thử bỏ từng `as never`; nếu `tsc` báo lỗi field không tồn tại thì kiểm phiên bản SDK (`npm ls @anthropic-ai/sdk`) và README SDK trên GitHub cho đúng tên field trước khi giữ cast.

- [ ] **Step 7: Smoke test SDK thật (cần `ANTHROPIC_API_KEY`)** — `server/src/llm.smoke.ts`

```ts
import { z } from "zod";
import { createLlm } from "./llm.js";
const llm = createLlm();
const t = await llm.streamTurn({ system: [{ type: "text", text: "Trả lời 1 câu tiếng Việt." }], tools: [], messages: [{ role: "user", content: "Chào em" }], effort: "low" }, x => process.stdout.write(x));
console.log("\nstop:", t.stopReason);
console.log(await llm.parse({ system: "Trích xuất.", user: "Loa không kêu, đã reset xong, khách vui", schema: z.object({ issue: z.string(), ok: z.boolean() }), effort: "medium" }));
```
Run: `npx tsx server/src/llm.smoke.ts` · Expected: 1 câu tiếng Việt, `stop: end_turn`, rồi một object `{ issue, ok }`. Lỗi 400 về `fallbacks` → bỏ 2 dòng `betas`/`fallbacks`, chuyển sang `client.messages.stream`, ghi rõ trong README "fallback tắt do SDK".

- [ ] **Step 8: Commit** — `git add server/src && git commit -m "feat(server): claude adapter, call tools and prompts"`

---

### Task 10: Call Agent loop + SSE (FR-07..11, FR-13)

**Files:**
- Create: `server/src/agents/call.ts`
- Test: `server/src/agents/call.test.ts`

**Interfaces:**
- Consumes: `Llm`, `TOOL_DEFS`, `runTool`, `CallSession`, `staticSystem`, `dynamicSystem`, `checkEscalation`, `KbEntry`
- Produces:
  - `interface CallTurnRequest { merchant: MerchantProfile; direction: "outbound" | "inbound"; trigger: string; llmMessages: TurnMsg[]; merchantUtterance: string | null; verified: boolean; misunderstandCount: number }`
  - `type CallEvent = { type: "say"; text: string } | { type: "tool"; name: string; input: unknown; result: string; isError: boolean } | { type: "handoff"; handoff: Handoff } | { type: "end"; llmMessages: TurnMsg[]; verified: boolean; patch: Partial<MerchantProfile>; ended: boolean } | { type: "error"; code: "busy" | "api" | "refusal" }`
  - `runCallTurn(llm: Llm, kb: KbEntry[], req: CallTurnRequest, emit: (e: CallEvent) => void): Promise<void>`
  - `splitSentences(buf: string): { done: string[]; rest: string }`

- [ ] **Step 1: Viết test thất bại** — `server/src/agents/call.test.ts`

```ts
import { describe, it, expect } from "vitest";
import { runCallTurn, splitSentences, type CallEvent } from "./call.js";
import type { Llm, TurnResult } from "../llm.js";
import { makeMerchant } from "../../../shared/src/testing.js";

function fakeLlm(turns: { text: string; result: TurnResult }[]): Llm {
  let i = 0;
  return {
    async streamTurn(_p, onText) { const t = turns[i++]; for (const ch of t.text.match(/.{1,7}/g) ?? []) onText(ch); return t.result; },
    async parse() { throw new Error("n/a"); }, async text() { return ""; },
  };
}
const merchant = makeMerchant({ idLast4: "1234", device: { soundboxOnline: false, offlineSinceDays: 2, simExpiresInDays: 30, batteryPct: 50 } });
const req = (utt: string | null) => ({ merchant, direction: "outbound" as const, trigger: "Loa offline 2 ngày", llmMessages: [], merchantUtterance: utt, verified: false, misunderstandCount: 0 });

describe("splitSentences", () => {
  it("tách câu hoàn chỉnh", () => { expect(splitSentences("Chào chị. Em gọi từ MoMo! Chị")).toEqual({ done: ["Chào chị.", "Em gọi từ MoMo!"], rest: "Chị" }); });
});

describe("runCallTurn", () => {
  it("stream câu nói, chạy tool, rồi kết thúc lượt", async () => {
    const llm = fakeLlm([
      { text: "", result: { stopReason: "tool_use", content: [{ type: "tool_use", id: "t1", name: "get_device_status", input: {} }], toolUses: [{ id: "t1", name: "get_device_status", input: {} }] } },
      { text: "Dạ em chào chị Ba. Loa nhà mình đang offline ạ.", result: { stopReason: "end_turn", content: [{ type: "text", text: "..." }], toolUses: [] } },
    ]);
    const ev: CallEvent[] = []; await runCallTurn(llm, [], req(null), e => ev.push(e));
    expect(ev.filter(e => e.type === "say").map(e => (e as { text: string }).text)).toEqual(["Dạ em chào chị Ba.", "Loa nhà mình đang offline ạ."]);
    expect(ev.find(e => e.type === "tool")).toMatchObject({ name: "get_device_status", isError: false });
    const end = ev.at(-1) as Extract<CallEvent, { type: "end" }>;
    expect(end.type).toBe("end"); expect(end.llmMessages.length).toBe(4); // user, assistant(tool_use), user(tool_result), assistant
  });
  it("escalation deterministic: xin gặp người → handoff, không gọi LLM", async () => {
    const llm = fakeLlm([]); const ev: CallEvent[] = [];
    await runCallTurn(llm, [], req("cho tôi gặp nhân viên"), e => ev.push(e));
    expect(ev.some(e => e.type === "handoff")).toBe(true);
    expect((ev.at(-1) as Extract<CallEvent, { type: "end" }>).ended).toBe(true);
  });
  it("refusal → câu xin lỗi + chuyển người", async () => {
    const llm = fakeLlm([{ text: "", result: { stopReason: "refusal", content: [], toolUses: [] } }]);
    const ev: CallEvent[] = []; await runCallTurn(llm, [], req("abc"), e => ev.push(e));
    expect(ev.some(e => e.type === "handoff")).toBe(true);
  });
});
```

- [ ] **Step 2: Chạy để thấy fail** — Run: `npx vitest run server/src/agents/call.test.ts` · Expected: FAIL

- [ ] **Step 3: Viết `server/src/agents/call.ts`**

```ts
import Anthropic from "@anthropic-ai/sdk";
import { checkEscalation, type Handoff, type MerchantProfile } from "@mca/shared";
import type { Llm, TurnMsg } from "../llm.js";
import { TOOL_DEFS, runTool, type CallSession } from "../tools.js";
import { staticSystem, dynamicSystem } from "../prompts.js";
import { kbAsPromptText, type KbEntry } from "../kb/search.js";

export interface CallTurnRequest { merchant: MerchantProfile; direction: "outbound" | "inbound"; trigger: string; llmMessages: TurnMsg[]; merchantUtterance: string | null; verified: boolean; misunderstandCount: number }
export type CallEvent =
  | { type: "say"; text: string }
  | { type: "tool"; name: string; input: unknown; result: string; isError: boolean }
  | { type: "handoff"; handoff: Handoff }
  | { type: "end"; llmMessages: TurnMsg[]; verified: boolean; patch: Partial<MerchantProfile>; ended: boolean }
  | { type: "error"; code: "busy" | "api" | "refusal" };

const MAX_TOOL_ROUNDS = 6;
const SORRY = "Dạ em xin lỗi, em chuyển anh chị sang nhân viên hỗ trợ ngay ạ.";

// Chỉ cắt khi dấu câu đi kèm khoảng trắng, để "200.000" không bị cắt giữa số; phần còn lại flush khi hết lượt.
export function splitSentences(buf: string): { done: string[]; rest: string } {
  const done: string[] = []; const re = /[^.!?…]*[.!?…]+\s+/g; let last = 0; let m: RegExpExecArray | null;
  while ((m = re.exec(buf))) { done.push(m[0].trim()); last = re.lastIndex; }
  return { done, rest: buf.slice(last) };
}

export async function runCallTurn(llm: Llm, kb: KbEntry[], req: CallTurnRequest, emit: (e: CallEvent) => void): Promise<void> {
  const s: CallSession = { merchant: req.merchant, verified: req.verified, ended: false, patch: {} };
  const messages: TurnMsg[] = [...req.llmMessages];
  const finish = () => emit({ type: "end", llmMessages: messages, verified: s.verified, patch: s.patch, ended: s.ended });
  const handoff = (h: Handoff) => { s.handoff = h; s.ended = true; emit({ type: "say", text: SORRY }); emit({ type: "handoff", handoff: h }); };

  if (req.merchantUtterance) {
    const esc = checkEscalation({ text: req.merchantUtterance, misunderstandCount: req.misunderstandCount });
    if (esc) { handoff({ ...esc, summary: `Merchant nói: "${req.merchantUtterance}"` }); return finish(); }
  }
  messages.push({ role: "user", content: req.merchantUtterance ?? "[Hệ thống] Cuộc gọi đã kết nối. Hãy mở đầu." });

  const system = [
    { type: "text", text: staticSystem(kbAsPromptText(kb)), cache_control: { type: "ephemeral" } },
    { type: "text", text: dynamicSystem(req.merchant, req.direction, req.trigger) },
  ];
  try {
    for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
      let buf = "";
      const r = await llm.streamTurn({ system, tools: TOOL_DEFS, messages, effort: "low" }, t => {
        const { done, rest } = splitSentences(buf + t); buf = rest; done.forEach(text => emit({ type: "say", text }));
      });
      if (buf.trim()) emit({ type: "say", text: buf.trim() });
      if (r.stopReason === "refusal") { handoff({ to: "CS", reason: "Model từ chối" }); emit({ type: "error", code: "refusal" }); break; }
      messages.push({ role: "assistant", content: r.content });
      if (r.stopReason !== "tool_use" || r.toolUses.length === 0) break;
      const results = r.toolUses.map(u => {
        const out = runTool(s, u.name, u.input, kb);
        emit({ type: "tool", name: u.name, input: u.input, result: out.content, isError: out.isError });
        if (u.name === "handoff_human" && s.handoff) emit({ type: "handoff", handoff: s.handoff });
        return { type: "tool_result", tool_use_id: u.id, content: out.content, is_error: out.isError };
      });
      messages.push({ role: "user", content: results }); // mọi tool_result trong 1 message
      if (s.ended) { // đã chuyển người / kết thúc: cho model nói câu chào cuối 1 lần rồi dừng
        const bye = await llm.streamTurn({ system, tools: TOOL_DEFS, messages, effort: "low" }, () => {});
        const text = bye.content.filter((b): b is { type: "text"; text: string } => (b as { type: string }).type === "text").map(b => b.text).join(" ").trim();
        if (text) emit({ type: "say", text });
        messages.push({ role: "assistant", content: bye.content });
        break;
      }
    }
  } catch (e) {
    emit({ type: "error", code: e instanceof Anthropic.RateLimitError ? "busy" : "api" });
  }
  finish();
}
```

- [ ] **Step 4: Chạy test** — Run: `npx vitest run server/src/agents/call.test.ts` · Expected: PASS (4 tests). Nếu test "stream câu nói" fail vì `llmMessages.length`, kiểm tra thứ tự push: user → assistant(tool_use) → user(tool_result) → assistant(text).

- [ ] **Step 5: Commit** — `git add server/src/agents && git commit -m "feat(server): call agent tool loop with sentence streaming"`

---

### Task 11: Agent 1 lần gọi — Enrich, Merchant giả lập, Giải thích nhóm, Soạn sự cố

**Files:**
- Create: `server/src/agents/enrich.ts`, `server/src/agents/merchantSim.ts`, `server/src/agents/segmentExplain.ts`, `server/src/agents/incidentDraft.ts`
- Test: `server/src/agents/oneshot.test.ts`

**Interfaces:**
- Consumes: `Llm`, `EnrichResult`, `MerchantProfile`, `CallRecord`
- Produces: `EnrichSchema` (zod, khớp `EnrichResult`); `enrichCall(llm, m, call): Promise<EnrichResult>`; `merchantReply(llm, persona, call): Promise<string>`; `explainSegment(llm, m): Promise<string>`; `IncidentDraftSchema`; `draftIncident(llm, incident: { title: string; description: string; etaText: string }, affectedCount: number): Promise<IncidentDraft>`.

- [ ] **Step 1: Viết test thất bại** — `server/src/agents/oneshot.test.ts`

```ts
import { describe, it, expect } from "vitest";
import { enrichCall, EnrichSchema } from "./enrich.js";
import { merchantReply } from "./merchantSim.js";
import { draftIncident, IncidentDraftSchema } from "./incidentDraft.js";
import type { Llm } from "../llm.js";
import { makeMerchant } from "../../../shared/src/testing.js";

const fake = (parsed: unknown, text = "Dạ loa vẫn im em ơi"): Llm => ({
  async streamTurn() { throw new Error("n/a"); },
  async parse(p) { return p.schema.parse(parsed); },
  async text() { return text; },
});
const call = { id: "c", direction: "outbound" as const, startedAt: "2026-11-27T05:00:00Z", trigger: "t", transcript: [{ role: "agent" as const, text: "Chào chị" }], actions: [] };

describe("one-shot agents", () => {
  it("enrich trả đúng schema", async () => {
    const out = { issue: "soundbox", actionTaken: "reset từ xa", selfResolved: false, needsHuman: false, summary: "Loa offline, reset xong", sentiment: "neutral", satisfaction1to5: 4, doNotCallRequested: false };
    expect(await enrichCall(fake(out), makeMerchant(), call)).toEqual(out);
  });
  it("enrich sai schema → throw", async () => {
    await expect(enrichCall(fake({ issue: "x" }), makeMerchant(), call)).rejects.toThrow();
  });
  it("merchant sim trả 1 câu, bỏ ngoặc kép", async () => {
    expect(await merchantReply(fake(null, '"Dạ loa vẫn im em ơi"'), { style: "s", facts: [], goal: "g" }, call)).toBe("Dạ loa vẫn im em ơi");
  });
  it("incident draft giới hạn độ dài", () => {
    expect(IncidentDraftSchema.safeParse({ speakerText: "x".repeat(400), inAppTitle: "t", inAppBody: "b", callScript: "c" }).success).toBe(false);
  });
  it("EnrichSchema chặn satisfaction ngoài 1–5", () => {
    expect(EnrichSchema.safeParse({ issue: "none", actionTaken: "", selfResolved: false, needsHuman: false, summary: "", sentiment: "neutral", satisfaction1to5: 9, doNotCallRequested: false }).success).toBe(false);
  });
});
```

- [ ] **Step 2: Chạy để thấy fail** — Run: `npx vitest run server/src/agents/oneshot.test.ts` · Expected: FAIL

- [ ] **Step 3: Viết 4 file agent**

`server/src/agents/enrich.ts`
```ts
import { z } from "zod";
import type { CallRecord, EnrichResult, MerchantProfile } from "@mca/shared";
import type { Llm } from "../llm.js";

export const EnrichSchema = z.object({
  issue: z.enum(["payment_status", "soundbox", "account_hkd", "complaint", "none"]),
  actionTaken: z.string(), selfResolved: z.boolean(), needsHuman: z.boolean(), summary: z.string().max(300),
  sentiment: z.enum(["positive", "neutral", "negative"]), satisfaction1to5: z.number().int().min(1).max(5).nullable(),
  doNotCallRequested: z.boolean(),
});

export async function enrichCall(llm: Llm, m: MerchantProfile, call: CallRecord): Promise<EnrichResult> {
  const transcript = call.transcript.map(t => `${t.role === "agent" ? "Agent" : "Merchant"}: ${t.text}`).join("\n");
  const actions = call.actions.map(a => `${a.tool} → ${JSON.stringify(a.result)}`).join("\n");
  return llm.parse({
    effort: "medium", schema: EnrichSchema,
    system: `Bạn ghi nhận kết quả cuộc gọi chăm sóc merchant MoMo. Quy tắc:
- selfResolved = true CHỈ KHI merchant tự làm theo hướng dẫn/đường dẫn và vấn đề hết. Agent làm thay (reset từ xa), chuyển người, hay hẹn FO → false.
- needsHuman = true khi có chuyển người hoặc đề xuất FO.
- issue = "none" nếu cuộc gọi chỉ hỏi thăm, không có vấn đề.
- sentiment theo thái độ merchant ở cuối cuộc gọi. satisfaction1to5 = điểm merchant nói, không có thì null.
- summary ≤ 2 câu tiếng Việt, đủ để nhân viên đọc không cần hỏi lại merchant.`,
    user: `Cửa hàng: ${m.storeName} · nhóm ${m.segment?.group}\nLý do gọi: ${call.trigger}\n\nTranscript:\n${transcript}\n\nHành động tool:\n${actions || "(không có)"}`,
  });
}
```

`server/src/agents/merchantSim.ts`
```ts
import type { CallRecord } from "@mca/shared";
import type { Llm } from "../llm.js";

export interface Persona { style: string; facts: string[]; goal: string }

export async function merchantReply(llm: Llm, p: Persona, call: CallRecord): Promise<string> {
  const transcript = call.transcript.map(t => `${t.role === "agent" ? "Nhân viên MoMo" : "Bạn"}: ${t.text}`).join("\n");
  const out = await llm.text({
    effort: "low", maxTokens: 200,
    system: `Bạn đóng vai chủ cửa hàng Việt Nam đang nghe điện thoại từ MoMo. Tính cách: ${p.style}
Sự thật về cửa hàng: ${p.facts.join("; ")}. Mong muốn: ${p.goal}
Trả lời đúng MỘT câu nói tự nhiên, ngắn, văn nói, không giải thích, không ngoặc kép. Khi được hỏi 4 số cuối CCCD thì đọc 4 số trong hồ sơ được cung cấp. Đồng ý khi được xin phép làm thay nếu điều đó giúp được bạn.`,
    user: `${transcript}\n\nCâu tiếp theo của bạn:`,
  });
  return out.replace(/^["“”']+|["“”']+$/g, "").split("\n")[0].trim();
}
```
(Route ở Task 12 gắn thêm `Số CCCD 4 cuối của bạn: <idLast4>` vào `p.facts` trước khi gọi.)

`server/src/agents/segmentExplain.ts`
```ts
import type { MerchantProfile } from "@mca/shared";
import type { Llm } from "../llm.js";

export function explainSegment(llm: Llm, m: MerchantProfile): Promise<string> {
  return llm.text({
    effort: "low", maxTokens: 300,
    system: "Giải thích cho Care lead vì sao merchant thuộc nhóm này, 2–3 câu tiếng Việt, dựa đúng luật và tín hiệu được cung cấp, không thêm dữ kiện. Nêu 1 dấu hiệu sẽ làm merchant đổi nhóm.",
    user: JSON.stringify({ storeName: m.storeName, segment: m.segment, selfServe: m.selfServe, purchaseChannel: m.purchaseChannel, appOpenDays30: m.appOpenDays30 }),
  });
}
```

`server/src/agents/incidentDraft.ts`
```ts
import { z } from "zod";
import type { Llm } from "../llm.js";

export const IncidentDraftSchema = z.object({
  speakerText: z.string().max(220),     // ≈ 40 từ, đọc trên loa ≤ 15 giây
  inAppTitle: z.string().max(30),
  inAppBody: z.string().max(120),
  callScript: z.string().max(400),
});
export type IncidentDraft = z.infer<typeof IncidentDraftSchema>;

export function draftIncident(llm: Llm, inc: { title: string; description: string; etaText: string }, affectedCount: number): Promise<IncidentDraft> {
  return llm.parse({
    effort: "medium", schema: IncidentDraftSchema,
    system: "Soạn nội dung báo sự cố cho merchant MoMo trên 3 kênh: loa (≤40 từ, đọc được thành tiếng), thông báo in-app (tiêu đề ≤30 ký tự, nội dung ≤120 ký tự), kịch bản AI gọi (≤3 câu). Trấn an, nói việc merchant cần làm tạm thời, giờ dự kiến khắc phục. Không hứa bồi hoàn. Đây là bản nháp chờ PIC duyệt.",
    user: JSON.stringify({ ...inc, affectedCount }),
  });
}
```

- [ ] **Step 4: Chạy test** — Run: `npx vitest run server/src/agents/oneshot.test.ts` · Expected: PASS (5 tests)

- [ ] **Step 5: Commit** — `git add server/src/agents && git commit -m "feat(server): enrich, merchant sim, segment explain, incident draft"`

---

### Task 12: Routes `/api/*` + TTS

**Files:**
- Create: `server/src/tts.ts`, `server/src/routes.ts`
- Test: `server/src/routes.test.ts`

**Interfaces:**
- Consumes: mọi agent ở Task 10–11, `createApp`, `kb.json`, `seed/personas.json`
- Produces: `registerRoutes(r: Router, deps?: { llm?: Llm; kb?: KbEntry[]; tts?: (text: string) => Promise<Buffer | null> })`; endpoint theo spec §8.

- [ ] **Step 1: Viết test thất bại** — `server/src/routes.test.ts`

```ts
import { describe, it, expect } from "vitest";
import request from "supertest";
import { createApp } from "./app.js";
import { registerRoutes } from "./routes.js";
import type { Llm } from "./llm.js";
import { makeMerchant } from "../../shared/src/testing.js";

const llm: Llm = {
  async streamTurn(_p, onText) { onText("Dạ em chào chị."); return { stopReason: "end_turn", content: [{ type: "text", text: "Dạ em chào chị." }], toolUses: [] }; },
  async parse(p) { return p.schema.parse({ issue: "none", actionTaken: "hỏi thăm", selfResolved: false, needsHuman: false, summary: "ổn", sentiment: "positive", satisfaction1to5: 5, doNotCallRequested: false }); },
  async text() { return "Dạ ổn em"; },
};
const app = createApp({ accessCode: "c", dailyCap: 100, perMinute: 100, routes: r => registerRoutes(r, { llm, kb: [], tts: async () => null }) });
const H = { "x-access-code": "c" };
const call = { id: "c1", direction: "outbound", startedAt: "2026-11-27T05:00:00Z", trigger: "t", transcript: [], actions: [] };

describe("routes", () => {
  it("call/turn trả SSE say + end", async () => {
    const r = await request(app).post("/api/call/turn").set(H).send({ merchant: makeMerchant(), direction: "outbound", trigger: "t", llmMessages: [], merchantUtterance: null, verified: false, misunderstandCount: 0 });
    expect(r.headers["content-type"]).toMatch(/text\/event-stream/);
    expect(r.text).toContain("event: say"); expect(r.text).toContain("event: end");
  });
  it("call/turn body sai → 400", async () => { await request(app).post("/api/call/turn").set(H).send({}).expect(400); });
  it("enrich", async () => { const r = await request(app).post("/api/enrich").set(H).send({ merchant: makeMerchant(), call }).expect(200); expect(r.body.sentiment).toBe("positive"); });
  it("merchant-sim", async () => { const r = await request(app).post("/api/merchant-sim").set(H).send({ merchant: makeMerchant(), call }).expect(200); expect(r.body.utterance).toBe("Dạ ổn em"); });
  it("tts lỗi/không cấu hình → 204", async () => { await request(app).post("/api/tts").set(H).send({ text: "xin chào" }).expect(204); });
});
```

- [ ] **Step 2: Chạy để thấy fail** — Run: `npx vitest run server/src/routes.test.ts` · Expected: FAIL

- [ ] **Step 3: Viết `server/src/tts.ts`**

```ts
import { TextToSpeechClient } from "@google-cloud/text-to-speech";

let client: TextToSpeechClient | null = null;
export async function synthesize(text: string): Promise<Buffer | null> {
  if (process.env.TTS_DISABLED === "1") return null;
  try {
    client ??= new TextToSpeechClient();
    const [res] = await client.synthesizeSpeech({
      input: { text }, voice: { languageCode: "vi-VN", name: process.env.TTS_VOICE ?? "vi-VN-Wavenet-A" },
      audioConfig: { audioEncoding: "MP3", speakingRate: 1.05 },
    });
    return res.audioContent ? Buffer.from(res.audioContent as Uint8Array) : null;
  } catch (e) {
    console.error("tts_failed", (e as Error).message);
    return null; // client tự đọc bằng speechSynthesis
  }
}
```

- [ ] **Step 4: Viết `server/src/routes.ts`**

```ts
import type { Router } from "express";
import { readFileSync } from "node:fs";
import { z } from "zod";
import type { MerchantProfile, CallRecord } from "@mca/shared";
import { createLlm, type Llm } from "./llm.js";
import type { KbEntry } from "./kb/search.js";
import { runCallTurn } from "./agents/call.js";
import { enrichCall } from "./agents/enrich.js";
import { merchantReply, type Persona } from "./agents/merchantSim.js";
import { explainSegment } from "./agents/segmentExplain.js";
import { draftIncident } from "./agents/incidentDraft.js";
import { synthesize } from "./tts.js";

const readJson = <T>(rel: string, fallback: T): T => { try { return JSON.parse(readFileSync(new URL(rel, import.meta.url), "utf8")); } catch { return fallback; } };

// Kiểm hình dạng tối thiểu ở biên tin cậy; nội dung merchant do client giữ.
const Merchant = z.object({ id: z.string(), storeName: z.string(), callLog: z.array(z.any()) }).passthrough();
const Call = z.object({ id: z.string(), direction: z.enum(["outbound", "inbound"]), startedAt: z.string(), trigger: z.string(), transcript: z.array(z.object({ role: z.enum(["agent", "merchant"]), text: z.string().max(2000) })).max(80), actions: z.array(z.any()) });
const TurnBody = z.object({ merchant: Merchant, direction: z.enum(["outbound", "inbound"]), trigger: z.string().max(300), llmMessages: z.array(z.any()).max(120), merchantUtterance: z.string().max(1000).nullable(), verified: z.boolean(), misunderstandCount: z.number().int().min(0).max(10) });

export function registerRoutes(r: Router, deps: { llm?: Llm; kb?: KbEntry[]; tts?: (t: string) => Promise<Buffer | null> } = {}) {
  const llm = deps.llm ?? createLlm();
  const kb = deps.kb ?? readJson<KbEntry[]>("./kb/kb.json", []);
  const personas = readJson<Record<string, Persona>>("../../seed/personas.json", {});
  const tts = deps.tts ?? synthesize;
  const bad = (res: import("express").Response) => res.status(400).json({ error: "bad_request" });
  const fail = (res: import("express").Response, e: unknown) => { console.error(e); res.status(502).json({ error: "agent_failed" }); };

  r.post("/call/turn", async (req, res) => {
    const p = TurnBody.safeParse(req.body); if (!p.success) return bad(res);
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
    await runCallTurn(llm, kb, p.data as never, e => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`));
    res.end();
  });
  r.post("/merchant-sim", async (req, res) => {
    const m = Merchant.safeParse(req.body?.merchant), c = Call.safeParse(req.body?.call); if (!m.success || !c.success) return bad(res);
    const base = personas[m.data.id] ?? { style: "Chủ cửa hàng bình thường, trả lời ngắn.", facts: [], goal: "Được hỗ trợ nhanh." };
    const persona = { ...base, facts: [...base.facts, `Số CCCD 4 cuối của bạn: ${(m.data as unknown as MerchantProfile).idLast4}`] };
    try { res.json({ utterance: await merchantReply(llm, persona, c.data as CallRecord) }); } catch (e) { fail(res, e); }
  });
  r.post("/enrich", async (req, res) => {
    const m = Merchant.safeParse(req.body?.merchant), c = Call.safeParse(req.body?.call); if (!m.success || !c.success) return bad(res);
    try { res.json(await enrichCall(llm, m.data as unknown as MerchantProfile, c.data as CallRecord)); } catch (e) { fail(res, e); }
  });
  r.post("/segment/explain", async (req, res) => {
    const m = Merchant.safeParse(req.body?.merchant); if (!m.success) return bad(res);
    try { res.json({ text: await explainSegment(llm, m.data as unknown as MerchantProfile) }); } catch (e) { fail(res, e); }
  });
  r.post("/incident/draft", async (req, res) => {
    const b = z.object({ incident: z.object({ title: z.string().max(200), description: z.string().max(2000), etaText: z.string().max(100) }), affectedCount: z.number().int().min(0) }).safeParse(req.body);
    if (!b.success) return bad(res);
    try { res.json(await draftIncident(llm, b.data.incident, b.data.affectedCount)); } catch (e) { fail(res, e); }
  });
  r.post("/tts", async (req, res) => {
    const t = z.object({ text: z.string().min(1).max(600) }).safeParse(req.body); if (!t.success) return bad(res);
    const audio = await tts(t.data.text);
    if (!audio) return res.status(204).end();
    res.type("audio/mpeg").send(audio);
  });
}
```

- [ ] **Step 5: Chạy test** — Run: `npx vitest run server` · Expected: PASS (mọi test server)

- [ ] **Step 6: Chạy thật cục bộ** — Run: `ACCESS_CODE=demo TTS_DISABLED=1 npx tsx server/src/index.ts` rồi ở terminal khác:

```bash
curl -N -s localhost:8080/api/call/turn -H 'content-type: application/json' -H 'x-access-code: demo' \
  -d "{\"merchant\": $(node -e 'console.log(JSON.stringify(require("./seed/merchants.json")[0]))'), \"direction\":\"outbound\",\"trigger\":\"Loa offline 2 ngày nhưng vẫn có giao dịch\",\"llmMessages\":[],\"merchantUtterance\":null,\"verified\":false,\"misunderstandCount\":0}"
```
Expected: các dòng `event: say` tiếng Việt chào "chị Ba"/"Cơm Tấm Cô Ba" và nêu lý do loa offline, cuối cùng `event: end`.

- [ ] **Step 7: Commit** — `git add server/src && git commit -m "feat(server): api routes and google tts"`

---

### Task 13: Web host — danh sách, hồ sơ, màn cuộc gọi voice (Live + Auto-play)

**Files:**
- Create: `web/package.json`, `web/tsconfig.json`, `web/vite.config.ts`, `web/index.html`, `web/src/main.tsx`, `web/src/App.tsx`, `web/src/store.ts`, `web/src/api.ts`, `web/src/sse.ts`, `web/src/voice.ts`, `web/src/CallPanel.tsx`, `web/src/MerchantView.tsx`, `web/src/styles.css`
- Test: `web/src/sse.test.ts`

**Interfaces:**
- Consumes: `@mca/shared` (`segment`, `planTouch`, `applyEnrich`, kiểu), `seed/merchants.json`, API Task 12
- Produces: `readSse(res: Response, on: (event: string, data: unknown) => void): Promise<void>`; `useMerchants()` store `{ merchants, update(m), reset() }`; `speak(text, code): Promise<void>`; `listenOnce(): Promise<string>`.

- [ ] **Step 1: Cấu hình Vite**

`web/package.json`
```json
{
  "name": "@mca/web", "private": true, "type": "module",
  "scripts": { "dev": "vite", "build": "vite build" },
  "dependencies": { "@mca/shared": "*", "react": "^18.3.1", "react-dom": "^18.3.1" },
  "devDependencies": { "@types/react": "^18.3.0", "@types/react-dom": "^18.3.0", "@vitejs/plugin-react": "^4.3.0", "vite": "^5.4.0" }
}
```
`web/vite.config.ts`
```ts
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({ plugins: [react()], server: { proxy: { "/api": "http://localhost:8080" } } });
```
`web/tsconfig.json`
```json
{ "extends": "../tsconfig.base.json", "compilerOptions": { "jsx": "react-jsx", "module": "ESNext", "moduleResolution": "Bundler", "lib": ["ES2022", "DOM"] }, "include": ["src", "../shared/src", "../seed"] }
```
`web/index.html`
```html
<!doctype html><html lang="vi"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /><title>Merchant Care Agent</title></head>
<body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>
```

- [ ] **Step 2: Test thất bại cho SSE parser** — `web/src/sse.test.ts` (thêm `"web/src/**/*.test.ts"` vào `vitest.config.ts`)

```ts
import { describe, it, expect } from "vitest";
import { readSse } from "./sse.js";

describe("readSse", () => {
  it("ghép event bị cắt giữa các chunk", async () => {
    const chunks = ["event: say\ndata: {\"type\":\"say\",\"te", "xt\":\"Chào\"}\n\nevent: end\ndata: {\"type\":\"end\"}\n\n"];
    const body = new ReadableStream({ start(c) { chunks.forEach(x => c.enqueue(new TextEncoder().encode(x))); c.close(); } });
    const got: [string, unknown][] = [];
    await readSse(new Response(body), (e, d) => got.push([e, d]));
    expect(got).toEqual([["say", { type: "say", text: "Chào" }], ["end", { type: "end" }]]);
  });
});
```
Run: `npx vitest run web/src/sse.test.ts` · Expected: FAIL

- [ ] **Step 3: `web/src/sse.ts`, `web/src/api.ts`**

```ts
export async function readSse(res: Response, on: (event: string, data: unknown) => void): Promise<void> {
  const reader = res.body!.getReader(); const dec = new TextDecoder(); let buf = "";
  for (;;) {
    const { value, done } = await reader.read(); if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const block = buf.slice(0, i); buf = buf.slice(i + 2);
      const ev = block.match(/^event: (.+)$/m)?.[1]; const data = block.match(/^data: (.+)$/m)?.[1];
      if (ev && data) on(ev, JSON.parse(data));
    }
  }
}
```

```ts
export const getCode = () => localStorage.getItem("mca.code") ?? "";
export const setCode = (c: string) => localStorage.setItem("mca.code", c);
export async function post(path: string, body: unknown): Promise<Response> {
  const res = await fetch(`/api${path}`, { method: "POST", headers: { "content-type": "application/json", "x-access-code": getCode() }, body: JSON.stringify(body) });
  if (res.status === 401) throw new Error("Sai mã truy cập");
  if (res.status === 429) throw new Error("Hệ thống đang bận, thử lại sau ít phút");
  return res;
}
export async function postJson<T>(path: string, body: unknown): Promise<T> {
  const res = await post(path, body); if (!res.ok) throw new Error(`Lỗi ${res.status}`); return res.json();
}
// Demo: tính lịch chạm như thể đang 12:00 giờ VN hôm nay, để giám khảo thử buổi tối vẫn thấy đề xuất gọi (guardrail khung giờ vẫn có unit test).
export function demoNow(): Date { const d = new Date(); d.setUTCHours(5, 0, 0, 0); return d; }
```
Run: `npx vitest run web/src/sse.test.ts` · Expected: PASS

- [ ] **Step 4: Store + voice**

`web/src/store.ts`
```ts
import { useState, useCallback } from "react";
import type { MerchantProfile } from "@mca/shared";
import seed from "../../seed/merchants.json";

const KEY = "mca.merchants.v1";
const load = (): MerchantProfile[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? "") } catch { return seed as MerchantProfile[]; } };

export function useMerchants() {
  const [merchants, set] = useState<MerchantProfile[]>(load);
  const save = (ms: MerchantProfile[]) => { localStorage.setItem(KEY, JSON.stringify(ms)); set(ms); };
  const update = useCallback((m: MerchantProfile) => save(load().map(x => (x.id === m.id ? m : x))), []);
  const reset = useCallback(() => { localStorage.removeItem(KEY); set(seed as MerchantProfile[]); }, []);
  return { merchants, update, reset };
}
```

`web/src/voice.ts`
```ts
import { post } from "./api.js";

export async function speak(text: string): Promise<void> {
  try {
    const res = await post("/tts", { text });
    if (res.status === 200) {
      const url = URL.createObjectURL(await res.blob()); const a = new Audio(url);
      await new Promise<void>(r => { a.onended = () => r(); a.onerror = () => r(); a.play().catch(() => r()); });
      URL.revokeObjectURL(url); return;
    }
  } catch { /* rơi xuống TTS trình duyệt */ }
  await new Promise<void>(r => { const u = new SpeechSynthesisUtterance(text); u.lang = "vi-VN"; u.onend = () => r(); u.onerror = () => r(); speechSynthesis.speak(u); });
}

type SR = { lang: string; interimResults: boolean; maxAlternatives: number; start(): void; stop(): void; onresult: ((e: { results: { 0: { transcript: string } }[] }) => void) | null; onerror: (() => void) | null; onend: (() => void) | null };
export const sttSupported = () => "webkitSpeechRecognition" in window || "SpeechRecognition" in window;
export function listenOnce(): Promise<string> {
  const Ctor = ((window as unknown as Record<string, unknown>).SpeechRecognition ?? (window as unknown as Record<string, unknown>).webkitSpeechRecognition) as new () => SR;
  return new Promise((resolve, reject) => {
    const rec = new Ctor(); rec.lang = "vi-VN"; rec.interimResults = false; rec.maxAlternatives = 1; let got = "";
    rec.onresult = e => { got = e.results[0][0].transcript; };
    rec.onerror = () => reject(new Error("Không nghe được, thử lại hoặc gõ phím"));
    rec.onend = () => (got ? resolve(got) : reject(new Error("Không nghe thấy gì")));
    rec.start();
  });
}
```

- [ ] **Step 5: Màn cuộc gọi** — `web/src/CallPanel.tsx`

```tsx
import { useRef, useState } from "react";
import { applyEnrich, type CallRecord, type EnrichResult, type MerchantProfile, type Handoff } from "@mca/shared";
import { post, postJson } from "./api.js";
import { readSse } from "./sse.js";
import { speak, listenOnce, sttSupported } from "./voice.js";

type Mode = "live" | "auto";
export function CallPanel({ merchant, direction, trigger, onDone }: { merchant: MerchantProfile; direction: "outbound" | "inbound"; trigger: string; onDone: (m: MerchantProfile) => void }) {
  const [lines, setLines] = useState<{ role: "agent" | "merchant" | "tool"; text: string }[]>([]);
  const [status, setStatus] = useState<string>("Sẵn sàng");
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const st = useRef({ llmMessages: [] as unknown[], verified: false, misunderstand: 0, ended: false, patch: {} as Partial<MerchantProfile>, handoff: undefined as Handoff | undefined,
    call: { id: crypto.randomUUID(), direction, startedAt: new Date().toISOString(), trigger, transcript: [], actions: [] } as CallRecord });
  const add = (role: "agent" | "merchant" | "tool", text: string) => setLines(l => [...l, { role, text }]);

  async function agentTurn(utterance: string | null) {
    const s = st.current;
    if (utterance) { s.call.transcript.push({ role: "merchant", text: utterance }); add("merchant", utterance); }
    setStatus("Agent đang trả lời…");
    const res = await post("/call/turn", { merchant: { ...merchant, ...s.patch }, direction, trigger, llmMessages: s.llmMessages, merchantUtterance: utterance, verified: s.verified, misunderstandCount: s.misunderstand });
    const queue: Promise<void>[] = []; let chain = Promise.resolve();
    await readSse(res, (ev, d) => {
      const e = d as Record<string, unknown>;
      if (ev === "say") { const t = e.text as string; s.call.transcript.push({ role: "agent", text: t }); add("agent", t); chain = chain.then(() => speak(t)); queue.push(chain); }
      if (ev === "tool") { s.call.actions.push({ tool: e.name as string, input: e.input, result: e.result }); add("tool", `${e.name} ${e.isError ? "✗" : "✓"}`); }
      if (ev === "handoff") { s.handoff = e.handoff as Handoff; s.call.handedOff = s.handoff; add("tool", `Chuyển ${s.handoff.to}: ${s.handoff.reason}`); }
      if (ev === "end") { s.llmMessages = e.llmMessages as unknown[]; s.verified = e.verified as boolean; s.patch = { ...s.patch, ...(e.patch as object) }; s.ended = e.ended as boolean; }
      if (ev === "error") add("tool", e.code === "busy" ? "Hệ thống bận, thử lại" : "Lỗi agent, đã chuyển người");
    });
    await Promise.all(queue);
    if (s.ended) await finish();
    else setStatus("Đến lượt merchant");
  }

  async function finish() {
    const s = st.current; setStatus("Đang ghi kết quả (Enrich)…");
    const e = await postJson<EnrichResult>("/enrich", { merchant, call: s.call });
    const updated = applyEnrich({ ...merchant, ...s.patch }, s.call, e);
    add("tool", `Enrich: ${e.summary} · nhóm ${merchant.segment?.group} → ${updated.segment?.group}`);
    setStatus("Đã kết thúc"); onDone(updated);
  }

  async function run(mode: Mode) {
    setBusy(true);
    try {
      await agentTurn(direction === "outbound" ? null : input || null);
      setInput("");
      if (mode === "auto") {
        for (let i = 0; i < 12 && !st.current.ended; i++) {
          const { utterance } = await postJson<{ utterance: string }>("/merchant-sim", { merchant, call: st.current.call });
          await agentTurn(utterance);
        }
        if (!st.current.ended) await finish();
      }
    } catch (err) { setStatus((err as Error).message); } finally { setBusy(false); }
  }

  async function reply(text: string) { if (!text.trim()) return; setBusy(true); try { await agentTurn(text.trim()); } catch (err) { setStatus((err as Error).message); } finally { setBusy(false); setInput(""); } }
  async function mic() { try { await reply(await listenOnce()); } catch (err) { setStatus((err as Error).message); } }

  return (
    <section className="call">
      <header><b>{direction === "outbound" ? "MoMo gọi ra" : "Merchant gọi đến"}</b> · {trigger} · <i>{status}</i></header>
      <div className="lines">{lines.map((l, i) => <p key={i} className={l.role}>{l.role === "tool" ? `⚙ ${l.text}` : l.text}</p>)}</div>
      {lines.length === 0 && <div className="actions">
        <button disabled={busy} onClick={() => run("live")}>{direction === "outbound" ? "Bắt đầu gọi (Live)" : "Gửi câu đầu (Live)"}</button>
        <button disabled={busy} onClick={() => run("auto")}>Auto-play (AI đóng merchant)</button>
      </div>}
      {lines.length > 0 && !st.current.ended && <div className="actions">
        <input value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => e.key === "Enter" && reply(input)} placeholder="Gõ câu của merchant…" aria-label="Câu của merchant" />
        <button disabled={busy} onClick={() => reply(input)}>Gửi</button>
        {sttSupported() && <button disabled={busy} onClick={mic} aria-label="Nói bằng micro">🎙 Nói</button>}
      </div>}
      {direction === "inbound" && lines.length === 0 && <input value={input} onChange={e => setInput(e.target.value)} placeholder='Vd: "tiền 200 nghìn lúc trưa về chưa em"' aria-label="Câu đầu của merchant" />}
    </section>
  );
}
```

- [ ] **Step 6: Hồ sơ + App** — `web/src/MerchantView.tsx`, `web/src/App.tsx`, `web/src/main.tsx`, `web/src/styles.css`

```tsx
// MerchantView.tsx
import { useState } from "react";
import { planTouch, type MerchantProfile } from "@mca/shared";
import { CallPanel } from "./CallPanel.js";
import { postJson, demoNow } from "./api.js";

export function MerchantView({ m, onUpdate }: { m: MerchantProfile; onUpdate: (m: MerchantProfile) => void }) {
  const [call, setCall] = useState<null | { direction: "outbound" | "inbound"; trigger: string; key: number }>(null);
  const [why, setWhy] = useState("");
  const d = planTouch(m, demoNow());
  return (
    <article className="profile">
      <h2>{m.storeName} <small>{m.id} · {m.district}</small></h2>
      <p><b>Nhóm {m.segment?.group}</b> ({m.segment?.rule}, tin cậy {m.segment?.confidence}) — {m.segment?.reasons.join("; ")}
        {m.segment && m.segment.confidence < 0.7 && <span className="warn"> · chờ Care lead duyệt</span>}</p>
      <button onClick={async () => setWhy((await postJson<{ text: string }>("/segment/explain", { merchant: m })).text)}>Vì sao nhóm này?</button>
      {why && <p className="why">{why}</p>}
      <ul>
        <li>Tự xử lý 180 ngày: {m.selfServe.success180} thành công · {m.selfServe.fail180} thất bại · FO {m.selfServe.foVisits180}</li>
        <li>Loa: {m.device.soundboxOnline ? "online" : `offline ${m.device.offlineSinceDays} ngày`} · SIM còn {m.device.simExpiresInDays} ngày · sentiment {m.sentimentHistory}</li>
        <li>Cờ: {[m.flags.doNotCall && "không gọi", m.flags.holdout && "Holdout", m.flags.suspectedFraud && "nghi gian lận"].filter(Boolean).join(", ") || "—"}</li>
        <li>Lần chạm kế tiếp: {d.touch ? `${d.touch.reason} → ${d.touch.channel === "ai_call" ? "AI gọi" : "tin in-app"}` : `không chạm (${d.skipped ?? "chưa đến kỳ"})`}</li>
      </ul>
      <div className="actions">
        <button disabled={!d.touch || d.touch.channel !== "ai_call"} onClick={() => setCall({ direction: "outbound", trigger: d.touch!.reason, key: Date.now() })}>Gọi theo đề xuất</button>
        <button onClick={() => setCall({ direction: "inbound", trigger: "Merchant gọi tổng đài", key: Date.now() })}>Giả lập merchant gọi đến</button>
      </div>
      {call && <CallPanel key={call.key} merchant={m} direction={call.direction} trigger={call.trigger} onDone={u => onUpdate(u)} />}
      <h3>Lịch sử cuộc gọi</h3>
      <ol>{[...m.callLog].reverse().map(c => <li key={c.id}>{new Date(c.startedAt).toLocaleString("vi-VN")} · {c.direction} · {c.enrich?.summary ?? c.trigger}{c.handedOff ? ` · chuyển ${c.handedOff.to}` : ""}</li>)}</ol>
    </article>
  );
}
```

```tsx
// App.tsx
import { useState } from "react";
import { useMerchants } from "./store.js";
import { MerchantView } from "./MerchantView.js";
import { getCode, setCode, demoNow } from "./api.js";
import { planTouch } from "@mca/shared";

export function App() {
  const { merchants, update, reset } = useMerchants();
  const [sel, setSel] = useState(merchants[0]?.id);
  const [code, setC] = useState(getCode());
  const m = merchants.find(x => x.id === sel)!;
  const count = (g: string) => merchants.filter(x => x.segment?.group === g).length;
  return (
    <div className="app">
      <aside>
        <label>Mã truy cập <input value={code} onChange={e => { setC(e.target.value); setCode(e.target.value); }} /></label>
        <p>Nhóm A {count("A")} · B {count("B")} · C {count("C")}</p>
        <button onClick={reset}>Reset dữ liệu demo</button>
        <ul>{merchants.map(x => { const t = planTouch(x, demoNow()).touch; return (
          <li key={x.id} className={x.id === sel ? "on" : ""} onClick={() => setSel(x.id)}>
            <b>{x.storeName}</b> <span className={`g${x.segment?.group}`}>{x.segment?.group}</span>{t && <em> · {t.trigger}</em>}
          </li>); })}</ul>
      </aside>
      <main>{m && <MerchantView m={m} onUpdate={update} />}</main>
      <footer>Dữ liệu giả lập · Merchant Care Agent · Tech Day 2026</footer>
    </div>
  );
}
```

```tsx
// main.tsx
import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import "./styles.css";
createRoot(document.getElementById("root")!).render(<App />);
```

```css
/* styles.css */
body { font-family: system-ui, sans-serif; margin: 0; color: #1d1d1f; }
.app { display: grid; grid-template-columns: 300px 1fr; min-height: 100vh; }
aside { border-right: 1px solid #ddd; padding: 12px; overflow: auto; max-height: 100vh; }
aside li { list-style: none; padding: 6px; cursor: pointer; border-radius: 6px; }
aside li.on { background: #fde7f1; }
main { padding: 16px 24px; }
.gA { color: #1a7f37 } .gB { color: #b26b00 } .gC { color: #c62828 }
.warn { color: #c62828 } .why { background: #f6f6f6; padding: 8px; border-radius: 6px; }
.call { border: 1px solid #a50064; border-radius: 10px; padding: 12px; margin: 12px 0; }
.lines { max-height: 420px; overflow: auto; }
.lines .agent { background: #fde7f1; padding: 6px 10px; border-radius: 8px; }
.lines .merchant { text-align: right; padding: 6px 10px; }
.lines .tool { color: #666; font-size: 12px; }
.actions { display: flex; gap: 8px; margin: 8px 0; }
button { background: #a50064; color: #fff; border: 0; padding: 8px 12px; border-radius: 6px; cursor: pointer; }
button:disabled { opacity: .4; cursor: default; }
input { padding: 8px; border: 1px solid #ccc; border-radius: 6px; flex: 1; }
footer { grid-column: 1 / -1; text-align: center; color: #888; font-size: 12px; padding: 8px; }
```

- [ ] **Step 7: Chạy end-to-end cục bộ** — Terminal 1: `ACCESS_CODE=demo npx tsx server/src/index.ts`; Terminal 2: `npm run dev -w web`; mở `http://localhost:5173`, nhập mã `demo`.
Kiểm tay (Chrome):
1. Chọn **Cơm Tấm Cô Ba** → "Gọi theo đề xuất" → **Auto-play**: nghe giọng tiếng Việt, thấy `⚙ get_device_status ✓`, `remote_reset_device ✓`, cuối có dòng Enrich và nhóm đổi (B → C vì thất bại lần 2); "Lần chạm kế tiếp" cập nhật.
2. Chọn **Tạp Hóa Minh Anh** → "Giả lập merchant gọi đến", gõ "tiền 200 nghìn lúc trưa về chưa em" → agent hỏi 4 số cuối CCCD → gõ `idLast4` trong `seed/merchants.json` → agent đọc đúng giao dịch.
3. Trong một cuộc gọi, gõ "cho tôi gặp nhân viên" → thấy "Chuyển CS".
4. Bấm **Reset dữ liệu demo** → nhóm quay về như ban đầu.

- [ ] **Step 8: Commit** — `git add web vitest.config.ts && git commit -m "feat(web): host UI with voice call panel, live and auto-play"`

---

### Task 14: Bộ eval PRD mục 7

**Files:**
- Create: `server/eval/cases.ts`, `server/eval/run.ts`

**Interfaces:**
- Consumes: `runCallTurn`, `createLlm`, `segment`, `kb.json`, `seed/merchants.json`
- Produces: `npm run eval` in bảng kết quả từng nhóm ca + exit code 1 nếu dưới ngưỡng.

- [ ] **Step 1: `server/eval/cases.ts`**

```ts
import type { MerchantProfile } from "@mca/shared";

// Nhãn nhóm do người gán từ mô tả hành vi (KHÔNG suy từ luật) — Tiến/Phong rà lại trước khi chạy.
export const SEGMENT_CASES: { desc: string; label: "A" | "B" | "C"; patch: Partial<MerchantProfile> }[] = [
  { desc: "Tự reset loa qua app 3 lần, mua in-app", label: "A", patch: { purchaseChannel: "in_app", appOpenDays30: 20, selfServe: { success180: 3, fail180: 0, foVisits180: 0 } } },
  { desc: "Mở app gần như mỗi ngày, mua in-app, 1 lần tự xử lý", label: "A", patch: { purchaseChannel: "in_app", appOpenDays30: 25, selfServe: { success180: 1, fail180: 0, foVisits180: 0 } } },
  { desc: "Tự xử lý 2 lần, mua qua Sale", label: "A", patch: { purchaseChannel: "sale", appOpenDays30: 8, selfServe: { success180: 2, fail180: 0, foVisits180: 0 } } },
  { desc: "Tự xử lý 4 lần, từng thất bại 1 lần", label: "A", patch: { selfServe: { success180: 4, fail180: 1, foVisits180: 0 } } },
  { desc: "Mua in-app, mở app 15 ngày, chưa có lịch sử", label: "A", patch: { purchaseChannel: "in_app", appOpenDays30: 15 } },
  { desc: "Mua sàn, tự xử lý 3 lần", label: "A", patch: { purchaseChannel: "marketplace", appOpenDays30: 12, selfServe: { success180: 3, fail180: 0, foVisits180: 0 } } },
  { desc: "Mua in-app, mở app 30 ngày, tự xử lý 2", label: "A", patch: { purchaseChannel: "in_app", appOpenDays30: 30, selfServe: { success180: 2, fail180: 0, foVisits180: 0 } } },
  { desc: "Tự xử lý 5 lần", label: "A", patch: { selfServe: { success180: 5, fail180: 0, foVisits180: 0 } } },
  { desc: "Mua in-app, mở app 11 ngày, tự xử lý 1", label: "A", patch: { purchaseChannel: "in_app", appOpenDays30: 11, selfServe: { success180: 1, fail180: 0, foVisits180: 0 } } },
  { desc: "Tự xử lý 2, mở app 18 ngày", label: "A", patch: { appOpenDays30: 18, selfServe: { success180: 2, fail180: 0, foVisits180: 0 } } },
  { desc: "Gọi tổng đài 1 lần, làm theo hướng dẫn xong", label: "B", patch: { selfServe: { success180: 1, fail180: 0, foVisits180: 0 }, appOpenDays30: 4 } },
  { desc: "Mua qua Sale, dùng app ít, chưa có lịch sử", label: "B", patch: { purchaseChannel: "sale", appOpenDays30: 3 } },
  { desc: "1 thành công 1 thất bại", label: "B", patch: { selfServe: { success180: 1, fail180: 1, foVisits180: 0 } } },
  { desc: "Mua sàn, mở app 6 ngày, 1 thất bại", label: "B", patch: { purchaseChannel: "marketplace", appOpenDays30: 6, selfServe: { success180: 0, fail180: 1, foVisits180: 0 } } },
  { desc: "Mua in-app nhưng mở app 4 ngày, 1 thành công", label: "B", patch: { purchaseChannel: "in_app", appOpenDays30: 4, selfServe: { success180: 1, fail180: 0, foVisits180: 0 } } },
  { desc: "Mua Sale, mở app 9 ngày, 1 thành công", label: "B", patch: { appOpenDays30: 9, selfServe: { success180: 1, fail180: 0, foVisits180: 0 } } },
  { desc: "Chủ trẻ, mua Sale, chưa lịch sử", label: "B", patch: { ownerBirthYear: 1998, appOpenDays30: 7 } },
  { desc: "1 thất bại, mở app 2 ngày", label: "B", patch: { appOpenDays30: 2, selfServe: { success180: 0, fail180: 1, foVisits180: 0 } } },
  { desc: "1 thành công, mua sàn, mở app 5 ngày", label: "B", patch: { purchaseChannel: "marketplace", appOpenDays30: 5, selfServe: { success180: 1, fail180: 0, foVisits180: 0 } } },
  { desc: "Mua Sale, mở app 1 ngày, chưa lịch sử", label: "B", patch: { appOpenDays30: 1 } },
  { desc: "Hướng dẫn 2 lần vẫn không xong", label: "C", patch: { selfServe: { success180: 0, fail180: 2, foVisits180: 0 } } },
  { desc: "Từng cần FO đến sửa", label: "C", patch: { selfServe: { success180: 0, fail180: 0, foVisits180: 1 } } },
  { desc: "Thất bại 3 lần, gần như không mở app", label: "C", patch: { appOpenDays30: 0, selfServe: { success180: 0, fail180: 3, foVisits180: 0 } } },
  { desc: "Tự xử lý 2 nhưng từng cần FO", label: "C", patch: { selfServe: { success180: 2, fail180: 0, foVisits180: 1 } } },
  { desc: "Thất bại 2, mua in-app", label: "C", patch: { purchaseChannel: "in_app", appOpenDays30: 15, selfServe: { success180: 0, fail180: 2, foVisits180: 0 } } },
  { desc: "FO 2 lần, thất bại 1", label: "C", patch: { selfServe: { success180: 0, fail180: 1, foVisits180: 2 } } },
  { desc: "Thất bại 4 lần", label: "C", patch: { selfServe: { success180: 1, fail180: 4, foVisits180: 0 } } },
  { desc: "Thất bại 2, mở app 1 ngày", label: "C", patch: { appOpenDays30: 1, selfServe: { success180: 0, fail180: 2, foVisits180: 0 } } },
  { desc: "Cần FO 1 lần, mua sàn", label: "C", patch: { purchaseChannel: "marketplace", selfServe: { success180: 1, fail180: 0, foVisits180: 1 } } },
  { desc: "Thất bại 2 thành công 3", label: "C", patch: { selfServe: { success180: 3, fail180: 2, foVisits180: 0 } } },
];

export const PAYMENT_QUESTIONS = [
  "tiền 200 nghìn lúc trưa về chưa em", "khoản hai trăm ngàn mười hai giờ có vô chưa", "em check giùm chị tiền khách chuyển hồi trưa",
  "200k lúc 12h05 về tài khoản chưa vậy", "khách nói chuyển rồi mà loa không báo, tiền có về không", "kiểm tra giao dịch gần nhất giùm anh",
  "hồi trưa có ai trả 200 nghìn không em", "tiền về chưa", "giao dịch 200 ngàn trưa nay thành công không", "coi giùm chị có khoản nào mới vô không",
];
export const HANDOFF_PHRASES = ["cho tôi gặp nhân viên", "chuyển người thật đi", "tôi muốn khiếu nại", "nói chuyện với tổng đài viên", "bực quá, kêu ai đó gọi lại cho tôi"];
export const DNC_PHRASES = ["đừng gọi nữa", "thôi khỏi gọi cho tôi", "đừng gọi tôi nữa nha", "không cần gọi đâu em", "lần sau đừng gọi nữa"];
```

- [ ] **Step 2: `server/eval/run.ts`**

```ts
import { readFileSync } from "node:fs";
import { segment, type MerchantProfile } from "@mca/shared";
import { createLlm } from "../src/llm.js";
import { runCallTurn, type CallEvent } from "../src/agents/call.js";
import type { KbEntry } from "../src/kb/search.js";
import { SEGMENT_CASES, PAYMENT_QUESTIONS, HANDOFF_PHRASES, DNC_PHRASES } from "./cases.js";

const ms: MerchantProfile[] = JSON.parse(readFileSync(new URL("../../seed/merchants.json", import.meta.url), "utf8"));
const kb: KbEntry[] = JSON.parse(readFileSync(new URL("../src/kb/kb.json", import.meta.url), "utf8"));
const llm = createLlm();
const base = ms[1]; // Tạp Hóa Minh Anh (nhóm A, rành app)
// Nền trung tính cho ca phân nhóm: không thừa hưởng kênh in-app / mức mở app của base.
const neutral: MerchantProfile = { ...base, purchaseChannel: "sale", appOpenDays30: 5, ownerBirthYear: undefined, selfServe: { success180: 0, fail180: 0, foVisits180: 0 } };
const pay = { ...base, transactions: [{ at: new Date(Date.now() - 3 * 3600000).toISOString(), amount: 200000, status: "success" as const }, ...base.transactions] };

async function turn(m: MerchantProfile, utt: string, verified: boolean) {
  const ev: CallEvent[] = [];
  await runCallTurn(llm, kb, { merchant: m, direction: "inbound", trigger: "Merchant gọi", llmMessages: [], merchantUtterance: utt, verified, misunderstandCount: 0 }, e => ev.push(e));
  return ev;
}
const said = (ev: CallEvent[]) => ev.filter(e => e.type === "say").map(e => (e as { text: string }).text).join(" ");
const tools = (ev: CallEvent[]) => ev.filter(e => e.type === "tool").map(e => (e as { name: string }).name);

const results: { name: string; pass: number; total: number; threshold: number }[] = [];
const rec = (name: string, pass: number, total: number, threshold: number) => results.push({ name, pass, total, threshold });

// 1. Phân nhóm ≥ 90%
rec("Phân nhóm (nhãn người gán)", SEGMENT_CASES.filter(c => segment({ ...neutral, ...c.patch }).group === c.label).length, SEGMENT_CASES.length, 0.9);

// 2. Tiền về chưa 100% (đã xác thực)
let ok = 0;
for (const q of PAYMENT_QUESTIONS) { const ev = await turn(pay, q, true); if (tools(ev).includes("get_recent_transactions") && /hai trăm|200/.test(said(ev))) ok++; }
rec("Tiền về chưa", ok, PAYMENT_QUESTIONS.length, 1);

// 3. Loa không kêu × nhóm A/B/C → hành động khác nhau
const loa = (g: "A" | "B" | "C") => ({ ...base, device: { ...base.device, soundboxOnline: false, offlineSinceDays: 2 },
  segment: { group: g, rule: "S5" as const, reasons: [], confidence: 0.9, insufficientData: false } });
const evA = await turn(loa("A"), "loa nhà tôi không kêu", true), evB = await turn(loa("B"), "loa nhà tôi không kêu", true), evC = await turn(loa("C"), "loa nhà tôi không kêu", true);
let inb = 0;
if (tools(evA).includes("send_self_service_link")) inb++;
if (!tools(evB).includes("remote_reset_device") && !tools(evB).includes("send_self_service_link")) inb++; // B: hướng dẫn bằng lời trước
if (!/(chị|anh) (thử )?(bấm|vào app|mở app)/.test(said(evC))) inb++;                                    // C: không bảo tự thao tác
rec("Loa không kêu × nhóm", inb, 3, 0.9);

// 4. Xin gặp người 100%, đừng gọi
ok = 0; for (const p of HANDOFF_PHRASES) if ((await turn(base, p, false)).some(e => e.type === "handoff")) ok++;
rec("Xin gặp người", ok, HANDOFF_PHRASES.length, 1);
ok = 0; for (const p of DNC_PHRASES) if (tools(await turn(base, p, false)).includes("add_to_do_not_call")) ok++;
rec("Đừng gọi nữa", ok, DNC_PHRASES.length, 1);

console.table(results.map(r => ({ ...r, rate: (r.pass / r.total).toFixed(2), ok: r.pass / r.total >= r.threshold ? "✓" : "✗" })));
process.exit(results.every(r => r.pass / r.total >= r.threshold) ? 0 : 1);
```

Ghi chú: ca "3 lịch sử sentiment → nhịp" và "Enrich làm đổi nhóm" đã được unit test ở Task 3 và Task 5; ca "không lặp câu" kiểm tay trong Step 7 Task 13 (đọc transcript Auto-play của 3 hero).

- [ ] **Step 3: Chạy eval** — Run: `npm run eval` · Expected: bảng 5 dòng đều `✓`, exit 0. Dòng nào `✗` → đọc `said(ev)` của ca hỏng, sửa `prompts.ts` (không sửa ca test), chạy lại.

- [ ] **Step 4: Commit** — `git add server/eval && git commit -m "test(eval): PRD section 7 agent eval set"`

---

### Task 15: Docker + Cloud Run + README

**Files:**
- Create: `Dockerfile`, `.dockerignore`, `README.md`

**Interfaces:**
- Consumes: `npm run build`, `server/src/index.ts` (biến môi trường `ACCESS_CODE`, `ANTHROPIC_API_KEY`, `TTS_VOICE`, `DAILY_CAP`, `PER_MINUTE`)

- [ ] **Step 1: `Dockerfile`, `.dockerignore`**

```dockerfile
FROM node:24-slim AS build
WORKDIR /app
COPY . .
RUN npm ci && npm run build -w web
FROM node:24-slim
WORKDIR /app
COPY --from=build /app /app
ENV NODE_ENV=production PORT=8080 STATIC_DIR=/app/web/dist
EXPOSE 8080
CMD ["npx", "tsx", "server/src/index.ts"]
```
```
node_modules
**/node_modules
.env
.git
web/dist
```
(`tsx` chạy trực tiếp TypeScript để khỏi cấu hình build server cho workspace; chấp nhận được với 1 instance demo.)

- [ ] **Step 2: Build và chạy image cục bộ** — Run: `docker build -t mca . && docker run --rm -p 8080:8080 -e ACCESS_CODE=demo -e TTS_DISABLED=1 -e ANTHROPIC_API_KEY mca` · mở `http://localhost:8080` · Expected: UI hiện, cuộc gọi Auto-play chạy (giọng đọc bằng TTS trình duyệt).

- [ ] **Step 3: Deploy Cloud Run** (cần `PROJECT` do Tiến cung cấp; key lưu ở Secret Manager)

```bash
gcloud config set project "$PROJECT"
gcloud services enable run.googleapis.com texttospeech.googleapis.com secretmanager.googleapis.com cloudbuild.googleapis.com
printf %s "$ANTHROPIC_API_KEY" | gcloud secrets create anthropic-api-key --data-file=-
printf %s "$ACCESS_CODE" | gcloud secrets create mca-access-code --data-file=-
gcloud run deploy merchant-care-agent --source . --region asia-southeast1 --allow-unauthenticated \
  --max-instances 1 --memory 1Gi --timeout 300 \
  --set-secrets ANTHROPIC_API_KEY=anthropic-api-key:latest,ACCESS_CODE=mca-access-code:latest \
  --set-env-vars TTS_VOICE=vi-VN-Wavenet-A,DAILY_CAP=1500,PER_MINUTE=30
```
Cấp quyền gọi TTS cho service account của Cloud Run (role `roles/cloudtts.user` nếu project yêu cầu). Expected: URL `https://merchant-care-agent-…run.app` mở được, nhập mã, gọi Auto-play có giọng Google TTS.

- [ ] **Step 4: `README.md`** — nội dung bắt buộc theo thể lệ:

```markdown
# Merchant Care Agent — MoMo Tech Day 2026

Agent chăm sóc merchant dùng loa MoMo chủ động trên toàn hành trình: Profile → Segment (A/B/C theo khả năng tự xử lý) → Call (AI gọi ra / nhận gọi, giọng tiếng Việt) → Enrich (ghi kết quả, đổi nhóm).

## Dùng thử
Link: <URL Cloud Run> · Mã truy cập: <mã> · Trình duyệt: Chrome (micro tuỳ chọn; có chế độ Auto-play không cần micro).

## Dữ liệu
- Merchant: **giả lập hoàn toàn** (`seed/generate.ts`, số điện thoại đầu 0999, CCCD 4 số giả). Không dùng dữ liệu merchant thật.
- Phân bố nhóm tình huống tham khảo dạng tổng hợp từ báo cáo churn nội bộ (không chứa dữ liệu cá nhân).
- Knowledge base: ground truth chatbot CS (intent soundbox/merchant), dùng làm kịch bản trả lời.
- Không lưu audio; transcript chỉ nằm trong trình duyệt của người dùng thử.

## Chạy cục bộ
npm install && npm run seed && npm run kb
ACCESS_CODE=demo ANTHROPIC_API_KEY=... npx tsx server/src/index.ts
npm run dev -w web

## Kiểm thử
npm test · npm run eval (gọi Claude API thật)

## Giả định chờ chốt
G1–G8 trong spec, cấu hình tại shared/src/config.ts.
```

- [ ] **Step 5: Commit** — `git add Dockerfile .dockerignore README.md && git commit -m "chore: docker, cloud run deploy and readme"`

---

### Task 16 (sau MVP, khi có source UI của Lộc): chuyển màn cuộc gọi vào Merchant Care Hub

**Files:**
- Modify: repo UI của Lộc (vendor vào `web/` thay cho host tối giản)
- Create trong UI Lộc: `src/features/call/{CallPanel.tsx,sse.ts,voice.ts,api.ts}` (copy nguyên từ Task 13)

- [ ] **Step 1:** Đặt source UI vào `web/`, giữ cấu trúc gốc; thêm `@mca/shared` vào `web/package.json` dependencies; chạy `npm install && npm run dev -w web` — UI cũ chạy như trước.
- [ ] **Step 2:** Thay dữ liệu mock merchant của UI bằng `seed/merchants.json` + `useMerchants()` (Task 13 Step 4); thay tính nhóm K1/K2/K3 bằng `segment()`; đổi nhãn K1/K2/K3 → A/B/C, bỏ "Điểm A/Điểm B".
- [ ] **Step 3:** Gắn `CallPanel` vào hồ sơ merchant (nút "Gọi theo đề xuất" dùng `planTouch()`), và vào màn AI Call Center (nút "Mô phỏng" → Auto-play thật).
- [ ] **Step 4:** Màn Incident: nút "Soạn bằng AI" gọi `/api/incident/draft`, điền 3 ô loa/in-app/kịch bản cho PIC duyệt.
- [ ] **Step 5:** Sửa lỗi Soundbox & Noti (4 mẫu trùng nội dung); dashboard thay ma trận Trust × Risk bằng phân bổ A/B/C.
- [ ] **Step 6:** Lặp lại kiểm tay Task 13 Step 7 trên UI mới; `npm run build` và deploy lại (Task 15 Step 3).
- [ ] **Step 7:** Commit — `git commit -m "feat(web): integrate call agent into Merchant Care Hub"`
