import { Link, useSearchParams } from 'react-router-dom';
import { useCallView, useMerchant } from '../services/api';
import { date } from '../lib/format';
import { label } from '../lib/labels';
import { Badge, EmptyState, Modal, Skeleton } from './ui';
import { ActionCards, EnrichCard } from './ConversationPanel';
import { toolName } from '../lib/callActions';

export default function CallDrawer() {
  const [params,setParams]=useSearchParams();
  const query=useCallView(params.get('callId')??'');
  const call=query.data;
  const {data:merchant}=useMerchant(call?.merchantId??'');
  function close() {const next=new URLSearchParams(params);next.delete('callId');setParams(next);}
  return <Modal open drawer onClose={close} title={merchant?.row.storeName??'Chi tiết cuộc gọi'}
    description={call&&`${call.direction==='inbound'?'Gọi đến':'Gọi ra'} · ${date(call.startedAt)}`}>
    {query.isPending?<Skeleton/>: !call?<EmptyState title="Không tìm thấy cuộc gọi"/>:
      <div className="stack">
        <p>{call.reason||label(call.trigger)}</p>
        <Link className="link" to={'/merchants/'+call.merchantId}>Mở Merchant 360</Link>
        {call.transcript.map((line,i)=><div key={i} className="context-block">
          <strong>{line.role==='agent'?'Cuộc gọi AI':'Merchant'}</strong><p>{line.text}</p>
        </div>)}
        {!!call.actions.length&&<div className="inline wrap">{call.actions.map((a,i)=><Badge key={i}>{toolName(a.tool)}</Badge>)}</div>}
        <ActionCards actions={call.actions}/>
        {call.finished?<EnrichCard result={call.finished}/>:call.enrich&&<div className="context-block">
          <strong>{call.enrich.summary}</strong><p>{call.enrich.actionTaken}</p><Badge value={call.enrich.sentiment}/>
        </div>}
      </div>}
  </Modal>;
}
