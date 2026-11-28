import type { DatabaseSync } from "node:sqlite";
import { CONFIG, slaFor, type Dossier, type EnrichResult, type HandoffResult, type RuleConfig, type Sentiment } from "@mca/shared";
import { SEED_QUALITY } from "./quality.js";

/** Chất lượng 29/11: past AI calls with varied topics and results, so Nhật ký, Dashboard and Insight read like a running operation.
 * Rules (controller 29/11):
 * - Each call fits its merchant's state: an offline speaker today, a SIM still N days from expiry, a closed incident, falling transactions.
 * - At most 2 proactive calls per merchant in 30 days. Proactive calls go only to merchants with no seeded proactive call; other merchants get inbound calls only.
 * - No two calls share a minute. Times follow the purpose window: device and incident 08–21, check-ins 08–17 (VN time).
 * - Calls only: no touchpoints or care events, so no group or score moves (the profile reads neither calls nor tickets).
 * - Not the 3 hero merchants, not M4B-000009/10/14, no do-not-call or holdout merchant for outbound calls.
 * Scores come from quality.json (gen-quality.ts, Haiku), never from the LLM at reset. */
type Line = ["a" | "m", string];
interface Ticket { to: "FO" | "TELESALE" | "CS_PAYMENT"; label: string; reason: string; summary: string; dossier: Omit<Dossier, "merchantId" | "storeName" | "label" | "callId">; takenAfterMin: number; done?: { afterMin: number; result: HandoffResult; note: string } }
/** `at`: HH:MM VN on `daysAgo`; "" = during the closed incident INC-2026-1028-02; `afterOffline`: minutes after the speaker went offline (the call is about that outage). */
export interface ExtraCall { id: string; merchantId: string; daysAgo: number; at: string; afterOffline?: number; direction: "outbound" | "inbound"; trigger: string; reason: string; issue: EnrichResult["issue"]; action: string;
  selfService: NonNullable<EnrichResult["selfServiceOutcome"]>; needsHuman: boolean; sentiment: Sentiment; satisfaction: number | null; summary: string; lines: Line[]; ticket?: Ticket }

const OUT = "Dạ em là Mai, trợ lý tổng đài tự động của MoMo";
const IN_HELLO = `${OUT}, em nghe đây ạ.`;
const VERIFY = (sal: string) => `Dạ để xem thông tin, ${sal} đọc giúp em 4 số cuối căn cước công dân nha.`;
const RATE = (sal: string) => `Dạ ${sal} thấy yên tâm ở mức mấy trên 5 ạ?`;

