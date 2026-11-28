import { Link, useSearchParams } from 'react-router-dom';
import { cancelSchedule, useActor, useCalls, useDnc, useHandoffs, useMerchants, useNotifications, useSchedules } from '../services/api';
import { label } from '../lib/labels';
import { date, plain } from '../lib/format';
import { Badge, Button, Card, DataTable, EmptyState, ErrorState, Field, PageTitle, Select, Skeleton, Tabs, useAction } from '../components/ui';
import type { CallOutcome, Sentiment } from '@mca/shared';
import { OutcomeBadge, SentimentBadge } from '../components/Quality';
import { outcomeLabel, outcomes } from '../lib/quality';
import ScheduleCall from '../components/ScheduleCall';
import ConversationPanel from '../components/ConversationPanel';
import LiveBoard from '../components/LiveBoard';
import Handoffs from '../components/Handoffs';
import { can } from '../lib/permissions';
import { useRoleStore } from '../stores';

export default function AiCalls() {
  const [params,setParams]=useSearchParams();
  const tabs=[['board','Đang diễn ra'],['live','Gọi trực tiếp'],['logs','Nhật ký chăm sóc'],['schedules','Lịch gọi'],['handoffs','Chuyển người xử lý'],['dnc','Danh sách không gọi']];
  const tab=tabs.find(t=>t[0]===params.get('tab'))?.[0]??(params.has('merchantId')?'live':'board'); // Merchant 360 links open a call
  return <>
    <PageTitle title="AI Call Center"/>
    <Tabs items={tabs} value={tab}/>
    {tab==='live' ? <ConversationPanel key={params.get('merchantId')} initialMerchant={params.get('merchantId')??undefined}/> :
      <div className="section-gap">{tab==='board'?<LiveBoard onCall={()=>{const next=new URLSearchParams(params);next.set('tab','live');setParams(next);}}/>:tab==='logs'?<History/>:tab==='schedules'?<Schedules/>:tab==='handoffs'?<HandoffQueue/>:<DncList/>}</div>}
  </>;
}

/** One row of the care history: a call (Agent Voice) or a guidance notification (Agent Action: in-app / speaker). Chất lượng 29/11: outcome, sentiment, score and insight arrive computed. */
interface ActivityRow { key: string; merchantId: string; at: string; channel: string; agent: string; content: string; result: string; callId?: string;
  outcome?: CallOutcome | null; sentiment?: Sentiment | null; rating?: number | null; reviewed?: boolean; insight?: string | null; aiRating?: number | null; humanRating?: number | null }
