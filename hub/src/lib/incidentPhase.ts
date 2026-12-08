import type { IncidentView } from '@mca/shared';

export const INCIDENT_PHASE_MS = 2 * 3_600_000;

/** "Giai đoạn sự cố": an approved incident still open (Đang thông báo / Đã giảm thiểu, the server's open set) and created less than 2 hours ago.
 * Off as soon as it is resolved; the 2 h cap keeps long-running seeded incidents from holding the banner on forever. Returns when the phase ends (ms), or null. */
export function incidentPhaseUntil(incidents: Pick<IncidentView, 'createdAt' | 'status'>[], nowMs: number): number | null {
  const ends = incidents.filter(i => i.status === 'NOTIFYING' || i.status === 'MITIGATED').map(i => Date.parse(i.createdAt) + INCIDENT_PHASE_MS).filter(t => t > nowMs);
  return ends.length ? Math.max(...ends) : null;
}
