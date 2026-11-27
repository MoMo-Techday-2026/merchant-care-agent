import { describe, it, expect, vi } from "vitest";
import { demoClock, demoNow, vnTime } from "./demo.js";
describe("demo clock", () => {
  it("demoNow = 12:00 giờ VN hôm nay", () => { expect(demoNow().toISOString()).toMatch(/T05:00:00\.000Z$/); });
  it("I1: demoClock bắt đầu 12:00 VN dù khởi động lúc 23:00 VN, rồi chạy theo thời gian thực", () => {
    vi.useFakeTimers({ now: new Date("2026-11-27T16:00:00Z") }); // 23:00 VN: ngoài giờ gọi 8–21
    try {
      const clock = demoClock();
      expect(clock().toISOString()).toBe("2026-11-27T05:00:00.000Z");
      vi.advanceTimersByTime(90 * 60_000);
      expect(clock().toISOString()).toBe("2026-11-27T06:30:00.000Z");
    } finally { vi.useRealTimers(); }
  });
  it("vnTime đổi UTC → giờ VN, qua nửa đêm đổi ngày", () => {
    expect(vnTime("2026-11-27T04:50:00Z")).toBe("11:50 27/11");
    expect(vnTime("2026-11-27T18:30:00Z")).toBe("01:30 28/11");
  });
});