export const EXTRA_CALLS: ExtraCall[] = [
  { id: "CALL-X01", merchantId: "M4B-000001", daysAgo: 9, at: "10:20", direction: "outbound", trigger: "nurturing", reason: "Hỏi thăm định kỳ", issue: "none", action: "Hướng dẫn xem lịch sử giao dịch trong ứng dụng",
    selfService: "succeeded", needsHuman: false, sentiment: "positive", satisfaction: 5, summary: "Chị Ba cho biết loa báo tiền ổn định; được hướng dẫn xem lịch sử giao dịch trong ứng dụng và tự xem được.",
    lines: [["a", `${OUT}, em gọi hỏi thăm chị Ba bên quán bánh về loa báo tiền ạ. Chị có tiện nghe máy một chút không ạ?`], ["m", "Ừ em nói đi, chị đang rảnh."],
      ["a", "Dạ dạo này loa bên mình báo tiền có đều không chị?"], ["m", "Đều em, khách quét là nó đọc liền. Mà chị muốn xem lại tiền hôm qua thì xem ở đâu?"],
      ["a", "Dạ chị mở ứng dụng MoMo, vào mục Lịch sử giao dịch, chọn ngày hôm qua là thấy hết ạ."], ["m", "À đây rồi, thấy rồi em, dễ ghê."], ["a", RATE("chị")], ["m", "Năm em."], ["a", "Dạ em cảm ơn chị Ba, chúc quán mình đắt hàng ạ."]] },
  { id: "CALL-X02", merchantId: "M4B-000004", daysAgo: 12, at: "15:35", direction: "outbound", trigger: "nurturing", reason: "Hỏi thăm định kỳ", issue: "none", action: "Ghi nhận trải nghiệm",
    selfService: "not_attempted", needsHuman: false, sentiment: "positive", satisfaction: 5, summary: "Anh Hà hài lòng với loa, khách quét đều được đọc tiền; không cần hỗ trợ thêm.",
    lines: [["a", `${OUT}, em gọi hỏi thăm anh Hà bên quán bún bò về loa báo tiền ạ. Anh có tiện nghe máy không ạ?`], ["m", "Được em."],
      ["a", "Dạ loa bên mình dạo này đọc tiền có ổn không anh?"], ["m", "Ổn lắm, trưa đông khách mà nó đọc không sót cái nào."],
      ["a", "Dạ vậy là tốt quá. Anh có cần em hỗ trợ thêm việc gì không ạ?"], ["m", "Không em, vậy là được rồi."], ["a", RATE("anh")], ["m", "Năm."], ["a", "Dạ em cảm ơn anh Hà, chúc quán mình buôn bán thuận lợi ạ."]] },
  { id: "CALL-X03", merchantId: "M4B-000006", daysAgo: 6, at: "09:50", direction: "outbound", trigger: "nurturing", reason: "Hỏi thăm định kỳ", issue: "soundbox", action: "Hướng dẫn tăng âm lượng loa",
    selfService: "succeeded", needsHuman: false, sentiment: "positive", satisfaction: 4, summary: "Anh Mai thấy loa đọc nhỏ; được hướng dẫn bấm nút tăng âm lượng, người nhà làm giúp và loa đã to hơn.",
    lines: [["a", `${OUT}, em gọi hỏi thăm anh Mai bên tiệm bánh về loa báo tiền ạ. Anh có tiện nghe máy không ạ?`], ["m", "Ừ, mà cái loa nó đọc nhỏ quá em, ồn là không nghe."],
      ["a", "Dạ anh bấm nút có dấu cộng trên đầu loa vài lần là loa đọc to lên ạ."], ["m", "Anh không rành mấy cái nút này, để anh gọi đứa cháu."], ["a", "Dạ em chờ ạ."],
      ["m", "Rồi nó bấm rồi, giờ nghe rõ hơn rồi em."], ["a", "Dạ vậy là ổn rồi anh. Anh thấy yên tâm ở mức mấy trên 5 ạ?"], ["m", "Bốn em."], ["a", "Dạ em cảm ơn anh Mai, chúc tiệm mình đông khách ạ."]] },
  { id: "CALL-X04", merchantId: "M4B-000002", daysAgo: 21, at: "14:10", direction: "outbound", trigger: "sim_expiring", reason: "Sim loa sắp hết hạn", issue: "soundbox", action: "Gia hạn sim loa 3 tháng, trừ ví MoMo",
    selfService: "not_attempted", needsHuman: false, sentiment: "positive", satisfaction: 5, summary: "Sim loa của anh An sắp hết hạn; anh đồng ý gia hạn 3 tháng trừ ví MoMo, AI gia hạn xong ngay trong cuộc gọi.",
    lines: [["a", `${OUT}, em gọi cho anh An bên Cà phê Góc Phố vì sim của loa báo tiền sắp hết hạn ạ.`], ["m", "Vậy hả em, hết thì loa không đọc nữa đúng không?"],
      ["a", `Dạ đúng rồi anh. ${VERIFY("anh")}`], ["m", "{last4}."], ["a", "Dạ em cảm ơn anh. Gói 3 tháng là 45 nghìn đồng, trừ vào ví MoMo của quán. Anh đồng ý gia hạn không ạ?"],
      ["m", "Ừ em gia hạn giúp anh luôn."], ["a", "Dạ em đã gia hạn xong, loa dùng tiếp bình thường anh nhé."], ["a", RATE("anh")], ["m", "Năm em, nhanh gọn."], ["a", "Dạ em cảm ơn anh An ạ."]] },
  { id: "CALL-X05", merchantId: "M4B-000003", daysAgo: 1, at: "", afterOffline: 45, direction: "outbound", trigger: "soundbox_offline_while_selling", reason: "Loa mất kết nối trong lúc quán đang bán", issue: "soundbox", action: "Hướng dẫn cắm lại nguồn, hẹn khởi động lại từ xa và chuyển kỹ thuật nếu chưa lên",
    selfService: "failed", needsHuman: false, sentiment: "neutral", satisfaction: 4, summary: "Loa của chị Hồng mất kết nối; chị cắm lại nguồn không được. AI hẹn khởi động lại loa từ xa, nếu vẫn chưa lên sẽ chuyển nhân viên kỹ thuật ghé quán.",
    lines: [["a", `${OUT}, em gọi cho chị Hồng bên tạp hóa vì loa báo tiền của mình đang mất kết nối ạ.`], ["m", "Ừ đúng rồi em, nãy giờ khách chuyển khoản mà nó im re."],
      ["a", "Dạ chị rút dây nguồn của loa ra, chờ mười giây rồi cắm lại giúp em nha."], ["m", "Chị cắm lại rồi, đèn có sáng mà vẫn không đọc."],
      ["a", "Dạ em sẽ thử khởi động lại loa từ xa giúp chị. Nếu loa vẫn chưa lên, em chuyển nhân viên kỹ thuật ghé quán kiểm tra ạ."], ["m", "Ừ, có gì gọi chị, buổi sáng chị ở quán."],
      ["a", "Dạ em ghi nhận buổi sáng. Trong lúc chờ chị xem tiền về trong ứng dụng MoMo giúp em nha."], ["a", RATE("chị")], ["m", "Bốn em."], ["a", "Dạ em cảm ơn chị Hồng ạ."]] },
  { id: "CALL-X06", merchantId: "M4B-000028", daysAgo: 1, at: "", afterOffline: 125, direction: "outbound", trigger: "soundbox_offline_while_selling", reason: "Loa mất kết nối trong lúc quán đang bán", issue: "soundbox", action: "Ghi nhận mất điện khu vực, hẹn kiểm tra lại khi có điện",
    selfService: "not_attempted", needsHuman: false, sentiment: "neutral", satisfaction: null, summary: "Loa của anh Sơn mất kết nối do khu vực cúp điện; anh sẽ bật lại loa khi có điện, AI hướng dẫn xem tiền về trong ứng dụng trong lúc chờ.",
    lines: [["a", `${OUT}, em gọi cho anh Sơn bên Hải sản Biển Xanh vì loa báo tiền của mình đang mất kết nối ạ.`], ["m", "Ờ khu này cúp điện từ sáng em ơi, cái gì cũng tắt hết."],
      ["a", "Dạ em hiểu rồi anh. Khi có điện lại anh bật loa lên, loa sẽ tự kết nối lại ạ."], ["m", "Vậy giờ khách chuyển khoản thì sao em?"],
      ["a", "Dạ tiền vẫn về ví bình thường, anh xem trong mục Lịch sử giao dịch của ứng dụng MoMo nha."], ["m", "Ừ được rồi, có điện anh bật lại."], ["a", "Dạ em cảm ơn anh Sơn, nếu có điện mà loa vẫn chưa đọc thì anh gọi tổng đài giúp em nha."]] },
  { id: "CALL-X07", merchantId: "M4B-000026", daysAgo: 8, at: "14:40", direction: "outbound", trigger: "nurturing", reason: "Hỏi thăm định kỳ", issue: "soundbox", action: "Hẹn nhân viên kỹ thuật đến tiệm xử lý wifi yếu",
    selfService: "failed", needsHuman: true, sentiment: "negative", satisfaction: 3, summary: "Anh Chi phàn nàn loa đọc trễ giờ tan tầm do wifi yếu; anh không tự đổi mạng được, AI hẹn nhân viên kỹ thuật đến tiệm.",
    lines: [["a", `${OUT}, em gọi hỏi thăm anh Chi bên tiệm bánh ngọt về loa báo tiền ạ.`], ["m", "Em hỏi đúng lúc, chiều tan tầm đông khách là nó đọc trễ, khách đứng chờ mà anh bực lắm."],
      ["a", "Dạ em xin lỗi anh. Em thấy loa đang kết nối nhưng mạng wifi yếu. Anh thử để loa gần cục phát wifi hơn giúp em nha."], ["m", "Anh dời rồi mà vẫn vậy, anh không biết đổi mạng gì đâu."],
      ["a", "Dạ em hẹn nhân viên kỹ thuật ghé tiệm chuyển loa sang dùng sim cho ổn định, anh tiện ngày mai không ạ?"], ["m", "Ừ mai đi, buổi sáng nha."], ["a", "Dạ em đã hẹn buổi sáng, nhân viên sẽ gọi anh trước ạ."], ["a", RATE("anh")], ["m", "Ba thôi em."], ["a", "Dạ em cảm ơn anh Chi, em ghi nhận để xử lý cho anh ạ."]],
    ticket: { to: "FO", label: "B", reason: "Loa đọc trễ giờ cao điểm do wifi yếu", summary: "Wifi tại tiệm yếu, loa đọc trễ giờ tan tầm. Chuyển loa sang dùng sim, hẹn buổi sáng.",
      dossier: { issue: "Loa đọc trễ giờ cao điểm, wifi tại tiệm yếu", tried: ["Kiểm tra trạng thái loa", "Hướng dẫn dời loa gần cục phát wifi"], whyFailed: "Dời loa vẫn trễ, chủ tiệm không tự đổi mạng được", nextStep: "Ghé tiệm chuyển loa sang dùng sim", contact: "Anh Chi · buổi sáng" },
      takenAfterMin: 120, done: { afterMin: 1260, result: "fixed_on_site", note: "Đã chuyển loa sang dùng sim, thử 5 giao dịch đều đọc ngay" } } },
  { id: "CALL-X08", merchantId: "M4B-000011", daysAgo: 2, at: "10:30", direction: "outbound", trigger: "nurturing", reason: "Hỏi thăm định kỳ", issue: "none", action: "Ghi nhận trải nghiệm",
    selfService: "not_attempted", needsHuman: false, sentiment: "neutral", satisfaction: 4, summary: "Anh Nam cho biết loa dùng ổn, chỉ mong loa đọc chậm hơn một chút; AI ghi nhận góp ý.",
    lines: [["a", `${OUT}, em gọi hỏi thăm anh Nam bên siêu thị mini An Phúc về loa báo tiền ạ. Anh có tiện nghe máy không ạ?`], ["m", "Ừ, có gì không em?"],
      ["a", "Dạ em hỏi thăm loa bên mình dạo này đọc tiền có ổn không anh?"], ["m", "Thì cũng được, mà nó đọc nhanh quá, mấy bà lớn tuổi nghe không kịp."],
      ["a", "Dạ em ghi nhận góp ý của anh để bên em cải thiện giọng đọc ạ."], ["m", "Ừ vậy thôi em."], ["a", RATE("anh")], ["m", "Bốn."], ["a", "Dạ em cảm ơn anh Nam ạ."]] },
  { id: "CALL-X09", merchantId: "M4B-000020", daysAgo: 5, at: "13:20", direction: "outbound", trigger: "nurturing", reason: "Hỏi thăm định kỳ", issue: "none", action: "Ghi nhận trải nghiệm",
    selfService: "not_attempted", needsHuman: false, sentiment: "positive", satisfaction: 5, summary: "Anh Bảo hài lòng, loa đọc đủ giờ cơm trưa đông khách; không cần hỗ trợ.",
    lines: [["a", `${OUT}, em gọi hỏi thăm anh Bảo bên Cơm văn phòng Bếp Nhỏ về loa báo tiền ạ.`], ["m", "Ừ em, trưa nay đông mà loa đọc đều lắm."],
      ["a", "Dạ vậy là tốt quá anh. Anh có cần em hỗ trợ gì thêm không ạ?"], ["m", "Không, ổn hết."], ["a", RATE("anh")], ["m", "Năm."], ["a", "Dạ em cảm ơn anh Bảo, chúc quán mình đông khách ạ."]] },
  { id: "CALL-X10", merchantId: "M4B-000021", daysAgo: 11, at: "09:25", direction: "outbound", trigger: "nurturing", reason: "Hỏi thăm định kỳ", issue: "none", action: "Hướng dẫn xem báo cáo doanh thu theo tuần trong ứng dụng",
    selfService: "succeeded", needsHuman: false, sentiment: "positive", satisfaction: 5, summary: "Anh Ánh hỏi cách xem doanh thu theo tuần; được hướng dẫn mục báo cáo trong ứng dụng và tự xem được.",
    lines: [["a", `${OUT}, em gọi hỏi thăm anh Ánh bên Tiệm bánh Nắng về loa báo tiền ạ.`], ["m", "Loa ổn em. Mà anh muốn xem tổng tiền cả tuần thì xem sao?"],
      ["a", "Dạ anh vào ứng dụng MoMo, mục Doanh thu cửa hàng, chọn Theo tuần là thấy tổng ạ."], ["m", "À có rồi, tiện ghê, trước giờ anh cộng tay."], ["a", RATE("anh")], ["m", "Năm em."], ["a", "Dạ em cảm ơn anh Ánh ạ."]] },
  { id: "CALL-X11", merchantId: "M4B-000023", daysAgo: 4, at: "15:50", direction: "outbound", trigger: "nurturing", reason: "Hỏi thăm định kỳ", issue: "payment_status", action: "Tra giao dịch, xác nhận tiền đã về dù loa không đọc một lần",
    selfService: "not_attempted", needsHuman: false, sentiment: "neutral", satisfaction: 3, summary: "Anh Minh bực vì có lần loa không đọc khi khách chuyển khoản; AI tra thấy giao dịch đã về ví, giải thích và hướng dẫn kiểm tra trong ứng dụng.",
    lines: [["a", `${OUT}, em gọi hỏi thăm anh Minh bên nhà hàng Sông Việt về loa báo tiền ạ.`], ["m", "Hôm qua có khách chuyển khoản mà loa không đọc, anh phải cãi với khách đó em."],
      ["a", `Dạ em xin lỗi anh vì phiền vậy. Tiền của anh vẫn an toàn. ${VERIFY("anh")}`], ["m", "{last4}."], ["a", "Dạ em cảm ơn anh. Em thấy giao dịch tối qua đã về ví thành công, chỉ là loa lúc đó mất mạng vài giây nên không đọc ạ."],
      ["m", "Vậy lần sau sao anh biết?"], ["a", "Dạ anh xem mục Lịch sử giao dịch trong ứng dụng là chắc chắn nhất ạ. Loa hiện đang kết nối ổn định."], ["a", RATE("anh")], ["m", "Ba."], ["a", "Dạ em cảm ơn anh Minh, em ghi nhận để theo dõi loa cho nhà hàng mình ạ."]] },
  { id: "CALL-X12", merchantId: "M4B-000025", daysAgo: 10, at: "08:45", direction: "outbound", trigger: "nurturing", reason: "Hỏi thăm định kỳ", issue: "none", action: "Ghi nhận trải nghiệm",
    selfService: "not_attempted", needsHuman: false, sentiment: "neutral", satisfaction: 4, summary: "Chị Tám không rành ứng dụng, con chị lo phần chuyển khoản; loa vẫn đọc đều.",
    lines: [["a", `${OUT}, em gọi hỏi thăm chị Tám bên quán bánh canh về loa báo tiền ạ.`], ["m", "Chị không rành mấy cái đó đâu em, con chị nó lo."],
      ["a", "Dạ không sao chị. Chị cho em hỏi loa có đọc tiền khi khách chuyển khoản không ạ?"], ["m", "Có, nó đọc đều."], ["a", "Dạ vậy là ổn rồi chị. Chị thấy yên tâm ở mức mấy trên 5 ạ?"], ["m", "Bốn."], ["a", "Dạ em cảm ơn chị Tám ạ."]] },
  { id: "CALL-X13", merchantId: "M4B-000026", daysAgo: 13, at: "16:20", direction: "outbound", trigger: "nurturing", reason: "Hỏi thăm định kỳ", issue: "none", action: "Ghi nhận trải nghiệm",
    selfService: "not_attempted", needsHuman: false, sentiment: "positive", satisfaction: 5, summary: "Anh Chi khen loa đọc rõ, tiệm bánh dùng ổn định; không cần hỗ trợ.",
    lines: [["a", `${OUT}, em gọi hỏi thăm anh Chi bên tiệm bánh ngọt về loa báo tiền ạ.`], ["m", "Ổn em ơi, đọc rõ lắm, khách cũng thích."], ["a", "Dạ vậy là vui quá anh. Anh có cần em hỗ trợ gì thêm không ạ?"], ["m", "Không em."], ["a", RATE("anh")], ["m", "Năm."], ["a", "Dạ em cảm ơn anh Chi ạ."]] },
  { id: "CALL-X14", merchantId: "M4B-000024", daysAgo: 7, at: "10:05", direction: "outbound", trigger: "nurturing", reason: "Hỏi thăm định kỳ", issue: "none", action: "Hướng dẫn thêm nhân viên xem thông báo tiền về",
    selfService: "succeeded", needsHuman: false, sentiment: "positive", satisfaction: 5, summary: "Anh Khôi muốn nhân viên ca tối cũng thấy tiền về; được hướng dẫn thêm nhân viên trong ứng dụng và đã tự thêm được.",
    lines: [["a", `${OUT}, em gọi hỏi thăm anh Khôi bên siêu thị tiện lợi Mộc An về loa báo tiền ạ.`], ["m", "Loa ổn. Mà anh muốn nhân viên ca tối cũng thấy tiền về trên điện thoại được không?"],
      ["a", "Dạ được anh. Anh vào ứng dụng MoMo, mục Quản lý nhân viên, chọn Thêm nhân viên rồi nhập số điện thoại của bạn ấy ạ."], ["m", "Rồi, anh thêm xong rồi."], ["a", RATE("anh")], ["m", "Năm."], ["a", "Dạ em cảm ơn anh Khôi ạ."]] },
  { id: "CALL-X15", merchantId: "M4B-000022", daysAgo: 15, at: "14:25", direction: "outbound", trigger: "nurturing", reason: "Hỏi thăm định kỳ", issue: "none", action: "Hướng dẫn tải sao kê giao dịch theo tháng",
    selfService: "succeeded", needsHuman: false, sentiment: "positive", satisfaction: 4, summary: "Anh Phong cần sao kê giao dịch theo tháng cho kế toán; được hướng dẫn tải trong ứng dụng.",
    lines: [["a", `${OUT}, em gọi hỏi thăm anh Phong bên chuỗi cà phê Phố Xanh về loa báo tiền ạ.`], ["m", "Loa ổn em. Kế toán bên anh cần sao kê tháng, lấy ở đâu em?"],
      ["a", "Dạ anh vào mục Doanh thu cửa hàng, chọn tháng, rồi bấm Xuất sao kê là ứng dụng gửi file vào email ạ."], ["m", "Ok để anh làm, được rồi đó."], ["a", RATE("anh")], ["m", "Bốn."], ["a", "Dạ em cảm ơn anh Phong ạ."]] },
  { id: "CALL-X16", merchantId: "M4B-000013", daysAgo: 2, at: "15:15", direction: "outbound", trigger: "nurturing", reason: "Hỏi thăm định kỳ", issue: "none", action: "Ghi nhận trải nghiệm",
    selfService: "not_attempted", needsHuman: false, sentiment: "positive", satisfaction: 5, summary: "Anh Linh cho biết loa ở chi nhánh dùng ổn, nhân viên quen thao tác; không cần hỗ trợ.",
    lines: [["a", `${OUT}, em gọi hỏi thăm anh Linh bên nhà thuốc Gia An về loa báo tiền ạ.`], ["m", "Ổn em, nhân viên quầy quen rồi."], ["a", "Dạ vậy là tốt quá. Anh có cần em hỗ trợ thêm gì không ạ?"], ["m", "Không có gì."], ["a", RATE("anh")], ["m", "Năm."], ["a", "Dạ em cảm ơn anh Linh ạ."]] },
  // inbound: the merchant calls the hotline (never counted as proactive care)
  { id: "CALL-X17", merchantId: "M-000002", daysAgo: 27, at: "", direction: "inbound", trigger: "inbound", reason: "Merchant gọi tổng đài", issue: "payment_status", action: "Thông báo sự cố đồng bộ giao dịch, xác nhận tiền vẫn về ví",
    selfService: "not_attempted", needsHuman: false, sentiment: "neutral", satisfaction: 4, summary: "Chị Châu thấy giao dịch không hiện trên ứng dụng; AI báo đang có sự cố đồng bộ, tiền vẫn về ví đủ và sẽ hiện lại khi khắc phục xong.",
    lines: [["a", IN_HELLO], ["m", "Em ơi sao từ sáng khách chuyển khoản mà ứng dụng không hiện giao dịch?"],
      ["a", "Dạ MoMo đang có sự cố đồng bộ giao dịch lên ứng dụng, đội kỹ thuật đang khắc phục ạ. Tiền của chị vẫn an toàn."], ["a", VERIFY("chị")], ["m", "{last4}."],
      ["a", "Dạ em cảm ơn chị. Các giao dịch sáng nay vẫn về ví đủ, chỉ chưa hiện trong lịch sử. Khi khắc phục xong sẽ hiện lại đầy đủ ạ."], ["m", "Vậy là tiền không mất hả em?"], ["a", "Dạ không mất ạ, chị yên tâm."], ["a", RATE("chị")], ["m", "Bốn."], ["a", "Dạ em cảm ơn chị Châu ạ."]] },
  { id: "CALL-X18", merchantId: "M-000004", daysAgo: 2, at: "18:40", direction: "inbound", trigger: "inbound", reason: "Merchant gọi tổng đài", issue: "soundbox", action: "Gửi đường dẫn tự gia hạn sim loa",
    selfService: "not_attempted", needsHuman: false, sentiment: "positive", satisfaction: 5, summary: "Chị Hà hỏi gia hạn sim loa vì loa báo sắp hết hạn; chị muốn tự làm, AI gửi đường dẫn gia hạn trong ứng dụng.",
    lines: [["a", IN_HELLO], ["m", "Em ơi loa nó báo sim sắp hết hạn, chị gia hạn sao em?"], ["a", VERIFY("chị")], ["m", "{last4}."],
      ["a", "Dạ em cảm ơn chị. Sim loa của mình còn vài ngày nữa hết hạn. Em gia hạn giúp chị luôn, hay chị muốn tự làm trong ứng dụng ạ?"], ["m", "Để chị tự làm, tối nay rảnh chị làm."],
      ["a", "Dạ em đã gửi đường dẫn gia hạn vào ứng dụng MoMo của chị, chị bấm vào là làm được ngay ạ."], ["a", RATE("chị")], ["m", "Năm em."], ["a", "Dạ em cảm ơn chị Hà ạ."]] },
  { id: "CALL-X19", merchantId: "M-000014", daysAgo: 6, at: "11:30", direction: "inbound", trigger: "inbound", reason: "Merchant gọi tổng đài", issue: "soundbox", action: "Báo giá gia hạn sim, gửi đường dẫn tự gia hạn",
    selfService: "not_attempted", needsHuman: false, sentiment: "neutral", satisfaction: 4, summary: "Chị Linh hỏi giá gia hạn sim loa; AI báo giá các gói và gửi đường dẫn, chị sẽ tự gia hạn trước hạn.",
    lines: [["a", IN_HELLO], ["m", "Cho chị hỏi gia hạn sim loa bao nhiêu tiền em?"], ["a", VERIFY("chị")], ["m", "{last4}."],
      ["a", "Dạ em cảm ơn chị. Gói 3 tháng 45 nghìn đồng, gói 12 tháng 150 nghìn đồng ạ. Sim của salon mình còn gần một tháng nữa."], ["m", "Ừ để chị tính, gần hết chị làm."],
      ["a", "Dạ em gửi đường dẫn vào ứng dụng để chị gia hạn khi tiện ạ."], ["a", RATE("chị")], ["m", "Bốn."], ["a", "Dạ em cảm ơn chị Linh ạ."]] },
  { id: "CALL-X20", merchantId: "M4B-000019", daysAgo: 3, at: "19:20", direction: "inbound", trigger: "inbound", reason: "Merchant gọi tổng đài", issue: "payment_status", action: "Tạo yêu cầu bộ phận chăm sóc thanh toán kiểm tra khoản chưa về",
    selfService: "not_attempted", needsHuman: true, sentiment: "negative", satisfaction: 3, summary: "Anh Thảo báo khách chuyển 1.250.000 đồng chưa về ví; AI tra không thấy giao dịch, tạo yêu cầu bộ phận chăm sóc thanh toán kiểm tra trong 30 phút.",
    lines: [["a", IN_HELLO], ["m", "Khách chuyển một triệu hai trăm năm mươi nghìn mà anh chưa thấy tiền đâu hết em."], ["a", `Dạ tiền của anh vẫn an toàn. ${VERIFY("anh")}`], ["m", "{last4}."],
      ["a", "Dạ em cảm ơn anh. Em chưa thấy khoản một triệu hai trăm năm mươi nghìn đồng trong giao dịch gần đây của cửa hàng ạ."], ["m", "Khách đưa màn hình chuyển thành công rồi mà."],
      ["a", "Dạ em đã chuyển bộ phận chăm sóc thanh toán kiểm tra ngay, trong 30 phút sẽ có người gọi lại anh. Anh giữ giúp em ảnh màn hình của khách nha."], ["m", "Ừ nhanh giùm anh."], ["a", "Dạ em cảm ơn anh Thảo, em ghi nhận rồi ạ."]],
    ticket: { to: "CS_PAYMENT", label: "A", reason: "Khách chuyển tiền, merchant chưa nhận", summary: "Khách chuyển 1.250.000 đồng, chưa thấy giao dịch. Merchant có ảnh màn hình của khách.",
      dossier: { issue: "Khách chuyển 1.250.000 đồng, merchant chưa nhận tiền", tried: ["Tra giao dịch gần đây của cửa hàng"], whyFailed: "Không thấy giao dịch tương ứng", nextStep: "Đối soát với ngân hàng của khách, gọi lại merchant", contact: "Anh Thảo" },
      takenAfterMin: 8, done: { afterMin: 26, result: "done_for_merchant", note: "Đã đối soát, giao dịch bị treo phía ngân hàng của khách, đã về ví sau khi đồng bộ lại" } } },
  { id: "CALL-X21", merchantId: "M-000021", daysAgo: 9, at: "18:25", direction: "inbound", trigger: "inbound", reason: "Merchant gọi tổng đài", issue: "payment_status", action: "Tra giao dịch, xác nhận tiền đã về ví",
    selfService: "not_attempted", needsHuman: false, sentiment: "positive", satisfaction: 5, summary: "Merchant hỏi khoản 35 nghìn đồng khách vừa chuyển; AI tra thấy đã về ví thành công.",
    lines: [["a", IN_HELLO], ["m", "Em ơi khách vừa chuyển ba mươi lăm nghìn, về chưa em?"], ["a", `Dạ tiền của mình vẫn an toàn. ${VERIFY("anh")}`], ["m", "{last4}."],
      ["a", "Dạ em cảm ơn anh. Khoản ba mươi lăm nghìn đồng vừa rồi đã về ví thành công ạ."], ["m", "À ok, cảm ơn em."], ["a", RATE("anh")], ["m", "Năm."], ["a", "Dạ em cảm ơn anh ạ."]] },
  { id: "CALL-X22", merchantId: "M-000023", daysAgo: 5, at: "10:45", direction: "inbound", trigger: "inbound", reason: "Merchant gọi tổng đài", issue: "account_hkd", action: "Hướng dẫn cập nhật thông tin hộ kinh doanh, gửi đường dẫn",
    selfService: "succeeded", needsHuman: false, sentiment: "positive", satisfaction: 5, summary: "Chủ tiệm may vừa có giấy phép hộ kinh doanh, hỏi cách cập nhật; được hướng dẫn và tự gửi hồ sơ trong ứng dụng.",
    lines: [["a", IN_HELLO], ["m", "Chị mới làm giấy phép hộ kinh doanh, giờ cập nhật trên MoMo sao em?"],
      ["a", "Dạ chị vào ứng dụng MoMo, mục Thông tin cửa hàng, chọn Cập nhật hộ kinh doanh, chụp giấy phép và nhập mã số thuế ạ. Em gửi đường dẫn vào ứng dụng cho chị luôn."],
      ["m", "Rồi chị bấm vào đây… chụp xong rồi, nó báo đang chờ duyệt."], ["a", "Dạ vậy là chị gửi xong rồi, thường một đến ba ngày làm việc sẽ duyệt ạ."], ["a", RATE("chị")], ["m", "Năm em."], ["a", "Dạ em cảm ơn chị ạ."]] },
  { id: "CALL-X23", merchantId: "M-000020", daysAgo: 12, at: "14:55", direction: "inbound", trigger: "inbound", reason: "Merchant gọi tổng đài", issue: "account_hkd", action: "Chuyển nhân viên tư vấn nâng cấp hộ kinh doanh",
    selfService: "not_attempted", needsHuman: true, sentiment: "neutral", satisfaction: 4, summary: "Chủ tiệm bánh muốn nâng cấp hộ kinh doanh để xuất hóa đơn cho khách sỉ nhưng giấy tờ chưa đủ; AI chuyển nhân viên tư vấn gọi lại.",
    lines: [["a", IN_HELLO], ["m", "Chị muốn nâng lên hộ kinh doanh để xuất hóa đơn cho khách sỉ, làm sao em?"],
      ["a", "Dạ chị cần giấy phép hộ kinh doanh và mã số thuế. Chị có sẵn chưa ạ?"], ["m", "Mã số thuế có rồi, giấy phép đang làm, chị không biết điền mấy mục kia."],
      ["a", "Dạ em chuyển nhân viên tư vấn gọi lại hướng dẫn chị từng mục, thời gian xử lý từ 3 đến 7 ngày làm việc ạ. Chị tiện nghe máy giờ nào ạ?"], ["m", "Buổi sáng em."],
      ["a", "Dạ em đã ghi buổi sáng, nhân viên sẽ gọi chị ạ."], ["a", RATE("chị")], ["m", "Bốn."], ["a", "Dạ em cảm ơn chị ạ."]],
    ticket: { to: "TELESALE", label: "A", reason: "Nâng cấp hộ kinh doanh", summary: "Muốn nâng cấp hộ kinh doanh để xuất hóa đơn, giấy phép đang làm, cần hướng dẫn điền hồ sơ.",
      dossier: { issue: "Nâng cấp hộ kinh doanh để xuất hóa đơn cho khách sỉ", tried: ["Giải thích giấy tờ cần chuẩn bị"], whyFailed: "Giấy phép đang làm, chủ tiệm cần hướng dẫn từng mục", nextStep: "Gọi buổi sáng hướng dẫn điền hồ sơ khi có giấy phép", contact: "Buổi sáng" },
      takenAfterMin: 70, done: { afterMin: 2880, result: "merchant_guided", note: "Đã hướng dẫn điền hồ sơ, chủ tiệm tự gửi khi có giấy phép" } } },
  { id: "CALL-X24", merchantId: "M-000013", daysAgo: 4, at: "17:35", direction: "inbound", trigger: "inbound", reason: "Merchant gọi tổng đài", issue: "soundbox", action: "Kiểm tra loa và giao dịch, xác nhận loa không bỏ sót",
    selfService: "not_attempted", needsHuman: false, sentiment: "neutral", satisfaction: 4, summary: "Merchant thấy tiền về ít hơn, lo loa bỏ sót; AI kiểm tra loa kết nối tốt và giao dịch ghi nhận đủ, số giao dịch giảm do đường trước quán đang sửa.",
    lines: [["a", IN_HELLO], ["m", "Dạo này chị thấy loa báo tiền ít hẳn, có phải loa bỏ sót không em?"], ["a", VERIFY("chị")], ["m", "{last4}."],
      ["a", "Dạ em cảm ơn chị. Loa đang kết nối tốt, giao dịch nào về loa cũng đã đọc. Tuần này cửa hàng có ít giao dịch hơn mọi tuần ạ."], ["m", "À, đường trước nhà đang sửa, khách ít ghé thật."],
      ["a", "Dạ vậy loa vẫn hoạt động bình thường chị yên tâm. Khi nào chị cần xem lại tiền về thì vào mục Lịch sử giao dịch nha."], ["a", RATE("chị")], ["m", "Bốn."], ["a", "Dạ em cảm ơn chị ạ."]] },
  { id: "CALL-X25", merchantId: "M-000027", daysAgo: 7, at: "16:45", direction: "inbound", trigger: "inbound", reason: "Merchant gọi tổng đài", issue: "complaint", action: "Kiểm tra giao dịch, ghi nhận lo ngại khách giảm",
    selfService: "not_attempted", needsHuman: false, sentiment: "negative", satisfaction: 2, summary: "Chủ siêu thị bực vì doanh thu chuyển khoản giảm gần một nửa, nghi loa lỗi và nhắc chuyển sang loa ngân hàng; AI xác nhận giao dịch ghi nhận đủ.",
    lines: [["a", IN_HELLO], ["m", "Tiền chuyển khoản tuần này giảm gần một nửa, loa bên em có vấn đề gì không? Bên ngân hàng mời chị dùng loa của họ đó."],
      ["a", `Dạ em xin lỗi vì chị lo lắng. ${VERIFY("chị")}`], ["m", "{last4}."],
      ["a", "Dạ em cảm ơn chị. Em kiểm tra thì giao dịch nào về ví cũng được ghi nhận và loa đã đọc, không bị sót ạ. Tuần này số khách chuyển khoản ít hơn tuần trước."],
      ["m", "Vậy là do khách ít chứ không phải loa hả? Chị vẫn thấy lạ."], ["a", "Dạ đúng rồi chị, em ghi nhận để bên em theo dõi thêm cho cửa hàng mình ạ."], ["a", RATE("chị")], ["m", "Hai thôi."], ["a", "Dạ em cảm ơn chị đã góp ý ạ."]] },
  { id: "CALL-X26", merchantId: "M-000028", daysAgo: 1, at: "12:40", direction: "inbound", trigger: "inbound", reason: "Merchant gọi tổng đài", issue: "payment_status", action: "Hướng dẫn xem giao dịch trong ngày",
    selfService: "succeeded", needsHuman: false, sentiment: "positive", satisfaction: 5, summary: "Chủ bếp hỏi cách xem tổng tiền chuyển khoản trong ngày; được hướng dẫn và tự xem được.",
    lines: [["a", IN_HELLO], ["m", "Em chỉ chị xem tổng tiền khách chuyển hôm nay với."], ["a", "Dạ chị vào ứng dụng MoMo, mục Doanh thu cửa hàng, chọn Hôm nay là thấy tổng tiền và từng giao dịch ạ."],
      ["m", "Thấy rồi em, được đó."], ["a", RATE("chị")], ["m", "Năm."], ["a", "Dạ em cảm ơn chị ạ."]] },
  { id: "CALL-X27", merchantId: "M4B-000018", daysAgo: 3, at: "10:15", direction: "outbound", trigger: "first_txn_check", reason: "Đã gắn loa nhưng chưa có giao dịch đầu tiên", issue: "none", action: "Hướng dẫn nhận tiền thử khi tiệm mở cửa",
    selfService: "not_attempted", needsHuman: false, sentiment: "positive", satisfaction: 5, summary: "Anh Hân đã gắn loa nhưng tiệm giặt tuần sau mới khai trương; AI hướng dẫn cách nhận tiền thử để loa đọc khi mở cửa.",
    lines: [["a", `${OUT}, em gọi cho anh Hân bên tiệm giặt Mây vì loa đã gắn xong mà cửa hàng chưa có giao dịch nào ạ.`], ["m", "À tiệm anh tuần sau mới khai trương em."],
      ["a", "Dạ vậy hôm khai trương anh nhờ người nhà chuyển thử một nghìn đồng vào mã thanh toán ở quầy, loa sẽ đọc ngay để anh yên tâm ạ."], ["m", "Ok, để hôm đó anh thử."], ["a", RATE("anh")], ["m", "Năm em."], ["a", "Dạ em chúc tiệm mình khai trương thuận lợi ạ."]] },
  { id: "CALL-X28", merchantId: "M4B-000015", daysAgo: 2, at: "09:30", direction: "outbound", trigger: "map_reminder", reason: "Nhắc gắn loa vào cửa hàng", issue: "soundbox", action: "Gửi đường dẫn hướng dẫn gắn loa từng bước",
    selfService: "not_attempted", needsHuman: false, sentiment: "neutral", satisfaction: 4, summary: "Anh Tâm đã nhận loa nhưng chưa gắn vào cửa hàng vì chưa biết cách; AI gửi đường dẫn hướng dẫn từng bước, anh hẹn tối nay làm.",
    lines: [["a", `${OUT}, em gọi nhắc anh Tâm bên quán chay Bình An gắn loa vào cửa hàng để loa đọc tiền ạ.`], ["m", "Anh nhận loa rồi mà chưa biết gắn sao em."],
      ["a", "Dạ em gửi vào ứng dụng MoMo của anh đường dẫn hướng dẫn từng bước, chỉ cần quét mã dưới đáy loa là xong ạ."], ["m", "Ừ để tối nay đóng quán anh làm."],
      ["a", "Dạ nếu anh làm chưa được thì gọi tổng đài, em hướng dẫn tiếp ạ."], ["a", RATE("anh")], ["m", "Bốn."], ["a", "Dạ em cảm ơn anh Tâm ạ."]] },
  { id: "CALL-X29", merchantId: "M4B-000027", daysAgo: 16, at: "11:05", direction: "outbound", trigger: "nurturing", reason: "Hỏi thăm định kỳ", issue: "account_hkd", action: "Hướng dẫn cập nhật tên doanh nghiệp trên MoMo",
    selfService: "succeeded", needsHuman: false, sentiment: "positive", satisfaction: 5, summary: "Anh Đạt cần đổi tên hiển thị theo tên doanh nghiệp mới; được hướng dẫn và tự gửi yêu cầu cập nhật trong ứng dụng.",
    lines: [["a", `${OUT}, em gọi hỏi thăm anh Đạt bên nhà thuốc Sức Sống về loa báo tiền ạ.`], ["m", "Loa ổn em. Bên anh mới đổi tên công ty, tên trên MoMo đổi sao em?"],
      ["a", "Dạ anh vào mục Thông tin cửa hàng, chọn Cập nhật thông tin doanh nghiệp, tải giấy phép mới lên là được ạ. Thường một đến ba ngày làm việc sẽ duyệt."], ["m", "Rồi anh gửi rồi đó."], ["a", RATE("anh")], ["m", "Năm."], ["a", "Dạ em cảm ơn anh Đạt ạ."]] },
  { id: "CALL-X30", merchantId: "M-000026", daysAgo: 8, at: "18:50", direction: "inbound", trigger: "inbound", reason: "Merchant gọi tổng đài", issue: "payment_status", action: "Tra giao dịch, xác nhận tiền đã về ví",
    selfService: "not_attempted", needsHuman: false, sentiment: "positive", satisfaction: 5, summary: "Chủ tạp hóa hỏi khoản 35 nghìn đồng khách chuyển lúc chiều; AI tra thấy đã về ví thành công.",
    lines: [["a", IN_HELLO], ["m", "Lúc chiều khách chuyển ba mươi lăm nghìn mà chị lỡ không nghe loa, về chưa em?"], ["a", `Dạ tiền của mình vẫn an toàn. ${VERIFY("chị")}`], ["m", "{last4}."],
      ["a", "Dạ em cảm ơn chị. Khoản ba mươi lăm nghìn đồng chiều nay đã về ví thành công ạ."], ["m", "Vậy được rồi, cảm ơn em."], ["a", RATE("chị")], ["m", "Năm."], ["a", "Dạ em cảm ơn chị ạ."]] },
  { id: "CALL-X31", merchantId: "M-000016", daysAgo: 10, at: "15:05", direction: "inbound", trigger: "inbound", reason: "Merchant gọi tổng đài", issue: "none", action: "Hướng dẫn xem doanh thu theo ca nhân viên",
    selfService: "succeeded", needsHuman: false, sentiment: "positive", satisfaction: 5, summary: "Chủ quán cà phê muốn xem tiền chuyển khoản theo từng ca; được hướng dẫn lọc theo giờ trong ứng dụng và tự làm được.",
    lines: [["a", IN_HELLO], ["m", "Em ơi anh muốn xem tiền chuyển khoản ca sáng với ca chiều riêng ra thì sao?"],
      ["a", "Dạ anh vào mục Doanh thu cửa hàng, chọn Lọc theo giờ, đặt từ 6 giờ đến 14 giờ cho ca sáng, rồi đổi giờ cho ca chiều ạ."], ["m", "À được, thấy rồi, tiện quá."], ["a", RATE("anh")], ["m", "Năm."], ["a", "Dạ em cảm ơn anh ạ."]] },
  { id: "CALL-X32", merchantId: "M-000009", daysAgo: 6, at: "08:35", direction: "inbound", trigger: "inbound", reason: "Merchant gọi tổng đài", issue: "soundbox", action: "Kiểm tra loa, hướng dẫn đặt mã thanh toán ở quầy",
    selfService: "not_attempted", needsHuman: false, sentiment: "neutral", satisfaction: 4, summary: "Chủ tiệm bánh mì lo loa chưa đọc lần nào; AI kiểm tra loa kết nối tốt, cửa hàng chưa có giao dịch, hướng dẫn đặt mã thanh toán ở quầy cho khách quét.",
    lines: [["a", IN_HELLO], ["m", "Chị gắn loa mấy hôm rồi mà chưa nghe nó đọc lần nào, có hư không em?"],
      ["a", "Dạ em kiểm tra thì loa đang kết nối tốt ạ. Cửa hàng mình chưa có khoản chuyển khoản nào nên loa chưa đọc."], ["m", "À, khách toàn trả tiền mặt."],
      ["a", "Dạ chị đặt tấm mã thanh toán ngay quầy, khách quét là loa đọc liền ạ."], ["m", "Ừ để chị dán lên."], ["a", RATE("chị")], ["m", "Bốn."], ["a", "Dạ em cảm ơn chị ạ."]] },
  { id: "CALL-X33", merchantId: "M-000022", daysAgo: 4, at: "09:20", direction: "inbound", trigger: "inbound", reason: "Merchant gọi tổng đài", issue: "soundbox", action: "Báo hạn sim, gửi đường dẫn tự gia hạn",
    selfService: "not_attempted", needsHuman: false, sentiment: "neutral", satisfaction: 4, summary: "Chủ siêu thị thấy loa báo sim sắp hết hạn; AI xác nhận còn hơn ba tuần và gửi đường dẫn để tự gia hạn khi tiện.",
    lines: [["a", IN_HELLO], ["m", "Loa nó báo sim sắp hết hạn, có gấp không em?"], ["a", VERIFY("anh")], ["m", "{last4}."],
      ["a", "Dạ em cảm ơn anh. Sim của loa còn hơn ba tuần nữa ạ. Em gửi đường dẫn vào ứng dụng để anh gia hạn khi tiện."], ["m", "Ừ cuối tháng anh làm."], ["a", RATE("anh")], ["m", "Bốn."], ["a", "Dạ em cảm ơn anh ạ."]] },
  { id: "CALL-X34", merchantId: "M-000006", daysAgo: 10, at: "18:05", direction: "inbound", trigger: "inbound", reason: "Merchant gọi tổng đài", issue: "complaint", action: "Kiểm tra giao dịch, ghi nhận ý định ngừng dùng loa",
    selfService: "not_attempted", needsHuman: false, sentiment: "negative", satisfaction: 2, summary: "Anh Hưng bực vì doanh thu chuyển khoản giảm mạnh, nói tính bỏ loa; AI kiểm tra giao dịch ghi nhận đủ, loa không bỏ sót.",
    lines: [["a", IN_HELLO], ["m", "Tiền chuyển khoản tháng này giảm quá, anh tính bỏ cái loa luôn đó em."], ["a", `Dạ em xin lỗi vì anh không hài lòng. ${VERIFY("anh")}`], ["m", "{last4}."],
      ["a", "Dạ em cảm ơn anh. Em kiểm tra thì khoản nào về ví loa cũng đã đọc, không bị sót ạ. Số khách chuyển khoản tháng này ít hơn tháng trước."], ["m", "Thì vậy, anh vẫn thấy không đáng."],
      ["a", "Dạ em ghi nhận góp ý của anh để bên em theo dõi thêm cho siêu thị mình ạ."], ["a", RATE("anh")], ["m", "Hai."], ["a", "Dạ em cảm ơn anh Hưng ạ."]] },
];

