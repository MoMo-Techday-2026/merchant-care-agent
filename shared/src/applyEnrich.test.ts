import { describe, it, expect } from "vitest";
import { applyEnrich, writeBack } from "./applyEnrich.js";
import { scoreAbc } from "./abc.js";
import { MASTER_A, MASTER_B, MASTER_M4, makeMerchant } from "./testing.js";
import { segment } from "./segment.js";
import type { MasterData } from "./master.js";
import type { CallRecord, EnrichResult, MerchantProfile, ToolAction } from "./types.js";

const NOW = new Date("2026-11-27T05:00:00Z");
const call: CallRecord = { id: "c1", direction: "outbound", startedAt: "2026-11-27T05:00:00Z", trigger: "soundbox_offline_while_selling", transcript: [], actions: [] };
const e = (o: Partial<EnrichResult>): EnrichResult => ({ issue: "soundbox", actionTaken: "reset", selfResolved: false, needsHuman: false, summary: "s", sentiment: "neutral", satisfaction1to5: 4, doNotCallRequested: false, ...o });
const ok = (tool: string, result: object): ToolAction => ({ tool, input: {}, result: JSON.stringify(result) });
const LINK = ok("send_self_service_link", { sent: true, screen: "wifi" }), RESET = ok("remote_reset_device", { ok: true, soundboxOnline: true }),
  FO = ok("schedule_fo", { scheduled: true, team: "FO" }), RENEWED = ok("renew_sim", { renewed: true, months: 12 });
const BLANK: MasterData = { source: "Minh họa", profile: {}, stores: [{ code: "CH-1", data: {} }] };
const wb = (o: { actions?: ToolAction[]; handedOff?: CallRecord["handedOff"]; enrich?: Partial<EnrichResult>; m?: Partial<MerchantProfile> }) =>
  writeBack(makeMerchant({ master: BLANK, ...o.m }), { ...call, actions: o.actions ?? [], handedOff: o.handedOff }, e(o.enrich ?? {}), NOW)!;
const store = (m: MasterData) => m.stores[0]!.data, sig = (m: MasterData) => scoreAbc(m).signals;
const ago = (days: number, issue: EnrichResult["issue"]): CallRecord => ({ ...call, id: `old${days}${issue}`, startedAt: new Date(NOW.getTime() - days * 86400000).toISOString(), enrich: e({ issue }) });

