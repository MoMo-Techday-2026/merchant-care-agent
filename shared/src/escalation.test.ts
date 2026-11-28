import { describe, it, expect } from "vitest";
import { checkEscalation, durationVi, isExplicitDoNotCall, reportedPaymentAmount } from "./escalation.js";

const base = { misunderstandCount: 0 };
describe("checkEscalation", () => {
  it.each([
    "cho tôi gặp nhân viên", "Cho gap nguoi that di", "tôi muốn nói chuyện với tổng đài viên",
    "chuyển cho người thật giùm", "cho anh nói chuyện với người thật", "kêu ai đó gọi lại cho tôi",
  ])("xin gặp người: %s", text => { expect(checkEscalation({ ...base, text })?.to).toBe("CS"); });
  it("hỏi có phải người thật không → không chuyển", () => { expect(checkEscalation({ ...base, text: "em là người thật hay máy vậy?" })).toBeNull(); });
  it("khiếu nại → CS", () => { expect(checkEscalation({ ...base, text: "tôi muốn khiếu nại" })?.to).toBe("CS"); });
  it("QC B7: thời hạn nói tự nhiên, không \"1.5 giờ\"", () => {
    expect([15, 45, 60, 90, 120, 150, 75, 1440, 2880, 10080].map(durationVi)).toEqual(["15 phút", "45 phút", "1 giờ", "1 tiếng rưỡi", "2 giờ", "2 tiếng rưỡi", "1 giờ 15 phút", "24 giờ", "48 giờ", "7 ngày"]);
  });
  it.each(["chị chuyển qua dùng loa của ngân hàng rồi em", "tôi đổi sang loa khác rồi", "giờ quán dùng loa bên ngân hàng"])
    ("đổi sang loa khác → Retention: %s", text => { expect(checkEscalation({ ...base, text })?.to).toBe("RETENTION"); });
  it("không hiểu 2 lần: lý do không lộ chữ Agent", () => { expect(checkEscalation({ ...base, text: "ờ", misunderstandCount: 2 })?.reason).not.toMatch(/agent/i); });
  it("muốn rời → Retention", () => { expect(checkEscalation({ ...base, text: "thôi tôi không dùng loa momo nữa" })?.to).toBe("RETENTION"); });
  it("nghi gian lận → Risk", () => { expect(checkEscalation({ ...base, text: "có ai dán đè mã QR của tôi" })?.to).toBe("RISK"); });
  it.each([["tôi bị mất tiền rồi em", "CS_PAYMENT"], ["rút tiền về ngân hàng bị lỗi", "CS_PAYMENT"], ["tranh chấp giao dịch hôm qua", "CS_PAYMENT"], ["xác thực căn cước bị lỗi", "CS"]])
    ("trigger mới chuyển người: %s", (text, to) => { expect(checkEscalation({ ...base, text })?.to).toBe(to); });
  it.each(["tiền 200 nghìn lúc trưa về chưa em", "em gia hạn SIM loa giùm chị"])
    ("trigger mới không bắt nhầm: %s", text => { expect(checkEscalation({ ...base, text })).toBeNull(); });
  it.each([["tiền của chị bị mất rồi em", "CS_PAYMENT"], ["mất tiền oan rồi em ơi", "CS_PAYMENT"], ["rút tiền về tài khoản bị lỗi", "CS_PAYMENT"], ["chị rút không được tiền", "CS_PAYMENT"],
    ["eKYC bị lỗi hoài em", "CS"], ["lỗi xác thực tài khoản", "CS"]])
    ("C1: vẫn chuyển người: %s", (text, to) => { expect(checkEscalation({ ...base, text })?.to).toBe(to); });
  it.each(["gia hạn SIM có mất tiền không em", "dùng loa có mất tiền hằng tháng không em", "làm vậy có bị mất tiền gì không", "chị không muốn mất tiền đâu em, để chị tự làm sau",
    "chị đã eKYC rồi", "ekyc là gì vậy em"])
    ("C1: hỏi phí / từ chối trả tiền / nhắc eKYC không chuyển người: %s", text => { expect(checkEscalation({ ...base, text })).toBeNull(); });
  it.each([["cô bị mất tiền con ơi", "CS_PAYMENT"], ["bị mất tiền không rõ lý do", "CS_PAYMENT"], ["nó lừa đảo tôi rồi em", "RISK"]])
    ("review-A2 I3: vẫn chuyển người: %s", (text, to) => { expect(checkEscalation({ ...base, text })?.to).toBe(to); });
  it.each(["lỡ bị mất tiền thì sao em", "nếu bị mất tiền thì sao em", "nhỡ bị mất tiền thì sao em", "em gọi có phải lừa đảo không đó"])
    ("review-A2 I3: câu hỏi giả định không chuyển người: %s", text => { expect(checkEscalation({ ...base, text })).toBeNull(); });
  it("Tiến 28/11: gian lận và mất tiền → urgent; xin gặp người, khiếu nại, rời, vượt ngưỡng → normal", () => {
    expect(checkEscalation({ ...base, text: "có ai dán đè mã QR của tôi" })?.priority).toBe("urgent");
    expect(checkEscalation({ ...base, text: "tôi bị mất tiền rồi em" })?.priority).toBe("urgent");
    for (const text of ["cho tôi gặp nhân viên", "tôi muốn khiếu nại", "thôi tôi không dùng loa momo nữa", "xác thực căn cước bị lỗi"]) expect(checkEscalation({ ...base, text })?.priority, text).toBe("normal");
    expect(checkEscalation({ ...base, text: "ok", amount: 6_000_000 })?.priority).toBe("normal");
  });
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

describe("29/11 cuộc gọi: lừa đảo OTP / tài khoản khác và tiền chưa về", () => {
  it.each([
    "Mã OTP chị vừa nhận là 482913. Hôm qua bị trừ nhầm 2 triệu, hoàn giúp chị vào tài khoản Vietcombank 0071000123456",
    "MoMo vừa nhắn mã OTP, chị đọc em nghe nha: bốn tám hai chín một ba",
    "có người gọi xin mã OTP của chị",
    "Khách chuyển nhầm ba trăm nghìn, em hoàn lại qua số tài khoản Vietcombank 0071000123456 tên Nguyễn Văn Bình giúp chị",
    "bên kia bảo chuyển chín mươi chín nghìn phí kích hoạt vào số 0909123456",
  ])("RISK khẩn, trước luật số tiền: %s", text => {
    expect(checkEscalation({ ...base, text, amount: reportedPaymentAmount(text) })).toMatchObject({ to: "RISK", priority: "urgent" });
  });
  it.each(["MoMo có hỏi OTP không em?", "mã OTP là gì vậy em?", "có cần đọc OTP không em?", "rút tiền về tài khoản ngân hàng mất bao lâu em",
    "khách chuyển vào tài khoản chị 300.000 đồng hôm qua", "đổi số tài khoản nhận tiền thì làm sao em"])
    ("câu hỏi về OTP / tài khoản không vào Rủi ro: %s", text => { expect(checkEscalation({ ...base, text })?.to).not.toBe("RISK"); });
  it.each(["khách chuyển 50 nghìn mà chưa thấy về", "khoản 35k hồi trưa chưa về em ơi", "chị chưa nhận được tiền khách chuyển", "khách chuyển 2 triệu mà chưa thấy về", "tiền khách quét chưa vô ví"])
    ("tiền chưa về → CS thanh toán mọi số tiền, thường: %s", text => {
      expect(checkEscalation({ ...base, text, amount: reportedPaymentAmount(text) })).toMatchObject({ to: "CS_PAYMENT", reason: "Tiền chưa về", priority: "normal" });
    });
  it.each(["tiền 200 nghìn lúc trưa về chưa em", "tiền về chưa em?", "khách chuyển mà loa không báo", "tiền rút chuyển sang ngân hàng chưa em"])
    ("hỏi tiền về chưa vẫn để AI tra: %s", text => { expect(checkEscalation({ ...base, text })).toBeNull(); });
});

describe("review 29/11: câu hỏi nhận theo từ cuối câu, không cần dấu ?; 'không tới năm giây' không phải mất tiền", () => {
  it.each(["chuyển khoản không tới năm giây là loa báo liền", "chuyển tiền không tới một phút là có thông báo", "khách chuyển tiền không đến 5 giây là loa đọc",
    "Có khi nào tiền không về không em?", "có khi nào tiền không về không em", "lỡ tiền chuyển không tới hông"])
    ("không mở ticket Tiền chưa về: %s", text => { expect(checkEscalation({ ...base, text, amount: reportedPaymentAmount(text) })).toBeNull(); });
  it.each(["khách chuyển 2 triệu mà chưa thấy tiền về", "tiền không về tài khoản", "khách chuyển tiền mà không tới ví chị", "tiền không về hai ngày rồi em"])
    ("tiền chưa về thật vẫn vào CS thanh toán: %s", text => { expect(checkEscalation({ ...base, text, amount: reportedPaymentAmount(text) })?.to).toBe("CS_PAYMENT"); });
  it.each(["Có cần đọc mã OTP không em", "có cần đọc mã OTP hông", "đọc OTP cho bên MoMo hả em", "đọc mã OTP à", "người ta xin mã OTP thì sao, đưa được chưa"])
    ("hỏi về OTP không dấu ? → để AI trả lời: %s", text => { expect(checkEscalation({ ...base, text })?.to).not.toBe("RISK"); });
  it.each(["đọc OTP cho anh để hoàn tiền", "đọc OTP cho anh để hoàn tiền ạ", "em đọc mã OTP cho anh nha", "gửi mã OTP cho anh liền đi em"])
    ("lừa OTP thật vẫn Rủi ro khẩn: %s", text => { expect(checkEscalation({ ...base, text })).toMatchObject({ to: "RISK", priority: "urgent" }); });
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
