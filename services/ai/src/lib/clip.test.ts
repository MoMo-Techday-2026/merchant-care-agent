import { describe, it, expect } from "vitest";
import { clip, clipWords } from "./clip.js";

describe("clip (cắt chuỗi, dùng chung cho các agent)", () => {
  it("clip cắt ở cuối câu, rồi ở khoảng trắng, không cụt từ", () => {
    expect(clip("Câu một. Câu hai dài hơn nhiều nữa.", 20)).toBe("Câu một.");
    expect(clip("Chậm báo tiền giao dịch QR hôm nay", 20)).toBe("Chậm báo tiền giao");
    expect(clip("Ngắn", 20)).toBe("Ngắn");
    const r = clip("abcdefghi. xyz uvw", 9);
    expect(r.length).toBeLessThanOrEqual(9);
    expect(r).toBe("abcdefghi");
  });
  it("clipWords giới hạn 40 từ", () => {
    const w = Array.from({ length: 60 }, (_, i) => `từ${i}`).join(" ");
    expect(clipWords(w, 40, 1000).split(" ")).toHaveLength(40);
  });
});
