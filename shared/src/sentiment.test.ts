import { describe, it, expect } from "vitest";
import { sentimentFrom } from "./sentiment.js";

const NOW = new Date("2026-11-27T05:00:00Z");
const t = (d: number, sentiment: "positive" | "neutral" | "negative" | null) => ({ at: new Date(NOW.getTime() - d * 86400000).toISOString(), sentiment });
describe("sentimentFrom (3 lần gần nhất / 180 ngày)", () => {
  it("[neg, pos, pos] → negative", () => expect(sentimentFrom([t(1, "negative"), t(2, "positive"), t(3, "positive")], NOW).value).toBe("negative"));
  it("[pos, pos] → positive", () => expect(sentimentFrom([t(1, "positive"), t(2, "positive")], NOW).value).toBe("positive"));
  it("[pos] → neutral", () => expect(sentimentFrom([t(1, "positive")], NOW).value).toBe("neutral"));
  it("neg 200 ngày trước bị bỏ qua", () => expect(sentimentFrom([t(200, "negative"), t(1, "positive"), t(2, "positive")], NOW)).toEqual({ value: "positive", lastNegativeAt: undefined }));
  it("neg cũ hơn 3 lần gần nhất: không kéo xuống nhưng vẫn ghi lastNegativeAt", () => {
    const r = sentimentFrom([t(1, "positive"), t(2, "positive"), t(3, "positive"), t(4, "negative")], NOW);
    expect(r.value).toBe("positive"); expect(r.lastNegativeAt).toBe(t(4, "negative").at);
  });
  it("bỏ lần không có sentiment", () => expect(sentimentFrom([t(1, null), t(2, "positive")], NOW).value).toBe("neutral"));
});
