import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { Search } from 'lucide-react';
import type { ColumnDef } from '@tanstack/react-table';
import { DateRangeFilter, useDateRange } from '../components/DateRange';
import { PillSelect, SortSelect } from '../components/Filters';
import { cancelSchedule, useActor, useCalls, useDnc, useMerchants, useSchedules } from '../services/api';
import { label } from '../lib/labels';
import { date, fold, noShout, num, plain, relative } from '../lib/format';
import { Badge, Button, Card, DataTable, ErrorState, PageTitle, Skeleton, Tabs, useAction } from '../components/ui';
import type { CallOutcome, Sentiment } from '@mca/shared';
import { outcomeLabel, outcomes, sentimentLabel } from '../lib/quality';
import ScheduleCall from '../components/ScheduleCall';
import ConversationPanel from '../components/ConversationPanel';
import LiveBoard from '../components/LiveBoard';
import { can } from '../lib/permissions';
import { useRoleStore } from '../stores';
import { TERMS } from '../lib/terms';

export default function AiCalls() {
  const [params,setParams]=useSearchParams();
  const tabs=[['live','Gọi trực tiếp'],['board','Đang diễn ra'],['logs','Lịch sử cuộc gọi'],['schedules','Lịch gọi'],['dnc','Danh sách không gọi']];
  if(params.get('tab')==='handoffs')return <Navigate to="/queues/telesale" replace/>; // ca chuyển người nay ở trang CS và Sale/FO
  const tab=tabs.find(t=>t[0]===params.get('tab'))?.[0]??'live'; // Gọi trực tiếp là tab đầu và mặc định (Merchant 360 cũng mở thẳng cuộc gọi)
  return <>
    <PageTitle title={TERMS.aiCallNav}/>
    <Tabs items={tabs} value={tab}/>
    {tab==='live' ? <ConversationPanel key={params.get('merchantId')} initialMerchant={params.get('merchantId')??undefined}/> :
      <div className="section-gap">{tab==='board'?<LiveBoard onCall={()=>{const next=new URLSearchParams(params);next.set('tab','live');setParams(next);}}/>:tab==='logs'?<History/>:tab==='schedules'?<Schedules/>:<DncList/>}</div>}
  </>;
}

/** One row of the care history: a call (Callbot) or a guidance notification (in-app / speaker). Outcome, sentiment, score and insight arrive computed. */
interface ActivityRow { key: string; merchantId: string; at: string; channel: string; agent: string; content: string; result: string; callId?: string;
  outcome?: CallOutcome | null; sentiment?: Sentiment | null; rating?: number | null; reviewed?: boolean; insight?: string | null; aiRating?: number | null; humanRating?: number | null }
