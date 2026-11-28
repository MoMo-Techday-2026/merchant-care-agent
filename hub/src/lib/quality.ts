import type { CallOutcome, CallTopic, ResolutionRow, Sentiment } from '@mca/shared';
// Chất lượng 29/11: wording for the quality scores (the values arrive computed from the data service).
export const outcomeLabel: Record<CallOutcome, string> = { resolved: 'Đã giải quyết', in_progress: 'Đang xử lý', unresolved: 'Chưa giải quyết' };
export const outcomeTone: Record<CallOutcome, string> = { resolved: 'green', in_progress: 'blue', unresolved: 'orange' };
export const outcomes = Object.keys(outcomeLabel) as CallOutcome[];
export const topicLabel: Record<CallTopic, string> = { speaker_offline: 'Loa không báo, mất kết nối', sim_renewal: 'Gia hạn SIM loa', payment_missing: 'Tiền chưa về', transaction_check: 'Tra cứu giao dịch',
  incident: 'Sự cố hệ thống', business_account: 'Hộ kinh doanh, tài khoản', fraud: 'Nghi lừa đảo', complaint: 'Khiếu nại dịch vụ', feature_question: 'Hỏi cách dùng tính năng', check_in: 'Hỏi thăm, không có vấn đề', stop_calls: 'Yêu cầu không gọi', txn_drop: 'Giao dịch giảm' };
export const sentimentLabel: Record<Sentiment, string> = { positive: 'Tích cực', neutral: 'Bình thường', negative: 'Tiêu cực' };
export const sentimentTone: Record<Sentiment, string> = { positive: 'green', neutral: 'gray', negative: 'red' };
export const sentimentColor: Record<Sentiment, string> = { positive: '#2E9E6A', neutral: '#98A2B3', negative: '#E5484D' };
export const channelLabel: Record<ResolutionRow['channel'], string> = { notice: 'Thông báo', ai_call: 'AI Call Center', telesale: 'CS', field: 'Sale / FO' };
/** mm:ss from the first line of the call. */
export const clock = (at: string | null | undefined, start: string | null | undefined) => {
  if (!at || !start) return '';
  const s = Math.max(0, Math.round((Date.parse(at) - Date.parse(start)) / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};
