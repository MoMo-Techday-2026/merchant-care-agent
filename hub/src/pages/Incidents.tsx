import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowUpRight, Plus } from 'lucide-react';
import type { IncidentNextStatus, IncidentStatus, IncidentView } from '@mca/shared';
import { approveIncident, changeIncident, draftIncident, useActor, useIncident, useIncidentCatalog, useIncidents, useMerchants } from '../services/api';
import { useRoleStore } from '../stores';
import { can } from '../lib/permissions';
import { date, num } from '../lib/format';
import { label } from '../lib/labels';
import { Badge, Button, Card, DataTable, EmptyState, ErrorState, Field, Kpi, MerchantLink, PageTitle, Select, Skeleton, Tabs, useAction } from '../components/ui';
import IncidentConsole from './IncidentConsole';
import IncidentMessageFields from '../components/IncidentMessage';

const transitions: Partial<Record<IncidentStatus, IncidentNextStatus[]>> = {
  NOTIFYING:['MITIGATED','RESOLVED'],MITIGATED:['RESOLVED'],RESOLVED:['FOLLOWING_UP'],FOLLOWING_UP:['CLOSED'],
};
const statusLabel: Record<IncidentNextStatus,string> = {
  MITIGATED:'Đánh dấu đã giảm ảnh hưởng',RESOLVED:'Đánh dấu đã xử lý',FOLLOWING_UP:'Bắt đầu theo dõi',CLOSED:'Đóng incident',
};

export default function Incidents() {
  const {data,isPending,refetch}=useIncidents();
  const [params]=useSearchParams();
  const role=useRoleStore(s=>s.role);
  const edit=can(role,'incidents','edit');
  const tab=params.get('tab')==='all'?'all':'active';
  const items=data?.items.filter(i=>tab==='all'||!['CLOSED','REJECTED'].includes(i.status))??[];
  return <>
    <PageTitle title="Incidents" actions={edit&&<>
      <Link className="btn" to="/incident-console">Trang tạo riêng <ArrowUpRight size={15}/></Link>
      <Link className="btn btn-primary" to="/incidents/new"><Plus size={15}/> Tạo incident</Link>
    </>}/>
    <Tabs items={[[ 'active','Đang theo dõi'],['all','Tất cả']]} value={tab}/>
    <div className="section-gap">{isPending?<Skeleton/>: !data?<ErrorState onRetry={()=>void refetch()}/>:
      <DataTable data={items} columns={[
        {accessorKey:'title',header:'Incident',cell:({row:{original:i}})=><Link className="link" to={'/incidents/'+i.id}>{i.title}</Link>},
        {accessorKey:'severity',header:'Mức độ',cell:({row})=><Badge value={row.original.severity}/>},
        {accessorKey:'system',header:'Hệ thống',cell:({row})=>label(row.original.system)},
        {accessorKey:'status',header:'Trạng thái',cell:({row})=><Badge value={row.original.status}/>},
        {accessorKey:'affectedCount',header:'Merchant ảnh hưởng'},
        {accessorKey:'createdAt',header:'Ghi nhận',cell:({row})=>date(row.original.createdAt)},
        {id:'approve',header:'Duyệt',cell:({row:{original:i}})=>edit&&i.status==='PENDING_APPROVAL'&&<Link className="link" to={'/incidents/'+i.id+'/approve'}>Duyệt</Link>},
      ]}/>}</div>
  </>;
}

export function IncidentCreate() {
  return <IncidentConsole embedded/>;
}

export function IncidentApprove() {
  const {incidentId=''}=useParams();
  const {data,isPending,refetch,error}=useIncident(incidentId);
  if (isPending)return <Skeleton/>;
  if(!data)return error&&'status' in error&&error.status===404?<EmptyState title="Không tìm thấy incident"/>:<ErrorState onRetry={()=>void refetch()}/>;
  return <ApprovalForm key={data.id} incident={data}/>;
}

