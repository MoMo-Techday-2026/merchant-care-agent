/** Trang Sự cố chia 2 bảng: sự cố thường xuyên và sự cố adhoc.
 * Thường xuyên: cùng hệ thống (QR, loa báo tiền, nhà mạng…) có từ RECUR_MIN sự cố trở lên trong RECUR_DAYS ngày gần nhất; mọi sự cố của hệ thống đó vào bảng thường xuyên.
 * Adhoc: các sự cố còn lại, xảy ra lẻ tẻ. Sự cố bị từ chối (báo nhầm) không tính là một lần xảy ra. */
export const RECUR_DAYS = 90, RECUR_MIN = 2;
const DAY = 86_400_000;

export interface IncidentLike { system: string; status: string; createdAt: string }

/** Số sự cố trong RECUR_DAYS ngày gần nhất theo hệ thống (bỏ sự cố bị từ chối). */
export function recentBySystem(items: IncidentLike[], now: number): Map<string, number> {
  const since = now - RECUR_DAYS * DAY, n = new Map<string, number>();
  for (const i of items) if (i.status !== 'REJECTED' && Date.parse(i.createdAt) >= since) n.set(i.system, (n.get(i.system) ?? 0) + 1);
  return n;
}

export function splitIncidents<T extends IncidentLike>(items: T[], now: number) {
  const n = recentBySystem(items, now), recurring = (i: T) => (n.get(i.system) ?? 0) >= RECUR_MIN;
  return { recurring: items.filter(recurring), adhoc: items.filter(i => !recurring(i)), count: (system: string) => n.get(system) ?? 0 };
}
