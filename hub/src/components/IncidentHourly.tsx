import { useMemo, useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { now, num } from '../lib/format';
import { useIncidents } from '../services/api';
import { Badge, Card, Tabs } from './ui';

/** Nguồn ghi nhận sự cố. CS, nhóm hỗ trợ merchant, dữ liệu thanh toán: số minh họa, chưa nối nguồn thật.
 * Incident nhập tay: số thật, đếm sự cố tạo bằng nút "Tạo sự cố" theo giờ tạo (mọi trạng thái), nên tạo xong một sự cố thì đường này và đường Tất cả tăng ngay. */
const SOURCES = [
  { key: 'cs', name: 'CS', color: '#3F8FED', base: 1.6 },
  { key: 'happy', name: 'Nhóm hỗ trợ merchant', color: '#D82C8B', base: 1.1 },
  { key: 'payment', name: 'Dữ liệu thanh toán', color: '#F79009', base: 2.2 },
] as const;
type Source = (typeof SOURCES)[number]['key'];
const MANUAL = { key: 'manual', name: 'Incident nhập tay', color: '#7759D2' } as const, HOUR = 3_600_000;
const LINES = [...SOURCES, MANUAL];
const FILTERS: [string, string][] = [['all', 'Tất cả'], ...LINES.map(s => [s.key, s.name] as [string, string])];

/** Cùng giờ, cùng nguồn → cùng số (ổn định giữa các lần render); ban ngày nhiều hơn ban đêm. */
function sample(source: Source, at: Date) {
  const seed = `${source}:${at.toISOString().slice(0, 13)}`;
  let h = 2166136261; for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const hour = (at.getUTCHours() + 7) % 24, day = hour >= 8 && hour <= 21 ? 1 : 0.25, peak = hour >= 11 && hour <= 13 || hour >= 18 && hour <= 20 ? 1.6 : 1;
  const base = SOURCES.find(s => s.key === source)!.base;
  return Math.max(0, Math.round(base * day * peak + ((h >>> 0) % 100) / 100 * 2.4 - 0.9));
}

/** Sự cố được raise theo giờ, 24 giờ gần nhất: chỉ đếm số, không nêu sự cố nào. */
export default function IncidentHourly() {
  const [filter, setFilter] = useState('all'), incidents = useIncidents().data?.items;
  const end = Math.floor(now().getTime() / HOUR) * HOUR;
  const data = useMemo(() => {
    const created = (incidents ?? []).map(i => Date.parse(i.createdAt));
    return Array.from({ length: 24 }, (_, i) => {
      const at = new Date(end - (23 - i) * HOUR), row: Record<string, number | string> = { hour: `${String((at.getUTCHours() + 7) % 24).padStart(2, '0')}:00` };
      let all = 0; for (const s of SOURCES) { const n = sample(s.key, at); row[s.key] = n; all += n; }
      row.manual = created.filter(t => t >= at.getTime() && t < at.getTime() + HOUR).length; // giờ cuối = giờ hiện tại, gồm sự cố vừa tạo
      row.all = all + (row.manual as number); return row;
    });
  }, [end, incidents]);
  const line = filter === 'all' ? { key: 'all', name: 'Tất cả', color: '#2B333B' } : LINES.find(s => s.key === filter)!;
  const total = data.reduce((n, r) => n + (r[line.key] as number), 0);
  return <Card title={<span className="inline wrap">Sự cố ghi nhận theo giờ{filter !== 'manual' && <Badge tone="gray">minh họa</Badge>}</span>}
    action={<Tabs items={FILTERS} value={filter} onChange={setFilter}/>}>
    <div className="card-body incident-hourly"><div className="chart" style={{ height: 240 }} aria-label={`Số sự cố được raise theo giờ, ${line.name}`}>
      <ResponsiveContainer><LineChart data={data} margin={{ left: 0, right: 18, top: 12, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="#eee9ef"/>
        <XAxis dataKey="hour" tick={{ fontSize: 12, fill: '#6B7280' }} axisLine={false} tickLine={false} interval={2}/>
        <YAxis allowDecimals={false} width={32} tick={{ fontSize: 12, fill: '#6B7280' }} axisLine={false} tickLine={false}/>
        <Tooltip formatter={(v: number) => [`${num(v)} sự cố`, line.name]} labelFormatter={(h: string) => `Lúc ${h}`}/>
        <Line key={line.key} type="monotone" dataKey={line.key} name={line.name} stroke={line.color} strokeWidth={2.5} dot={{ r: 2.5 }} activeDot={{ r: 5 }} animationDuration={500}/>
      </LineChart></ResponsiveContainer>
    </div>
    <div className="incident-total" aria-live="polite">
      <span>24 giờ gần nhất</span>
      <strong className="tabular">{num(total)}</strong>
      <span>sự cố</span>
      <small>{filter === 'all' ? 'Tất cả nguồn' : 'Nguồn ' + line.name}</small>
    </div></div>
  </Card>;
}
