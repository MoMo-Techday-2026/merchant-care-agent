import { readFileSync, readdirSync } from "node:fs";
import { expect, it } from "vitest";

// The product has exactly four agents: Điều phối (orchestrator), Callbot (call), Cập nhật hồ sơ (enrich), Đánh giá (judge).
// The simulated merchant lives in sim/ (automated calls + eval, not a product agent); helpers live in lib/.
const AGENTS = ["call", "enrich", "judge", "orchestrator"];
const dir = new URL("./agents/", import.meta.url);
const files = readdirSync(dir).sort();

it("agents/ có đúng 4 agent: Điều phối, Callbot, Cập nhật hồ sơ, Đánh giá", () => {
  expect(files.filter(f => !f.endsWith(".test.ts"))).toEqual(AGENTS.map(a => `${a}.ts`));
  // every test file belongs to one of the four (call.test, callSafety.test, enrich.test, enrichTruth.test, judge.test, orchestrator.test)
  for (const f of files.filter(f => f.endsWith(".test.ts"))) expect(AGENTS.some(a => f.startsWith(a)), f).toBe(true);
});

it("không agent nào import phía merchant mô phỏng; route giải thích nhóm đã bỏ", () => {
  for (const f of files) expect(readFileSync(new URL(f, dir), "utf8"), f).not.toMatch(/from\s+["']\.\.\/sim\//);
  expect(readFileSync(new URL("./routes.ts", import.meta.url), "utf8")).not.toMatch(/segment\/explain/);
});

it("đường luật không có công cụ model: planTouch và các tín hiệu hành trình không phải là công cụ của agent nào", async () => {
  const { JOURNEY_SIGNALS } = await import("@mca/shared");
  const tools = readFileSync(new URL("./tools.ts", import.meta.url), "utf8") + files.map(f => readFileSync(new URL(f, dir), "utf8")).join("\n");
  const names = [...tools.matchAll(/\bname:\s*"([a-z_]+)"/g)].map(m => m[1]!);
  expect(names.length).toBeGreaterThan(5);
  for (const n of names) expect([...JOURNEY_SIGNALS, "planTouch", "plan_touch"], n).not.toContain(n);
  expect(tools).not.toMatch(/import[^;]*\bplanTouch\b/);
});

