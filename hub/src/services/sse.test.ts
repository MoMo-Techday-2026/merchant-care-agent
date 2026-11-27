import { describe, it, expect } from "vitest";
import { readSse } from "./sse.js";

describe("readSse", () => {
  it("ghép event bị cắt giữa các chunk", async () => {
    const chunks = ["event: say\ndata: {\"type\":\"say\",\"te", "xt\":\"Chào\"}\n\nevent: end\ndata: {\"type\":\"end\"}\n\n"];
    const body = new ReadableStream({ start(c) { chunks.forEach(x => c.enqueue(new TextEncoder().encode(x))); c.close(); } });
    const got: [string, unknown][] = [];
    await readSse(new Response(body), (e, d) => got.push([e, d]));
    expect(got).toEqual([["say", { type: "say", text: "Chào" }], ["end", { type: "end" }]]);
  });
});
