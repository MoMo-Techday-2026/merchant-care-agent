import { describe, it, expect, afterAll } from "vitest";
import request from "supertest";
import { demoNow } from "@mca/shared";
import { startData } from "./data.testkit.js";
import { CallError } from "./dataPort.js";
import { openTurn, runTurn, type WireEvent } from "./callService.js";
import type { Llm } from "./llm.js";

const NOW = demoNow();
const llm: Llm = {
  async streamTurn(_p, onText) { onText("Dạ em chào chị."); return { stopReason: "end_turn", content: [{ type: "text", text: "Dạ em chào chị." }], toolUses: [] }; },
  async parse(p) { return p.schema.parse({}); },
  async text() { return ""; },
};

// Contract test: httpPort against the real data app (there is no in-memory port).
describe("httpPort", () => {
  it("một lượt đầy đủ qua port → GET /api/v1/calls/:id thấy transcript", async () => {
    const kit = await startData(() => NOW); afterAll(() => kit.close());
    const callId = crypto.randomUUID(), ev: WireEvent[] = [];
    const c = await openTurn(kit.port, { callId, merchantId: "M-H00001", direction: "outbound", seq: 0 });
    await runTurn({ port: kit.port, llm, kb: [] }, callId, c, null, e => ev.push(e));
    expect(ev.find(e => e.type === "end")).toEqual({ type: "end", seq: 1, ended: false });
    const v = (await request(kit.url).get(`/api/v1/calls/${callId}`).set("x-access-code", "x").expect(200)).body;
    expect(v).toMatchObject({ seq: 1, ended: false, transcript: [{ role: "agent", text: "Dạ em chào chị." }] });
  });
  it("404 → null; stale seq → CallError 409", async () => {
    const kit = await startData(() => NOW); afterAll(() => kit.close());
    expect(await kit.port.context("nope", "inbound")).toBeNull(); expect(await kit.port.getCall("nope")).toBeNull(); expect(await kit.port.transcript("nope")).toBeNull();
    const ctx = (await kit.port.context("M-H00001", "outbound"))!;
    const t = { expectedSeq: 5, merchantId: "M-H00001", direction: "outbound" as const, trigger: "t", reason: "r", startedAt: NOW.toISOString(), lines: [], actions: [], ended: false, patch: {},
      agentState: { profile: ctx.profile, rules: ctx.rules, now: ctx.now, llmMessages: [], verified: false, verifyFails: 0, misunderstandCount: 0 } };
    await expect(kit.port.commitTurn("c1", t)).rejects.toMatchObject({ status: 409, code: "stale_seq" });
    await expect(kit.port.commitTurn("c1", t)).rejects.toBeInstanceOf(CallError);
  });
});
