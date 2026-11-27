import { describe, it, expect } from "vitest";
import { KB_TIERS, sanitizeKb } from "./tiers.js";

describe("kb tiers", () => {
  it("mỗi slug có đúng một tier hợp lệ", () => {
    for (const t of Object.values(KB_TIERS)) expect(["inline", "search", "exclude"]).toContain(t);
    expect(Object.values(KB_TIERS).filter(t => t === "inline")).toHaveLength(6);
    expect(Object.values(KB_TIERS).filter(t => t === "search")).toHaveLength(6);
    expect(KB_TIERS["vay"]).toBe("exclude");
  });
  it("bỏ Moni và ghi chú Câu chữ", () => {
    const s = sanitizeKb("Chào bạn, mình là trợ lý Moni (Câu chữ/tone theo system prompt). Moni giúp gì?");
    expect(s).not.toContain("Moni");
    expect(s).not.toContain("Câu chữ");
    expect(s).toBe("Chào bạn, mình là trợ lý MoMo. MoMo giúp gì?");
  });
  it("không đụng từ có chứa Moni và giữ xuống dòng", () => {
    expect(sanitizeKb("Monitor\nMoMo")).toBe("Monitor\nMoMo");
  });
});
