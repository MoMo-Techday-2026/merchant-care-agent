import { useSearchParams } from 'react-router-dom';
import { useMerchants } from '../services/api';
import { Badge, Card, DataTable, ErrorState, PageTitle, Skeleton, Tabs } from '../components/ui';
import CareRouting from '../components/CareRouting';
import { merchantColumns } from './Merchants';
import { pct } from '../lib/format';

export default function Orchestrator() {
  const [params] = useSearchParams();
  const review = params.get('tab') === 'review';
  const { data, isPending, refetch } = useMerchants({review});
  const items = data?.items.filter(m=>review || m.touch) ?? [];
  return <>
    <PageTitle title="Agent tổng"/>
    <Tabs items={[[ 'routing', 'Kế hoạch chăm sóc'],['review','Cần duyệt']]} value={review?'review':'routing'}/>
    <div className="section-gap">
      {isPending ? <Skeleton/> : !data ? <ErrorState onRetry={()=>void refetch()}/> : <Card title={review?'Merchant cần duyệt':'Lượt chăm sóc được đề xuất'}>
        <DataTable data={items} columns={[
          ...merchantColumns.slice(0,3),
          {id:'confidence',header:'Độ tin cậy',cell:({row})=>pct(row.original.confidence*100)},
          {id:'channel',header:'Kênh',cell:({row:{original:m}})=>m.touch ? <Badge>{m.touch.channel==='ai_call'?'AI gọi':'In-app'}</Badge> : '—'},
          merchantColumns[6],
          {id:'action',header:'Thao tác',cell:({row})=><CareRouting row={row.original}/>},
        ]}/>
      </Card>}
    </div>
  </>;
}
