import { useSearchParams } from 'react-router-dom';
import { now } from '../lib/format';
import { Tabs } from './ui';
import { DateRangeInput } from './Filters';

/** Bộ lọc khoảng ngày dùng chung (cùng giao diện với bộ lọc ngày onboard ở Thống kê).
 * Lựa chọn giống nhau ở mọi trang: Tất cả · Hôm nay · 7 ngày · 30 ngày · Tùy chọn (bấm Tùy chọn mới hiện ô chọn khoảng ngày).
 * URL: ?range=today|7|30 tính lại theo ngày hiện tại mỗi lần mở; ?range=custom&from=YYYY-MM-DD&to=YYYY-MM-DD giữ nguyên ngày đã chọn. */
const DAY = 86_400_000;
export const vnDay = (t: number) => new Date(t + 7 * 3_600_000).toISOString().slice(0, 10);
export const dmy = (d: string) => d.split('-').reverse().join('/');
export type RangePreset = readonly [key: string, label: string, days: number | null];
export const RANGE_PRESETS: readonly RangePreset[] = [['all', 'Tất cả', null], ['today', 'Hôm nay', 1], ['7', '7 ngày', 7], ['30', '30 ngày', 30], ['custom', 'Tùy chọn', null]];

/** `initial` = lựa chọn khi URL chưa có ?range (mặc định Tất cả); lựa chọn đó không ghi lên URL. */
export function useDateRange(presets: readonly RangePreset[] = RANGE_PRESETS, initial = 'all') {
  const [params, setParams] = useSearchParams();
  const asked = params.get('range'), rawFrom = params.get('from') ?? undefined, rawTo = params.get('to') ?? undefined;
  const preset = presets.some(p => p[0] === asked) ? asked! : rawFrom || rawTo ? 'custom' : initial;
  const days = presets.find(p => p[0] === preset)?.[2] ?? null, today = vnDay(now().getTime());
  const from = preset === 'custom' ? rawFrom : days ? vnDay(now().getTime() - (days - 1) * DAY) : undefined;
  const to = preset === 'custom' ? rawTo : days ? today : undefined;
  const set = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(params); next.delete('trang');
    for (const [k, v] of Object.entries(patch)) if (v) next.set(k, v); else next.delete(k);
    setParams(next, { replace: true });
  };
  const pick = (key: string) => key === initial ? set({ range: undefined, from: undefined, to: undefined })
    : key === 'all' ? set({ range: 'all', from: undefined, to: undefined })
    : key === 'custom' ? set({ range: 'custom', from: from ?? vnDay(now().getTime() - 29 * DAY), to: to ?? today })
    : set({ range: key, from: undefined, to: undefined });
  /** true khi mốc thời gian (ISO) rơi vào khoảng đang chọn, tính theo ngày giờ Việt Nam. */
  const inRange = (iso: string | null | undefined) => {
    if (!from && !to) return true;
    if (!iso) return false;
    const d = vnDay(Date.parse(iso));
    return (!from || d >= from) && (!to || d <= to);
  };
  const text = preset === 'all' ? '' : preset === 'today' ? 'hôm nay' : preset === 'custom' ? [from && `từ ${dmy(from)}`, to && `đến ${dmy(to)}`].filter(Boolean).join(' ') : `${days} ngày gần nhất`;
  return { presets, preset, from, to, pick, set, inRange, text };
}

export function DateRangeFilter({ label, range: r, hint }: { label: string; range: ReturnType<typeof useDateRange>; hint?: string }) {
  return <section className="care-filter" aria-label={`Lọc theo ${label.toLowerCase()}`}>
    <strong className="tiny" title={hint}>{label}</strong>
    <Tabs items={r.presets.map(([k, t]) => [k, t])} value={r.preset} onChange={r.pick}/>
    {r.preset === 'custom' && <DateRangeInput from={r.from} to={r.to} max={vnDay(now().getTime())} onChange={(from, to) => r.set({ range: 'custom', from, to })}/>}
    {hint && <small className="muted range-hint">{hint}</small>}
  </section>;
}
