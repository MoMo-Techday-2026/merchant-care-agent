import { describe, it, expect } from "vitest";
import { stageOf } from "./stage.js";
import { makeMerchant } from "./testing.js";

const NOW = new Date("2026-11-27T05:00:00Z");
const ago = (d: number) => new Date(NOW.getTime() - d * 86400000).toISOString();
const sale = (d: number) => ({ at: ago(d), amount: 1, status: "success" as const });
const lc = (o: object) => ({ purchasedAt: ago(100), deliveredAt: ago(99), mappedAt: ago(98), firstTxnAt: ago(60), ...o });
describe("stageOf", () => {
  it("REGISTERED (no speaker delivered)", () => expect(stageOf(makeMerchant({ lifecycle: { purchasedAt: ago(1) } }), NOW)).toBe("REGISTERED"));
  it("UNMAPPED", () => expect(stageOf(makeMerchant({ lifecycle: { purchasedAt: ago(5), deliveredAt: ago(4) } }), NOW)).toBe("UNMAPPED"));
  it("MAPPED_NO_TXN", () => expect(stageOf(makeMerchant({ lifecycle: { purchasedAt: ago(5), deliveredAt: ago(4), mappedAt: ago(3) } }), NOW)).toBe("MAPPED_NO_TXN"));
  it("ACTIVATED", () => expect(stageOf(makeMerchant({ lifecycle: lc({ firstTxnAt: ago(3) }), transactions: [sale(1)] }), NOW)).toBe("ACTIVATED"));
  it("CHURNED", () => expect(stageOf(makeMerchant({ lifecycle: lc({ churnedAt: ago(2) }) }), NOW)).toBe("CHURNED"));
  it("DORMANT", () => expect(stageOf(makeMerchant({ lifecycle: lc({}) }), NOW)).toBe("DORMANT"));
  it("AT_RISK", () => expect(stageOf(makeMerchant({ lifecycle: lc({}), transactions: [10, 11, 12, 13, 14, 15, 16, 17].map(sale) }), NOW)).toBe("AT_RISK"));
  it("ACTIVE", () => expect(stageOf(makeMerchant({ lifecycle: lc({}), transactions: [0, 1, 2, 3, 4, 5, 6, 8, 9].map(sale) }), NOW)).toBe("ACTIVE"));
});
