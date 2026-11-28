import { Link } from 'react-router-dom';
import { Activity, Clock } from 'lucide-react';
import { useDashboard, useIncidents } from '../services/api';
import { Badge, Card, ErrorState, Kpi, PageTitle, Progress, Skeleton } from '../components/ui';
import { num, pct } from '../lib/format';
import { label, stages } from '../lib/labels';
import { careColors, careLabels, careTypes } from '../lib/careLabels';

export default function Dashboard() {
  const { data, isPending, refetch } = useDashboard();
  const { data: incidents } = useIncidents();
  if (isPending) return <Skeleton/>;
  if (!data) return <ErrorState onRetry={() => void refetch()}/>;
  const { groups, review, coverage30, coverageByStage, firstTouch, handoffs, incidentsActive, touchesPlanned, illustrative } = data;
  const total = groups.A + groups.B + groups.C;
  const p1 = incidents?.items.filter(i => i.severity === 'P1' && i.status === 'PENDING_APPROVAL') ?? [];
  const active = incidents?.items.filter(i => ['PENDING_APPROVAL', 'NOTIFYING', 'MITIGATED'].includes(i.status)) ?? [];
  const churn = illustrative.churnCaredVsHoldout;
  return <>
    <PageTitle title="Thống kê"/>
    <section className="today-strip" aria-label="Việc cần làm hôm nay">
      <strong><Clock size={17}/>Việc cần làm hôm nay</strong>
      <Link to={p1[0] ? '/incidents/' + p1[0].id + '/approve' : '/incidents'}><Badge tone="red">{p1.length}</Badge> incident P1 chờ PIC duyệt</Link>
      <Link to="/orchestrator?tab=review"><Badge tone="purple">{review}</Badge> merchant cần duyệt</Link>
      <Link to="/ai-calls?tab=handoffs"><Badge tone="orange">{handoffs.overdue}</Badge> ca quá SLA</Link>
    </section>
    <div className="kpi-grid section-gap">
      <Kpi title="Phủ chăm sóc 30 ngày" value={coverage30.eligible ? pct(100 * coverage30.cared / coverage30.eligible) : '—'} detail={`${coverage30.cared}/${coverage30.eligible} merchant ngoài holdout`}/>
      <Kpi title="Từ incident đến hỗ trợ đầu tiên" value={firstTouch.meanMinutes===null?'—':num(firstTouch.meanMinutes)+' phút'} detail={firstTouch.incidents+' incident có lượt hỗ trợ'}/>
      <Kpi title="Giao ca chưa nhận" value={handoffs.open} detail={`${handoffs.overdue} quá SLA`} to="/ai-calls?tab=handoffs"/>
      <Kpi title="Incident đang xử lý" value={incidentsActive} to="/incidents"/>
      <Kpi title="Kế hoạch chăm sóc" value={touchesPlanned.ai_call + touchesPlanned.in_app}
        detail={`${touchesPlanned.ai_call} AI gọi · ${touchesPlanned.in_app} trong ứng dụng`} to="/orchestrator"/>
      <Kpi title="Churn sau incident" value={<>{pct(churn.cared)} <Badge>minh họa</Badge></>} detail={`Tỉ lệ rời bỏ minh họa của nhóm đối chứng: ${pct(churn.holdout)}`}/>
    </div>
    <div className="grid2 section-gap">
      <Card title="Phân bố nhóm A/B/C" description="Theo khả năng tự xử lý · Chấm điểm 29 tín hiệu"><div className="card-body stack">
        {careTypes.map(group => <Link key={group} className="group-distribution" to={'/merchants?careType=' + group}>
          <div className="spread"><strong>{group} · {careLabels[group]}</strong><span>{groups[group]} / {total}</span></div>
          <Progress value={groups[group]} max={total} color={careColors[group]}/>
        </Link>)}
      </div></Card>
      <Card title="Incident cần theo dõi" action={<Link className="link" to="/incidents">Tất cả</Link>}><div className="card-body">
        {active.length ? active.map(i => <Link key={i.id} to={'/incidents/' + i.id} className="feed-item">
          <Activity size={17}/><div><strong>{i.title}</strong><p>{i.affected} merchant · {label(i.status)}</p></div><Badge value={i.severity}/>
        </Link>) : <p className="muted">Chưa có incident đang mở.</p>}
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
