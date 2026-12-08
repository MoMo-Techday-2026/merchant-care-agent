import { describe, expect, it } from 'vitest';
import { incidentPhaseUntil } from './incidentPhase';

const at = (iso: string) => Date.parse(iso), H = 3_600_000;
describe('incidentPhaseUntil', () => {
  const now = at('2026-12-08T10:00:00Z');
  it('lasts 2 hours from the newest incident', () => {
    expect(incidentPhaseUntil([{ createdAt: '2026-12-08T09:30:00Z', status: 'MITIGATED' }, { createdAt: '2026-12-08T08:30:00Z', status: 'NOTIFYING' }], now)).toBe(at('2026-12-08T09:30:00Z') + 2 * H);
  });
  it('is off once resolved, before approval and when rejected, even within 2 hours', () => {
    for (const status of ['RESOLVED', 'FOLLOWING_UP', 'CLOSED', 'PENDING_APPROVAL', 'REJECTED'] as const)
      expect(incidentPhaseUntil([{ createdAt: '2026-12-08T09:50:00Z', status }], now)).toBeNull();
    expect(incidentPhaseUntil([{ createdAt: '2026-12-08T09:50:00Z', status: 'MITIGATED' }], now)).toBe(at('2026-12-08T09:50:00Z') + 2 * H);
  });
  it('is over after 2 hours, and ignores rejected incidents', () => {
    expect(incidentPhaseUntil([{ createdAt: '2026-12-08T08:00:00Z', status: 'NOTIFYING' }], now)).toBeNull();
    expect(incidentPhaseUntil([{ createdAt: '2026-12-08T09:50:00Z', status: 'REJECTED' }], now)).toBeNull();
    expect(incidentPhaseUntil([], now)).toBeNull();
  });
});
