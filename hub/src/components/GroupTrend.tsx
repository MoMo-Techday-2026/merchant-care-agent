import { useMemo } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { Group, MerchantRow } from '@mca/shared';
import { careTypes, urgencyColors, urgencyTone } from '../lib/careLabels';
import { now, num } from '../lib/format';
import { rowUrgency, URGENCY_BANDS, URGENCY_GROUP as urgencyLabels } from '../lib/urgency';
import { useMerchants } from '../services/api';
import { Badge, Card } from './ui';

const DAY = 86_400_000, VN = 7 * 3_600_000, DAYS = 30;
type Row = { day: string; total: number } & Record<Group, number>;
const levelOf = (v: number): Group => v >= URGENCY_BANDS.A ? 'A' : v >= URGENCY_BANDS.B ? 'B' : 'C';

/** Cùng merchant, cùng ngày → cùng bước (ổn định giữa các lần mở). */
function step(id: string, day: number) {
  let h = 2166136261; for (const c of `${id}:${day}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return ((h >>> 0) % 1000 / 1000 - 0.5) * 24; // ±12 điểm mỗi ngày, nhỏ hơn bề rộng nhóm B (30) nên chỉ sang nhóm kề
}

/** Số merchant mỗi mức khẩn theo ngày, MECE trên các merchant đã có điểm khẩn: A + B + C = số đó ở mọi ngày.
 * Ngày cuối (hôm nay) đếm đúng mức khẩn thật (rowUrgency). Chưa lưu điểm theo ngày nên các ngày trước là minh họa:
 * đi ngược từ điểm khẩn thật hôm nay, mỗi ngày lệch một bước nhỏ, mức của ngày = vùng điểm (A ≥ 60, B 30–59, C < 30). */
export function groupTrend(items: readonly MerchantRow[], today: number, days = DAYS): Row[] {
  const scored = items.flatMap(m => { const u = rowUrgency(m); return u ? [{ id: m.id, u }] : []; });
  const rows: Row[] = Array.from({ length: days }, (_, i) => {
    const d = new Date(today - (days - 1 - i) * DAY + VN);
    return { day: `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`, total: scored.length, A: 0, B: 0, C: 0 };
  });
  for (const { id, u } of scored) {
    let s = u.display;
    rows[days - 1]![u.group]++; // hôm nay: mức khẩn thật
    for (let i = days - 2; i >= 0; i--) {
      s = Math.min(99, Math.max(1, s - step(id, Math.round((today - (days - 2 - i) * DAY) / DAY))));
      rows[i]![levelOf(s)]++;
    }
  }
  return rows;
}

function TrendTip({ active, payload, label }: { active?: boolean; payload?: { payload: Row }[]; label?: string }) {
  const r = active ? payload?.[0]?.payload : undefined; if (!r) return null;
  return <div className="group-trend-tip">
    <strong>Ngày {label}</strong>
    {careTypes.map(g => <span key={g}><i style={{ background: urgencyColors[g] }}/>{g} · {urgencyLabels[g]}<b>{num(r[g])}</b></span>)}
    <span className="sum">Tổng<b>{num(r.total)}</b></span>
  </div>;
}

/** Tab Mức khẩn: số merchant ở mỗi mức khẩn A / B / C trong 30 ngày gần nhất (trục dọc số merchant, trục ngang ngày).
 * Đếm trên toàn bộ merchant, không theo ô tìm kiếm / bộ lọc bên dưới. */
export default function GroupTrend() {
  const items = useMerchants().data?.items;
  const data = useMemo(() => items ? groupTrend(items, Math.floor((now().getTime() + VN) / DAY) * DAY - VN) : [], [items]);
  const last = data.at(-1);
  return <Card className="group-trend" title={<span className="inline wrap">Số merchant theo mức khẩn A / B / C<Badge tone="gray">minh họa</Badge></span>}
    action={last && <span className="group-trend-now" aria-label="Hôm nay">{careTypes.map(g => <span key={g}><span className={`group-pill u-${urgencyTone[g]}`}>{g}</span>{urgencyLabels[g]} <b>{num(last[g])}</b></span>)}<span>Tổng <b>{num(last.total)}</b></span></span>}>
    <div className="card-body">
      <div className="chart" style={{ height: 230 }} aria-label={`Số merchant mỗi mức khẩn A, B, C theo ngày, 30 ngày gần nhất; tổng ba mức luôn bằng ${last?.total ?? 0} merchant`}>
        <ResponsiveContainer><LineChart data={data} margin={{ left: 0, right: 18, top: 10, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="#eee9ef"/>
          <XAxis dataKey="day" tick={{ fontSize: 12, fill: '#6B7280' }} axisLine={false} tickLine={false} interval={4}/>
          <YAxis allowDecimals={false} width={56} tick={{ fontSize: 12, fill: '#6B7280' }} axisLine={false} tickLine={false}
            label={{ value: 'Số merchant', angle: -90, position: 'insideLeft', offset: 14, style: { fontSize: 12, fill: '#6B7280', textAnchor: 'middle' } }}/>
          <Tooltip content={<TrendTip/>}/>
          {careTypes.map(g => <Line key={g} type="monotone" dataKey={g} name={g} stroke={urgencyColors[g]} strokeWidth={2.5} dot={false} activeDot={{ r: 4 }} animationDuration={500}/>)}
        </LineChart></ResponsiveContainer>
      </div>
      <small className="group-trend-note">Mỗi ngày mỗi merchant chỉ ở đúng 1 mức, nên A + B + C luôn bằng {last ? num(last.total) : 0} merchant đã có điểm khẩn. Hôm nay là mức khẩn thật; các ngày trước là minh họa vì chưa lưu điểm theo ngày.</small>
    </div>
  </Card>;
}