describe("writeBack: cuộc gọi ghi vào master data (docx K1/K2/K4/K6/H10/H11/H12, §13)", () => {
  it("K1 Cần FO (−2): schedule_fo thành công hoặc chuyển FO; lỗi tool không tính", () => {
    expect(store(wb({ actions: [FO, LINK], enrich: { selfServiceOutcome: "succeeded" } })).ticketResult).toBe("Cần FO");
    expect(store(wb({ handedOff: { to: "FO", reason: "r" } })).ticketResult).toBe("Cần FO");
    expect(sig(wb({ actions: [FO] })).K1).toBe(-2);
    expect(store(wb({ actions: [{ tool: "schedule_fo", input: {}, result: "INVALID_INPUT {}: thiếu lý do" }] })).ticketResult).toBeUndefined();
  });
  it("K1 Làm thay từ xa (−2): reset từ xa thành công; agent gia hạn SIM chỉ ghi K2 Được gia hạn hộ (một hành vi đếm một lần)", () => {
    expect(store(wb({ actions: [RESET] })).ticketResult).toBe("Làm thay từ xa");
    const r = wb({ actions: [RENEWED] });
    expect([store(r).ticketResult, store(r).simRenewal, sig(r).K1, sig(r).K2]).toEqual([undefined, "Được gia hạn hộ", undefined, -2]);
    const quoted = wb({ actions: [{ tool: "renew_sim", input: {}, result: `consent_required: đọc lại gói ${JSON.stringify({ months: 12 })}` }] });
    expect([store(quoted).ticketResult, store(quoted).simRenewal]).toEqual([undefined, undefined]);
    expect(store(wb({ actions: [{ tool: "remote_reset_device", input: {}, result: "caller_not_verified: hãy gọi verify_caller trước" }] })).ticketResult).toBeUndefined();
  });
  it("K1 tự làm xong (soundbox / account_hkd): có link → Tự xử lý (+2), không link → Theo hướng dẫn (0); thất bại → không ghi", () => {
    expect([store(wb({ actions: [LINK], enrich: { selfServiceOutcome: "succeeded" } })).ticketResult, sig(wb({ actions: [LINK], enrich: { selfServiceOutcome: "succeeded" } })).K1]).toEqual(["Tự xử lý", 2]);
    expect([store(wb({ enrich: { issue: "account_hkd", selfResolved: true } })).ticketResult, sig(wb({ enrich: { selfServiceOutcome: "succeeded" } })).K1]).toEqual(["Theo hướng dẫn", 0]);
    expect(store(wb({ actions: [LINK], enrich: { selfServiceOutcome: "failed" } })).ticketResult).toBeUndefined();
    expect(store(wb({ actions: [LINK], enrich: { issue: "complaint", selfServiceOutcome: "succeeded" } })).ticketResult).toBeUndefined();
  });
  it("K2 tự gia hạn qua link renew_sim: trước hạn +2 / sau hạn 0, không ghi K1", () => {
    const sim = ok("send_self_service_link", { sent: true, screen: "renew_sim" }), act = { ...sim, input: { screen: "renew_sim" } };
    const early = wb({ actions: [act], enrich: { selfServiceOutcome: "succeeded" } });
    expect([store(early).simRenewal, store(early).ticketResult, sig(early).K2]).toEqual(["Tự trước hạn", undefined, 2]);
    const late = wb({ actions: [act], enrich: { selfServiceOutcome: "succeeded" }, m: { device: { soundboxOnline: true, offlineSinceDays: 0, simExpiresInDays: -3, batteryPct: 80 } } });
    expect([store(late).simRenewal, sig(late).K2]).toEqual(["Tự sau hạn", 0]);
  });
  it("cuộc gọi sự cố/hồi phục, gọi đến khi sự cố đang mở, cuộc gọi nền: không ghi K1, không đếm gọi lại", () => {
    let m = makeMerchant({ master: MASTER_A });
    m = applyEnrich(m, { ...call, id: "i1", trigger: "incident", startedAt: ago(2, "none").startedAt, actions: [RESET] }, e({ selfServiceOutcome: "not_attempted" }), NOW);
    m = applyEnrich(m, { ...call, id: "i2", direction: "inbound", trigger: "inbound", startedAt: ago(1, "none").startedAt }, e({}), NOW);
    m = applyEnrich(m, { ...call, id: "i3", trigger: "recovery" }, e({ selfServiceOutcome: "succeeded", helpPhrase: "cannot", stepsDone: 1, stepsTotal: 5 }), NOW);
    expect(m.master).toEqual(MASTER_A); expect([m.segment!.group, m.segment!.rule]).toEqual(["A", "SCORE"]);
    const inc = { id: "INC-1", title: "Gián đoạn loa", approvedMessage: "m", etaText: "15:00" };
    const during = writeBack(makeMerchant({ master: BLANK, openIncident: inc, callLog: [ago(1, "soundbox"), ago(2, "soundbox")] }), { ...call, direction: "inbound", trigger: "inbound", actions: [RESET] }, e({}), NOW)!;
    expect([store(during).repeatCalls7, store(during).ticketResult]).toEqual([1, undefined]); // the 2 earlier contacts only, no K1
    const bg = { ...ago(1, "soundbox"), background: true };
    expect(store(wb({ m: { callLog: [bg, { ...bg, id: "bg2" }] } })).repeatCalls7).toBeUndefined();
  });
  it("K4 gọi lại cùng lỗi trong 7 ngày = số lần liên hệ cùng lỗi − 1 (max theo lỗi); khác lỗi, quá 7 ngày, issue none → không", () => {
    const once = wb({ m: { callLog: [ago(3, "soundbox")] } });
    expect([store(once).repeatCalls7, sig(once).K4]).toEqual([1, -1]);
    const twice = wb({ m: { callLog: [ago(1, "soundbox"), ago(3, "soundbox")] } });
    expect([store(twice).repeatCalls7, sig(twice).K4]).toEqual([2, -2]);
    expect(store(wb({ m: { callLog: [ago(3, "soundbox")], master: { ...BLANK, stores: [{ code: "CH-1", data: { repeatCalls7: 1 } }] } } })).repeatCalls7).toBe(1); // file count kept, not double-counted
    expect(store(wb({ m: { callLog: [ago(8, "soundbox"), ago(1, "account_hkd")] } })).repeatCalls7).toBeUndefined();
    expect(store(wb({ enrich: { issue: "none" }, m: { callLog: [ago(1, "none")] } })).repeatCalls7).toBeUndefined();
  });
  it("C3 chỉ khi ≥ 3 lần liên hệ CÙNG LỖI trong 7 ngày (docx C3)", () => {
    const rule = (issue: EnrichResult["issue"], log: CallRecord[]) => applyEnrich(makeMerchant({ master: MASTER_B, callLog: log }), call, e({ issue }), NOW).segment!;
    expect(rule("payment_status", [ago(1, "payment_status"), ago(2, "payment_status")]).rule).not.toBe("C3"); // 3 × "tiền về chưa": not a fault
    expect(rule("soundbox", [ago(1, "soundbox"), ago(2, "soundbox")])).toMatchObject({ group: "C", rule: "C3" }); // same speaker fault 3 times
    const sim = { ...ago(2, "soundbox"), trigger: "sim_expiring" };
    expect(rule("account_hkd", [ago(1, "soundbox"), sim]).rule).not.toBe("C3"); // speaker + SIM + account
  });
  it("K6 số bước làm xong / tổng", () => {
    const r = wb({ enrich: { stepsDone: 3, stepsTotal: 5 } });
    expect([store(r).stepsCompleted, sig(r).K6]).toEqual(["3 / 5", -1]);
    expect(sig(wb({ enrich: { stepsDone: 1, stepsTotal: 5 } })).K6).toBe(-2);
    expect(store(wb({ enrich: { stepsDone: 0, stepsTotal: 0 } })).stepsCompleted).toBeUndefined();
  });
  it("H10 câu nói về khả năng tự làm: +1.5 / 0 / −1.5", () => {
    expect((["self", "guided", "cannot"] as const).map(h => sig(wb({ enrich: { helpPhrase: h } })).H10)).toEqual([1.5, 0, -1.5]);
  });
  it("H11 mức độ mô tả lỗi: +1 / 0 / −1", () => {
    expect((["specific", "symptom", "vague"] as const).map(d => sig(wb({ enrich: { issueDescription: d } })).H11)).toEqual([1, 0, -1]);
  });
  it("H12 người nghe máy: người nhà −1; chủ, nhân viên không trừ; không rõ → không đổi", () => {
    expect((["family", "owner", "staff"] as const).map(l => [store(wb({ enrich: { listener: l } })).callReceiver, sig(wb({ enrich: { listener: l } })).H12]))
      .toEqual([["Người nhà", -1], ["Chủ", undefined], ["Nhân viên", undefined]]);
    expect(store(wb({ enrich: { listener: "unknown" }, m: { master: { ...BLANK, stores: [{ code: "CH-1", data: { callReceiver: "Chủ" } }] } } })).callReceiver).toBe("Chủ");
  });
  it("K6/H4 thời lượng hướng dẫn: từ lúc gọi tới lúc ghi kết quả, chỉ khi có hướng dẫn từng bước; quá 60 phút (phát lại, lệch giờ) thì không ghi", () => {
    const at = (min: number) => writeBack(makeMerchant({ master: BLANK }), call, e({ stepsDone: 5, stepsTotal: 5 }), new Date(NOW.getTime() + min * 60_000))!;
    expect([store(at(6)).guideCallMinutes, sig(at(6)).H4, sig(at(6)).K6]).toEqual([6, 0.5, 0.5]);
    expect(store(at(25)).guideCallMinutes).toBe(25); expect(sig(at(25)).H4).toBe(-1.5);
    expect(store(at(0)).guideCallMinutes).toBe(1);
    expect(store(at(61)).guideCallMinutes).toBeUndefined(); expect(store(at(-1)).guideCallMinutes).toBeUndefined();
    expect(store(wb({ enrich: { issue: "payment_status", stepsDone: 2, stepsTotal: 3 } })).guideCallMinutes).toBeUndefined();
  });
  it("không master → không ghi; không sửa object gốc; mọi cửa hàng nhận kết quả", () => {
    expect(writeBack(makeMerchant(), { ...call, actions: [RESET] }, e({}), NOW)).toBeUndefined();
    const two: MasterData = { ...MASTER_B, stores: [MASTER_B.stores[0]!, { code: "CH-2", data: {} }] }, before = JSON.stringify(two);
    const r = writeBack(makeMerchant({ master: two }), { ...call, actions: [RESET] }, e({}), NOW)!;
    expect(r.stores.map(s => s.data.ticketResult)).toEqual(["Làm thay từ xa", "Làm thay từ xa"]); expect(JSON.stringify(two)).toBe(before);
  });
});

