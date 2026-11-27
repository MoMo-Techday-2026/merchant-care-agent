import { describe, it, expect } from "vitest";
import { generateMerchants } from "./generate.js";
import { segment } from "../shared/src/segment.js";
import { scoreAbc } from "../shared/src/abc.js";

const NOW = new Date("2026-11-27T05:00:00Z");
describe("generateMerchants", () => {
  const ms = generateMerchants(NOW);
  it("tất định", () => { expect(JSON.stringify(generateMerchants(NOW))).toBe(JSON.stringify(ms)); });
  it("có 40 merchant, đủ 3 nhóm", () => {
    expect(ms).toHaveLength(40);
    const groups = new Set(ms.map(m => segment(m, NOW).group));
    expect(groups).toEqual(new Set(["A", "B", "C"]));
  });
  it("ai cũng có master data; nhãn v13 = nhóm S1–S5 hiện tại", () => {
    expect(ms.every(m => m.master)).toBe(true);
    expect(ms.map(m => [m.id, scoreAbc(m.master).label])).toEqual(ms.map(m => [m.id, segment(m, NOW).group]));
    expect(ms[2].master!.stores[0].data).toMatchObject({ simRenewal: "Được gia hạn hộ", ticketResult: "Cần FO" });
  });
  it("có 3 merchant hero cố định", () => {
    expect(ms.find(m => m.id === "M-H00001")!.storeName).toBe("Cơm Tấm Cô Ba");
    expect(ms.find(m => m.id === "M-H00002")!.storeName).toBe("Tạp Hóa Minh Anh");
    expect(ms.find(m => m.id === "M-H00003")!.storeName).toBe("Trà Sữa Mây");
  });
  it("hero 1 có loa offline nhưng vẫn bán", () => {
    const m = ms[0]; expect(m.device.soundboxOnline).toBe(false);
    expect(m.transactions.some(t => t.status === "success")).toBe(true);
  });
  it("không có số điện thoại thật (đầu 0999)", () => { expect(ms.every(m => m.phone.startsWith("0999"))).toBe(true); });
  it("hero 2: giao dịch thành công mới nhất là khoản 200.000", () => {
    const newest = [...ms[1].transactions].filter(t => t.status === "success").sort((a, b) => b.at.localeCompare(a.at))[0];
    expect(newest.amount).toBe(200000);
  });
});
