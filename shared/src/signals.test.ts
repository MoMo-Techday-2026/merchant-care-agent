import { describe, expect, it } from "vitest";
import { AGENT_SIGNALS, JOURNEY_SIGNALS, pathOf, SIGNAL_TYPES, type SignalType } from "./signals.js";
import { TOUCH_TRIGGERS } from "./types.js";

describe("Điều phối = một cổng nhận tín hiệu: đường luật (0 token) và đường agent", () => {
  it("mọi giá trị Signal đều được pathOf định tuyến: 12 tín hiệu hành trình đi đường luật, 5 tín hiệu agent đi đường agent", () => {
    expect([...JOURNEY_SIGNALS].sort()).toEqual(["battery_low", "first_txn_check", "first_txn_followup", "incident", "map_reminder", "nurturing", "recovery", "sim_expiring",
      "soundbox_offline_while_selling", "txn_drop", "welcome", "win_back"]);
    expect(JOURNEY_SIGNALS).toBe(TOUCH_TRIGGERS); // every trigger pickTrigger can return is a journey signal
    expect([...AGENT_SIGNALS]).toEqual(["merchant_registered", "incident_created", "call_regrouped", "threshold_proposal", "urgency_changed"]);
    expect(new Set(SIGNAL_TYPES).size).toBe(17);
    const paths = Object.fromEntries(SIGNAL_TYPES.map(t => [t, pathOf(t)]));
    for (const t of JOURNEY_SIGNALS) expect(paths[t], t).toBe("rule");
    for (const t of AGENT_SIGNALS) expect(paths[t], t).toBe("agent");
    expect(pathOf({ type: "sim_expiring", merchantId: "M-1" })).toBe("rule");
    expect(pathOf({ type: "merchant_registered", merchantId: "M-1" })).toBe("agent");
    expect(() => pathOf("planTouch" as SignalType)).toThrow("unknown_signal");
  });
});
