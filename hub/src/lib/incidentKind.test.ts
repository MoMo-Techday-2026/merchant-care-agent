import { expect, it } from 'vitest';
import { splitIncidents } from './incidentKind';

const now = Date.parse('2026-12-07T05:00:00Z'), ago = (d: number) => new Date(now - d * 86_400_000).toISOString();

it('cùng hệ thống từ 2 lần trong 90 ngày là thường xuyên; lẻ tẻ, quá 90 ngày hoặc bị từ chối là adhoc', () => {
  const items = [
    { id: 'qr-1', system: 'QR_PAYMENT', status: 'NOTIFYING', createdAt: ago(0) },
    { id: 'qr-2', system: 'QR_PAYMENT', status: 'CLOSED', createdAt: ago(28) },
    { id: 'sim-1', system: 'TELCO_SIM', status: 'NOTIFYING', createdAt: ago(0) },
    { id: 'sim-old', system: 'TELCO_SIM', status: 'CLOSED', createdAt: ago(120) }, // quá 90 ngày: không tính
    { id: 'app-1', system: 'APP', status: 'NOTIFYING', createdAt: ago(1) },
    { id: 'app-no', system: 'APP', status: 'REJECTED', createdAt: ago(2) }, // báo nhầm: không tính
  ];
  const s = splitIncidents(items, now);
  expect(s.recurring.map(i => i.id)).toEqual(['qr-1', 'qr-2']);
  expect(s.adhoc.map(i => i.id)).toEqual(['sim-1', 'sim-old', 'app-1', 'app-no']);
  expect(s.count('QR_PAYMENT')).toBe(2);
});
