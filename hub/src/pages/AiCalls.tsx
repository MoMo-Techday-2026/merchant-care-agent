import { Link, useSearchParams } from 'react-router-dom';
import { useCalls, useDnc, useHandoffs, useMerchants } from '../services/api';
import { date } from '../lib/format';
import { Badge, Button, Card, DataTable, ErrorState, PageTitle, Skeleton, Tabs } from '../components/ui';
import ConversationPanel from '../components/ConversationPanel';
import Handoffs from '../components/Handoffs';

export default function AiCalls() {
  const [params]=useSearchParams();
  const tabs=[['live','Gọi trực tiếp'],['logs','Nhật ký cuộc gọi'],['handoffs','Giao ca & SLA'],['dnc','Không gọi']];
  const tab=tabs.find(t=>t[0]===params.get('tab'))?.[0]??'live';
  return <>
    <PageTitle title="AI Call Center"/>
    <Tabs items={tabs} value={tab}/>
    {tab==='live' ? <ConversationPanel key={params.get('merchantId')} initialMerchant={params.get('merchantId')??undefined}/> :
      <div className="section-gap">{tab==='logs'?<History/>:tab==='handoffs'?<HandoffQueue/>:<DncList/>}</div>}
  </>;
}

function History() {
  const {data,isPending,refetch}=useCalls();
  const { data: merchants }=useMerchants();
  const [params,setParams]=useSearchParams();
  const names=new Map(merchants?.items.map(row=>[row.id,row.storeName]));
  if (isPending)return <Skeleton/>;
  if (!data)return <ErrorState onRetry={()=>void refetch()}/>;
  return <Card title="Nhật ký cuộc gọi"><DataTable data={data.items} columns={[
    {accessorKey:'merchantId',header:'Merchant',cell:({row:{original:c}})=><Link className="link" to={'/merchants/'+c.merchantId}>{names.get(c.merchantId)??c.merchantId}</Link>},
    {accessorKey:'startedAt',header:'Thời gian',cell:({row})=>date(row.original.startedAt)},
    {accessorKey:'direction',header:'Hướng gọi',cell:({row})=>row.original.direction==='inbound'?'Gọi đến':'Gọi ra'},
    {accessorKey:'summary',header:'Kết quả',cell:({row:{original:c}})=>c.summary??(c.ended?'Đã kết thúc':'Đang gọi')},
    {id:'detail',header:'Chi tiết',cell:({row})=><Button small onClick={()=>{const next=new URLSearchParams(params);next.set('callId',row.original.id);setParams(next);}}>Xem</Button>},
  ]}/></Card>;
}

function HandoffQueue() {
  const {data,isPending,refetch}=useHandoffs();
  return isPending?<Skeleton/>:data?<Handoffs items={data.items}/>:<ErrorState onRetry={()=>void refetch()}/>;
}

function DncList() {
  const {data,isPending,refetch}=useDnc();
  return isPending?<Skeleton/>:!data?<ErrorState onRetry={()=>void refetch()}/>:<Card title="Danh sách không gọi"><DataTable data={data.items} columns={[
    {accessorKey:'storeName',header:'Merchant',cell:({row:{original:d}})=><Link className="link" to={'/merchants/'+d.id}>{d.storeName}</Link>},
    {accessorKey:'doNotCall',header:'Trạng thái',cell:({row})=><Badge>{row.original.doNotCall?'Không gọi':'Đã cho phép gọi'}</Badge>},
    {accessorKey:'reason',header:'Lý do'},{accessorKey:'at',header:'Thời gian',cell:({row})=>date(row.original.at)},
  ]}/></Card>;
}
