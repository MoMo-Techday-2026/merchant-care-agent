import { describe, it, expect } from "vitest";
import { demoNow, vnTime } from "./demo.js";
describe("fixed clock", () => {
  it("demoNow = 12:00 giờ VN hôm nay", () => { expect(demoNow().toISOString()).toMatch(/T05:00:00\.000Z$/); });
  it("vnTime đổi UTC → giờ VN, qua nửa đêm đổi ngày", () => {
    expect(vnTime("2026-11-27T04:50:00Z")).toBe("11:50 27/11");
    expect(vnTime("2026-11-27T18:30:00Z")).toBe("01:30 28/11");
  });
});
