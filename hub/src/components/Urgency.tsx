import { useState } from 'react';
import { ChevronDown, ChevronUp, Gauge, LoaderCircle, RefreshCw } from 'lucide-react';
import { CartesianGrid, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { Group, Merchant360, Prediction, PredictionModel, RescoreResult, UrgencyChange, UrgencyPart, UrgencyPill as Pill } from '@mca/shared';
import { formulaText, notCounted, noteExpected, partText, PREDICTION_INPUTS, PREDICTION_MODEL, URGENCY_GROUP, URGENCY_SIGNAL, withdrawnText } from '../lib/urgency';
import { CAPABILITY, careLabels, urgencyColors, urgencyTone } from '../lib/careLabels';
import { date, now, plain } from '../lib/format';
import { can } from '../lib/permissions';
import { useRoleStore } from '../stores';
import { rescore, useActor } from '../services/api';
import { Badge, Button, Card, useAction } from './ui';

const pillText = (u: Pill) => `Mức khẩn ${u.group} · ${URGENCY_GROUP[u.group]} · ${u.display} điểm${u.lead ? ` · ${URGENCY_SIGNAL[u.lead]}` : ''}`;
/** Mức khẩn: round pill with a gauge and the score ("A · 70", A red). Never letter-only, so it cannot be mistaken for the capability label (GroupPill). */
export function UrgencyPill({ u }: { u?: Pill | null }) {
  if (!u) return null;
  return <span className={`urgency-pill u-${u.group}`} title={pillText(u)} aria-label={pillText(u)}><Gauge size={12} aria-hidden/>{u.group} · {u.display}</span>;
}

/** Each signal's term, then the sum and the score. A term the sum leaves out (withdrawn, or a heavier signal of its type counts) is dimmed, so a hand sum matches. */
export function UrgencyFormula({ parts, score }: { parts: readonly UrgencyPart[]; score: number }) {
  const lost = notCounted(parts);
  return <div className="urgency-formula">
    {parts.map(p => <div key={p.code} className={`urgency-term ${p.m && !lost.has(p) ? '' : 'off'}`}>
      <span title={plain(p.text)}>{plain(p.text)}{lost.has(p) && <small>cùng nhóm {p.type}, chỉ tính tín hiệu nặng nhất</small>}</span><code>{partText(p)}</code></div>)}
    <div className="urgency-term total"><span>Điểm khẩn</span><code>{formulaText(parts, score)}</code></div>
  </div>;
}

/** Before → after of one event (rescore, call end, ticket close): the formula after, what was withdrawn, the capability change on a call, and Điều phối's note. */
export function UrgencyChangeView({ change: c, capability, waitNote = false }: { change: UrgencyChange; capability?: [Group, Group]; waitNote?: boolean }) {
  const moved = c.before.group !== c.after.group;
  return <div className="urgency-change stack" data-testid="urgency-change">
    <div className="urgency-change-head"><UrgencyPill u={c.before}/><span aria-hidden>→</span><UrgencyPill u={c.after}/>
      <strong>Điểm khẩn {c.before.display} → {c.after.display} · {moved ? `Nhóm ${c.before.group} → ${c.after.group}` : `Giữ nhóm ${c.after.group}`}</strong></div>
    {!!c.parts.length && <UrgencyFormula parts={c.parts} score={c.after.score}/>}
    {c.withdrawn.map(code => <p key={code} className="inline"><span className="status-dot blue" aria-hidden/>{withdrawnText(code)}</p>)}
    {capability && capability[0] !== capability[1] && <p className="inline"><span className="status-dot purple" aria-hidden/>{CAPABILITY}: {careLabels[capability[0]]} → {careLabels[capability[1]]}</p>}
    {c.note ? <div className="step-row"><span className="step-agent">Điều phối</span><p>{plain(c.note.text)}</p></div>
      : waitNote && noteExpected(c) && <p className="inline muted"><LoaderCircle className="spin" size={14}/>Điều phối đang viết lý do…</p>}
  </div>;
}

function Predictions({ items }: { items: Prediction[] }) {
  return <div className="urgency-preds">{items.map(p => <div key={p.model} className="context-block stack">
    <div className="spread"><strong>{PREDICTION_MODEL[p.model]}</strong><span className="inline"><b>{Math.round(p.p * 100)}%</b><Badge tone="gray">minh họa</Badge></span></div>
    <ul className="why-list">{p.reasons.map((r, i) => <li key={i}><span>{plain(r)}</span></li>)}</ul>
    <small className="muted">Đầu vào: {PREDICTION_INPUTS[p.model]}.</small>
    <small className="muted">Chấm {date(p.scoredAt)}</small>
  </div>)}</div>;
}

/** Copies of the scorer's constants (shared/src/urgency.ts URGENCY_CONFIG; UrgencyChart.test.ts fails if they drift; the Hub imports shared types only). */
export const ML_SPEC = { churn: { w: 80, k: false }, battery: { w: 70, k: true } } as const;
export const URGENCY_THRESHOLDS = { A: 60, B: 30 } as const, CAPABILITY_K: Record<Group, number> = { A: 0.8, B: 1, C: 1.25 };
const LINE_COLOR = { A: '#F04438', B: '#F79009' } as const, DAY = 86_400_000;
/** The p at which this model's signal alone reaches group B and A for a merchant of this capability label (p × w × k ≥ threshold); left out when p would pass 1. */
export function mlThresholds(model: PredictionModel, label: Group): Partial<Record<'A' | 'B', number>> {
  const s = ML_SPEC[model], k = s.k ? CAPABILITY_K[label] : 1;
  return Object.fromEntries((['B', 'A'] as const).map(g => [g, URGENCY_THRESHOLDS[g] / (s.w * k)] as const).filter(([, p]) => p <= 1));
}
type Point = { t: number; pct: number; now: boolean };
/** One model's points, oldest first: time, percent, and whether it was a "Chấm lại ngay" press (else the daily run). */
export const modelSeries = (h: NonNullable<Merchant360['predictionHistory']>, model: PredictionModel): Point[] =>
  h.filter(x => x.model === model).map(x => ({ t: Date.parse(x.scoredAt), pct: Math.round(x.p * 100), now: x.now }));
const dayMonth = (t: number) => new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' }).format(t);
/** Daily-run points are small dots; a "Chấm lại ngay" point is a pink diamond. */
const TrendDot = ({ cx = 0, cy = 0, payload, index }: { cx?: number; cy?: number; payload?: Point; index?: number }) => payload?.now
  ? <path key={index} d={`M${cx},${cy - 6}L${cx + 6},${cy}L${cx},${cy + 6}L${cx - 6},${cy}Z`} fill="#D82C8B" stroke="#fff"/>
  : <circle key={index} cx={cx} cy={cy} r={2.5} fill="#2B333B"/>;
function TrendTip({ active, payload }: { active?: boolean; payload?: { payload: Point }[] }) {
  const x = active ? payload?.[0]?.payload : undefined; if (!x) return null;
  return <div className="chart-tooltip"><strong>{date(new Date(x.t).toISOString())}</strong><p>{x.pct}% · {x.now ? 'Chấm lại ngay' : 'Chấm hằng ngày'}</p></div>;
}

/** 30 days of the two model scores, one small chart per model, with dashed lines where that score alone puts this merchant in group B and A. */
export function PredictionTrend({ v }: { v: Merchant360 }) {
  const h = v.predictionHistory ?? [], end = now().getTime();
  if (!h.length) return <p className="muted">Chưa có điểm dự đoán: điểm đầu tiên có ở lần chấm 02:00 tới, hoặc khi bấm Chấm lại ngay.</p>;
  return <div className="stack urgency-trend">
    <div className="spread"><h4 className="kv-head">Điểm dự đoán 30 ngày</h4><Badge tone="gray">minh họa</Badge></div>
    <div className="urgency-preds">{(['churn', 'battery'] as const).map(model => {
      const data = modelSeries(h, model), lines = mlThresholds(model, v.segment.group);
      if (!data.length) return null;
      return <div key={model}><small><b>{PREDICTION_MODEL[model]}</b></small>
        <div className="chart" style={{ height: 120 }} aria-label={`${PREDICTION_MODEL[model]}: điểm dự đoán 30 ngày, mới nhất ${data.at(-1)!.pct}%`}>
          <ResponsiveContainer><LineChart data={data} margin={{ left: 0, right: 88, top: 8, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="#eee9ef"/>
            <XAxis dataKey="t" type="number" scale="time" domain={[end - 30 * DAY, end]} tickFormatter={dayMonth} tick={{ fontSize: 12, fill: '#6B7280' }} axisLine={false} tickLine={false} minTickGap={24}/>
            <YAxis domain={[0, 100]} ticks={[0, 50, 100]} tickFormatter={x => `${x}%`} width={40} tick={{ fontSize: 12, fill: '#6B7280' }} axisLine={false} tickLine={false}/>
            {(['B', 'A'] as const).map(g => lines[g] !== undefined && <ReferenceLine key={g} y={lines[g]! * 100} stroke={LINE_COLOR[g]} strokeDasharray="4 4" ifOverflow="extendDomain"
              label={{ value: `Nhóm ${g} · ${Math.round(lines[g]! * 100)}%`, position: 'right', fill: LINE_COLOR[g], fontSize: 11 }}/>)}
            <Tooltip content={<TrendTip/>}/>
            <Line dataKey="pct" stroke="#2B333B" strokeWidth={2} dot={TrendDot} activeDot={{ r: 4 }} isAnimationActive={false}/>
          </LineChart></ResponsiveContainer>
        </div></div>;
    })}</div>
    <small className="muted">Điểm minh họa, chấm lúc 02:00 mỗi ngày bằng công thức trên giao dịch, hồ sơ, pin và kết nối của quán. Hình thoi hồng: Chấm lại ngay. Nét đứt: mức điểm mà riêng điểm này đưa quán lên nhóm B, nhóm A.</small>
  </div>;
}

type UPoint = NonNullable<Merchant360['urgencyHistory']>[number] & { t: number };
/** Bands: C [0, 30) · B [30, 60) · A [60, 100]; the line where each starts: 60 A and 30 B dashed, 0 C solid. */
const BANDS: [Group, number, number][] = [['C', 0, URGENCY_THRESHOLDS.B], ['B', URGENCY_THRESHOLDS.B, URGENCY_THRESHOLDS.A], ['A', URGENCY_THRESHOLDS.A, 100]];
const EDGE_OF: Record<number, Group> = { [URGENCY_THRESHOLDS.A]: 'A', [URGENCY_THRESHOLDS.B]: 'B', 0: 'C' };
const EVENT: Record<UPoint['kind'], string> = { day: 'Tính lại theo dữ liệu ngày, 02:00', now: 'Hiện tại', rescore: 'Sau khi chấm lại', call: 'Sau cuộc gọi', ticket: 'Sau khi đóng ticket' };
function BandTick({ x, y, payload }: { x?: number; y?: number; payload?: { value: number } }) {
  const v = payload?.value ?? 0, g = EDGE_OF[v];
  return <text x={x} y={y} dy={4} textAnchor="end" fontSize={12} fontWeight={g ? 600 : 400} fill={g ? urgencyColors[g] : '#6B7280'}>{v}</text>;
}
/** Past days: small dots in the band colour. A stored change: a diamond. The score now: a bigger ring (a change at the same moment shows through). */
const ScoreDot = ({ cx = 0, cy = 0, payload, index }: { cx?: number; cy?: number; payload?: UPoint; index?: number }) => {
  const fill = urgencyColors[payload?.group ?? 'C'];
  if (payload?.kind === 'now') return <circle key={index} cx={cx} cy={cy} r={9} fill="none" stroke={fill} strokeWidth={2.5}/>;
  if (payload?.kind !== 'day') return <path key={index} d={`M${cx},${cy - 7}L${cx + 7},${cy}L${cx},${cy + 7}L${cx - 7},${cy}Z`} fill={fill} stroke="#2B333B" strokeWidth={1.25}/>;
  return <circle key={index} cx={cx} cy={cy} r={3} fill={fill} stroke="#fff" strokeWidth={1}/>;
};
function ScoreTip({ active, payload }: { active?: boolean; payload?: { payload: UPoint }[] }) {
  const x = active ? payload?.[0]?.payload : undefined; if (!x) return null;
  return <div className="chart-tooltip"><strong className="inline">{date(x.at)}{x.kind === 'day' && <Badge tone="gray">minh họa</Badge>}</strong>
    <p>Điểm khẩn {x.before !== undefined && `${x.before} → `}{x.display} · {x.group} {URGENCY_GROUP[x.group]}</p><small className="muted">{EVENT[x.kind]}</small></div>;
}

/** The urgency score over the last 30 days: past days rebuilt at 02:00 (illustrative), the stored changes and the score now (real), on the A/B/C bands. */
export function UrgencyTrend({ v }: { v: Merchant360 }) {
  const h = v.urgencyHistory, end = now().getTime();
  if (!h?.length) return null;
  const data: UPoint[] = h.map(x => ({ ...x, t: Date.parse(x.at) })), cur = data.at(-1)!;
  return <div className="stack">
    <div className="spread"><span className="inline"><h4 className="kv-head">Mức khẩn 30 ngày</h4><Badge tone="gray">minh họa</Badge></span>
      <span className="urgency-now">Hiện tại <b className="tabular">{cur.display}</b><span className={`group-pill u-${urgencyTone[cur.group]}`}>{cur.group}</span>{URGENCY_GROUP[cur.group]}</span></div>
    <div className="chart" style={{ height: 240 }} aria-label={`Mức khẩn 30 ngày; hiện tại ${cur.display} điểm, nhóm ${cur.group} ${URGENCY_GROUP[cur.group]}`}>
      <ResponsiveContainer><LineChart data={data} margin={{ left: 0, right: 124, top: 10, bottom: 0 }}>
        {BANDS.map(([g, y1, y2]) => <ReferenceArea key={g} y1={y1} y2={y2} fill={urgencyColors[g]} fillOpacity={0.07} stroke="none" ifOverflow="hidden"/>)}
        <CartesianGrid vertical={false} stroke="#eee9ef"/>
        <XAxis dataKey="t" type="number" scale="time" domain={[end - 30 * DAY, end]} tickFormatter={dayMonth} tick={{ fontSize: 12, fill: '#6B7280' }} axisLine={false} tickLine={false} minTickGap={24}/>
        <YAxis domain={[0, 100]} ticks={[0, URGENCY_THRESHOLDS.B, URGENCY_THRESHOLDS.A, 100]} width={40} tick={<BandTick/>} axisLine={false} tickLine={false}/>
        {BANDS.map(([g, y]) => <ReferenceLine key={g} y={y} stroke={urgencyColors[g]} strokeWidth={1.75} strokeDasharray={g === 'C' ? undefined : '6 4'} ifOverflow="visible"
          label={{ value: `${g} · ${URGENCY_GROUP[g]}`, position: 'right', offset: 10, fill: urgencyColors[g], fontSize: 12, fontWeight: 600 }}/>)}
        <Tooltip content={<ScoreTip/>}/>
        <Line dataKey="display" stroke="#2B333B" strokeWidth={2.5} dot={ScoreDot} activeDot={{ r: 5 }} isAnimationActive={false}/>
      </LineChart></ResponsiveContainer>
    </div>
    <small className="urgency-note">Vùng màu theo nhóm: A Khẩn từ 60 điểm · B Cần theo dõi 30–59 · C Ổn định dưới 30. Chấm nhỏ là điểm minh họa, tính lại lúc 02:00 mỗi ngày từ điểm dự đoán, sự cố và ticket của ngày đó;
      hình thoi là lần điểm khẩn thay đổi thật (chấm lại, sau cuộc gọi, đóng ticket); vòng tròn lớn là điểm hiện tại.</small>
  </div>;
}

/** Merchant page: the score, its group and the 30-day line; the formula, the two model scores and what a rescore changed sit behind "Xem chi tiết" (opened by a rescore). */
export function UrgencyCard({ v }: { v: Merchant360 }) {
  const u = v.merchant.urgency, role = useRoleStore(s => s.role), by = useActor(), { run, pending } = useAction();
  const [result, setResult] = useState<RescoreResult>(), [open, setOpen] = useState(false);
  if (u === undefined && !v.predictions) return null; // not computed by this server
  const preds = result?.predictions ?? v.predictions ?? [];
  const press = () => void run(() => rescore(v.row.id, by), r => r.change ? `Đã chấm lại · Điểm khẩn ${r.change.before.display} → ${r.change.after.display}` : 'Đã chấm lại', r => { setResult(r); setOpen(true); });
  return <Card title="Mức khẩn" description="Khi nào cần chăm sóc: điểm 0–100 từ 2 điểm dự đoán, luật trên dữ liệu và sự kiện hệ thống."
    action={can(role, 'orchestrator', 'edit') && <Button small variant="primary" disabled={pending} onClick={press}>{pending ? <LoaderCircle className="spin" size={15}/> : <RefreshCw size={15}/>}Chấm lại ngay</Button>}>
    <div className="card-body stack">
      {u ? <div className="group-head"><span className={`urgency-tile u-${u.group}`}>{u.display}</span>
        <div><strong>Nhóm {u.group} · {URGENCY_GROUP[u.group]}</strong><small>{u.lead ? `Tín hiệu nặng nhất: ${URGENCY_SIGNAL[u.lead]}` : 'Không có tín hiệu nào'}</small></div></div>
        : <p className="muted">Chưa tính mức khẩn.</p>}
      <UrgencyTrend v={v}/>
      <Button small variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? <ChevronUp size={15}/> : <ChevronDown size={15}/>}{open ? 'Thu gọn' : 'Xem chi tiết cách tính'}</Button>
      {open && <>
        {u && !!u.parts.length && !result?.change && <UrgencyFormula parts={u.parts} score={u.score}/>}{/* after a rescore the change below carries the same formula */}
        {!!preds.length && <><h4 className="kv-head">Điểm dự đoán</h4><Predictions items={preds}/></>}
        {v.predictionHistory && <PredictionTrend v={v}/>}
        {result?.change && <><h4 className="kv-head">Sau khi chấm lại</h4><UrgencyChangeView change={result.change}/></>}
      </>}
    </div>
  </Card>;
}
