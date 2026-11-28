import { describe, it, expect } from "vitest";
import { settle, finalizeStep, onRejected } from "./turn.js";
describe("settle", () => {
  it("busy thắng cả khi có end (không commit)", () => { expect(settle([["say", {}], ["error", { code: "busy" }], ["end", { seq: 0, ended: false }]])).toEqual({ kind: "busy" }); });
  it("CR-A#2: stream đóng không có end → lost", () => { expect(settle([["say", {}], ["error", { code: "api" }]])).toEqual({ kind: "lost" }); });
  it("end → ok mang seq/ended", () => { expect(settle([["end", { seq: 3, ended: true }]])).toEqual({ kind: "ok", seq: 3, ended: true }); });
});
describe("finalizeStep (R36)", () => {
  it("đã finished → done", () => { expect(finalizeStep({ ended: true, finished: {} }, true)).toBe("done"); });
  it("ended chưa finished, chưa gọi end → end", () => { expect(finalizeStep({ ended: true }, false)).toBe("end"); });
  it("đã gọi end một lần → chỉ chờ (không gọi lại)", () => { expect(finalizeStep({ ended: true }, true)).toBe("wait"); });
  it("chưa ended → chờ, không gọi end", () => { expect(finalizeStep({ ended: false }, false)).toBe("wait"); });
});
describe("onRejected", () => {
  it("stale_seq / call_ended → resync", () => { expect(onRejected("stale_seq")).toBe("resync"); expect(onRejected("call_ended")).toBe("resync"); });
  it("not_found → gone (instance khác không có cuộc gọi)", () => { expect(onRejected("not_found")).toBe("gone"); });
  it("call_busy → giữ nút thử lại", () => { expect(onRejected("call_busy")).toBe("retry"); });
  it("mã khác / không có → fail", () => { expect(onRejected("no_call_planned")).toBe("fail"); expect(onRejected(undefined)).toBe("fail"); });
});

it("chỉ mở số tiền sau lần verify_caller mới nhất thành công", async () => {
  const { callerVerified } = await import("./turn");
  const action = (result: unknown) => ({ tool: "verify_caller", input: {}, result });
  expect(callerVerified([])).toBe(false);
  expect(callerVerified([action('{"verified":true}')])).toBe(true);
  expect(callerVerified([action('{"verified":true}'), action('{"verified":false}')])).toBe(false);
  expect(callerVerified([action("verify_locked")])).toBe(false);
});
