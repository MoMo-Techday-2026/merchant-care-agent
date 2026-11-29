// Quyết định 2: the browser voice (fallback when the server voice fails) reads abbreviations as words too.
// Same table as shared/src/spoken.ts (the server TTS); the Hub imports only types from @mca/shared, so spoken.test.ts keeps the two identical.
const W = (abbr: string) => new RegExp(`(?<![\\p{L}\\d])${abbr}(?![\\p{L}\\d])`, "gu");
export const SPOKEN: [RegExp, string][] = [
  [W("CCCD"), "căn cước công dân"], [W("CMND"), "chứng minh nhân dân"], [W("[Ee]-?KYC"), "xác thực bằng căn cước gắn chip"],
  [W("mã OTP"), "mã xác thực"], [W("OTP"), "mã xác thực"], [W("mã PIN"), "mã bảo mật"], [W("PIN"), "mã bảo mật"],
  [W("mã QR động"), "mã thanh toán có sẵn số tiền"], [W("mã QR"), "mã thanh toán"], [W("QR"), "mã thanh toán"],
  [W("SIM"), "sim"], [W("HKD"), "hộ kinh doanh"], [W("ĐKKD"), "đăng ký kinh doanh"], [W("MST"), "mã số thuế"],
  [W("FO"), "nhân viên MoMo đến tận quán"], [W("CSKH"), "chăm sóc khách hàng"], [W("CS"), "bộ phận chăm sóc khách hàng"],
  [W("STK"), "số tài khoản"], [W("TK"), "tài khoản"], [W("SĐT"), "số điện thoại"], [W("GD"), "giao dịch"], [W("NH"), "ngân hàng"],
  [W("MID"), "mã cửa hàng"], [W("M4B"), "mục dành cho chủ quán"], [W("AI"), "trợ lý tự động"], [W("Telesale"), "bộ phận chăm sóc khách hàng"],
  [W("TP\\.? ?HCM|TP\\. Hồ Chí Minh"), "Thành phố Hồ Chí Minh"], [W("HCM"), "Hồ Chí Minh"], [W("TP\\."), "thành phố"],
  [W("VNĐ|VND"), "đồng"], [/(\d)\s?đ(?![\p{L}\d])/gu, "$1 đồng"], [/(\d)\s?k(?![\p{L}\d])/gu, "$1 nghìn"],
  [W("[Oo]nline"), "có mạng"], [W("[Oo]ffline"), "mất mạng"],
];
export const spokenText = (text: string): string => SPOKEN.reduce((t, [re, say]) => t.replace(re, say), text);
