import { Link } from 'react-router-dom';
import { Activity, Clock } from 'lucide-react';
import { useDashboard, useIncidents } from '../services/api';
import { Badge, Card, ErrorState, Kpi, PageTitle, Progress, Skeleton } from '../components/ui';
import { ShareBar, SentimentBar } from '../components/Quality';
import { num, pct } from '../lib/format';
import { label, stages } from '../lib/labels';
import { careColors, careLabels, careTypes } from '../lib/careLabels';
import { channelLabel, sentimentColor, sentimentLabel } from '../lib/quality';

const RESULT_COLORS = { resolved: '#2E9E6A', inProgress: '#3F8FED', unresolved: '#F79009' };
const share = (part: number, total: number) => total ? pct(Math.round(1000 * part / total) / 10) : '—';

export default function Dashboard() {
  const { data, isPending, refetch } = useDashboard();
  const { data: incidents } = useIncidents();
  if (isPending) return <Skeleton/>;
  if (!data) return <ErrorState onRetry={() => void refetch()}/>;
  const { groups, review, coverage30, coverageByStage, handoffs, incidentsActive, touchesPlanned, affected, resolution, quality } = data;
  const total = groups.A + groups.B + groups.C;
  const p1 = incidents?.items.filter(i => i.severity === 'P1' && i.status === 'PENDING_APPROVAL') ?? [];
  const active = incidents?.items.filter(i => ['PENDING_APPROVAL', 'NOTIFYING', 'MITIGATED'].includes(i.status)) ?? [];
  const all = resolution.reduce((a, r) => ({ resolved: a.resolved + r.resolved, open: a.open + r.inProgress + r.unresolved }), { resolved: 0, open: 0 });
  return <>
    <PageTitle title="Thống kê"/>
    <section className="today-strip" aria-label="Việc cần làm hôm nay">
      <strong><Clock size={17}/>Việc cần làm hôm nay</strong>
      <Link to={p1[0] ? '/incidents/' + p1[0].id + '/approve' : '/incidents'}><Badge tone="red">{p1.length}</Badge> sự cố P1 chờ người phụ trách duyệt</Link>
      <Link to="/orchestrator?tab=review"><Badge tone="purple">{review}</Badge> merchant cần duyệt</Link>
      <Link to="/ai-calls?tab=handoffs"><Badge tone="orange">{handoffs.overdue}</Badge> ca chuyển người quá SLA</Link>
    </section>
    <div className="kpi-grid section-gap">
      <Kpi title="Phủ chăm sóc 30 ngày" value={share(coverage30.cared, coverage30.eligible)} detail={`${coverage30.cared}/${coverage30.eligible} merchant ngoài nhóm đối chứng`}/>
      <Kpi title="Phủ merchant bị ảnh hưởng" value={share(affected.reached, affected.merchants)} detail={`${affected.reached}/${affected.merchants} merchant đã được tiếp cận · sự cố 30 ngày`} to="/incidents"/>
      <Kpi title="Tỷ lệ giải quyết 30 ngày" value={share(all.resolved, all.resolved + all.open)} detail={`${num(all.resolved)}/${num(all.resolved + all.open)} lượt chăm sóc · 4 kênh`}/>
      <Kpi title="Điểm chất lượng cuộc gọi" value={quality.rating === null ? '—' : `${num(quality.rating)}/5`} detail={`${quality.scored} cuộc gọi đã chấm · ${quality.reviewed} người chấm lại`} to="/insights"/>
      <Kpi title="Ca chuyển người chưa nhận" value={handoffs.open} detail={`${handoffs.overdue} quá SLA`} to="/ai-calls?tab=handoffs"/>
      <Kpi title="Kế hoạch chăm sóc" value={touchesPlanned.ai_call + touchesPlanned.in_app}
        detail={`${touchesPlanned.ai_call} AI gọi · ${touchesPlanned.in_app} trong ứng dụng`} to="/orchestrator"/>
    </div>
    <div className="grid2 section-gap">
      <Card title="Hiệu quả xử lý theo kênh" description="30 ngày. Thông báo sự cố tính là xong khi đã tới merchant (đã mở hoặc loa đã phát); thông báo chuyển sang gọi nhắc được tính ở kênh kế tiếp."><div className="card-body stack">
        {resolution.map(r => { const n = r.resolved + r.inProgress + r.unresolved; return <div key={r.channel} className="stack" style={{ gap: 6 }}>
          <div className="spread"><strong>{channelLabel[r.channel]}</strong><span>{share(r.resolved, n)} đã giải quyết · {num(n)} lượt</span></div>
          <ShareBar label={`Kết quả ${channelLabel[r.channel]}`} parts={[{ value: r.resolved, color: RESULT_COLORS.resolved, title: 'Đã giải quyết' }, { value: r.inProgress, color: RESULT_COLORS.inProgress, title: 'Đang xử lý' }, { value: r.unresolved, color: RESULT_COLORS.unresolved, title: 'Chưa giải quyết' }]}/>
          <small className="muted">{num(r.resolved)} đã giải quyết · {num(r.inProgress)} đang xử lý · {num(r.unresolved)} chưa giải quyết</small>
        </div>; })}
        <div className="inline wrap tiny">{(['resolved', 'inProgress', 'unresolved'] as const).map(k => <span key={k} className="inline"><i style={{ width: 10, height: 10, borderRadius: 3, background: RESULT_COLORS[k], display: 'inline-block' }}/>{k === 'resolved' ? 'Đã giải quyết' : k === 'inProgress' ? 'Đang xử lý' : 'Chưa giải quyết'}</span>)}</div>
      </div></Card>
      <Card title="Chất lượng & cảm xúc cuộc gọi" description="30 ngày, cuộc gọi đã chấm. Điểm người chấm lại thay điểm AI." action={<Link className="link" to="/insights">Xem insight</Link>}><div className="card-body stack">
        {!quality.scored ? <p className="muted">Chưa có cuộc gọi nào được chấm trong 30 ngày.</p> : <>
          <div className="grid2" style={{ gap: 12 }}>
            {([['Điểm tổng', quality.rating], ['Cách xử lý', quality.handling], ['Cách nói chuyện', quality.communication], ['Merchant tự chấm', quality.satisfaction]] as const).map(([t, v]) =>
              <div key={t} className="context-block"><small className="muted">{t}</small><div className="kpi-value">{v === null ? '—' : `${num(v)}/5`}</div></div>)}
          </div>
          <SentimentBar s={quality.sentiment}/>
          <div className="inline wrap tiny">{(['positive', 'neutral', 'negative'] as const).map(k => <span key={k} className="inline"><i style={{ width: 10, height: 10, borderRadius: 3, background: sentimentColor[k], display: 'inline-block' }}/>{sentimentLabel[k]} {num(quality.sentiment[k])} ({share(quality.sentiment[k], quality.scored)})</span>)}</div>
        </>}
        {/* đánh giá độc lập 29/11: AI chấm so với người chấm lại, trên các cuộc gọi có cả hai */}
        {quality.agreement && (quality.agreement.samples < 1 ? <p className="muted">Chưa có cuộc gọi nào vừa được AI chấm độc lập vừa được người chấm lại, nên chưa so được độ khớp.</p> : <>
          <div className="grid2" style={{ gap: 12 }}>
            <div className="context-block" title="Cùng kết quả cuối và mỗi tiêu chí lệch không quá 1 điểm"><div className="inline"><small className="muted">Tỷ lệ AI khớp người</small><Badge tone="gray">Minh họa</Badge></div><div className="kpi-value">{quality.agreement.matchRate}%</div></div>
            <div className="context-block" title="Trung bình |điểm AI − điểm người| theo từng tiêu chí"><div className="inline"><small className="muted">Độ lệch điểm trung bình</small><Badge tone="gray">Minh họa</Badge></div><div className="kpi-value">{quality.agreement.avgGap === null ? '—' : `${num(quality.agreement.avgGap)} điểm`}</div></div>
          </div>
          <small className="muted">Trên {num(quality.agreement.samples)} cuộc gọi có cả AI chấm và người chấm lại. Khớp = cùng kết quả cuối và mỗi tiêu chí lệch không quá 1 điểm.</small>
        </>)}
      </div></Card>
    </div>
    <div className="grid2 section-gap">
      <Card title="Phân bố nhóm A/B/C" description="Theo khả năng tự xử lý · Chấm điểm 29 tín hiệu"><div className="card-body stack">
        {careTypes.map(group => <Link key={group} className="group-distribution" to={'/merchants?careType=' + group}>
          <div className="spread"><strong>{group} · {careLabels[group]}</strong><span>{groups[group]} / {total}</span></div>
          <Progress value={groups[group]} max={total} color={careColors[group]}/>
        </Link>)}
      </div></Card>
      <Card title="Incident cần theo dõi" action={<Link className="link" to="/incidents">Tất cả</Link>}><div className="card-body stack">
        <div className="stack" aria-label="Phủ merchant bị ảnh hưởng">
          <Progress label="Đã chủ động tiếp cận" value={affected.reached} max={affected.merchants}/>
          <Progress label="Đã được chăm sóc xong" value={affected.cared} max={affected.merchants} color={RESULT_COLORS.resolved}/>
          <small className="muted">{affected.merchants - affected.reached} merchant bị ảnh hưởng chưa được tiếp cận · sự cố đã duyệt trong 30 ngày</small>
        </div>
        {active.length ? active.map(i => <Link key={i.id} to={'/incidents/' + i.id} className="feed-item">
          <Activity size={17}/><div><strong>{i.title}</strong><p>{i.affected} merchant · {label(i.status)}</p></div><Badge value={i.severity}/>
        </Link>) : <p className="muted">Chưa có sự cố đang mở.</p>}
        {incidentsActive > active.length && <small className="muted">{incidentsActive} sự cố đang xử lý</small>}
      </div></Card>
    </div>
    <Card className="section-gap" title="Phủ chăm sóc theo chặng"><div className="card-body journey-coverage">
      {Object.entries(stages).map(([stage,title])=>{
        const item=coverageByStage[stage as keyof typeof stages];
        return <div key={stage} className="journey-stage"><strong>{title}</strong>
          <span>{item ? item.cared+' / '+item.eligible : '—'}</span>
          <Progress value={item?.cared??0} max={item?.eligible??0}/>
        </div>;
      })}
    </div></Card>
  </>;
}
