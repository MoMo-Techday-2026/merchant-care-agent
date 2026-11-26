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
