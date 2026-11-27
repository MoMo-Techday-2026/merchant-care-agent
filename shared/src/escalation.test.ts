import { describe, it, expect } from "vitest";
import { checkEscalation, isExplicitDoNotCall, reportedPaymentAmount } from "./escalation.js";

const base = { misunderstandCount: 0 };
describe("checkEscalation", () => {
  it.each([
    "cho tôi gặp nhân viên", "Cho gap nguoi that di", "tôi muốn nói chuyện với tổng đài viên",
    "chuyển cho người thật giùm", "cho anh nói chuyện với người thật", "kêu ai đó gọi lại cho tôi",
  ])("xin gặp người: %s", text => { expect(checkEscalation({ ...base, text })?.to).toBe("CS"); });
  it("hỏi có phải người thật không → không chuyển", () => { expect(checkEscalation({ ...base, text: "em là người thật hay máy vậy?" })).toBeNull(); });
  it("khiếu nại → CS", () => { expect(checkEscalation({ ...base, text: "tôi muốn khiếu nại" })?.to).toBe("CS"); });
  it("muốn rời → Retention", () => { expect(checkEscalation({ ...base, text: "thôi tôi không dùng loa momo nữa" })?.to).toBe("RETENTION"); });
  it("nghi gian lận → Risk", () => { expect(checkEscalation({ ...base, text: "có ai dán đè mã QR của tôi" })?.to).toBe("RISK"); });
  it("không hiểu 2 lần → CS", () => { expect(checkEscalation({ text: "abc", misunderstandCount: 2 })?.reason).toMatch(/không hiểu/); });
  it("tiền vượt ngưỡng → CS thanh toán", () => { expect(checkEscalation({ ...base, text: "khoản 6 triệu chưa về", amount: 6_000_000 })?.to).toBe("CS_PAYMENT"); });
  it("bình thường → null", () => { expect(checkEscalation({ ...base, text: "loa nhà tôi không kêu" })).toBeNull(); });
  it("'đừng gọi nữa' không phải chuyển người", () => { expect(checkEscalation({ ...base, text: "đừng gọi nữa" })).toBeNull(); });
  it.each(["loa không dùng được nữa em ơi", "em hướng dẫn để chị làm nha", "điều kiện gì vậy em", "chị kiên nhẫn chờ rồi", "khách nói không dùng QR nữa", "chị muốn nói chuyện với người nhà đã"])
    ("không chuyển nhầm: %s", text => { expect(checkEscalation({ ...base, text })).toBeNull(); });
  it("CR-B#2: hỏi tiền rút về ngân hàng → không chuyển Retention", () => {
    expect(checkEscalation({ ...base, text: "tiền rút chuyển sang ngân hàng chưa em" })).toBeNull();
    expect(checkEscalation({ ...base, text: "khách chuyển sang ngân hàng rồi mà loa không báo" })).toBeNull();
  });
  it("đổi sang loa ngân hàng → Retention", () => {
    expect(checkEscalation({ ...base, text: "tôi chuyển sang dùng loa ngân hàng" })?.to).toBe("RETENTION");
    expect(checkEscalation({ ...base, text: "chắc chuyển sang loa của ngân hàng thôi" })?.to).toBe("RETENTION");
  });
  it("1.000.001đ → CS_PAYMENT, 1.000.000đ thì không", () => {
    expect(checkEscalation({ ...base, text: "ok", amount: 1_000_001 })?.to).toBe("CS_PAYMENT");
    expect(checkEscalation({ ...base, text: "ok", amount: 1_000_000 })).toBeNull();
  });
});

describe("tín hiệu trực tiếp trong lượt merchant", () => {
  it.each([
    ["khách chuyển 1,5 triệu", 1_500_000],
    ["tiền 1 triệu 200 nghìn", 1_200_000],
    ["khoản 1.000.001 đồng", 1_000_001],
    ["khách chuyển hai triệu", 2_000_000],
    ["mua loa mới hai triệu", undefined],
    ["tiền về chưa, CCCD 1234", undefined],
    ["giao dịch 2 triệu hay 250 nghìn nhỉ", undefined],
  ])("lấy số tiền khai rõ: %s", (text, amount) => expect(reportedPaymentAmount(text)).toBe(amount));
  it("nhận opt-out trực tiếp và giữ câu nhắc số liên hệ riêng", () => {
    expect(isExplicitDoNotCall("Thôi khỏi gọi tôi nữa nha")).toBe(true);
    expect(isExplicitDoNotCall("lần sau đừng gọi cho nhân viên cửa hàng")).toBe(false);
  });
});
