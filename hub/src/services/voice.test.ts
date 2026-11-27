import { describe, it, expect, vi } from "vitest";
import { withDeadline } from "./voice.js";

describe("withDeadline", () => {
  it("resolves after the deadline when playback never ends", async () => {
    vi.useFakeTimers();
    let done = false; void withDeadline(new Promise<void>(() => {}), 8000).then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(7999); expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(2); expect(done).toBe(true);
    vi.useRealTimers();
  });
});
