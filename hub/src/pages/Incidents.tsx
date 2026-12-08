import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ChevronDown, ChevronUp, LoaderCircle, Plus } from 'lucide-react';
import { scopePreview } from '../lib/scopePreview';
import type { IncidentNextStatus, IncidentStatus, IncidentView } from '@mca/shared';
import { approveIncident, changeIncident, draftIncident, useActor, useIncident, useIncidentCatalog, useIncidentPlan, useIncidents, useMerchants } from '../services/api';
import { useRoleStore } from '../stores';
import { can } from '../lib/permissions';
import { date, fold, noShout, now, num, plain } from '../lib/format';
import { RECUR_DAYS, RECUR_MIN, splitIncidents } from '../lib/incidentKind';
import type { ColumnDef } from '@tanstack/react-table';
import { label } from '../lib/labels';
import { careLabels, groupText } from '../lib/careLabels';
import { backTo, RETURNING } from '../lib/backTo';
import { Badge, Button, Card, DataTable, EmptyState, ErrorState, Field, PageTitle, Skeleton, Tabs, useAction } from '../components/ui';
import { FieldSelect } from '../components/Filters';
import IncidentHourly from '../components/IncidentHourly';
import IncidentFlowModal, { useCareSteps, type IncidentFlowState } from '../components/IncidentFlow';
import { countsOf } from '../components/CareMatrix';
import { merchantColumns } from './Merchants';
import IncidentMessageFields, { messageTooLong } from '../components/IncidentMessage';
export { default as IncidentCreate } from './IncidentCreate';

const transitions: Partial<Record<IncidentStatus, IncidentNextStatus[]>> = {
  NOTIFYING:['MITIGATED','RESOLVED'],MITIGATED:['RESOLVED'],RESOLVED:['CLOSED'],FOLLOWING_UP:['CLOSED'], // bỏ bước Bắt đầu theo dõi (khớp incidentTransitions ở máy chủ)
};
const statusLabel: Record<IncidentNextStatus,string> = {
  MITIGATED:'Đánh dấu đã giảm ảnh hưởng',RESOLVED:'Đánh dấu đã xử lý',FOLLOWING_UP:'Bắt đầu theo dõi',CLOSED:'Đóng sự cố',
};

/** Sự cố: không còn tab; 2 bảng theo loại. Thường xuyên = cùng hệ thống có từ 2 sự cố trong 90 ngày (lib/incidentKind), còn lại là adhoc. Mỗi bảng có cả sự cố đã đóng. */
export default function Incidents() {
  const {data,isPending,refetch}=useIncidents();
  const role=useRoleStore(s=>s.role);
  const edit=can(role,'incidents','edit');
  const split=data?splitIncidents(data.items,now().getTime()):null;
  const columns:ColumnDef<IncidentView>[]=[
    {accessorKey:'title',header:'Sự cố',cell:({row:{original:i}})=><Link className="link" to={'/incidents/'+i.id}>{i.title}</Link>},
    {accessorKey:'severity',header:'Mức độ',cell:({row})=><Badge value={row.original.severity}/>},
    {accessorKey:'system',header:'Hệ thống',cell:({row})=>label(row.original.system)},
    {accessorKey:'status',header:'Trạng thái',cell:({row})=><Badge value={row.original.status}/>},
    {accessorKey:'affectedCount',header:'Merchant ảnh hưởng',cell:({row:{original:i}})=>i.affectedCount||i.status!=='PENDING_APPROVAL'?i.affectedCount:<span className="muted">Gắn khi duyệt</span>},
    {accessorKey:'createdAt',header:'Ghi nhận',cell:({row})=>date(row.original.createdAt)},
    {id:'approve',header:'Duyệt',cell:({row:{original:i}})=>edit&&i.status==='PENDING_APPROVAL'&&<Link className="link" to={'/incidents/'+i.id+'/approve'}>Duyệt</Link>},
  ];
  return <>
    <PageTitle title="Sự cố" actions={edit&&<Link className="btn btn-primary" to="/incidents/new"><Plus size={15}/> Tạo sự cố</Link>}/>
    {isPending?<Skeleton/>:!split?<ErrorState onRetry={()=>void refetch()}/>:<div className="stack">
      <IncidentHourly/>
      <Card title={<span className="inline wrap">Sự cố adhoc · {num(split.adhoc.length)}<span className="source-tag alert">Happy merchant group alert H+1</span><span className="source-tag alert">CS ticket alert H+1</span></span>} description="Sự cố chưa biết nguyên nhân và cần can thiệp">
        <DataTable data={split.adhoc} columns={columns} pageSize={10} empty={{title:'Chưa có sự cố adhoc',text:'Sự cố mới tạo hiện ở đây nếu hệ thống đó chưa gặp sự cố trong 90 ngày.'}}/>
      </Card>
      <Card title={<span className="inline">Sự cố thường xuyên · {num(split.recurring.length)}<span className="source-tag">lakehouse realtime</span></span>} description="Sự cố đã từng xảy ra và biết nguyên nhân và hướng xử lý trước đó">
        <DataTable data={split.recurring} columns={columns} pageSize={10} empty={{title:'Chưa có sự cố lặp lại',text:`Khi một hệ thống gặp sự cố từ ${RECUR_MIN} lần trong ${RECUR_DAYS} ngày, các sự cố đó hiện ở đây.`}}/>
      </Card>
    </div>}
  </>;
}