/** Lịch sử cuộc gọi: chỉ cuộc gọi (gọi ra, gọi đến) — thông báo xem ở trang Thông báo. Cùng quy tắc các trang danh sách: lọc ngày, tìm + lọc tách khỏi sắp xếp, mỗi ô 2 dòng, bấm để mở lời thoại. */
const KINDS: [string, string][] = [['', 'Tất cả'], ['out', 'Gọi ra'], ['in', 'Gọi đến']];
const LOG_SORTS: [string, string][] = [['', 'Mới nhất trước'], ['old', 'Cũ nhất trước']];
const OUT_DOT: Record<CallOutcome, string> = { resolved: 'green', in_progress: 'blue', unresolved: 'orange' };
function History() {
  const {data,isPending,refetch}=useCalls();
  const { data: merchants }=useMerchants();
  const [params,setParams]=useSearchParams();
  const range=useDateRange();
  const names=new Map(merchants?.items.map(row=>[row.id,row.storeName]));
  const result=outcomes.find(o=>o===params.get('result')), kind=params.get('kind')??'', q=fold((params.get('q')??'').trim()), old=params.get('sort')==='old';
  const set=(k:string,v:string)=>{const next=new URLSearchParams(params);next.delete('trang');if(v)next.set(k,v);else next.delete(k);setParams(next,{replace:true});};
  const openCall=(id:string)=>{const next=new URLSearchParams(params);next.set('callId',id);setParams(next);};
  if (isPending)return <Skeleton/>;
  if (!data)return <ErrorState onRetry={()=>void refetch()}/>;
  const rows: (ActivityRow&{kind:string})[]=[
    ...data.items.map(c=>({key:'c'+c.id,kind:c.direction==='inbound'?'in':'out',merchantId:c.merchantId,at:c.startedAt,channel:c.direction==='inbound'?'Gọi đến':'Gọi ra',agent:c.direction==='inbound'?'merchant gọi vào':'AI gọi merchant',content:plain(c.reason)||label(c.trigger),result:plain(c.summary)||(c.ended?'Đã kết thúc':'Đang gọi'),callId:c.id,
      outcome:c.outcome,sentiment:c.sentiment,rating:c.rating,reviewed:c.reviewed,insight:c.insight,aiRating:c.aiRating,humanRating:c.humanRating})),
  ].filter(r=>range.inRange(r.at)&&(!result||r.outcome===result)&&(!kind||r.kind===kind)&&(!q||fold(names.get(r.merchantId)??'').includes(q)||fold(r.merchantId).includes(q)))
    .sort((a,b)=>(old?1:-1)*a.at.localeCompare(b.at));
  const columns: ColumnDef<ActivityRow>[]=[
    {id:'merchant',accessorFn:c=>names.get(c.merchantId)??c.merchantId,header:'Merchant',size:20,cell:({row:{original:c}})=><Link className="cell-2l cell-link" to={'/merchants/'+c.merchantId}>
      <strong className="cell-main ellipsis">{noShout(names.get(c.merchantId)??c.merchantId)}</strong><small className="muted ellipsis">{c.merchantId}</small></Link>},
    {id:'at',accessorKey:'at',header:'Thời gian',size:13,cell:({row:{original:c}})=><span className="cell-2l"><span>{date(c.at).split(' ').at(-1)}</span><small className="muted">{date(c.at).split(' ')[0]} · {relative(c.at)}</small></span>},
    {id:'channel',header:'Chiều gọi',size:13,cell:({row:{original:c}})=><span className="cell-2l"><strong className="cell-main">{c.channel}</strong><small className="muted ellipsis">{c.agent}</small></span>},
    {id:'content',header:'Nội dung',size:27,cell:({row:{original:c}})=>{const sub=c.insight?'Insight: '+c.insight:c.callId&&c.result!==c.content?c.result:'';
      return <span className="cell-2l" title={[c.content,sub].filter(Boolean).join('\n')}><span className="ellipsis">{c.content}</span>{sub&&<small className="muted ellipsis">{sub}</small>}</span>;}},
    {id:'result',header:'Kết quả',size:15,cell:({row:{original:c}})=><span className="cell-2l"><span className="inline orch-status"><span className={`status-dot ${c.callId?(c.outcome?OUT_DOT[c.outcome]:'gray'):c.outcome==='resolved'?'green':'gray'}`}/><span className="ellipsis" title={c.callId?undefined:c.result}>{c.callId?(c.outcome?outcomeLabel[c.outcome]:'Chưa đánh giá'):c.result}</span></span>
      {c.callId&&<small className="muted ellipsis">{[c.sentiment&&sentimentLabel[c.sentiment],(c.aiRating??c.rating)!=null&&`AI ${c.aiRating??c.rating}/5`,c.humanRating!=null&&`người ${c.humanRating}/5`].filter(Boolean).join(' · ')||'—'}</small>}</span>},
    {id:'detail',header:'',size:12,cell:({row:{original:c}})=>c.callId?<Button small onClick={()=>openCall(c.callId!)}>Xem cuộc gọi</Button>:null},
  ];
  return <>
    <div className="list-toolbar">
      <label className="search-box"><Search size={16}/><input value={params.get('q')??''} onChange={e=>set('q',e.target.value)} placeholder="Tìm theo tên hoặc mã merchant" aria-label="Tìm merchant"/></label>
      <div className="toolbar-filters">
        <DateRangeFilter label="Ngày gọi" range={range}/>
        <PillSelect label="Chiều gọi" value={kind} options={KINDS} onChange={v=>set('kind',v)}/>
        <PillSelect label="Kết quả" value={result??''} options={[['','Tất cả'],...outcomes.map(o=>[o,outcomeLabel[o]] as [string,string])]} onChange={v=>set('result',v)}/>
      </div>
    </div>
    <div className="list-head"><span><b>{num(rows.length)}</b> cuộc gọi{range.text&&<span className="muted"> · {range.text}</span>}</span>
      <SortSelect value={old?'old':''} options={LOG_SORTS} onChange={v=>set('sort',v)}/>
    </div>
    <DataTable key={old?'old':'new'} className="merchant-table" pageParam="trang" data={rows} columns={columns} onRowClick={c=>{if(c.callId)openCall(c.callId);}}
      empty={{title:result?`Chưa có cuộc gọi ${outcomeLabel[result].toLowerCase()}`:'Chưa có cuộc gọi',text:'Lịch sử cập nhật sau mỗi cuộc gọi. Thử đổi khoảng ngày hoặc bộ lọc. Thông báo đã gửi xem ở trang Thông báo.'}}/>
  </>;
}

