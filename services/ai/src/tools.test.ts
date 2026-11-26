import { describe, it, expect } from "vitest";
import { runTool, type CallSession } from "./tools.js";
import { makeMerchant } from "../../../shared/src/testing.js";

const kb = [{ intent: "loa-soundbox-ho-tro-ky-thuat-loa", sheet: "s", text: "Loa không kêu: kiểm tra nguồn | reset loa" }];
const sess = (): CallSession => ({
  merchant: makeMerchant({ idLast4: "4321", device: { soundboxOnline: false, offlineSinceDays: 2, simExpiresInDays: 30, batteryPct: 60 },
    transactions: [{ at: "2026-11-27T05:05:00Z", amount: 200000, status: "success" }] }),
  verified: false, ended: false, patch: {},
});

describe("runTool", () => {
  it("giao dịch cần xác thực trước", () => {
    const s = sess();
    expect(runTool(s, "get_recent_transactions", { limit: 3 }, kb).isError).toBe(true);
    expect(JSON.parse(runTool(s, "verify_caller", { idLast4: "4321" }, kb).content).verified).toBe(true);
    const r = JSON.parse(runTool(s, "get_recent_transactions", { limit: 3 }, kb).content);
    expect(r.transactions[0].amount).toBe(200000);
  });
  it("CR-B#4: giao dịch trả kèm atVN giờ Việt Nam", () => {
    const s = sess(); s.verified = true;
    expect(JSON.parse(runTool(s, "get_recent_transactions", { limit: 1 }, kb).content).transactions[0].atVN).toBe("12:05 27/11");
  });
  it("xác thực sai", () => { expect(JSON.parse(runTool(sess(), "verify_caller", { idLast4: "0000" }, kb).content).verified).toBe(false); });
  it("reset loa cần consent = true", () => {
    const s = sess(); s.verified = true;
    expect(runTool(s, "remote_reset_device", { consentConfirmed: false }, kb).isError).toBe(true);
    runTool(s, "remote_reset_device", { consentConfirmed: true }, kb);
    expect(s.patch.device?.soundboxOnline).toBe(true);
  });
  it("input sai schema → lỗi, không crash", () => { expect(runTool(sess(), "get_recent_transactions", { limit: "x" }, kb).isError).toBe(true); });
  it("đừng gọi → patch flags", () => { const s = sess(); runTool(s, "add_to_do_not_call", { reason: "khách yêu cầu" }, kb); expect(s.patch.flags?.doNotCall).toBe(true); });
  it("chuyển người → kết thúc", () => {
    const s = sess(); runTool(s, "handoff_human", { to: "CS", reason: "xin gặp người", summary: "loa im" }, kb);
    expect(s.ended).toBe(true); expect(s.handoff?.to).toBe("CS");
  });
  it("search_kb", () => { expect(JSON.parse(runTool(sess(), "search_kb", { query: "loa không kêu" }, kb).content).results).toHaveLength(1); });
  it("tool lạ → lỗi", () => { expect(runTool(sess(), "rm_rf", {}, kb).isError).toBe(true); });
  it("tên prototype → lỗi, không crash", () => {
    for (const n of ["constructor", "__proto__", "toString", "hasOwnProperty"]) expect(runTool(sess(), n, {}, kb).isError).toBe(true);
  });
  it("INVALID_INPUT kèm lý do", () => { expect(runTool(sess(), "get_recent_transactions", { limit: "x" }, kb).content).toMatch(/INVALID_INPUT .*: \S/); });
  it("reset khi chưa xác thực → lỗi", () => { expect(runTool(sess(), "remote_reset_device", { consentConfirmed: true }, kb).isError).toBe(true); });
  it("reset sau xác thực + consent → online", () => {
    const s = sess(); runTool(s, "verify_caller", { idLast4: "4321" }, kb);
    expect(runTool(s, "remote_reset_device", { consentConfirmed: true }, kb).isError).toBe(false);
    expect(s.patch.device?.soundboxOnline).toBe(true);
  });
  it("gửi link khi chưa xác thực → lỗi", () => { expect(runTool(sess(), "send_self_service_link", { screen: "renew_sim" }, kb).isError).toBe(true); });
  it("đừng gọi không cần xác thực", () => { expect(runTool(sess(), "add_to_do_not_call", { reason: "x" }, kb).isError).toBe(false); });
  it("sai 3 lần → khóa, đúng cũng không xác thực", () => {
    const s = sess();
    for (const c of ["1111", "2222", "3333"]) runTool(s, "verify_caller", { idLast4: c }, kb);
    expect(runTool(s, "verify_caller", { idLast4: "4321" }, kb).isError).toBe(true);
    expect(s.verified).toBe(false);
  });
});