/** Before approving, the người phụ trách sees who is in scope and how each merchant will be told. */
const ScopeChips=({scope:s}:{scope:IncidentView['scope']})=>{
  const chips=[...(s.provinces??[]).map(v=>'Tỉnh / thành: '+v),...(s.models??[]).map(v=>'Model loa: '+v),...(s.providers??[]).map(v=>'Nhà mạng: '+v),...(s.merchantIds?.length?[`${s.merchantIds.length} merchant theo danh sách`]:[])];
  return <div className="inline wrap">{chips.length?chips.map(c=><Badge key={c}>{c}</Badge>):<span className="muted">Toàn bộ merchant</span>}</div>;
};
/** Phạm vi để người duyệt xem trước: danh sách merchant (tính ở trình duyệt) và kế hoạch kênh do luật tính ở máy chủ (chính hàm máy chủ dùng lúc duyệt để gửi).
 * Dùng cho thẻ phạm vi và nút "Duyệt và gửi". Chỉ hỏi kế hoạch khi sự cố còn chờ duyệt. */
function useScope(incident: IncidentView | undefined) {
  const catalog=useIncidentCatalog(),merchants=useMerchants();
  const plan=useIncidentPlan(incident?.status==='PENDING_APPROVAL'?{incidentId:incident.id}:null);
  return { p: incident&&catalog.data?scopePreview(catalog.data,incident.scope):undefined, plan: plan.data,
    rows: new Map(merchants.data?.items.map(r=>[r.id,r])), error: catalog.isError||plan.isError,
    retry: ()=>{void catalog.refetch();void merchants.refetch();void plan.refetch();} };
}
/** Màn sự cố: số liệu một hàng, danh sách merchant thu gọn — bấm mới xổ ra, không trải cả trang. */
function ScopeCard({ incident, s, note }: { incident: IncidentView; s: ReturnType<typeof useScope>; note?: string | null }) {
  const [open,setOpen]=useState(false),p=s.p,plan=s.plan,SHOW=30;
  return <Card title="Phạm vi ảnh hưởng" description="Merchant nhận thông báo ngay khi sự cố được duyệt. Kênh và danh sách gọi do luật tính, người duyệt bấm."><div className="card-body stack">
    <ScopeChips scope={incident.scope}/>
    {s.error?<p className="error-text" role="alert">Chưa tải được kế hoạch gửi. <Button small onClick={s.retry}>Thử lại</Button></p>
    :!p||!plan?<p className="muted inline"><LoaderCircle className="spin" size={16}/>Đang tính phạm vi…</p>
    :<>
      <div className="stat-row">
        <div><strong>{num(plan.total)}</strong><span>merchant trong phạm vi</span><small>{careLabels.A} {num(plan.byGroup.A)} · {careLabels.B} {num(plan.byGroup.B)} · {careLabels.C} {num(plan.byGroup.C)}</small></div>
        <div><strong>{num(plan.inApp.length)}</strong><span>thông báo trong ứng dụng</span><small>{plan.noContact?`mọi merchant trong phạm vi, trừ ${num(plan.noContact)} đang tạm giữ`:'mọi merchant trong phạm vi'}</small></div>
        <div><strong>{num(plan.speaker.length)}</strong><span>loa đọc thông báo</span><small>{plan.speakerOffline?`loa đang kết nối · ${num(plan.speakerOffline)} loa mất kết nối không đọc được`:'loa đang kết nối'}</small></div>
        <div><strong>{num(plan.call.proposed.length)}</strong><span>AI gọi báo</span><small>{plan.call.cap?`đề xuất, tối đa ${num(plan.call.cap)} (P1, P2) · ${num(plan.call.eligible)} merchant ${careLabels.B.toLowerCase()}, ${careLabels.C.toLowerCase()} đủ điều kiện`:'P3, P4 không gọi'}</small></div>
      </div>
      {plan.handoffP1&&<p className="muted tiny">Sự cố P1: khi duyệt, hệ thống mở thêm một ca trực sự cố P1.</p>}
      {note&&<p>{note} <span className="ai-tag">AI điều phối</span></p>}
      {p.merchants.length?<div>
        <button type="button" className="branch-more" aria-expanded={open} onClick={()=>setOpen(!open)}>{open?<>Ẩn danh sách <ChevronUp size={14}/></>:<>Xem {num(p.merchants.length)} merchant <ChevronDown size={14}/></>}</button>
        {open&&<div className="scope-merchants">{p.merchants.slice(0,SHOW).map(m=>{const r=s.rows.get(m.id);
          return <Link key={m.id} to={'/merchants/'+m.id} title={noShout(r?`${r.storeName} · ${[r.district,r.province].filter(Boolean).join(', ')}`:m.storeName)}><span>{noShout(r?.storeName??m.storeName)}</span><small>{m.id}{r?.group?' · '+groupText(r):''}</small></Link>;})}
          {p.merchants.length>SHOW&&<small className="muted">và {num(p.merchants.length-SHOW)} merchant khác</small>}</div>}
      </div>:<p className="muted">Không có merchant nào khớp phạm vi. Chọn "Yêu cầu sửa" để người tạo sửa lại.</p>}
    </>}
  </div></Card>;
}

