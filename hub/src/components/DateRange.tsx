import { useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { now } from '../lib/format';
import { Tabs } from './ui';
import { DateRangeInput } from './Filters';

/** Bộ lọc khoảng ngày dùng chung (cùng giao diện với bộ lọc ngày onboard ở Thống kê).
 * Lựa chọn giống nhau ở mọi trang: Tất cả · Hôm nay · Tùy chọn. Bấm Tùy chọn mới hiện lịch chọn khoảng ngày; 7 ngày, 30 ngày là nhãn chọn nhanh trong lịch.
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

/** Nhãn chọn nhanh trong lịch: vẫn ghi ?range=7|30 lên URL để tính lại theo ngày hiện tại mỗi lần mở. */
const QUICK = RANGE_PRESETS.filter(p => p[0] === '7' || p[0] === '30').map(([k, t]) => [k, t] as [string, string]);
const TABS = [['all', 'Tất cả'], ['today', 'Hôm nay'], ['custom', 'Tùy chọn']];

/** Tab Tất cả · Hôm nay · Tùy chọn + lịch. 7 ngày / 30 ngày hiển thị dưới tab Tùy chọn. */
export function RangeControl({ preset, from, to, pick, onCustom }: { preset: string; from?: string; to?: string; pick: (key: string) => void; onCustom: (from: string, to: string) => void }) {
  const [openKey, setOpenKey] = useState(0);
  const custom = preset === 'custom' || QUICK.some(q => q[0] === preset);
  const choose = (key: string) => {
    if (key !== 'custom') { pick(key); return; }
    if (!custom) pick('custom');
    setOpenKey(n => n + 1); // bấm Tùy chọn (kể cả khi đang chọn) thì mở lịch
  };
  return <>
    <Tabs items={TABS} value={custom ? 'custom' : preset} onChange={choose}/>
    {custom && <DateRangeInput from={from} to={to} max={vnDay(now().getTime())} openKey={openKey} quick={QUICK} quickValue={preset} onQuick={pick} onChange={onCustom}/>}
  </>;
}

/** children: bộ lọc khác (nhóm, khu vực…) nằm cùng hàng, ngay sau bộ lọc ngày. */
export function DateRangeFilter({ label, range: r, hint, children }: { label: string; range: ReturnType<typeof useDateRange>; hint?: string; children?: ReactNode }) {
  return <section className="care-filter" aria-label={`Lọc theo ${label.toLowerCase()}`}>
    <strong className="tiny" title={hint}>{label}</strong>
    <RangeControl preset={r.preset} from={r.from} to={r.to} pick={r.pick} onCustom={(from, to) => r.set({ range: 'custom', from, to })}/>
    {children && <div className="range-extra">{children}</div>}
    {hint && <small className="muted range-hint">{hint}</small>}
  </section>;
}
