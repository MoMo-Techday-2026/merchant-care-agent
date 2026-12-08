import { useMemo } from 'react';
import { CartesianGrid, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { Group, Merchant360 } from '@mca/shared';
import { urgencyColors, urgencyLabels, urgencyTone } from '../lib/careLabels';
import { now } from '../lib/format';
import { Badge, Card } from './ui';

const HOUR = 3_600_000, HOURS = 24, THIRD = 100 / 3;
/** Thang mức độ urgent 0–100%: 0–33,3% C Bình thường · 33,3–66,6% B Hơi khẩn · 66,6–100% A Khẩn. */
const BAND: Record<Group, [number, number]> = { C: [0, THIRD], B: [THIRD, 2 * THIRD], A: [2 * THIRD, 100] };
const levelOf = (v: number): Group => v >= 2 * THIRD ? 'A' : v >= THIRD ? 'B' : 'C';
const pct = (v: number) => `${v.toLocaleString('vi-VN', { maximumFractionDigits: 1 })}%`;
/** Mốc trục dọc ghi như quy ước 33,3% / 66,6% (cắt, không làm tròn lên 66,7%). */
const tick = (t: number) => pct(Math.floor(t * 10 + 1e-6) / 10);
/** Ngưỡng bắt đầu mỗi vùng → đường ngăn cách cùng màu vùng: 66,6% Khẩn (đỏ) · 33,3% Hơi khẩn (cam) · 0% Bình thường (xanh biển). */
const EDGE: [Group, number][] = [['A', 2 * THIRD], ['B', THIRD], ['C', 0]];
const edgeOf = (t: number) => EDGE.find(([, y]) => Math.abs(y - t) < 0.01)?.[0];
function YTick({ x, y, payload }: { x?: number; y?: number; payload?: { value: number } }) {
  const v = payload?.value ?? 0, g = edgeOf(v);
  return <text x={x} y={y} dy={4} textAnchor="end" fontSize={12} fontWeight={g ? 600 : 400} fill={g ? urgencyColors[g] : '#6B7280'}>{tick(v)}</text>;
}

/** Điểm urgent hiện tại: nằm trong khoảng của nhóm hiện tại (nhóm người chốt / luật cứng vẫn thắng), vị trí trong khoảng theo xác suất của mô hình:
 * A càng chắc càng gần 100%, C càng chắc càng gần 0%, B nghiêng A thì cao, nghiêng C thì thấp. */
export function urgencyScore(group: Group, probs: Record<Group, number>) {
  const t = group === 'A' ? probs.A : group === 'C' ? 1 - probs.C : 0.5 + (probs.A - probs.C) / 2;
  const [lo, hi] = BAND[group];
  return Math.round((lo + Math.min(1, Math.max(0, t)) * (hi - lo)) * 10) / 10;
}

/** Cùng merchant, cùng giờ → cùng bước (ổn định giữa các lần mở). */
function step(id: string, at: number) {
  let h = 2166136261; for (const c of `${id}:${new Date(at).toISOString().slice(0, 13)}`) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return ((h >>> 0) % 1000 / 1000 - 0.5) * 12; // ±6 điểm mỗi giờ
}

/** Hồ sơ merchant: mức độ urgent theo giờ, 24 giờ gần nhất (trục dọc 0–100% chia 3 vùng A / B / C, trục ngang theo giờ).
 * Điểm giờ hiện tại là số thật (urgencyScore); chưa lưu điểm từng giờ nên các giờ trước là minh họa, đi ngược từ điểm hiện tại. */
export default function UrgencyHourly({ v }: { v: Merchant360 }) {
  const { row, segment } = v, current = urgencyScore(row.group, segment.probs), level = levelOf(current);
  const end = Math.floor(now().getTime() / HOUR) * HOUR;
  const data = useMemo(() => {
    const vals: number[] = [current];
    for (let i = 1; i < HOURS; i++) vals.unshift(Math.round(Math.min(98, Math.max(2, vals[0]! - step(row.id, end - (i - 1) * HOUR))) * 10) / 10);
    return vals.map((value, i) => { const at = new Date(end - (HOURS - 1 - i) * HOUR); return { hour: `${String((at.getUTCHours() + 7) % 24).padStart(2, '0')}:00`, value }; });
  }, [row.id, end, current]);
  return <Card title={<span className="inline wrap">Mức độ urgent theo giờ<Badge tone="gray">minh họa</Badge></span>}
    action={<span className="urgency-now">Hiện tại <b className="tabular">{pct(current)}</b><span className={`group-pill u-${urgencyTone[level]}`}>{level}</span>{urgencyLabels[level]}</span>}>
    <div className="card-body">
      <div className="chart" style={{ height: 240 }} aria-label={`Mức độ urgent theo giờ, 24 giờ gần nhất; hiện tại ${pct(current)}, ${urgencyLabels[level]}`}>
        <ResponsiveContainer><LineChart data={data} margin={{ left: 0, right: 112, top: 10, bottom: 0 }}>
          {(['C', 'B', 'A'] as const).map(g => <ReferenceArea key={g} y1={BAND[g][0]} y2={BAND[g][1]} fill={urgencyColors[g]} fillOpacity={0.07} stroke="none" ifOverflow="hidden"/>)}
          <CartesianGrid vertical={false} stroke="#eee9ef"/>
          <XAxis dataKey="hour" tick={{ fontSize: 12, fill: '#6B7280' }} axisLine={false} tickLine={false} interval={0} ticks={data.filter((_, i) => (HOURS - 1 - i) % 3 === 0).map(d => d.hour)}/>
          <YAxis domain={[0, 100]} ticks={[0, THIRD, 2 * THIRD, 100]} width={56} tick={<YTick/>} axisLine={false} tickLine={false}/>
          {EDGE.map(([g, y]) => <ReferenceLine key={g} y={y} stroke={urgencyColors[g]} strokeWidth={1.75} strokeDasharray={g === 'C' ? undefined : '6 4'} ifOverflow="visible"
            label={{ value: `${g} · ${urgencyLabels[g]}`, position: 'right', offset: 10, fill: urgencyColors[g], fontSize: 12, fontWeight: 600 }}/>)}
          <Tooltip formatter={(val: number) => { const g = levelOf(val); return [`${pct(val)} · ${g} ${urgencyLabels[g]}`, 'Mức độ urgent']; }} labelFormatter={(h: string) => `Lúc ${h}`}/>
          <Line type="monotone" dataKey="value" stroke="#2B333B" strokeWidth={2.5} animationDuration={500} activeDot={{ r: 5 }}
            dot={(p: { cx?: number; cy?: number; value?: number; index?: number }) => <circle key={p.index} cx={p.cx} cy={p.cy} r={p.index === HOURS - 1 ? 5 : 3} fill={urgencyColors[levelOf(p.value ?? 0)]} stroke="#fff" strokeWidth={1}/>}/>
        </LineChart></ResponsiveContainer>
      </div>
      <small className="urgency-note">Đường màu là ngưỡng bắt đầu mỗi vùng: 0–33,3% Bình thường (C) · 33,3–66,6% Hơi khẩn (B) · 66,6–100% Khẩn (A). Điểm giờ hiện tại tính từ nhóm và khả năng theo mô hình; các giờ trước là minh họa.</small>
    </div>
  </Card>;
}