describe("writeBack: câu trả lời cho tín hiệu đã hỏi (voice guideline v2 §5/§9)", () => {
  it("K3 / H12 / H1 / K2 / H5 / H9: mỗi câu trả lời ghi đúng trường master mà tín hiệu đọc, ra đúng điểm s", () => {
    const a = (answers: EnrichResult["answers"]) => wb({ enrich: { issue: "none", answers } });
    expect((["self_same_day", "self", "guided", "sale", "fo"] as const).map(x => sig(a({ mapping: x })).K3)).toEqual([2, 1, 0, -1, -2]);
    expect([store(a({ mapping: "self_same_day" })).mappedBy, store(a({ mapping: "self_same_day" })).mapHours, store(a({ mapping: "sale" })).mappedBy]).toEqual(["Tự map", 24, "Sale map hộ"]);
    expect((["family", "owner", "staff"] as const).map(x => [store(a({ operator: x })).operator, sig(a({ operator: x })).H12])).toEqual([["Người nhà", -1], ["Chủ cửa hàng", undefined], ["Nhân viên", undefined]]);
    expect((["yes", "sometimes", "no"] as const).map(x => sig(a({ wifiSelf: x })).H1)).toEqual([2, 1, undefined]);
    expect(store(a({ wifiSelf: "no" })).selfWifi).toBe("Không");
    expect((["self_before", "self_after", "helped"] as const).map(x => sig(a({ simRenewal: x })).K2)).toEqual([2, 0, -2]);
    expect([sig(a({ moneySelf: ["withdraw"] })).H5, sig(a({ moneySelf: ["withdraw", "auto_withdraw"] })).H5, sig(a({ moneySelf: [] })).H5]).toEqual([1, 2, undefined]);
    expect((["self", "guided", "helped"] as const).map(x => sig(a({ hkdLink: x })).H9)).toEqual([2, 0, -1]);
  });
  it("số đếm chỉ tăng; việc cuộc gọi này làm (gia hạn SIM hộ) thắng điều merchant kể về lần trước", () => {
    const m = { master: { ...BLANK, stores: [{ code: "CH-1", data: { selfWithdraw: 7, selfSettings: 5 } }] } };
    const r = wb({ m, enrich: { answers: { moneySelf: ["withdraw"], wifiSelf: "sometimes" } } });
    expect([store(r).selfWithdraw, store(r).selfSettings]).toEqual([7, 5]);
    expect(store(wb({ actions: [RENEWED], enrich: { answers: { simRenewal: "self_before" } } })).simRenewal).toBe("Được gia hạn hộ");
  });
  it("trả lời K3 / H12 / K2 → nhãn được chấm lại ngay sau cuộc gọi", () => {
    const after = (master: MasterData, answers: EnrichResult["answers"]) => applyEnrich(makeMerchant({ master }), { ...call, trigger: "nurturing" }, e({ issue: "none", answers }), NOW).segment!;
    // doc M4 → M5: "đã tự map loa trong ngày" (K3 +2) moves B 51% Thấp to A 81% Trung bình
    expect(segment(makeMerchant({ master: MASTER_M4 }))).toMatchObject({ group: "B", confidence: { level: "Thấp" }, askNext: [{ code: "K3" }, { code: "H12" }] });
    expect(after(MASTER_M4, { mapping: "self_same_day" })).toMatchObject({ group: "A", confidence: { level: "Trung bình", pct: 81 } });
    // "Sale gắn giúm" + "người nhà cầm máy" pull the same profile towards C
    const toC = after(MASTER_M4, { mapping: "sale", operator: "family" });
    expect(toC.M).toBeLessThan(0); expect(toC.probs.C).toBeGreaterThan(toC.probs.A);
    // K2 on doc M2-like B (SIM renewed late, 0) → told "tự gia hạn trước hạn" (+2): M rises
    const b = segment(makeMerchant({ master: MASTER_B })), b2 = after(MASTER_B, { simRenewal: "self_before" });
    expect(b2.M).toBeGreaterThan(b.M); expect(b2.probs.A).toBeGreaterThan(b.probs.A);
  });
});

