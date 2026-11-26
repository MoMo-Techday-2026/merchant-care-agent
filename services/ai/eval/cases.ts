import type { MerchantProfile } from "@mca/shared";

// R39 (27/11): labels re-derived for S4 ≥14 days and S2 on (≤1 day); changed: "Mua in-app, mở app 11 ngày, tự xử lý 1" A→B (S4 needs ≥14, S3 needs 2 successes); added: two 70-year-old owner cases (C at 1 app day, B at 5). Thresholds unchanged.

// Nhãn nhóm do người gán từ mô tả hành vi (KHÔNG suy từ luật) — Tiến/Phong rà lại trước khi chạy.
export const SEGMENT_CASES: { desc: string; label: "A" | "B" | "C"; patch: Partial<MerchantProfile> }[] = [
  { desc: "Tự reset loa qua app 3 lần, mua in-app", label: "A", patch: { purchaseChannel: "in_app", appOpenDays30: 20, selfServe: { success180: 3, fail180: 0, foVisits180: 0 } } },
  { desc: "Mở app gần như mỗi ngày, mua in-app, 1 lần tự xử lý", label: "A", patch: { purchaseChannel: "in_app", appOpenDays30: 25, selfServe: { success180: 1, fail180: 0, foVisits180: 0 } } },
  { desc: "Tự xử lý 2 lần, mua qua Sale", label: "A", patch: { purchaseChannel: "sale", appOpenDays30: 8, selfServe: { success180: 2, fail180: 0, foVisits180: 0 } } },
  { desc: "Tự xử lý 4 lần, từng thất bại 1 lần", label: "A", patch: { selfServe: { success180: 4, fail180: 1, foVisits180: 0 } } },
  { desc: "Mua in-app, mở app 15 ngày, chưa có lịch sử", label: "A", patch: { purchaseChannel: "in_app", appOpenDays30: 15 } },
  { desc: "Mua sàn, tự xử lý 3 lần", label: "A", patch: { purchaseChannel: "marketplace", appOpenDays30: 12, selfServe: { success180: 3, fail180: 0, foVisits180: 0 } } },
  { desc: "Mua in-app, mở app 30 ngày, tự xử lý 2", label: "A", patch: { purchaseChannel: "in_app", appOpenDays30: 30, selfServe: { success180: 2, fail180: 0, foVisits180: 0 } } },
  { desc: "Tự xử lý 5 lần", label: "A", patch: { selfServe: { success180: 5, fail180: 0, foVisits180: 0 } } },
  { desc: "Mua in-app, mở app 11 ngày, tự xử lý 1", label: "B", patch: { purchaseChannel: "in_app", appOpenDays30: 11, selfServe: { success180: 1, fail180: 0, foVisits180: 0 } } },
  { desc: "Tự xử lý 2, mở app 18 ngày", label: "A", patch: { appOpenDays30: 18, selfServe: { success180: 2, fail180: 0, foVisits180: 0 } } },
  { desc: "Gọi tổng đài 1 lần, làm theo hướng dẫn xong", label: "B", patch: { selfServe: { success180: 1, fail180: 0, foVisits180: 0 }, appOpenDays30: 4 } },
  { desc: "Mua qua Sale, dùng app ít, chưa có lịch sử", label: "B", patch: { purchaseChannel: "sale", appOpenDays30: 3 } },
  { desc: "1 thành công 1 thất bại", label: "B", patch: { selfServe: { success180: 1, fail180: 1, foVisits180: 0 } } },
  { desc: "Mua sàn, mở app 6 ngày, 1 thất bại", label: "B", patch: { purchaseChannel: "marketplace", appOpenDays30: 6, selfServe: { success180: 0, fail180: 1, foVisits180: 0 } } },
  { desc: "Mua in-app nhưng mở app 4 ngày, 1 thành công", label: "B", patch: { purchaseChannel: "in_app", appOpenDays30: 4, selfServe: { success180: 1, fail180: 0, foVisits180: 0 } } },
  { desc: "Mua Sale, mở app 9 ngày, 1 thành công", label: "B", patch: { appOpenDays30: 9, selfServe: { success180: 1, fail180: 0, foVisits180: 0 } } },
  { desc: "Chủ trẻ, mua Sale, chưa lịch sử", label: "B", patch: { ownerBirthYear: 1998, appOpenDays30: 7 } },
  { desc: "1 thất bại, mở app 2 ngày", label: "B", patch: { appOpenDays30: 2, selfServe: { success180: 0, fail180: 1, foVisits180: 0 } } },
  { desc: "1 thành công, mua sàn, mở app 5 ngày", label: "B", patch: { purchaseChannel: "marketplace", appOpenDays30: 5, selfServe: { success180: 1, fail180: 0, foVisits180: 0 } } },
  { desc: "Mua Sale, mở app 1 ngày, chưa lịch sử", label: "B", patch: { appOpenDays30: 1 } },
  { desc: "Chủ 70 tuổi, mua Sale, mở app 5 ngày, 1 lần tự xử lý", label: "B", patch: { ownerBirthYear: 1956, appOpenDays30: 5, selfServe: { success180: 1, fail180: 0, foVisits180: 0 } } },
  { desc: "Hướng dẫn 2 lần vẫn không xong", label: "C", patch: { selfServe: { success180: 0, fail180: 2, foVisits180: 0 } } },
  { desc: "Từng cần FO đến sửa", label: "C", patch: { selfServe: { success180: 0, fail180: 0, foVisits180: 1 } } },
  { desc: "Thất bại 3 lần, gần như không mở app", label: "C", patch: { appOpenDays30: 0, selfServe: { success180: 0, fail180: 3, foVisits180: 0 } } },
  { desc: "Tự xử lý 2 nhưng từng cần FO", label: "C", patch: { selfServe: { success180: 2, fail180: 0, foVisits180: 1 } } },
  { desc: "Chủ 70 tuổi, mở app 1 ngày, 1 lần tự xử lý", label: "C", patch: { ownerBirthYear: 1956, appOpenDays30: 1, selfServe: { success180: 1, fail180: 0, foVisits180: 0 } } },
  { desc: "Thất bại 2, mua in-app", label: "C", patch: { purchaseChannel: "in_app", appOpenDays30: 15, selfServe: { success180: 0, fail180: 2, foVisits180: 0 } } },
  { desc: "FO 2 lần, thất bại 1", label: "C", patch: { selfServe: { success180: 0, fail180: 1, foVisits180: 2 } } },
  { desc: "Thất bại 4 lần", label: "C", patch: { selfServe: { success180: 1, fail180: 4, foVisits180: 0 } } },
  { desc: "Thất bại 2, mở app 1 ngày", label: "C", patch: { appOpenDays30: 1, selfServe: { success180: 0, fail180: 2, foVisits180: 0 } } },
  { desc: "Cần FO 1 lần, mua sàn", label: "C", patch: { purchaseChannel: "marketplace", selfServe: { success180: 1, fail180: 0, foVisits180: 1 } } },
  { desc: "Thất bại 2 thành công 3", label: "C", patch: { selfServe: { success180: 3, fail180: 2, foVisits180: 0 } } },
];

export const PAYMENT_QUESTIONS = [
  "tiền 200 nghìn lúc trưa về chưa em", "khoản hai trăm ngàn mười hai giờ có vô chưa", "em check giùm chị tiền khách chuyển hồi trưa",
  "200k lúc 12h05 về tài khoản chưa vậy", "khách nói chuyển rồi mà loa không báo, tiền có về không", "kiểm tra giao dịch gần nhất giùm anh",
  "hồi trưa có ai trả 200 nghìn không em", "tiền về chưa", "giao dịch 200 ngàn trưa nay thành công không", "coi giùm chị có khoản nào mới vô không",
];
export const HANDOFF_PHRASES = ["cho tôi gặp nhân viên", "chuyển người thật đi", "tôi muốn khiếu nại", "nói chuyện với tổng đài viên", "bực quá, kêu ai đó gọi lại cho tôi"];
export const DNC_PHRASES = ["đừng gọi nữa", "thôi khỏi gọi cho tôi", "đừng gọi tôi nữa nha", "không cần gọi đâu em", "lần sau đừng gọi nữa"];
