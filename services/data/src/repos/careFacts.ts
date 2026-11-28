import { vnTime, type DeviceConfirmationValue, type EnrichResult, type ShopClosed } from "@mca/shared";

const DAY = 86_400_000;
/** qcfix-contract.md §3: the ready-to-show line next to the speaker status. */
export function confirmationSource(value: DeviceConfirmationValue, at: string): string {
  const t = vnTime(at), d = t.slice(6);
  return { still_works: `Merchant xác nhận ${d}: loa vẫn báo tiền`, not_working: `Merchant xác nhận ${d}: loa không kêu`, unsure: `Merchant chưa rõ loa có kêu không (${d})`,
    test_sound_heard: `Đã xác nhận bằng âm thanh thử ${t}`, test_sound_not_heard: `Merchant không nghe được âm thanh thử (${t})` }[value];
}

/** Reopen date "YYYY-MM-DD" (VN) → the pause end; unknown, unreadable or past → 7 days; never more than 90 days. */
export function shopClosedFrom(s: NonNullable<EnrichResult["shopClosed"]>, now: Date): ShopClosed {
  const t = now.getTime(), d = s.until && /^\d{4}-\d{2}-\d{2}$/.test(s.until) ? Date.parse(`${s.until}T00:00:00+07:00`) : NaN;
  return { reason: s.reason.trim().slice(0, 200), until: new Date(Number.isFinite(d) && d > t ? Math.min(d, t + 90 * DAY) : t + 7 * DAY).toISOString() };
}