describe("applyEnrich", () => {
  it("hỏi tiền (payment_status, Enrich đầy đủ) chỉ ghi người nghe máy; điểm và nhóm giữ nguyên", () => {
    const full = e({ issue: "payment_status", selfResolved: true, listener: "owner", issueDescription: "symptom", helpPhrase: "guided", stepsDone: 2, stepsTotal: 3 });
    const m = makeMerchant({ master: MASTER_A }), after = applyEnrich(m, { ...call, direction: "inbound", trigger: "inbound" }, full, NOW);
    expect(after.master).toEqual({ ...MASTER_A, stores: [{ ...MASTER_A.stores[0]!, data: { ...MASTER_A.stores[0]!.data, callReceiver: "Chủ" } }] });
    expect(after.segment!.probs).toEqual(segment(m).probs); expect(after.segment!.group).toBe("A");
  });
  it("doc M4 (B 51%, Thấp) + gửi link + tự sửa loa xong (K1 +2) → A 88%, Cao", () => {
    const m = makeMerchant({ master: MASTER_M4 }), after = applyEnrich({ ...m, segment: undefined }, { ...call, actions: [LINK] }, e({ selfServiceOutcome: "succeeded", selfResolved: true }), NOW);
    expect(after.segment).toMatchObject({ group: "A", rule: "SCORE", confidence: { level: "Cao", pct: 88 }, E: 8.5 });
  });
  it("A + hướng dẫn loa chưa xong → về B (sự kiện C trong 30 ngày), nghiêng A", () => {
    const after = applyEnrich(makeMerchant({ master: MASTER_A }), call, e({ selfServiceOutcome: "failed" }), NOW);
    expect(after.segment).toMatchObject({ group: "B", rule: "CAP30", lean: "A" });
  });
  it("B (gọi lại 1 lần) + hẹn FO → C theo luật C1", () => {
    const after = applyEnrich(makeMerchant({ master: MASTER_B }), { ...call, actions: [FO] }, e({ selfServiceOutcome: "failed" }), NOW);
    expect([after.segment!.group, after.segment!.rule]).toEqual(["C", "C1"]);
  });
  it("bộ đếm selfServe vẫn ghi: thất bại / thành công; agent reset (not_attempted) không tính; payment/none không tính; không sửa object gốc", () => {
    const m = makeMerchant({ selfServe: { success180: 1, fail180: 1, foVisits180: 0 } });
    expect(applyEnrich(m, call, e({ selfServiceOutcome: "failed" }), NOW).selfServe.fail180).toBe(2); expect(m.selfServe.fail180).toBe(1);
    expect(applyEnrich(m, call, e({ selfResolved: true }), NOW).selfServe.success180).toBe(2);
    expect(applyEnrich(m, call, e({ issue: "account_hkd", selfServiceOutcome: "failed" }), NOW).selfServe.fail180).toBe(2);
    for (const x of [e({ selfServiceOutcome: "not_attempted" }), e({ issue: "none" }), e({ issue: "payment_status", selfServiceOutcome: "failed" })])
      expect(applyEnrich(m, call, x, NOW).selfServe).toEqual(m.selfServe);
  });
  it("đừng gọi → doNotCall, sentiment cập nhật, call lưu vào log, cập nhật lần chạm", () => {
    const after = applyEnrich(makeMerchant(), call, e({ doNotCallRequested: true, sentiment: "negative" }), NOW);
    expect(after.flags.doNotCall).toBe(true); expect(after.sentimentHistory).toBe("negative");
    expect(after.callLog.at(-1)!.enrich).toBeDefined(); expect(after.lastProactiveTouchAt).toBe(call.startedAt);
  });
  it("measure = false (cuộc gọi nền F7): vẫn lưu lịch sử, không ghi master, không đổi nhóm", () => {
    const m = makeMerchant({ master: MASTER_B }), after = applyEnrich(m, { ...call, actions: [FO] }, e({ selfServiceOutcome: "failed" }), NOW, undefined, false);
    expect(after.master).toBe(MASTER_B); expect(after.segment!.group).toBe("B"); expect(after.callLog.at(-1)!.id).toBe("c1");
  });
  it("CR-B#3: cuộc gọi sự cố/hồi phục không dời lastProactiveTouchAt", () => {
    const m = makeMerchant({ lastProactiveTouchAt: "2026-11-01T00:00:00Z" });
    expect(applyEnrich(m, { ...call, trigger: "incident" }, e({}), NOW).lastProactiveTouchAt).toBe("2026-11-01T00:00:00Z");
    expect(applyEnrich(m, { ...call, trigger: "recovery" }, e({}), NOW).lastProactiveTouchAt).toBe("2026-11-01T00:00:00Z");
  });
  it("override sống qua Enrich (FR-04 + FR-05), master vẫn được ghi", () => {
    const after = applyEnrich(makeMerchant({ master: MASTER_B, groupOverride: { group: "A", reason: "x", at: "t" } }), { ...call, actions: [FO] }, e({}), NOW);
    expect(after.segment!.group).toBe("A"); expect(store(after.master!).ticketResult).toBe("Cần FO");
  });
});