function DncList() {
  const {data,isPending,refetch}=useDnc();
  return isPending?<Skeleton/>:!data?<ErrorState onRetry={()=>void refetch()}/>:<Card title="Danh sách không gọi" description="Merchant đã yêu cầu không gọi: AI, lịch gọi và cuộc gọi tự động đều bỏ qua những merchant này."><DataTable pageParam="trang" data={data.items} empty={{title:'Chưa có merchant yêu cầu không gọi',text:'Khi merchant nói không muốn được gọi, AI ghi nhận và merchant hiện ở đây.'}} columns={[
    {accessorKey:'storeName',header:'Merchant',cell:({row:{original:d}})=><Link className="link" to={'/merchants/'+d.id}>{noShout(d.storeName)}</Link>},
    {accessorKey:'doNotCall',header:'Trạng thái',cell:({row})=><><Badge>{row.original.doNotCall?'Không gọi':'Đã cho phép gọi'}</Badge>{row.original.doNotCall&&row.original.unverified&&<> <Badge tone="orange" value="Người gọi chưa xác thực chủ quán: Ops xem lại">chưa xác thực</Badge></>}</>},
    {accessorKey:'reason',header:'Lý do',cell:({row})=>plain(row.original.reason)},
    {accessorKey:'by',header:'Người làm',cell:({row})=>plain(row.original.by)||'—'},
    {accessorKey:'at',header:'Thời gian',cell:({row})=>date(row.original.at)},
  ]}/></Card>;
}

const scheduleTone:Record<string,string>={pending:'blue',running:'purple',done:'green',failed:'red',skipped:'orange',cancelled:'gray'};

function Schedules() {
  const {data,isPending,refetch}=useSchedules();
  const [params,setParams]=useSearchParams();
  const by=useActor(),{run,pending}=useAction();
  const editable=useRoleStore(s=>can(s.role,'ai-calls','edit'));
  if (isPending)return <Skeleton/>;
  if (!data)return <ErrorState onRetry={()=>void refetch()}/>;
  return <Card title="Lịch gọi" description="Đến giờ, AI tự gọi khi Hub đang mở; kết quả vào Lịch sử cuộc gọi." action={<ScheduleCall/>}><DataTable pageParam="trang" data={data.items} columns={[
    {accessorKey:'storeName',header:'Merchant',cell:({row:{original:s}})=><Link className="link" to={'/merchants/'+s.merchantId}>{noShout(s.storeName)}</Link>},
    {accessorKey:'dueAt',header:'Giờ hẹn',cell:({row})=>date(row.original.dueAt)},
    {accessorKey:'reason',header:'Lý do',cell:({row})=>plain(row.original.reason)},
    {accessorKey:'status',header:'Trạng thái',cell:({row:{original:s}})=><span className="cell-2l"><span><Badge tone={scheduleTone[s.status]}>{label(s.status)}</Badge></span>{s.note&&<small className="muted">{s.note}</small>}</span>},
    {accessorKey:'createdBy',header:'Người tạo',cell:({row})=>plain(row.original.createdBy)},
    {id:'action',header:'',cell:({row:{original:s}})=>s.callId&&s.status!=='running'?<span className="inline"><Button small onClick={()=>{const next=new URLSearchParams(params);next.set('callId',s.callId!);setParams(next);}}>Xem</Button></span>
      :s.status==='pending'&&editable?<Button small disabled={pending} onClick={()=>void run(()=>cancelSchedule(s.id,by),'Đã hủy lịch')}>Hủy</Button>:null},
  ]}/></Card>;
}
