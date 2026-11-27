// Fixed noon in Vietnam (today 12:00 VN): tests and eval fixtures, and the runtime clock's start.
export function demoNow(): Date { const d = new Date(Date.now() + 7 * 3600_000); d.setUTCHours(5, 0, 0, 0); return d; }
/** Runtime data clock (I1): starts at demoNow() when the process boots and then advances, so calling hours hold at any wall time while handoffs still go overdue. */
export function demoClock(): () => Date { const base = demoNow().getTime(), boot = Date.now(); return () => new Date(base + Date.now() - boot); }
/** "HH:mm dd/MM" in Vietnam time (UTC+7, no DST), without depending on ICU data. */
export function vnTime(t: string | Date): string {
  const v = new Date(new Date(t).getTime() + 7 * 3600_000).toISOString();
  return `${v.slice(11, 16)} ${v.slice(8, 10)}/${v.slice(5, 7)}`;
}
