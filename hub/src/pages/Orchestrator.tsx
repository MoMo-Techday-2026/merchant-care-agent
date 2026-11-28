import { useSearchParams } from 'react-router-dom';
import { useMerchants } from '../services/api';
import { Badge, Card, DataTable, ErrorState, PageTitle, Skeleton, Tabs } from '../components/ui';
import CareRouting from '../components/CareRouting';
import { merchantColumns } from './Merchants';
import { pct, plain } from '../lib/format';

export default function Orchestrator() {
  const [params] = useSearchParams();
  const tab = params.get('tab') === 'review' ? 'review' : params.get('tab') === 'new' ? 'new' : 'routing', review = tab === 'review';
  const { data, isPending, refetch } = useMerchants({review});
  const items = data?.items.filter(m=>tab==='new' ? m.orchestration : review || m.touch) ?? [];
  if (tab === 'new') items.sort((a,b)=>b.orchestration!.createdAt.localeCompare(a.orchestration!.createdAt));
  return <>
    <PageTitle title="Điều phối chăm sóc"/>
    <Tabs items={[[ 'routing', 'Kế hoạch chăm sóc'],['review','Cần duyệt'],['new','Điều phối merchant mới']]} value={tab}/>
    <div className="section-gap">
      {isPending ? <Skeleton/> : !data ? <ErrorState onRetry={()=>void refetch()}/> : tab==='new' ? <Card title="Merchant mới do Điều phối chăm sóc">
        <DataTable data={items} columns={[
          ...merchantColumns.slice(0,1), merchantColumns[2],
          {id:'route',header:'Hành động',cell:({row:{original:m}})=>m.orchestration!.status==='pending' ? <span className="muted">Đang phân nhóm…</span> : m.orchestration!.headline},
          {id:'note',header:'Ghi chú điều phối',cell:({row:{original:m}})=>plain(m.orchestration!.note) || '—'},
          {id:'status',header:'Trạng thái',cell:({row:{original:m}})=>m.orchestration!.status==='pending' ? <Badge tone="gray">Đang chạy</Badge> : <Badge tone={m.orchestration!.status==='done'?'green':'orange'}>{m.orchestration!.status==='done'?'AI đã lên kế hoạch':'Chạy theo quy tắc nhóm'}</Badge>},
        ]}/>
      </Card> : <Card title={review?'Merchant cần duyệt':'Lượt chăm sóc được đề xuất'}>
        <DataTable className="sticky-first" data={items} columns={[
          ...merchantColumns.slice(0,3),
          {id:'confidence',header:'Độ tin cậy',cell:({row})=>pct(row.original.confidence*100)},
          {id:'channel',header:'Kênh',cell:({row:{original:m}})=>m.touch ? <Badge>{m.touch.channel==='ai_call'?'AI gọi':'Trong ứng dụng'}</Badge> : '—'},
          merchantColumns[6],
          {id:'action',header:'Thao tác',cell:({row})=><CareRouting row={row.original}/>},
        ]}/>
      </Card>}
    </div>
  </>;
}
