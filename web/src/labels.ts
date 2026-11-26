import type { Handoff, SegmentResult, TouchTrigger } from "@mca/shared";
export const TRIGGER: Record<TouchTrigger | "inbound", string> = { incident: "Sự cố", recovery: "Sau sự cố", soundbox_offline_while_selling: "Loa offline khi đang bán", sim_expiring: "SIM sắp hết hạn", battery_low: "Pin loa yếu", txn_drop: "Giao dịch giảm", welcome: "Chào mừng", map_reminder: "Nhắc lên bản đồ", first_txn_check: "Kiểm tra giao dịch đầu", nurturing: "Hỏi thăm định kỳ", inbound: "Merchant gọi đến" };
export const RULE: Record<SegmentResult["rule"], string> = { S1: "Thất bại nhiều lần", S2: "Chủ ví lớn tuổi", S3: "Tự xử lý tốt", S4: "Dùng app", S5: "Cần hướng dẫn", NEW: "Merchant mới" };
export const TO: Record<Handoff["to"], string> = { CS: "CSKH", CS_PAYMENT: "CSKH thanh toán", RETENTION: "Giữ chân", RISK: "Rủi ro", TELESALE: "Telesale", FO: "Nhân viên hiện trường" };
export const trig = (t: string) => (TRIGGER as Record<string, string>)[t] ?? t;
export const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" }) : "—");
