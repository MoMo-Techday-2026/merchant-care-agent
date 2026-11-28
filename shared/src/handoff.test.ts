import { describe, it, expect } from "vitest";
import { slaFor } from "./handoff.js";

describe("handoff SLA", () => {
  it("bảng PIC", () => { expect(slaFor("CS_PAYMENT")).toEqual({ minutes: 30, team: "CS thanh toán", escalateTo: "Trưởng nhóm CS" }); expect(slaFor("FO").minutes).toBe(2880); });
});
