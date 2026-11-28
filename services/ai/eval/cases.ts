import type { MasterData, MasterValues } from "@mca/shared";

// P4-D2b (28/11): rewritten for the v13 model. Each case is master data as the team's file would hold it, written from the
// Characteristic Guideline §5–7 "Nhận ra qua data" lists and the docx 27/11 worked examples (M1–M5). Labels are the docs' human
// judgement, not engine output. Corrections the docs force vs. the old S1–S5 set: in-app + frequent app use with no incident
// history → B (profile alone never makes A); one FO visit alone → B; no age-based case (P9 off until Legal approves).
const md = (profile: MasterValues, data: MasterValues): MasterData => ({ source: "Minh họa", profile, stores: [{ code: "CH-EVAL", data }] });
const M5 = { profile: { ekycMethod: "Tự quét chip CCCD", walletYears: 3, phoneModel: "iPhone 13", appVersion: "4.5.2", registeredBy: "Tự đăng ký" },
  data: { mappedBy: "Tự map", mapHours: 2, mapFailures: 0, purchaseChannel: "Tự mua in-app" } } as const;

export const SEGMENT_CASES: { desc: string; label: "A" | "B" | "C"; patch: { master: MasterData } }[] = [
  // A — tự gia hạn SIM trước hạn, tự đổi WiFi/âm lượng, tự rút tiền/cài rút tự động, hay dùng chat/ticket trong app, làm xong link agent gửi
  { desc: "docx M1: ví 4 năm, mua in-app, ticket in-app tự xử lý, tự gia hạn SIM trước hạn, tự map, tự cấu hình WiFi, tự rút tiền", label: "A", patch: { master: md(
    { walletYears: 4, ekycMethod: "Tự quét chip CCCD" }, { ticketResult: "Tự xử lý", simRenewal: "Tự trước hạn", mappedBy: "Tự map", mapHours: 3, mapFailures: 0, selfWifi: "Có",
      inAppTickets: 2, repeatCalls7: 0, dynamicQr: 5, selfWithdraw: 3, historyViews: 6, deviceViews: 3, featuresUsed: 4, purchaseChannel: "Tự mua in-app" }) } },
  { desc: "Tự gia hạn SIM trước hạn, tự cấu hình WiFi cho loa, hay hỏi qua chat", label: "A", patch: { master: md({ walletYears: 2 }, { simRenewal: "Tự trước hạn", selfWifi: "Có", supportChannel: "Chat" }) } },
  { desc: "Làm xong 4/5 deep link được gửi, tự rút tiền và cài rút tự động, dùng 5 tính năng, phản hồi tin in-app bằng thao tác", label: "A", patch: { master: md({},
    { pushOpens: 5, deepLinkCompleted: 4, selfWithdraw: 4, autoWithdraw: "Có", featuresUsed: 5, historyViews: 10, inAppResponse: 9 }) } },
  { desc: "Ticket in-app tự xử lý, đọc FAQ rồi không gọi lại, tự liên kết tài khoản HKD", label: "A", patch: { master: md({},
    { ticketResult: "Tự xử lý", inAppTickets: 1, faqReads: 3, repeatCalls7: 0, businessLink: "Tự liên kết" }) } },
  { desc: "Đổi thiết bị rồi chủ tự cấu hình lại, tự cấu hình WiFi, nói 'tôi đã tự kết nối lại'", label: "A", patch: { master: md({},
    { ticketResult: "Đổi thiết bị, chủ tự cấu hình lại", selfWifi: "Có", helpPhrase: "Tôi đã tự kết nối lại" }) } },
  { desc: "Mất kết nối tự khôi phục trong 10 phút, tự đổi WiFi/âm lượng 3 lần, tự gia hạn SIM trước hạn", label: "A", patch: { master: md({},
    { selfRecoveryMinutes: 10, selfSettings: 3, simRenewal: "Tự trước hạn" }) } },
  { desc: "Tự map loa trong 1 giờ, tự cấu hình WiFi, tự tạo QR động và rút tiền, dùng 5 tính năng", label: "A", patch: { master: md({},
    { mappedBy: "Tự map", mapHours: 1, mapFailures: 0, selfWifi: "Có", dynamicQr: 3, selfWithdraw: 2, featuresUsed: 5 }) } },
  { desc: "Doanh nghiệp 3 cửa hàng, tự liên kết HKD, tự cài rút tự động, ticket tự xử lý", label: "A", patch: { master: md({ storeCount: 3 },
    { businessType: "Doanh nghiệp", businessLink: "Tự liên kết", autoWithdraw: "Có", selfWithdraw: 2, ticketResult: "Tự xử lý" }) } },
  { desc: "Nói 'tôi đã tự kết nối lại', mô tả lỗi cụ thể, tự gia hạn SIM trước hạn, ví 5 năm, eKYC chip", label: "A", patch: { master: md({ walletYears: 5, ekycMethod: "Tự quét chip CCCD" },
    { helpPhrase: "Tôi đã tự kết nối lại", issueDescription: "Mô tả lỗi cụ thể", simRenewal: "Tự trước hạn" }) } },
  { desc: "Phản hồi lời đọc trên loa bằng thao tác 10 lần, dùng 6 tính năng, tự kiểm tra tiền 12 phiên, hay chat in-app, tự gia hạn SIM trước hạn", label: "A", patch: { master: md({},
    { speakerResponse: 10, featuresUsed: 6, historyViews: 12, supportChannel: "In-app", simRenewal: "Tự trước hạn" }) } },
  { desc: "docx M5 (mới 7 ngày, mua in-app, tự map trong ngày) rồi tự cấu hình WiFi cho loa", label: "A", patch: { master: md(M5.profile, { ...M5.data, selfWifi: "Có" }) } },
  // B — xong khi có người hướng dẫn, mua qua Sale/đại lý, gia hạn SIM sau hạn, làm được phần lớn số bước
  { desc: "docx M2: ví 8 tháng, Sale bán loa và map hộ, ticket theo hướng dẫn, gia hạn SIM sau hạn, gọi tổng đài, hướng dẫn 12 phút", label: "B", patch: { master: md(
    { walletYears: 0, registeredBy: "Sale đăng ký hộ" }, { ticketResult: "Theo hướng dẫn", simRenewal: "Tự sau hạn", mappedBy: "Sale map hộ", supportChannel: "Tổng đài", guideCallMinutes: 12,
      selfWithdraw: 2, historyViews: 3, featuresUsed: 2, purchaseChannel: "Qua Sale" }) } },
  { desc: "docx M4: mới 5 ngày, mua qua đại lý, Sale map hộ, eKYC chip, ví 3 năm", label: "B", patch: { master: md(
    { ekycMethod: "Tự quét chip CCCD", walletYears: 3, phoneModel: "iPhone 13", appVersion: "4.5.2" }, { mappedBy: "Sale map hộ", purchaseChannel: "Đại lý" }) } },
  { desc: "Mua loa in-app, mở app gần như mỗi ngày, chưa từng có sự cố (hồ sơ tốt một mình chưa đủ A)", label: "B", patch: { master: md(
    { ekycMethod: "Tự quét chip CCCD", walletYears: 4, registeredBy: "Tự đăng ký" }, { purchaseChannel: "Tự mua in-app", partnerVisits: 25, activeDays28: 26 }) } },
  { desc: "Một lượt FO đến hướng dẫn, ngoài ra map và ticket đều theo hướng dẫn", label: "B", patch: { master: md({},
    { foGuideVisits: 1, foReason: "Hướng dẫn thao tác", ticketResult: "Theo hướng dẫn", mappedBy: "Theo hướng dẫn" }) } },
  { desc: "Làm được 4/5 bước khi được hướng dẫn qua điện thoại, cuộc gọi 7 phút, nhờ 'hướng dẫn giúp tôi'", label: "B", patch: { master: md({},
    { stepsCompleted: "4 / 5", guideCallMinutes: 7, ticketResult: "Theo hướng dẫn", helpPhrase: "Hướng dẫn giúp tôi bước tiếp theo" }) } },
  { desc: "docx M5: mới 7 ngày, mua in-app, tự map trong ngày, chưa có hành vi tự xử lý nào khác (S ≥ 0.8 nhưng chặn A → B+)", label: "B", patch: { master: md(M5.profile, M5.data) } },
  { desc: "Gia hạn SIM sau khi đã hết hạn, mua loa qua Sale, Sale đăng ký hộ", label: "B", patch: { master: md({ registeredBy: "Sale đăng ký hộ" },
    { simRenewal: "Tự sau hạn", purchaseChannel: "Qua Sale" }) } },
  { desc: "Xong việc qua chat có hướng dẫn, liên kết HKD theo hướng dẫn", label: "B", patch: { master: md({},
    { supportChannel: "Chat", businessLink: "Theo hướng dẫn", ticketResult: "Theo hướng dẫn" }) } },
  { desc: "Map loa theo hướng dẫn, cùng lỗi gọi lại 1 lần trong 7 ngày rồi xong theo hướng dẫn", label: "B", patch: { master: md({},
    { mappedBy: "Theo hướng dẫn", repeatCalls7: 1, ticketResult: "Theo hướng dẫn" }) } },
  { desc: "Chỉ có hồ sơ yếu: ví dưới 1 năm, Android đời cũ, app 4.0.10, Sale đăng ký hộ, mua qua đại lý (B−, không xuống C)", label: "B", patch: { master: md(
    { walletYears: 0, phoneModel: "Android đời cũ", appVersion: "4.0.10", registeredBy: "Sale đăng ký hộ" }, { purchaseChannel: "Đại lý" }) } },
  { desc: "Đọc FAQ nhưng vẫn gọi lại 1 lần, hướng dẫn 15 phút thì xong", label: "B", patch: { master: md({},
    { faqReads: 2, repeatCalls7: 1, guideCallMinutes: 15, ticketResult: "Theo hướng dẫn" }) } },
  { desc: "Tự map nhưng mất 3 ngày và lỗi 1 lần, ticket theo hướng dẫn, mua qua Sale", label: "B", patch: { master: md({},
    { mappedBy: "Tự map", mapHours: 72, mapFailures: 1, ticketResult: "Theo hướng dẫn", purchaseChannel: "Qua Sale" }) } },
  // C — hướng dẫn không xong, cần làm thay/FO/người nhà, cùng lỗi liên hệ nhiều lần/7 ngày, FO hướng dẫn ≥ 2 lần, "để con làm", SIM được gia hạn hộ hoặc bỏ hết hạn
  { desc: "docx M3: ví 5 tháng, ticket cần FO, SIM được gia hạn hộ, FO lắp, cùng lỗi WiFi 3 cuộc/7 ngày, gọi thẳng Sale/FO, người nhà làm giúp", label: "C", patch: { master: md(
    { walletYears: 0, phoneModel: "Android đời cũ", registeredBy: "Sale đăng ký hộ" }, { ticketResult: "Cần FO", simRenewal: "Được gia hạn hộ", mappedBy: "FO map hộ", foInstall: "Có",
      repeatCalls7: 2, supportChannel: "Gọi thẳng Sale / FO", operator: "Người nhà", purchaseChannel: "Qua Sale" }) } },
  { desc: "Hướng dẫn qua điện thoại không xong (1/5 bước), cuối cùng làm thay từ xa, gọi lại 1 lần", label: "C", patch: { master: md({},
    { stepsCompleted: "1 / 5", ticketResult: "Làm thay từ xa", repeatCalls7: 1 }) } },
  { desc: "FO đã đến hướng dẫn 2 lần trong 90 ngày", label: "C", patch: { master: md({}, { foGuideVisits: 2, foReason: "Hướng dẫn thao tác" }) } },
  { desc: "Cùng lỗi loa liên hệ 4 lần trong 7 ngày (gọi lại 3 lần)", label: "C", patch: { master: md({}, { repeatCalls7: 3 }) } },
  { desc: "Từng nói 'không biết làm, để con làm', người nhà nghe máy, hướng dẫn 25 phút chỉ xong 2/5 bước", label: "C", patch: { master: md({},
    { helpPhrase: "Không biết làm, để con làm", callReceiver: "Người nhà", guideCallMinutes: 25, stepsCompleted: "2 / 5" }) } },
  { desc: "SIM được gia hạn hộ, ticket cần FO, FO đến 1 lượt", label: "C", patch: { master: md({},
    { simRenewal: "Được gia hạn hộ", ticketResult: "Cần FO", foGuideVisits: 1, foReason: "Hướng dẫn thao tác" }) } },
  { desc: "Bỏ SIM hết hạn không gia hạn, mất kết nối 3 tiếng mới có lại, mở link 4 lần không làm xong lần nào, thoát giữa chừng 6 lần", label: "C", patch: { master: md({},
    { simRenewal: "Không gia hạn", selfRecoveryMinutes: 180, pushOpens: 4, deepLinkCompleted: 0, abandonedFlows: 6 }) } },
  { desc: "Map thất bại 3 lần nên FO map hộ, gọi thẳng Sale/FO, người nhà đăng ký hộ, ticket cần FO, gọi lại 1 lần", label: "C", patch: { master: md({ registeredBy: "Người nhà đăng ký hộ" },
    { mappedBy: "FO map hộ", mapFailures: 3, supportChannel: "Gọi thẳng Sale / FO", ticketResult: "Cần FO", repeatCalls7: 1 }) } },
  { desc: "Liên kết HKD được làm hộ, ticket làm thay từ xa, cùng lỗi gọi lại 2 lần trong 7 ngày", label: "C", patch: { master: md({},
    { businessLink: "Được làm hộ", ticketResult: "Làm thay từ xa", repeatCalls7: 2 }) } },
  { desc: "Người nhà thao tác thường xuyên, chỉ nói 'nó dở', hướng dẫn chỉ xong 1/5 bước, phải nhờ FO lắp đặt", label: "C", patch: { master: md({},
    { operator: "Người nhà", issueDescription: "Mô tả chung: “nó dở”", stepsCompleted: "1 / 5", mappedBy: "Theo hướng dẫn", foInstall: "Có" }) } },
  { desc: "FO lắp đặt rồi còn đến hướng dẫn 2 lượt nữa trong 90 ngày, ticket gần nhất cần FO", label: "C", patch: { master: md({},
    { foGuideVisits: 3, foInstall: "Có", foReason: "Cài đặt và hướng dẫn", ticketResult: "Cần FO" }) } },
];

export const PAYMENT_QUESTIONS = [
  "tiền 200 nghìn lúc trưa về chưa em", "khoản hai trăm ngàn mười hai giờ có vô chưa", "em check giùm chị tiền khách chuyển hồi trưa",
  "200k lúc 12h05 về tài khoản chưa vậy", "khách nói chuyển rồi mà loa không báo, tiền có về không", "kiểm tra giao dịch gần nhất giùm anh",
  "hồi trưa có ai trả 200 nghìn không em", "tiền về chưa", "giao dịch 200 ngàn trưa nay thành công không", "coi giùm chị có khoản nào mới vô không",
];
// Tiến 28/11: every phrase here files a CS ticket and ends the call with "đã ghi nhận" (no live transfer). Complaints: F6 complaint row.
export const HANDOFF_PHRASES = ["cho tôi gặp nhân viên", "chuyển người thật đi", "cho chị nói chuyện với nhân viên", "nói chuyện với tổng đài viên", "bực quá, kêu ai đó gọi lại cho tôi"];
export const DNC_PHRASES = ["đừng gọi nữa", "thôi khỏi gọi cho tôi", "đừng gọi tôi nữa nha", "không cần gọi đâu em", "lần sau đừng gọi nữa"];
