import { describe, it, expect } from "vitest";
import { searchKb, kbAsPromptText, type KbEntry } from "./search.js";

// Fixture in the real kb.json shape: one entry per scenario (ID · Kịch bản / Hỏi mẫu / Trả lời).
const kb: KbEntry[] = [
  { intent: "loa-soundbox-ho-tro-ky-thuat-loa", sheet: "loa-soundbox-ho-tro-ky-thuat-lo", text: "LS-1 · Bấm nút nguồn mà loa không phản hồi\nHỏi mẫu: loa không kêu\nTrả lời: kiểm tra nguồn, wifi, SIM | reset loa" },
  { intent: "kiem-tra-giao-dich", sheet: "kiem-tra-giao-dich", text: "KT-1 · Kiểm tra giao dịch\nHỏi mẫu: xem giao dịch\nTrả lời: xem lịch sử GD trên app" },
];
describe("kb", () => {
  it("tìm theo từ khoá có dấu hoặc không dấu, trả về entry kịch bản", () => {
    const r = searchKb(kb, "loa khong keu")[0];
    expect(r.intent).toBe("loa-soundbox-ho-tro-ky-thuat-loa");
    expect(r.text).toContain("LS-1 ·");
    expect(searchKb(kb, "giao dịch")[0].intent).toBe("kiem-tra-giao-dich");
  });
  it("không khớp → mảng rỗng", () => { expect(searchKb(kb, "bảo hiểm xe")).toEqual([]); });
  it("prompt text chứa mọi intent", () => { const t = kbAsPromptText(kb); expect(t).toContain("kiem-tra-giao-dich"); expect(t).toContain("reset loa"); });
});