const HOUR = 3_600_000, DAY = 24 * HOUR;
/** HH:MM Vietnam time on the day `daysAgo` days before `now`, as an ISO instant. */
export function vnAt(now: Date, daysAgo: number, hhmm: string): string {
  const vn = new Date(now.getTime() + 7 * HOUR - daysAgo * DAY), [h, m] = hhmm.split(":").map(Number);
  return new Date(Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), vn.getUTCDate(), h! - 7, m!)).toISOString();
}
/** `minutes` after `from`; outside the 08–21 window (incidents, devices) it moves to 08:00 VN + `minutes` of the next day. */
function inWindowAfter(from: string, minutes: number): string {
  const t = new Date(Date.parse(from) + minutes * 60_000), vnHour = (t.getUTCHours() + 7) % 24;
  if (vnHour >= 8 && vnHour < 21) return t.toISOString();
  const vn = new Date(t.getTime() + 7 * HOUR + (vnHour >= 21 ? DAY : 0));
  return new Date(Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), vn.getUTCDate(), 1, minutes)).toISOString(); // 08:00 VN + the same offset: two shifted calls never share a minute
}
const speak = (l: Line) => (l[0] === "a" ? 3 + Math.round(l[1].length * 0.08) : 4 + Math.round(l[1].length * 0.06)); // seconds a line takes, pause included

