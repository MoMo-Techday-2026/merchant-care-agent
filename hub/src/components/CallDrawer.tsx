import { Link, useSearchParams } from 'react-router-dom';
import { useCallView, useMerchant } from '../services/api';
import { date } from '../lib/format';
import { label } from '../lib/labels';
import { clock } from '../lib/quality';
import { Badge, EmptyState, Modal, Skeleton } from './ui';
import { ActionCards, EnrichCard } from './ConversationPanel';
import { QualityCard } from './Quality';
import { toolName } from '../lib/callActions';

export default function CallDrawer() {
  const [params,setParams]=useSearchParams();
  const id=params.get('callId')??'';
  const query=useCallView(id);
  const call=query.data;
  const {data:merchant}=useMerchant(call?.merchantId??'');
  function close() {const next=new URLSearchParams(params);next.delete('callId');setParams(next);}
  const first=call?.lineAt?.find(Boolean)??call?.startedAt; // chất lượng 29/11: mm:ss of each line from the first one
  return <Modal open drawer onClose={close} title={merchant?.row.storeName??'Chi tiết cuộc gọi'}
    description={call&&`${call.direction==='inbound'?'Gọi đến':'Gọi ra'} · ${date(call.startedAt)}`}>
    {query.isPending?<Skeleton/>: !call?<EmptyState title="Không tìm thấy cuộc gọi"/>:
      <div className="stack">
        <p>{call.reason||label(call.trigger)}</p>
        <Link className="link" to={'/merchants/'+call.merchantId}>Mở Merchant 360</Link>
        <QualityCard callId={id} call={call}/>
        <strong>Lời thoại</strong>
        {!call.transcript.length&&<p className="muted">Cuộc gọi chưa có lời thoại.</p>}
        {call.transcript.map((line,i)=><div key={i} className="context-block">
          <strong>{line.role==='agent'?'Cuộc gọi AI':'Merchant'}{call.lineAt?.[i]&&<small className="muted"> · {clock(call.lineAt[i],first)}</small>}</strong><p>{line.text}</p>
        </div>)}
        {!!call.actions.length&&<div className="inline wrap">{call.actions.map((a,i)=><Badge key={i}>{toolName(a.tool)}</Badge>)}</div>}
        <ActionCards actions={call.actions}/>
        {call.finished?<EnrichCard result={call.finished}/>:call.enrich&&<div className="context-block">
          <strong>{call.enrich.summary}</strong><p>{call.enrich.actionTaken}</p><Badge value={call.enrich.sentiment}/>
        </div>}
      </div>}
  </Modal>;
}