function ApprovalForm({incident}: {incident:IncidentView}) {
  const navigate=useNavigate();
  const role=useRoleStore(s=>s.role);
  const catalog=useIncidentCatalog().data;
  const {run,pending}=useAction();
  const [version,setVersion]=useState(incident.version);
  const [message,setMessage]=useState(incident);
  const [actor,setActor]=useState('');
  const [reason,setReason]=useState('');
  const [action,setAction]=useState<'approve'|'reject'|'changes'>('approve');
  const [drafting,setDrafting]=useState(false);
  const [draftError,setDraftError]=useState('');
  const by=actor;

  async function suggest() {
    setDrafting(true);setDraftError('');
    try{
      const draft=await draftIncident({title:incident.title,description:incident.description,etaText:incident.etaText},incident.affectedCount);
      setMessage(current=>({...current,...draft}));
    }catch(e){setDraftError(e instanceof Error?e.message:'Chưa soạn được nội dung.');}
    finally{setDrafting(false);}
  }
  function submit(e:FormEvent) {
    e.preventDefault();
    const {approvedMessage,soundboxText,inapp}=message;
    void run(()=>approveIncident(incident.id,version,action,by,reason.trim()||undefined,
      action==='approve'?{approvedMessage,soundboxText,inapp}:undefined),'Đã cập nhật incident',()=>navigate('/incidents/'+incident.id));
  }
  const mayEdit=can(role,'incidents','edit')&&incident.status==='PENDING_APPROVAL';
  return <>
    <Link className="link" to={'/incidents/'+incident.id}>← Chi tiết incident</Link>
    <PageTitle title={'Duyệt · '+incident.title}/>
    {mayEdit ? <Card title="Duyệt nội dung thông báo" action={<Button small onClick={()=>void suggest()} disabled={drafting||pending}>{drafting?'Đang soạn…':'AI soạn nội dung'}</Button>}>
      <form className="card-body stack" onSubmit={submit}>
        {draftError&&<p className="error-text" role="alert">{draftError}</p>}
        {incident.version!==version&&<div className="notice warning">Incident vừa thay đổi. <Button type="button" small onClick={()=>{setVersion(incident.version);setMessage(incident);}}>Tải bản mới</Button></div>}
        <div className="inline wrap"><Badge value={incident.severity}/><strong>Người tạo: {incident.createdBy}</strong></div>
        <Field label="Người duyệt (PIC)"><Select value={by} options={[['','Chọn người duyệt'],...(catalog?.actors??[]).map(a=>[a.name,a.name] as [string,string])]}
          onChange={e=>setActor(e.target.value)}/></Field>
        <Field label="Quyết định"><Select value={action} onChange={e=>setAction(e.target.value as typeof action)}
          options={[[ 'approve','Duyệt'],['changes','Yêu cầu chỉnh sửa'],['reject','Từ chối']]}/></Field>
        {action==='approve'?<IncidentMessageFields value={message} onChange={next=>setMessage({...message,...next})}/>:
          <Field label="Lý do"><textarea value={reason} required minLength={3} maxLength={300} onChange={e=>setReason(e.target.value)}/></Field>}
        <Button type="submit" variant="primary" disabled={pending||drafting||!by||incident.version!==version||
          (action==='approve'?!message.approvedMessage.trim():reason.trim().length<3)}>Xác nhận</Button>
      </form>
    </Card>:<EmptyState title="Incident này không còn chờ duyệt" text="Có thể người khác đã duyệt hoặc xử lý. Mở chi tiết incident để xem trạng thái mới nhất." action={<Link className="btn" to={'/incidents/'+incident.id}>Xem chi tiết</Link>}/>}
  </>;
}

