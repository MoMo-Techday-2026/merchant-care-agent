/** The number shown `elapsed` ms into counting up from `from` to `to` over `ms` (whole steps, never past `to`). */
export const countAt = (from: number, to: number, elapsed: number, ms: number) =>
  to <= from ? to : Math.min(to, from + Math.floor((to - from) * Math.min(1, Math.max(0, elapsed) / ms) + 1e-9));

/** Where to start: the number last seen for this box (kept for the tab), if it was lower than now; else straight to the value. */
export const startFrom = (seen: string | null, value: number) => {
  const n = seen === null ? NaN : Number(seen);
  return Number.isFinite(n) && n < value ? n : value;
};