/** Người duyệt chọn sẵn ở bước Quyết định: Trần Bảo Vy. Người tạo không tự duyệt sự cố của mình (máy chủ chặn self_approval),
 * nên khi chính Trần Bảo Vy tạo thì ô để trống cho chọn người khác. Vẫn đổi được người duyệt. */
const DEFAULT_APPROVER=['tran bao vy','tran bao vi'];
export function defaultApprover(actors:{name:string}[],createdBy:string){
  return actors.find(a=>DEFAULT_APPROVER.includes(fold(a.name).trim())&&a.name.toLocaleLowerCase('vi')!==createdBy.toLocaleLowerCase('vi'))?.name??'';
}

export function IncidentApprove() {
  const {incidentId=''}=useParams();
  const {data,isPending,refetch,error}=useIncident(incidentId);
  if (isPending)return <Skeleton/>;
  if(!data)return error&&'status' in error&&error.status===404?<EmptyState title="Không tìm thấy sự cố" text="Mã sự cố không đúng hoặc đã bị xóa."/>:<ErrorState onRetry={()=>void refetch()}/>;
  return <ApprovalForm key={data.id} incident={data}/>;
}

function ApprovalForm({incident}: {incident:IncidentView}) {
  const navigate=useNavigate();
  const role=useRoleStore(s=>s.role);
  const catalog=useIncidentCatalog().data;
  const {run,pending}=useAction();
  const [version,setVersion]=useState(incident.version);
  const [message,setMessage]=useState(incident);
  const [actor,setActor]=useState<string|null>(null); // null: chưa đổi, dùng người duyệt chọn sẵn
  const [reason,setReason]=useState('');
  const [action,setAction]=useState<'approve'|'reject'|'changes'>('approve');
  const [drafting,setDrafting]=useState(false);
  const [draftError,setDraftError]=useState('');
  const [note,setNote]=useState<string|null>(null);
  const approvers=(catalog?.actors??[]).filter(a=>a.name.toLocaleLowerCase('vi')!==incident.createdBy.toLocaleLowerCase('vi')); // người tạo không tự duyệt (cùng phép so của máy chủ)
  const by=actor??defaultApprover(approvers,incident.createdBy);
  const care=useCareSteps(); // ma trận Điều phối lúc chưa duyệt: popup sau khi duyệt so với số này

  async function suggest() {
    setDrafting(true);setDraftError('');
    try{
      const draft=await draftIncident({title:incident.title,description:incident.description,etaText:incident.etaText},incident.affectedCount,{incidentId:incident.id});
      setMessage(current=>({...current,...draft.message}));setNote(draft.note);
    }catch(e){setDraftError(e instanceof Error?e.message:'Chưa soạn được nội dung.');}
    finally{setDrafting(false);}
  }
  function submit(e:FormEvent) {
    e.preventDefault();
    const {approvedMessage,soundboxText,inapp}=message;
    // duyệt: sang chi tiết sự cố kèm popup luồng điều phối chăm sóc (số trước lúc duyệt + những gì vừa gửi)
    const incidentFlow:IncidentFlowState|undefined=action==='approve'?{before:care&&countsOf(care),notified:n,speaker:scope.plan?.speaker.length??0,calls}:undefined;
    void run(()=>approveIncident(incident.id,version,action,by,reason.trim()||undefined,
      action==='approve'?{approvedMessage,soundboxText,inapp}:undefined),'Đã cập nhật sự cố',()=>navigate('/incidents/'+incident.id,incidentFlow&&{state:{incidentFlow}}));
  }
  const mayEdit=can(role,'incidents','edit')&&incident.status==='PENDING_APPROVAL';
  const scope=useScope(incident),n=scope.plan?.inApp.length??incident.affectedCount,calls=scope.plan?.call.proposed.length??0;
  const tooLong=action==='approve'&&messageTooLong(message);
  const ready=!!by&&incident.version===version&&!tooLong&&(action==='approve'?!!message.approvedMessage.trim():reason.trim().length>=3);
  const DECISIONS:[typeof action,string][]=[['approve','Duyệt'],['changes','Yêu cầu sửa'],['reject','Từ chối']];
  const back=backTo('/incidents/'+incident.id+'/approve',{to:'/incidents/'+incident.id,label:'Chi tiết sự cố'});
  return <>
    <Link className="link" to={back.to} state={RETURNING}>← {back.label}</Link>
    <PageTitle title={'Duyệt · '+incident.title}/>
    <div className="inline wrap mb16"><Badge value={incident.severity}/><span className="muted">{label(incident.system)} · tạo bởi {plain(incident.createdBy)} · {date(incident.createdAt)}</span></div>
    {mayEdit ? <form className="approve-layout" onSubmit={submit}>
      <div className="stack">
        <ScopeCard incident={incident} s={scope} note={note}/>
        <Card title="Nội dung gửi merchant" description="Mỗi kênh một nội dung: mọi merchant nhận thông báo, loa đang kết nối đọc thông báo, merchant được đề xuất nhận thêm cuộc AI gọi."
          action={<Button type="button" small onClick={()=>void suggest()} disabled={drafting||pending}>{drafting?'Đang soạn…':'AI soạn lại'}</Button>}>
          <div className="card-body stack">
            {draftError&&<p className="error-text" role="alert">{draftError}</p>}
            <IncidentMessageFields value={message} onChange={next=>setMessage({...message,...next})} counts={scope.plan&&{aiCall:scope.plan.call.proposed.length,inApp:scope.plan.inApp.length,speaker:scope.plan.speaker.length}}/>
          </div>
        </Card>
      </div>
      <aside className="approve-side"><Card title="Quyết định"><div className="card-body stack">
        {incident.version!==version&&<div className="notice warning">Sự cố vừa thay đổi. <Button type="button" small onClick={()=>{setVersion(incident.version);setMessage(incident);}}>Tải bản mới</Button></div>}
        <Field label="Người duyệt"><FieldSelect label="Người duyệt" value={by} options={[['','Chọn người duyệt'],...approvers.map(a=>[a.name,noShout(a.name)] as [string,string])]} onChange={setActor}/></Field>
        <div className="field"><span>Quyết định</span><div className="seg" role="radiogroup" aria-label="Quyết định">{DECISIONS.map(([k,t])=>
          <button key={k} type="button" role="radio" aria-checked={action===k} className={action===k?'on':''} onClick={()=>setAction(k)}>{t}</button>)}</div></div>
        {action!=='approve'&&<Field label="Lý do"><textarea rows={3} value={reason} minLength={3} maxLength={300} onChange={e=>setReason(e.target.value)} placeholder={action==='changes'?'Ví dụ: phạm vi thiếu Hải Phòng':'Ví dụ: báo nhầm, hệ thống vẫn chạy bình thường'}/></Field>}
        <p className="muted tiny">{action==='approve'?`Bấm duyệt là gửi ngay thông báo cho ${num(n)} merchant theo nội dung bên trái${calls?` và xếp ${num(calls)} cuộc AI gọi`:''}.`:action==='changes'?'Người tạo nhận lại sự cố để sửa phạm vi hoặc nội dung. Chưa gửi gì cho merchant.':'Sự cố được đóng, không gửi gì cho merchant.'}</p>
        <Button type="submit" variant="primary" disabled={pending||drafting||!ready}>{action==='approve'?`Duyệt và gửi cho ${num(n)} merchant`:action==='changes'?'Gửi yêu cầu sửa':'Từ chối sự cố'}</Button>
        {!by?<small className="muted">Chọn người duyệt để tiếp tục.</small>:tooLong?<small className="error-text">Rút gọn nội dung đang vượt số ký tự (ô đỏ) để duyệt.</small>:action==='approve'&&!message.approvedMessage.trim()?<small className="muted">Cần kịch bản AI gọi để duyệt. Bấm "AI soạn lại" nếu chưa có.</small>:action!=='approve'&&reason.trim().length<3?<small className="muted">Ghi lý do (ít nhất 3 ký tự) để tiếp tục.</small>:null}
      </div></Card></aside>
    </form>:<EmptyState title="Sự cố này không còn chờ duyệt" text="Có thể người khác đã duyệt hoặc xử lý. Mở chi tiết sự cố để xem trạng thái mới nhất." action={<Link className="btn" to={'/incidents/'+incident.id}>Xem chi tiết</Link>}/>}
  </>;
}

