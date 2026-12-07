import { expect, it } from 'vitest';
import { CALL_SCENARIOS } from '@mca/shared';
import { SCENARIOS } from './callScenarios';

it('tình huống trên Hub khớp danh sách server nhận', () => {
  expect(SCENARIOS.map(s => [s.key, s.kind, s.label])).toEqual(Object.entries(CALL_SCENARIOS).map(([k, v]) => [k, v.kind, v.label]));
});
