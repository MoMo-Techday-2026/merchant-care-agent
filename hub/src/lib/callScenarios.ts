import type { CallScenario } from '@mca/shared';

/** Gọi trực tiếp · tình huống chọn trước khi gọi (cùng khoá với CALL_SCENARIOS ở shared; server quyết định lời gọi). */
export const SCENARIOS: { key: CallScenario; label: string }[] = [
  { key: 'sim_expiring', label: 'SIM sắp hết hạn' },
  { key: 'checkin', label: 'Hỏi thăm' },
];
export const scenarioLabel = (k: CallScenario) => SCENARIOS.find(s => s.key === k)!.label;
