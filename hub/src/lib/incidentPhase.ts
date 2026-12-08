import type { IncidentView } from '@mca/shared';

export const INCIDENT_PHASE_MS = 2 * 3_600_000;

/** "Giai đoạn sự cố": a (not rejected) incident was created less than 2 hours ago. Returns when the phase ends (ms), or null. */
export function incidentPhaseUntil(incidents: Pick<IncidentView, 'createdAt' | 'status'>[], nowMs: number): number | null {
  const ends = incidents.filter(i => i.status !== 'REJECTED').map(i => Date.parse(i.createdAt) + INCIDENT_PHASE_MS).filter(t => t > nowMs);
  return ends.length ? Math.max(...ends) : null;
}
