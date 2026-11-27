import { useSearchParams } from 'react-router-dom';
import { useHandoffs } from '../services/api';
import { ErrorState, PageTitle, Skeleton, Tabs } from '../components/ui';
import Handoffs from '../components/Handoffs';

export default function Queues({ queue }: { queue:'TELESALE'|'FIELD' }) {
  const [params] = useSearchParams();
  const team = queue === 'FIELD' ? 'FO' : 'TELESALE';
  const { data, isPending, refetch } = useHandoffs(team);
  const tab = params.get('tab') === 'done' ? 'done' : 'open';
  return <>
    <PageTitle title={queue === 'FIELD' ? 'Sale / FO' : 'Telesale'}/>
    <Tabs items={[[ 'open','Đang xử lý'],['done','Đã xong']]} value={tab}/>
    <div className="section-gap">{isPending ? <Skeleton/> : !data ? <ErrorState onRetry={()=>void refetch()}/> :
      <Handoffs items={data.items.filter(h=>tab==='done' ? h.doneAt : !h.doneAt)} queue={team}/>}</div>
  </>;
}
