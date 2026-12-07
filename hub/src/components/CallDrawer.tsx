import { Link, useSearchParams } from 'react-router-dom';
import { useCallView, useMerchant } from '../services/api';
import { date, noShout } from '../lib/format';
import { label } from '../lib/labels';
import { Badge, EmptyState, Modal, Skeleton } from './ui';
import { ActionCards, EnrichCard, MerchantNotes } from './ConversationPanel';
import { Speaker, TranscriptBox } from './Transcript';
import { QualityCard } from './Quality';
import { toolName } from '../lib/callActions';

export default function CallDrawer() {
  const [params,setParams]=useSearchParams();
  const id=params.get('callId')??'';
  const query=useCallView(id);
  const call=query.data;
  const {data:merchant}=useMerchant(call?.merchantId??'');
  function close() {const next=new URLSearchParams(params);next.delete('callId');setParams(next);}
  return <Modal open drawer onClose={close} title={merchant?noShout(merchant.row.storeName):'Chi tiết cuộc gọi'}
    description={call&&`${call.direction==='inbound'?'Gọi đến':'Gọi ra'} · ${date(call.startedAt)}`}>
    {query.isPending?<Skeleton/>: !call?<EmptyState title="Không tìm thấy cuộc gọi"/>:
      <div className="stack">
        <p>{call.reason||label(call.trigger)}</p>
        <Link className="link" to={'/merchants/'+call.merchantId}>Mở Merchant 360</Link>
        {merchant&&<MerchantNotes m={merchant}/>}
        <QualityCard callId={id} call={call}/>
        {call.finished?<EnrichCard result={call.finished}/>:call.enrich&&<div className="context-block">
          <strong>{call.enrich.summary}</strong><p>{call.enrich.actionTaken}</p><Badge value={call.enrich.sentiment}/>
        </div>}
        <strong>Lời thoại</strong>
        {!call.transcript.length?<p className="muted">Cuộc gọi chưa có lời thoại.</p>:<TranscriptBox key={id}>
          {call.transcript.map((line,i)=><div key={i} className="context-block"><Speaker role={line.role} at={line.at}/><p>{line.text}</p></div>)}
        </TranscriptBox>}
        {!!call.actions.length&&<div className="inline wrap">{call.actions.map((a,i)=><Badge key={i}>{toolName(a.tool)}</Badge>)}</div>}
        <ActionCards actions={call.actions}/>
      </div>}
  </Modal>;
}
