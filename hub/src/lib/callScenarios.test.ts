import { expect, it } from 'vitest';
import { CALL_SCENARIOS } from '@mca/shared';
import { SCENARIOS } from './callScenarios';

it('lý do gọi trên Hub khớp danh sách server nhận; không còn tình huống sự cố', () => {
  expect(SCENARIOS.map(s => [s.key, s.label])).toEqual(Object.entries(CALL_SCENARIOS).map(([k, v]) => [k, v.label]));
  expect(SCENARIOS.map(s => s.key)).toEqual(['sim_expiring', 'checkin']);
});