function History() {
  const {data,isPending,refetch}=useCalls();
  const {data:notes}=useNotifications();
  const { data: merchants }=useMerchants();
  const [params,setParams]=useSearchParams();
  const names=new Map(merchants?.items.map(row=>[row.id,row.storeName]));
  const result=outcomes.find(o=>o===params.get('result'));
  if (isPending)return <Skeleton/>;
  if (!data)return <ErrorState onRetry={()=>void refetch()}/>;
  const rows: ActivityRow[]=[
    ...data.items.map(c=>({key:'c'+c.id,merchantId:c.merchantId,at:c.startedAt,channel:c.direction==='inbound'?'Gọi đến':'Gọi ra',agent:'Cuộc gọi AI',content:plain(c.reason)||label(c.trigger),result:plain(c.summary)||(c.ended?'Đã kết thúc':'Đang gọi'),callId:c.id,
      outcome:c.outcome,sentiment:c.sentiment,rating:c.rating,reviewed:c.reviewed,insight:c.insight,aiRating:c.aiRating,humanRating:c.humanRating})),
    ...(notes?.items??[]).map(n=>({key:'n'+n.id,merchantId:n.merchantId,at:n.at,channel:label(n.channel),agent:n.outcome==='self_done'?'Cập nhật hồ sơ':'AI thao tác hệ thống',content:plain(n.summary)||label(n.trigger),result:label(n.outcome??'sent'),outcome:n.resolution})),
  ].filter(r=>!result||r.outcome===result).sort((a,b)=>b.at.localeCompare(a.at));
  const pick=(v:string)=>{const next=new URLSearchParams(params);if(v)next.set('result',v);else next.delete('result');setParams(next,{replace:true});};
  return <Card title="Nhật ký chăm sóc" description="Cuộc gọi và thông báo hướng dẫn (trong ứng dụng, loa) gửi tới merchant. Cuộc gọi lưu lời thoại kèm giờ từng câu."
    action={<Field label="Kết quả"><Select aria-label="Lọc theo kết quả" value={result??''} options={[['','Tất cả'],...outcomes.map(o=>[o,outcomeLabel[o]] as [string,string])]} onChange={e=>pick(e.target.value)}/></Field>}>
    {!rows.length?<EmptyState title={result?`Chưa có lượt chăm sóc ${outcomeLabel[result].toLowerCase()}`:'Chưa có lượt chăm sóc'} text="Nhật ký cập nhật sau mỗi cuộc gọi và mỗi thông báo gửi tới merchant."/>:<DataTable data={rows} columns={[
    {accessorKey:'merchantId',header:'Merchant',cell:({row:{original:c}})=><Link className="link" to={'/merchants/'+c.merchantId}>{names.get(c.merchantId)??c.merchantId}</Link>},
    {accessorKey:'at',header:'Thời gian',cell:({row})=>date(row.original.at)},
    {accessorKey:'channel',header:'Kênh',cell:({row:{original:c}})=><span className="inline"><Badge tone={c.callId?'purple':'blue'}>{c.channel}</Badge><small className="muted">{c.agent}</small></span>},
    {accessorKey:'content',header:'Nội dung',cell:({row:{original:c}})=><span style={{whiteSpace:'normal'}}>{c.content}{c.insight&&<><br/><small className="muted">Insight: {c.insight}</small></>}</span>},
    {accessorKey:'result',header:'Kết quả',cell:({row:{original:c}})=><span style={{whiteSpace:'normal'}}><OutcomeBadge outcome={c.outcome}/> {c.result}</span>},
    {id:'quality',accessorFn:c=>c.rating??0,header:'Cảm xúc · Điểm',cell:({row:{original:c}})=>c.callId?<span className="inline wrap"><SentimentBadge value={c.sentiment}/>{(c.aiRating??c.rating)!=null&&<span title="Điểm tổng AI chấm và người chấm lại">AI {c.aiRating??c.rating}/5{c.humanRating!=null&&<> · Người {c.humanRating}/5</>}</span>}</span>:null},
    {id:'detail',header:'Chi tiết',cell:({row:{original:c}})=>c.callId?<Button small onClick={()=>{const next=new URLSearchParams(params);next.set('callId',c.callId!);setParams(next);}}>Xem</Button>:null},
  ]}/>}</Card>;
}

function HandoffQueue() {
  const {data,isPending,refetch}=useHandoffs();
  return isPending?<Skeleton/>:data?<Handoffs items={data.items}/>:<ErrorState onRetry={()=>void refetch()}/>;
}

function DncList() {
  const {data,isPending,refetch}=useDnc();
  return isPending?<Skeleton/>:!data?<ErrorState onRetry={()=>void refetch()}/>:<Card title="Danh sách không gọi" description="Merchant đã yêu cầu không gọi: AI, lịch gọi và cuộc gọi tự động đều bỏ qua những merchant này."><DataTable data={data.items} empty={{title:'Chưa có merchant yêu cầu không gọi',text:'Khi merchant nói không muốn được gọi, AI ghi nhận và merchant hiện ở đây.'}} columns={[
    {accessorKey:'storeName',header:'Merchant',cell:({row:{original:d}})=><Link className="link" to={'/merchants/'+d.id}>{d.storeName}</Link>},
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
  return <Card title="Lịch gọi" description="Đến giờ, AI tự gọi khi Hub đang mở; kết quả vào Nhật ký chăm sóc." action={<ScheduleCall/>}><DataTable data={data.items} columns={[
    {accessorKey:'storeName',header:'Merchant',cell:({row:{original:s}})=><Link className="link" to={'/merchants/'+s.merchantId}>{s.storeName}</Link>},
    {accessorKey:'dueAt',header:'Giờ hẹn',cell:({row})=>date(row.original.dueAt)},
    {accessorKey:'reason',header:'Lý do',cell:({row})=>plain(row.original.reason)},
    {accessorKey:'status',header:'Trạng thái',cell:({row:{original:s}})=><><Badge tone={scheduleTone[s.status]}>{label(s.status)}</Badge>{s.note&&<small className="muted"> {s.note}</small>}</>},
    {accessorKey:'createdBy',header:'Người tạo',cell:({row})=>plain(row.original.createdBy)},
    {id:'action',header:'',cell:({row:{original:s}})=>s.callId&&s.status!=='running'?<span className="inline"><Button small onClick={()=>{const next=new URLSearchParams(params);next.set('callId',s.callId!);setParams(next);}}>Xem</Button></span>
      :s.status==='pending'&&editable?<Button small disabled={pending} onClick={()=>void run(()=>cancelSchedule(s.id,by),'Đã hủy lịch')}>Hủy</Button>:null},
  ]}/></Card>;
}
