import { describe, it, expect } from "vitest";
import { searchKb, kbAsPromptText, type KbEntry } from "./search.js";
import { mockKb } from "./mock.js";

// Fixture in the real kb.json shape: one entry per scenario (ID · Kịch bản / Hỏi mẫu / Trả lời).
const kb: KbEntry[] = [
  { intent: "loa-soundbox-ho-tro-ky-thuat-loa", sheet: "loa-soundbox-ho-tro-ky-thuat-lo", text: "LS-1 · Loa im lặng khi có tiền vào\nHỏi mẫu: loa không kêu\nTrả lời: kiểm tra nguồn, wifi, SIM | reset loa" },
  { intent: "kiem-tra-giao-dich", sheet: "kiem-tra-giao-dich", text: "KT-1 · Kiểm tra giao dịch\nHỏi mẫu: xem giao dịch\nTrả lời: xem lịch sử GD trên app", tier: "inline" },
  { intent: "thue", sheet: "thue", text: "TH-1 · Khai thuế hộ kinh doanh\nHỏi mẫu: khai thuế\nTrả lời: tạo yêu cầu hỗ trợ", tier: "search" },
];
describe("kb", () => {
  it("tìm theo từ khoá có dấu hoặc không dấu, trả về entry kịch bản", () => {
    const r = searchKb(kb, "loa khong keu")[0];
    expect(r.intent).toBe("loa-soundbox-ho-tro-ky-thuat-loa");
    expect(r.text).toContain("LS-1 ·");
    expect(searchKb(kb, "giao dịch")[0].intent).toBe("kiem-tra-giao-dich");
  });
  it("không khớp → mảng rỗng", () => { expect(searchKb(kb, "bảo hiểm xe")).toEqual([]); });
  it("prompt text chứa mọi intent inline", () => { const t = kbAsPromptText(kb); expect(t).toContain("kiem-tra-giao-dich"); expect(t).toContain("reset loa"); });
  it("tier search không vào prompt nhưng vẫn tìm được", () => {
    expect(kbAsPromptText(kb)).not.toContain("thue");
    expect(searchKb(kb, "khai thuế")[0].intent).toBe("thue");
  });
});

describe("mock kb công khai", () => {
  const added = mockKb.filter(e => e.tier === "search");
  it("8 entry search-only, không số, email hay Moni", () => {
    expect(added).toHaveLength(8);
    for (const e of added) { expect(e.sheet).toBe("Demo"); expect(e.text).not.toMatch(/\d{3,}|@|Moni/); }
  });
  it("search_kb trả đúng kịch bản", () => {
    expect(searchKb(mockKb, "đổi chủ cửa hàng")[0].intent).toBe("demo-doi-thong-tin");
    expect(searchKb(mockKb, "rút tiền về ngân hàng")[0].intent).toBe("demo-tien-ve-dau");
    expect(searchKb(mockKb, "có ai hỏi mã OTP")[0].intent).toBe("demo-an-toan-otp");
    expect(searchKb(mockKb, "loa có tốn phí hàng tháng không")[0].intent).toBe("demo-phi-gia-loa");
  });
});