export function IncidentDetail() {
  const {incidentId=''}=useParams();
  const {data:inc,isPending,error,refetch}=useIncident(incidentId);
  const merchants=useMerchants().data?.items??[];
  const role=useRoleStore(s=>s.role);
  const actor=useActor();
  const {run,pending}=useAction();
  if (isPending)return <Skeleton/>;
  if(!inc)return error&&'status' in error&&error.status===404?<EmptyState title="Không tìm thấy incident"/>:<ErrorState onRetry={()=>void refetch()}/>;
  const affected=merchants.filter(m=>inc.affectedMerchantIds.includes(m.id));
  const next=can(role,'incidents','edit')?transitions[inc.status]??[]:[];
  const progress=inc.progress;
  return <>
    <Link className="link" to="/incidents">← Incidents</Link>
    <PageTitle title={inc.title} actions={can(role,'incidents','edit')&&inc.status==='PENDING_APPROVAL'&&
      <Link className="btn btn-primary" to={'/incidents/'+inc.id+'/approve'}>Duyệt incident</Link>}/>
    <div className="inline wrap mb16"><Badge value={inc.severity}/><Badge value={inc.status}/>
      <span>{label(inc.system)} · {inc.createdBy} · {date(inc.createdAt)}</span></div>
    <div className="grid2 section-gap">
      <Card title="Thông tin sự cố"><div className="card-body stack">
        <p>{inc.description||'—'}</p><p>Bắt đầu {date(inc.startedAt)} · Dự kiến {inc.etaText||'—'}</p>
        <div className="inline wrap">{Object.values(inc.scope).flat().map((value,i)=><Badge key={i}>{value}</Badge>)}</div>
        {!!next.length&&<div className="inline wrap">{next.map(status=><Button small key={status} disabled={pending}
          onClick={()=>void run(()=>changeIncident(inc.id,inc.version,status,actor),'Đã cập nhật trạng thái')}>{statusLabel[status]}</Button>)}</div>}
      </div></Card>
      <Card title={inc.status==='PENDING_APPROVAL'?'Nội dung dự thảo':'Nội dung thông báo'}><div className="card-body stack">
        <p><strong>AI gọi</strong> · {inc.approvedMessage||'—'}</p>
        <p><strong>Loa</strong> · {inc.soundboxText||'—'}</p>
        <p><strong>Trong ứng dụng</strong> · {[inc.inapp.title,inc.inapp.body].filter(Boolean).join(' · ')||'—'}</p>
      </div></Card>
    </div>
    <div className="kpi-grid section-gap">
      <Kpi title="Merchant bị ảnh hưởng" value={inc.affectedCount}/>
      <Kpi title="Đã gọi / kết nối" value={progress.called+' / '+progress.connected}/>
      <Kpi title="Đã gửi trong ứng dụng" value={progress.inappSent}/>
      <Kpi title="Đã phát loa" value={<>{progress.soundboxPlayed??'—'} <Badge>minh họa</Badge></>}/>
      <Kpi title="Đã mở trong ứng dụng" value={<>{progress.inappOpened??'—'} <Badge>minh họa</Badge></>}/>
      <Kpi title="Hài lòng trung bình" value={progress.avgSatisfaction===null?'—':num(progress.avgSatisfaction)+' / 5'}/>
    </div>
    <div className="grid2 section-gap">
      <Card title="Merchant bị ảnh hưởng"><div className="card-body stack">
        {affected.length?affected.map(m=><MerchantLink key={m.id} m={m}/>):<span className="muted">{inc.status==='PENDING_APPROVAL'?'Phạm vi được xác nhận khi PIC duyệt.':'Chưa có merchant được gắn.'}</span>}
      </div></Card>
      <Card title="Nhật ký incident"><div className="card-body stack">{inc.timeline.length?inc.timeline.map((item,i)=><div key={i} className="feed-item">
        <div><strong>{item.label}</strong><p>{date(item.at)} · {item.by??'—'}</p>{item.reason&&<p>{item.reason}</p>}</div>
      </div>):<span className="muted">Chưa có nhật ký.</span>}</div></Card>
    </div>
  </>;
}
