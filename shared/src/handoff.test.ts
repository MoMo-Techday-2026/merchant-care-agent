import { describe, it, expect } from "vitest";
import { slaFor, slaText } from "./handoff.js";

describe("handoff SLA", () => {
  it("bảng PIC", () => { expect(slaFor("CS_PAYMENT")).toEqual({ minutes: 30, team: "CS thanh toán", escalateTo: "Trưởng nhóm CS" }); expect(slaFor("FO").minutes).toBe(2880); });
  it("slaText", () => { expect(slaText(30)).toBe("trong 30 phút"); expect(slaText(120)).toBe("trong 2 giờ"); expect(slaText(1440)).toBe("trong 24 giờ"); });
});
