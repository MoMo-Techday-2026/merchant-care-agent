// Fixed noon in Vietnam (today 12:00 VN) for tests and eval fixtures.
export function demoNow(): Date { const d = new Date(Date.now() + 7 * 3600_000); d.setUTCHours(5, 0, 0, 0); return d; }
/** "HH:mm dd/MM" in Vietnam time (UTC+7, no DST), without depending on ICU data. */
export function vnTime(t: string | Date): string {
  const v = new Date(new Date(t).getTime() + 7 * 3600_000).toISOString();
  return `${v.slice(11, 16)} ${v.slice(8, 10)}/${v.slice(5, 7)}`;
}
