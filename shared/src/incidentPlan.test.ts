import { describe, expect, it } from "vitest";
import { CONFIG, INCIDENT_CALL_CAP } from "./config.js";
import { incidentPlan } from "./incidentPlan.js";
import { makeMerchant, makeSegment } from "./testing.js";
import type { MerchantProfile } from "./types.js";

const NOW = new Date("2026-11-27T05:00:00Z");
const NONE = new Set<string>();
const m = (id: string, group: "A" | "B" | "C", o: Partial<MerchantProfile> = {}, lean?: "A" | "C") =>
  makeMerchant({ id, segment: makeSegment(group, lean ? { lean } : {}), ...o });
const flags = (f: Partial<MerchantProfile["flags"]>) => ({ flags: { doNotCall: false, holdout: false, suspectedFraud: false, ...f } });
const txns = (n: number) => ({ transactions: Array.from({ length: n }, (_, i) => ({ at: new Date(NOW.getTime() - (i + 1) * 3600_000).toISOString(), amount: 1000, status: "success" as const })) });

describe("incidentPlan: kế hoạch kênh sự cố theo luật", () => {
  it("thông báo trong ứng dụng tới mọi merchant trừ nghi gian lận; nghi gian lận là không liên hệ", () => {
    const p = incidentPlan([m("a", "A"), m("b", "B"), m("f", "C", flags({ suspectedFraud: true })), m("d", "B", flags({ doNotCall: true }))], "P1", NOW, CONFIG, NONE);
    expect(p.inApp).toEqual(["a", "b", "d"]);
    expect([p.total, p.noContact]).toEqual([4, 1]);
    expect(p.byGroup).toEqual({ A: 1, B: 2, C: 1 });
  });
  it("loa: chỉ loa đã giao và đang kết nối; loa mất kết nối đếm riêng; chưa có loa thì không tính", () => {
    const off = { device: { soundboxOnline: false, offlineSinceDays: 2, simExpiresInDays: 90, batteryPct: 80 } };
    const p = incidentPlan([m("on", "A"), m("off", "A", off), m("none", "A", { lifecycle: { purchasedAt: "2026-11-01T00:00:00Z" } })], "P3", NOW, CONFIG, NONE);
    expect([p.speaker, p.speakerOffline]).toEqual([["on"], 1]);
  });
  it("chỉ P1, P2 có cuộc gọi; P3, P4 trả reason severity", () => {
    const ps = [m("c", "C"), m("b", "B")];
    expect(incidentPlan(ps, "P1", NOW, CONFIG, NONE).call).toEqual({ proposed: ["c", "b"], eligible: 2, held: 0, cap: 5, reason: null });
    expect(incidentPlan(ps, "P2", NOW, CONFIG, NONE).call.cap).toBe(3);
    for (const sev of ["P3", "P4"] as const) expect(incidentPlan(ps, sev, NOW, CONFIG, NONE).call).toEqual({ proposed: [], eligible: 2, held: 0, cap: 0, reason: "severity" });
    expect(INCIDENT_CALL_CAP).toEqual({ P1: 5, P2: 3, P3: 0, P4: 0 });
  });
  it("chỉ nhóm B, C không thuộc danh sách không gọi, nhóm đối chứng hay nghi gian lận; không ai đủ điều kiện thì none_eligible", () => {
    const ps = [m("a", "A"), m("dnc", "B", flags({ doNotCall: true })), m("hold", "C", flags({ holdout: true })), m("fraud", "C", flags({ suspectedFraud: true })), m("ok", "B")];
    expect(incidentPlan(ps, "P1", NOW, CONFIG, NONE).call).toMatchObject({ proposed: ["ok"], eligible: 1 });
    expect(incidentPlan([m("a", "A")], "P1", NOW, CONFIG, NONE).call).toEqual({ proposed: [], eligible: 0, held: 0, cap: 5, reason: "none_eligible" });
  });
  it("hero và merchant đang có lịch gọi nằm trong held, không bao giờ được đề xuất", () => {
    const p = incidentPlan([m("hero", "C"), m("queued", "C"), m("x", "B")], "P1", NOW, CONFIG, new Set(["hero", "queued"]));
    expect(p.call).toEqual({ proposed: ["x"], eligible: 3, held: 2, cap: 5, reason: null });
    expect(incidentPlan([m("hero", "C")], "P1", NOW, CONFIG, new Set(["hero"])).call.reason).toBe("none_eligible");
  });
  it("thứ tự: C → B nghiêng C → B nghiêng A → giao dịch 7 ngày nhiều hơn → mã; cắt ở trần 5 (P1) và 3 (P2)", () => {
    const ps = [m("b-a", "B", {}, "A"), m("b-c2", "B", txns(2), "C"), m("c-1", "C", txns(1)), m("b-c9", "B", txns(9), "C"), m("c-0b", "C"), m("c-0a", "C"), m("b-a2", "B", txns(3), "A")];
    expect(incidentPlan(ps, "P1", NOW, CONFIG, NONE).call.proposed).toEqual(["c-1", "c-0a", "c-0b", "b-c9", "b-c2"]);
    expect(incidentPlan(ps, "P2", NOW, CONFIG, NONE).call).toMatchObject({ proposed: ["c-1", "c-0a", "c-0b"], eligible: 7, cap: 3 });
  });
  it("handoffP1 chỉ đúng với P1; nhãn hệ thống đi kèm", () => {
    expect(incidentPlan([], "P1", NOW, CONFIG, NONE, "Thanh toán QR")).toMatchObject({ handoffP1: true, systemLabel: "Thanh toán QR", total: 0 });
    for (const sev of ["P2", "P3", "P4"] as const) expect(incidentPlan([], sev, NOW, CONFIG, NONE).handoffP1).toBe(false);
  });
});