export function IncidentDetail() {
  const {incidentId=''}=useParams();
  const {data:inc,isPending,error,refetch}=useIncident(incidentId);
  const merchants=useMerchants().data?.items??[];
  const role=useRoleStore(s=>s.role);
  const actor=useActor();
  const {run,pending}=useAction();
  const scope=useScope(inc);
  const loc=useLocation(),navigate=useNavigate(),flow=(loc.state as {incidentFlow?:IncidentFlowState}|null)?.incidentFlow; // vừa duyệt xong (từ trang duyệt)
  if (isPending)return <Skeleton/>;
  if(!inc)return error&&'status' in error&&error.status===404?<EmptyState title="Không tìm thấy sự cố" text="Mã sự cố không đúng hoặc đã bị xóa."/>:<ErrorState onRetry={()=>void refetch()}/>;
  const affected=merchants.filter(m=>inc.affectedMerchantIds.includes(m.id));
  const next=can(role,'incidents','edit')?transitions[inc.status]??[]:[];
  const progress=inc.progress,back=backTo('/incidents/'+inc.id,{to:'/incidents',label:'Sự cố'}),waiting=inc.status==='PENDING_APPROVAL';
  const cols=([['merchant',30],['group',8],['stage',22],['ai',40]] as const).map(([k,size])=>({...merchantColumns.find(c=>c.id===k||(c as {accessorKey?:string}).accessorKey===k)!,size}));
  return <>
    <Link className="link" to={back.to} state={RETURNING}>← {back.label}</Link>
    <PageTitle title={inc.title} actions={<>{next.map(status=><Button small key={status} disabled={pending}
      onClick={()=>void run(()=>changeIncident(inc.id,inc.version,status,actor),'Đã cập nhật trạng thái')}>{statusLabel[status]}</Button>)}
      {can(role,'incidents','edit')&&waiting&&<Link className="btn btn-primary" to={'/incidents/'+inc.id+'/approve'}>Duyệt sự cố</Link>}</>}/>
    <div className="inline wrap mb16"><Badge value={inc.severity}/><Badge value={inc.status}/><span className="muted">{label(inc.system)} · tạo bởi {plain(inc.createdBy)} · {date(inc.createdAt)}</span></div>
    {!waiting&&<div className="stat-row mb16">{/* chưa duyệt thì chưa gửi gì: số liệu nằm ở thẻ phạm vi bên dưới */}
      <div><strong>{num(inc.affectedCount)}</strong><span>merchant bị ảnh hưởng</span></div>
      <div><strong>{num(progress.inappSent)}</strong><span>thông báo trong ứng dụng đã gửi</span><small>{progress.inappOpened===null?'chưa có số đã mở':num(progress.inappOpened)+' đã mở'}</small></div>
      <div><strong>{progress.soundboxPlayed===null?'—':num(progress.soundboxPlayed)}</strong><span>lượt loa đã đọc</span></div>
      <div><strong>{num(progress.called)}</strong><span>AI đã gọi</span><small>{num(progress.connected)} cuộc kết nối được</small></div>
      <div><strong>{progress.avgSatisfaction===null?'—':num(progress.avgSatisfaction)}</strong><span>hài lòng trung bình</span><small>thang 5, sau cuộc gọi</small></div>
    </div>}
    <div className="grid2 incident-grid">
      <div className="stack">
        <Card title="Thông tin sự cố"><div className="card-body">
          <p className={inc.description?'':'muted'}>{inc.description||'Chưa có mô tả.'}</p>
          <dl className="kv-list mt8">
            <div><dt>Bắt đầu</dt><dd>{date(inc.startedAt)}</dd></div>
            <div><dt>Dự kiến khắc phục</dt><dd>{inc.etaText||'Chưa có'}</dd></div>
            <div><dt>Phạm vi</dt><dd><ScopeChips scope={inc.scope}/></dd></div>
          </dl>
        </div></Card>
        <Card title={waiting?'Nội dung dự thảo':'Nội dung đã gửi'}><div className="card-body text-rows">
          <div><small>Thông báo trong ứng dụng</small><p>{inc.inapp.title&&<strong>{inc.inapp.title}</strong>}{inc.inapp.title&&inc.inapp.body?' · ':''}{inc.inapp.body||(inc.inapp.title?'':'—')}</p></div>
          <div><small>Loa đọc</small><p>{inc.soundboxText||'—'}</p></div>
          <div><small>AI gọi báo</small><p>{inc.approvedMessage||'—'}</p></div>
        </div></Card>
      </div>
      <Card title="Nhật ký sự cố"><div className="card-body">{inc.timeline.length?<ol className="tl-list">{inc.timeline.map((item,i)=><li key={i}>
        <strong>{plain(item.label)}</strong><small>{date(item.at)} · {plain(item.by)||'Hệ thống'}</small>{item.reason&&<p>{plain(item.reason)}</p>}
      </li>)}</ol>:<span className="muted">Chưa có nhật ký.</span>}</div></Card>
    </div>
    {flow&&!waiting&&<IncidentFlowModal title={inc.title} affected={inc.affectedCount} flow={flow} onClose={()=>navigate(loc.pathname+loc.search,{replace:true,state:null})}/>}
    <div className="section-gap">{waiting?<ScopeCard incident={inc} s={scope}/>:<Card title={`Merchant bị ảnh hưởng · ${num(affected.length)}`}>
      {affected.length?<DataTable className="merchant-table" data={affected} columns={cols} pageSize={10} pageParam="trang"/>:<div className="card-body"><span className="muted">Chưa có merchant được gắn.</span></div>}
    </Card>}</div>
  </>;
}
