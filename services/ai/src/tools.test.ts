import { describe, it, expect } from "vitest";
import { cleanText, runTool, TOOL_DEFS, HKD_CONTACT_WINDOW, type CallSession } from "./tools.js";
import { makeMerchant } from "../../../shared/src/testing.js";

const kb = [{ intent: "loa-soundbox-ho-tro-ky-thuat-loa", sheet: "s", text: "Loa không kêu: kiểm tra nguồn | reset loa" }];
const sess = (): CallSession => ({
  merchant: makeMerchant({ idLast4: "4321", device: { soundboxOnline: false, offlineSinceDays: 2, simExpiresInDays: 30, batteryPct: 60 },
    transactions: [{ at: "2026-11-27T05:05:00Z", amount: 200000, status: "success" }] }),
  verified: false, ended: false, patch: {}, guards: {},
});
const NOW = new Date("2026-11-28T05:00:00Z");
const simSess = (simExpiresAt?: string): CallSession => { const s = sess(); s.now = NOW; s.merchant = { ...s.merchant, device: { ...s.merchant.device, ...(simExpiresAt ? { simExpiresAt } : {}) } }; return s; };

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
    const s = sess(); s.verified = true; s.tried = ["Kiểm tra trạng thái loa"];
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
  it("QC B-01: reset cần kiểm tra loa trước; SIM hết hạn thì không reset (đề nghị gia hạn), gia hạn trong cuộc gọi thì được", () => {
    const s = sess(); s.verified = true;
    expect(runTool(s, "remote_reset_device", { consentConfirmed: true }, kb).content).toMatch(/^device_check_required/);
    const dead = simSess("2026-11-27T00:00:00Z"); dead.verified = true;
    expect(JSON.parse(runTool(dead, "get_device_status", {}, kb).content).simExpired).toBe(true);
    dead.tried = ["Kiểm tra trạng thái loa"];
    expect(runTool(dead, "remote_reset_device", { consentConfirmed: true }, kb).content).toMatch(/^sim_expired: .*renew_sim/);
    expect(dead.patch.device).toBeUndefined();
    dead.guards.simRenewed = true;
    expect(runTool(dead, "remote_reset_device", { consentConfirmed: true }, kb).isError).toBe(false);
    const noDate = sess(); noDate.verified = true; noDate.tried = ["Kiểm tra trạng thái loa"]; noDate.merchant = { ...noDate.merchant, device: { ...noDate.merchant.device, simExpiresInDays: 0 } };
    expect(runTool(noDate, "remote_reset_device", { consentConfirmed: true }, kb).content).toMatch(/^sim_expired/);
  });
  it("QC B-04/B8: chữ lưu vào ticket bỏ thẻ model, che số CCCD đã đọc, không chữ agent", () => {
    const s = sess(); runTool(s, "verify_caller", { idLast4: "1111" }, kb);
    expect(cleanText(s, 'agent đã thử 1111 và 4321, năm 2027, 200.000đ.</summary> <parameter name="tried">["x"]')).toBe("AI đã thử **** và ****, năm 2027, 200.000đ.");
    const w = runTool(s, "create_ticket", { team: "CS", category: "other", summary: "Sai CCCD 1111 ba lần</summary><parameter name=\"tried\">", tried: ["Xác thực lần 1: 1111, không thành công"] }, kb).write as { summary: string; dossier: { issue: string; tried: string[] } };
    expect(w.summary).toBe("Sai CCCD **** ba lần"); expect(w.dossier.issue).toBe("Sai CCCD **** ba lần"); expect(w.dossier.tried).toEqual(["Xác thực lần 1: ****, không thành công"]);
  });
  it("QC 28/11 phát âm thanh thử: không cần xác thực; nghe được = loa online trong lượt; SIM hết hạn → gia hạn, không reset; chưa phát được → lỗi", () => {
    const s = sess(); s.sound = { delivered: true, reason: "played" };
    expect(JSON.parse(runTool(s, "play_test_sound", {}, kb).content)).toMatchObject({ delivered: true });
    expect(s.sound).toBeUndefined(); expect(JSON.parse(runTool(s, "get_device_status", {}, kb).content).soundboxOnline).toBe(true); expect(s.patch.device).toBeUndefined(); // not a reset
    const dead = sess(); dead.sound = { delivered: false, reason: "sim_expired" };
    expect(JSON.parse(runTool(dead, "play_test_sound", {}, kb).content)).toMatchObject({ delivered: false, reason: "sim_expired", note: expect.stringMatching(/renew_sim.*không reset/) });
    expect(runTool(sess(), "play_test_sound", {}, kb).content).toMatch(/^test_sound_unavailable/);
  });
  it("reset sau xác thực + consent → online", () => {
    const s = sess(); runTool(s, "verify_caller", { idLast4: "4321" }, kb); runTool(s, "get_device_status", {}, kb); s.tried = ["Kiểm tra trạng thái loa"];
    expect(runTool(s, "remote_reset_device", { consentConfirmed: true }, kb).isError).toBe(false);
    expect(s.patch.device?.soundboxOnline).toBe(true);
  });
  it("gửi link khi chưa xác thực → lỗi", () => { expect(runTool(sess(), "send_self_service_link", { screen: "renew_sim" }, kb).isError).toBe(true); });
  it("đừng gọi không cần xác thực", () => { expect(runTool(sess(), "add_to_do_not_call", { reason: "x" }, kb).isError).toBe(false); });
  describe("F6 renew_sim (R14: xác thực + đồng ý trong code)", () => {
    const renew = (s: CallSession, months: number, consentConfirmed: boolean, turn: number) => { s.turn = turn; return runTool(s, "renew_sim", { months, consentConfirmed }, kb); };
    const verifiedSim = (at = "2026-12-28T05:00:00Z") => { const s = simSess(at); s.verified = true; return s; };
    it("chưa xác thực → lỗi, không ghi", () => {
      const r = renew(simSess("2026-12-28T05:00:00Z"), 12, true, 0);
      expect(r.isError).toBe(true); expect(r.content).toMatch(/caller_not_verified/); expect(r.write).toBeUndefined();
    });
    it("đồng ý ngay lần gọi đầu (chưa có báo giá) → vẫn chỉ báo giá: gói, giá, hạn mới; không ghi", () => {
      const s = verifiedSim(), r = renew(s, 24, true, 0);
      expect(r.isError).toBe(true); expect(r.write).toBeUndefined();
      expect(r.content).toMatch(/^consent_required/); expect(r.content).toContain('"price":100000'); expect(r.content).toContain("28/12/2028");
      expect(s.guards.simQuote).toEqual({ months: 24, price: 100000, turn: 0 });
    });
    it("báo giá và đồng ý cùng lượt → không gia hạn; gói khác gói đã báo → báo giá lại", () => {
      const s = verifiedSim();
      renew(s, 12, false, 2);
      expect(renew(s, 12, true, 2).content).toMatch(/^consent_required/);
      expect(renew(s, 24, true, 4).content).toMatch(/^consent_required/);
      expect(s.guards.simQuote).toMatchObject({ months: 24, turn: 4 });
      renew(s, 24, false, 6); // re-quote keeps turn 4 → consent in turn 6 counts
      expect(renew(s, 24, true, 6).isError).toBe(false);
    });
    it("báo giá ở lượt trước + đồng ý → gia hạn, write chỉ có months/price; guards giữ qua lượt → lần 2 trong cuộc gọi bị chặn", () => {
      const s = verifiedSim();
      renew(s, 12, false, 2);
      const r = renew(s, 12, true, 4);
      expect(JSON.parse(r.content)).toEqual({ renewed: true, months: 12, price: 50000, newExpiry: "28/12/2027", charge: "trừ ví MoMo", reconnectMinutes: 1 });
      expect(r.write).toEqual({ kind: "sim_renewal", months: 12, price: 50000 });
      const next = { ...verifiedSim(), guards: s.guards }; // next turn: new session, same AgentState guards
      expect(renew(next, 12, false, 6).content).toMatch(/already_renewed/);
    });
    it("F6 fix 2: cuộc gọi nền (noCharge) → không bao giờ gia hạn, kể cả đã báo giá + đồng ý", () => {
      const s = verifiedSim(); s.guards.simQuote = { months: 12, price: 50000, turn: 0 }; s.guards.noCharge = true;
      const r = renew(s, 12, true, 4);
      expect(r.content).toMatch(/^no_charge/); expect(r.write).toBeUndefined(); expect(s.guards.simRenewed).toBeUndefined();
    });
    it("SIM đã hết hạn → hạn mới đọc lại tính từ bây giờ", () => {
      const s = verifiedSim("2026-10-01T00:00:00Z");
      expect(renew(s, 24, false, 0).content).toContain("28/11/2028");
    });
    it("gói không có / loa không dùng SIM → lỗi", () => {
      expect(renew(verifiedSim(), 6, true, 0).content).toMatch(/no_package/);
      const w = simSess(); w.verified = true;
      expect(renew(w, 12, true, 0).content).toMatch(/no_sim/);
    });
  });
  it("F6 risk hold: ticket RISK chặn tiền/thao tác cho phần còn lại của cuộc gọi; tool chỉ đọc vẫn chạy", () => {
    const s = simSess("2026-12-28T05:00:00Z"); s.verified = true;
    expect(runTool(s, "create_ticket", { team: "RISK", category: "fraud", summary: "QR bị dán đè" }, kb).isError).toBe(false);
    expect(s.guards.riskHold).toBe(true);
    for (const [n, i] of [["renew_sim", { months: 12, consentConfirmed: true }], ["remote_reset_device", { consentConfirmed: true }], ["send_self_service_link", { screen: "renew_sim" }], ["get_recent_transactions", { limit: 1 }]] as const)
      expect(runTool(s, n, i, kb).content, n).toMatch(/^risk_hold/);
    expect(runTool(s, "get_device_status", {}, kb).isError).toBe(false);
  });
  it("Tiến 28/11 create_ticket: tạo ticket + hồ sơ, kết thúc cuộc gọi bằng câu ghi nhận (thời hạn tool trả), không handoff", () => {
    const s = sess();
    const r = runTool(s, "create_ticket", { team: "TELESALE", category: "hkd_upgrade", summary: "Muốn nâng cấp hộ kinh doanh", requiredDocs: "giấy phép ĐKKD, CCCD chủ hộ, mã số thuế" }, kb);
    expect(r.isError).toBe(false); expect(s.ended).toBe(true); expect(s.handoff).toBeUndefined();
    expect(JSON.parse(r.content)).toMatchObject({ created: true, team: "TELESALE", contactWithin: "trong 3–7 ngày", nextStep: expect.stringContaining("đến quán"), callEnds: true }); // P4-A6: the HKD window comes from the tool (CG32)
    expect(s.recorded).toEqual({ to: "TELESALE", within: "trong 3–7 ngày", extra: "Bộ phận chăm sóc khách hàng liên hệ rồi hẹn nhân viên MoMo đến quán hỗ trợ làm hồ sơ." });
    expect(HKD_CONTACT_WINDOW).toBe("trong 3–7 ngày");
    expect(JSON.parse(runTool(sess(), "create_ticket", { team: "TELESALE", category: "out_of_scope", summary: "Hỏi gói bán hàng" }, kb).content)).toMatchObject({ contactWithin: "trong 4 giờ" });
    expect(r.write).toEqual({ kind: "ticket", to: "TELESALE", reason: "Nâng cấp hộ kinh doanh", summary: "Muốn nâng cấp hộ kinh doanh · Hồ sơ: giấy phép ĐKKD, CCCD chủ hộ, mã số thuế", priority: "normal",
      dossier: { issue: "Muốn nâng cấp hộ kinh doanh", tried: [], whyFailed: "Việc cần team chuyên trách xử lý", nextStep: "Bộ phận chăm sóc khách hàng liên hệ rồi hẹn nhân viên MoMo đến quán hỗ trợ làm hồ sơ" } });
    expect(runTool(s, "create_ticket", { team: "RETENTION", category: "other", summary: "abc" }, kb).isError).toBe(true);
  });
  it("Tiến 28/11 priority: RISK luôn urgent (SLA ≤ 15 phút); mất tiền urgent theo agent (30 → 15 phút); cuộc gọi nền không bao giờ urgent", () => {
    const fraud = runTool(sess(), "create_ticket", { team: "RISK", category: "fraud", summary: "QR bị dán đè" }, kb);
    expect(fraud.write).toMatchObject({ priority: "urgent" }); expect(JSON.parse(fraud.content).contactWithin).toBe("trong 15 phút");
    const lost = sess(); runTool(lost, "handoff_human", { to: "CS_PAYMENT", reason: "Mất tiền", summary: "Bị trừ 300 nghìn không rõ lý do", priority: "urgent" }, kb);
    expect(lost.handoff).toMatchObject({ priority: "urgent", slaMinutes: 15 });
    const normal = sess(); runTool(normal, "handoff_human", { to: "CS_PAYMENT", reason: "Tiền chưa về", summary: "x" }, kb);
    expect(normal.handoff).toMatchObject({ priority: "normal", slaMinutes: 30 });
    const bg = sess(); bg.guards.noCharge = true;
    expect(runTool(bg, "create_ticket", { team: "RISK", category: "fraud", summary: "QR bị dán đè" }, kb).write).toMatchObject({ priority: "normal" });
  });
  it("Tiến 28/11 hồ sơ: tool đã chạy trong cuộc gọi + agent nêu; giới hạn hợp đồng (≤ 10 × 200, không rỗng)", () => {
    const s = sess(); s.tried = ["Kiểm tra trạng thái loa", "Reset loa từ xa"];
    const w = runTool(s, "schedule_fo", { reason: "Loa không lên nguồn", preferredTime: "sáng mai", tried: ["Reset loa từ xa", "Hướng dẫn rút điện cắm lại", "  ", "kiểm tra trạng thái loa."], whyFailed: "Reset xong loa vẫn tắt" }, kb).write as { dossier: unknown }; // QC D29: wording variants dedupe
    expect(w.dossier).toEqual({ issue: "Loa không lên nguồn", tried: ["Reset loa từ xa", "Hướng dẫn rút điện cắm lại", "Kiểm tra trạng thái loa"], whyFailed: "Reset xong loa vẫn tắt", nextStep: "Đến quán xử lý, khung giờ sáng mai" });
    expect(s.ended).toBe(true); expect(s.recorded).toMatchObject({ to: "FO", within: "trong 48 giờ" });
  });
  it("F6 schedule_fo → ticket FO kèm khung giờ; gửi link → write in-app", () => {
    expect(runTool(sess(), "schedule_fo", { reason: "loa hỏng nguồn", preferredTime: "sáng mai 9 giờ" }, kb).write).toMatchObject({ kind: "ticket", to: "FO", reason: "Hẹn FO đến cửa hàng", summary: "loa hỏng nguồn · Khung giờ: sáng mai 9 giờ", priority: "normal" });
    const s = sess(); s.verified = true;
    expect(runTool(s, "send_self_service_link", { screen: "renew_sim" }, kb).write).toEqual({ kind: "inapp_link", screen: "Gia hạn mạng cho loa" });
  });
  it("F6 schema: trường optional không nằm trong required", () => {
    const def = TOOL_DEFS.find(t => (t as { name: string }).name === "create_ticket") as { input_schema: { required: string[] } };
    expect(def.input_schema.required).toEqual(["team", "category", "summary"]);
  });
  it("sai 3 lần → khóa, đúng cũng không xác thực", () => {
    const s = sess();
    for (const c of ["1111", "2222", "3333"]) runTool(s, "verify_caller", { idLast4: c }, kb);
    expect(runTool(s, "verify_caller", { idLast4: "4321" }, kb).isError).toBe(true);
    expect(s.verified).toBe(false);
  });
});
