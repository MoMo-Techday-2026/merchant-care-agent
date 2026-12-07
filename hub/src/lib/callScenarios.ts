import type { CallScenario } from '@mca/shared';

/** Gọi trực tiếp · tình huống chọn trước khi gọi (cùng khoá với CALL_SCENARIOS ở shared; server quyết định lời gọi). */
export const SCENARIOS: { key: CallScenario; kind: 'incident' | 'nurture'; label: string }[] = [
  { key: 'speaker_offline', kind: 'incident', label: 'Loa mất kết nối' },
  { key: 'payment_error', kind: 'incident', label: 'Payment bị lỗi' },
  { key: 'sim_expiring', kind: 'nurture', label: 'SIM sắp hết hạn' },
  { key: 'checkin', kind: 'nurture', label: 'Hỏi thăm bình thường' },
];
export const scenarioLabel = (k: CallScenario) => SCENARIOS.find(s => s.key === k)!.label;