/** Writes EXTRA_CALLS (+ lines + the tickets they opened): one read, one write script. Called at the end of seed(); `{last4}` becomes the merchant's own digits (the public view masks them). */
export function seedCallHistoryExtra(db: DatabaseSync, now: Date, cfg: RuleConfig = CONFIG): void {
  const read = db.prepare(`SELECT m.id, m.id_last4 AS l, m.store_name AS s, (SELECT min(offline_since) FROM devices d WHERE d.merchant_id = m.id AND d.online = 0) AS down,
    (SELECT started_at FROM incidents WHERE id = 'INC-2026-1028-02') AS inc FROM merchants m WHERE m.id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(EXTRA_CALLS.map(c => c.merchantId))) as { id: string; l: string; s: string; down: string | null; inc: string | null }[];
  const ms = new Map(read.map(r => [r.id, r])), incident = read[0]?.inc ? { s: read[0].inc } : undefined;
  const calls: unknown[][] = [], lines: unknown[][] = [], tickets: unknown[][] = [];
  for (const c of EXTRA_CALLS) {
    const m = ms.get(c.merchantId); if (!m) continue;
    const down = m.down;
    const start = c.at ? vnAt(now, c.daysAgo, c.at) : c.afterOffline !== undefined ? down && inWindowAfter(down, c.afterOffline) : incident && inWindowAfter(incident.s, 90);
    if (!start || start >= now.toISOString()) continue;
    let t = Date.parse(start);
    for (const [i, l] of c.lines.entries()) { lines.push([c.id, i, l[0] === "a" ? "agent" : "merchant", l[1].replaceAll("{last4}", m.l), new Date(t).toISOString()]); t += speak(l) * 1000; }
    const end = new Date(t).toISOString(), q = SEED_QUALITY[c.id];
    calls.push([c.id, c.merchantId, c.direction, c.trigger, c.reason, start, end, c.lines.length, c.issue, c.action, c.selfService === "succeeded" ? 1 : 0, c.selfService, c.needsHuman ? 1 : 0, c.summary, c.sentiment, c.satisfaction, end,
      q ? JSON.stringify(q) : null, 1, 0, "seed", "{}"]);
    if (c.ticket) {
      const k = c.ticket, sla = slaFor(k.to, cfg), created = Date.parse(end) + 60_000, at = (min: number) => new Date(created + min * 60_000).toISOString();
      const by = k.to === "FO" ? "BÙI MINH KHANG" : k.to === "TELESALE" ? "LÂM GIA HÂN" : "TRẦN BẢO VY";
      const dossier: Dossier = { ...k.dossier, merchantId: c.merchantId, storeName: m.s, label: k.label, callId: c.id };
      const doneAt = k.done && at(k.done.afterMin) < now.toISOString() ? at(k.done.afterMin) : null;
      tickets.push([c.merchantId, c.id, k.to, k.reason, k.summary, at(0), at(k.to === "TELESALE" && k.reason === "Nâng cấp hộ kinh doanh" ? 7 * 1440 : sla.minutes), sla.escalateTo, at(k.takenAfterMin), by,
        doneAt, doneAt && by, doneAt && k.done!.note, doneAt && k.done!.result, doneAt ? "done" : "taken", "normal", JSON.stringify(dossier)]);
    }
  }
  // one script = one round trip on a remote DB; the JSON is our own seed data, quoted as an SQL literal
  const sqls: string[] = [];
  const ins = (sql: string, rows: unknown[][], n: number) => { if (rows.length) sqls.push(`${sql} SELECT ${Array.from({ length: n }, (_, k) => `json_extract(value, '$[${k}]')`).join(", ")} FROM json_each('${JSON.stringify(rows).replaceAll("'", "''")}') ORDER BY key;`); };
  ins(`INSERT INTO calls(id, merchant_id, direction, "trigger", reason, started_at, ended_at, seq, issue, action_taken, self_resolved, self_service_outcome, needs_human, summary, sentiment, satisfaction, finished_at,
    quality, ended, dnc_requested, source, agent_state)`, calls, 22);
  ins("INSERT INTO call_lines(call_id, idx, role, text, at)", lines, 5);
  ins(`INSERT INTO handoffs(merchant_id, call_id, to_team, reason, summary, created_at, sla_due_at, escalate_to, taken_at, taken_by, done_at, done_by, done_note, done_result, status, priority, dossier)`, tickets, 17);
  if (sqls.length) db.exec(sqls.join("\n"));
}
