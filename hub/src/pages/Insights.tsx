import { Link, useSearchParams } from 'react-router-dom';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend } from 'recharts';
import { useInsights } from '../services/api';
import { Badge, Button, Card, DataTable, EmptyState, ErrorState, Kpi, PageTitle, Progress, Skeleton } from '../components/ui';
import { OutcomeBadge, SentimentBadge } from '../components/Quality';
import { date, num, pct, shortDate } from '../lib/format';
import { sentimentColor, sentimentLabel, topicLabel } from '../lib/quality';

/** Chất lượng 29/11: what merchants talk about, how they feel over time, who needs attention. Every number comes from scored calls in the DB (GET /views/insights). */
export default function Insights() {
  const { data, isPending, refetch } = useInsights();
  const [params, setParams] = useSearchParams();
  const open = (callId: string) => { const next = new URLSearchParams(params); next.set('callId', callId); setParams(next); };
  if (isPending) return <Skeleton/>;
  if (!data) return <ErrorState onRetry={() => void refetch()}/>;
  const { quality: q, topics, sentimentDaily, watch, watchTotal, recent } = data;
  const top = Math.max(1, q.scored);
  const days = sentimentDaily.map(d => ({ ...d, name: shortDate(d.date + 'T05:00:00Z') }));
  return <>
    <PageTitle title="Insight khách hàng"/>
    <div className="kpi-grid section-gap">
      <Kpi title="Cuộc gọi đã chấm" value={num(q.scored)} detail="30 ngày gần nhất"/>
      <Kpi title="Điểm chất lượng" value={q.rating === null ? '—' : `${num(q.rating)}/5`} detail={`${q.reviewed} cuộc gọi người chấm lại`}/>
      <Kpi title="Cảm xúc tích cực" value={q.scored ? pct(Math.round(1000 * q.sentiment.positive / q.scored) / 10) : '—'} detail={`${q.sentiment.negative} cuộc gọi tiêu cực`}/>
      <Kpi title="Merchant cần chú ý" value={watchTotal} detail="Cuộc gọi gần nhất chưa ổn"/>
    </div>
    {!q.scored ? <Card className="section-gap"><EmptyState title="Chưa có insight" text="Insight xuất hiện sau khi cuộc gọi kết thúc và được chấm chất lượng."/></Card> : <>
      <div className="grid2 section-gap">
        <Card title="Chủ đề hay gặp" description="Số cuộc gọi theo chủ đề chính trên tổng cuộc gọi đã chấm, 30 ngày"><div className="card-body stack">
          {topics.map(t => <div key={t.topic} className="stack" style={{ gap: 4 }}>
            <Progress label={topicLabel[t.topic]} value={t.calls} max={top}/>
            {(t.negative > 0 || t.unresolved > 0) && <small className="muted">{t.negative > 0 && `${t.negative} tiêu cực`}{t.negative > 0 && t.unresolved > 0 && ' · '}{t.unresolved > 0 && `${t.unresolved} chưa giải quyết`}</small>}
          </div>)}
        </div></Card>
        <Card title="Cảm xúc theo ngày" description="Số cuộc gọi đã chấm theo cảm xúc cuối cuộc gọi, 14 ngày"><div className="chart" style={{ height: 280 }} aria-label="Cảm xúc theo ngày">
          <ResponsiveContainer><BarChart data={days} margin={{ left: 0, top: 15, right: 10 }}>
            <CartesianGrid vertical={false} stroke="#eee9ef"/><XAxis dataKey="name" tick={{ fontSize: 12 }} axisLine={false} tickLine={false} minTickGap={8}/><YAxis allowDecimals={false} tick={{ fontSize: 12 }} axisLine={false} tickLine={false} width={32}/>
            <Tooltip/><Legend iconType="circle" wrapperStyle={{ fontSize: 13 }}/>
            {(['positive', 'neutral', 'negative'] as const).map((k, i) => <Bar key={k} dataKey={k} name={sentimentLabel[k]} stackId="s" fill={sentimentColor[k]} isAnimationActive={false} radius={i === 2 ? [4, 4, 0, 0] : 0}/>)}
          </BarChart></ResponsiveContainer>
        </div></Card>
      </div>
      <Card className="section-gap" title="Merchant cần chú ý" description="Cuộc gọi gần nhất của merchant chưa giải quyết, có cảm xúc tiêu cực hoặc điểm từ 2 trở xuống.">
        {!watch.length ? <EmptyState title="Không có merchant cần chú ý" text="Cuộc gọi gần nhất của mọi merchant đều ổn."/> : <DataTable data={watch} pagination={false} columns={[
          { accessorKey: 'storeName', header: 'Merchant', cell: ({ row: { original: w } }) => <Link className="link" to={'/merchants/' + w.merchantId}>{w.storeName}</Link> },
          { id: 'reasons', header: 'Lý do', cell: ({ row: { original: w } }) => <span className="inline wrap">{w.reasons.map(r => <Badge key={r} tone="orange">{r}</Badge>)}</span> },
          { accessorKey: 'insight', header: 'Insight', cell: ({ row }) => <span style={{ whiteSpace: 'normal' }}>{row.original.insight}</span> },
          { accessorKey: 'at', header: 'Cuộc gọi', cell: ({ row }) => date(row.original.at) },
          { id: 'open', header: '', cell: ({ row: { original: w } }) => <Button small onClick={() => open(w.callId)}>Xem</Button> },
        ]}/>}
        {watchTotal > watch.length && <p className="muted card-body">và {watchTotal - watch.length} merchant khác cần chú ý</p>}
      </Card>
      <Card className="section-gap" title="Insight mới nhất" description="Mỗi cuộc gọi một câu cho nhân viên chăm sóc"><div className="card-body stack">
        {recent.map(r => <div key={r.callId} className="feed-item">
          <div style={{ flex: 1 }}><strong><Link className="link" to={'/merchants/' + r.merchantId}>{r.storeName}</Link></strong> <small className="muted">· {topicLabel[r.topic]} · {date(r.at)}</small>
            <p>{r.insight}</p><span className="inline wrap"><OutcomeBadge outcome={r.outcome}/><SentimentBadge value={r.sentiment}/><small className="muted">{r.rating}/5</small></span></div>
          <Button small onClick={() => open(r.callId)}>Xem cuộc gọi</Button>
        </div>)}
      </div></Card>
    </>}
  </>;
}
