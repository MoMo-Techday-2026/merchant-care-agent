import { useState, type FormEvent } from 'react';
import type { CallFinished, MerchantRow } from '@mca/shared';
import { lookupMerchant, useHandoffs, useMerchant, useMerchants } from '../services/api';
import { useCall, type Direction } from '../services/call';
import { listenOnce, sttSupported } from '../services/voice';
import { date, num } from '../lib/format';
import { label } from '../lib/labels';
import { Badge, Button, Card, Field, Select } from './ui';

export function EnrichCard({ result }: { result: CallFinished }) {
  const { enrich, groupBefore, groupAfter } = result;
  return <Card title="Kết quả cuộc gọi · Enrich"><div className="card-body stack">
    <div className="inline wrap"><Badge value={enrich.issue}/><Badge value={enrich.sentiment}/>
      <Badge>{'Nhóm '+groupBefore+' → '+groupAfter}</Badge></div>
    <strong>{enrich.summary}</strong><p>{enrich.actionTaken}</p>
    <p>Hài lòng: {enrich.satisfaction1to5===null?'—':enrich.satisfaction1to5+' / 5'}</p>
  </div></Card>;
}

export default function ConversationPanel({ initialMerchant }: { initialMerchant?: string }) {
  const [direction,setDirection]=useState<Direction>(initialMerchant?'outbound':'inbound');
  const [voice,setVoice]=useState(false);
  const [merchantId,setMerchantId]=useState(initialMerchant??'');
  const [query,setQuery]=useState('');
  const [matches,setMatches]=useState<Awaited<ReturnType<typeof lookupMerchant>>['items']>();
  const [lookupBusy,setLookupBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const [listening,setListening]=useState(false);
  const call=useCall(voice);
  const m=useMerchant(call.call?.merchantId??merchantId).data;
  const merchants=useMerchants().data?.items??[];
  const handoffs=useHandoffs().data?.items??[];
  const handoff=handoffs.find(h=>h.callId===call.call?.id);
  const hasCall=!!call.call?.seq;
  const inProgress=hasCall&&!call.call?.ended;
  const locked=call.busy||inProgress||listening;
  const outbound=direction==='outbound';
  const blocked=outbound&&m?.row.touch?.channel!=='ai_call';
  const planned=merchants.filter(row=>row.touch?.channel==='ai_call');
  const options: MerchantRow[]=m && !planned.some(x=>x.id===m.row.id) ? [m.row,...planned] : planned;

  async function search(e: FormEvent) {
    e.preventDefault();
    const q=query.trim();
    if (!q)return;
    setError('');setLookupBusy(true);setMerchantId('');
    try {setMatches((await lookupMerchant(q)).items);}
    catch(e){setError(e instanceof Error?e.message:'Chưa tìm được merchant');}
    finally{setLookupBusy(false);}
  }

  async function reply(text: string) {
    if (!text.trim())return;
    setMessage('');
    await call.say(text);
  }

  async function mic() {
    setListening(true);setError('');
    try {await reply(await listenOnce());}
    catch (e) {setError(e instanceof Error?e.message:'Chưa nhận được giọng nói');}
    finally {setListening(false);}
  }

  const recent=m?.merchant.transactions.slice().sort((a,b)=>b.at.localeCompare(a.at)).slice(0,3)??[];
  return <div className="section-gap stack">
    <Card title="MoMo Care AI · Claude" action={<Select aria-label="Chế độ trao đổi" value={voice?'VOICE':'CHAT'} options={['CHAT','VOICE']} disabled={call.busy} onChange={e=>setVoice(e.target.value==='VOICE')}/>}>
      <div className="card-body stack">
        <Field label="Hướng gọi"><Select value={direction} disabled={locked}
          options={[[ 'inbound','Merchant gọi đến'],['outbound','MoMo gọi ra']]}
          onChange={e=>{call.reset();setDirection(e.target.value as Direction);setMerchantId('');setMatches(undefined);setError('');}}/></Field>
        {outbound ? <Field label="Merchant gọi ra"><Select value={merchantId} disabled={locked}
          options={[[ '', 'Chọn merchant'],...options.map(row=>[row.id,row.storeName+' · '+row.id] as const)]}
          onChange={e=>{call.reset();setMerchantId(e.target.value);}}/></Field> :
          <><form className="inline wrap" onSubmit={search}>
            <Field label="Mã hoặc số điện thoại merchant"><input value={query} maxLength={40} disabled={locked||lookupBusy} onChange={e=>setQuery(e.target.value)} placeholder="Ví dụ: 802"/></Field>
            <Button type="submit" disabled={locked||lookupBusy||!query.trim()}>Tìm merchant</Button>
          </form>
          {matches && (matches.length?<div className="inline wrap">{matches.map(hit=><Button key={hit.id} small
            variant={merchantId===hit.id?'primary':'secondary'} disabled={locked} onClick={()=>{call.reset();setMerchantId(hit.id);}}>{hit.storeName} · {hit.phoneMasked}</Button>)}</div>:<p className="muted">Không tìm thấy merchant.</p>)}</>}
        {m && <div className="context-block stack">
          <div className="inline wrap"><strong>{m.row.storeName}</strong><Badge value={m.row.group}/><Badge value={m.row.rule}/>
            {call.verified&&<Badge tone="green">Đã xác thực</Badge>}</div>
          {m.devices.map(d=><p key={d.id}>{d.model} · {d.online?'Đang kết nối':'Mất kết nối'} · {d.connection} {d.simProvider} · Hạn SIM {date(d.simExpiresAt)}</p>)}
          {recent.length>0 && <div><strong>Giao dịch gần nhất</strong>{recent.map((t,i)=><p key={i}>{date(t.at)} · {call.verified?num(t.amount)+' đ':'••••••'} · {label(t.status)}</p>)}</div>}
          {m.merchant.openIncident&&<p className="notice warning">{m.merchant.openIncident.title} · {m.merchant.openIncident.approvedMessage}</p>}
          {outbound&&<p>{m.row.touch?.channel==='ai_call'?m.row.touch.reason:m.row.skipped?label(m.row.skipped):'Chưa có kế hoạch AI gọi'}</p>}
        </div>}
        {error&&<p className="error-text" role="alert">{error}</p>}
        <p role="status" className="muted">{call.status}</p>
        <div className="stack" aria-label="Hội thoại" aria-live="polite">
          {call.lines.map((line,i)=>line.role==='tool'?<div key={i}><Badge tone="gray">{line.text}</Badge></div>:
            <div className={`context-block ${line.role==='agent'?'notice info':''}`} key={i}><strong>{line.role==='agent'?'MoMo Care AI':'Merchant'}</strong><p>{line.text}</p></div>)}
        </div>
        {(handoff||call.handoff)&&<div className="notice warning"><strong>Chuyển {handoff?.team??label(call.handoff?.to)}</strong>
          <p>{handoff?.reason??call.handoff?.reason}{handoff&&' · Hạn '+date(handoff.slaDueAt)}</p></div>}
        {!hasCall&&call.retry===undefined&&<div><Button variant="primary" disabled={!m||blocked||call.busy} onClick={()=>void call.start(merchantId,direction)}>Bắt đầu cuộc gọi</Button></div>}
        {call.retry!==undefined&&<div><Button disabled={call.busy} onClick={()=>void call.tryAgain()}>Thử lại</Button></div>}
        {inProgress&&<><form className="inline wrap" onSubmit={e=>{e.preventDefault();void reply(message);}}>
          <Field label="Câu của merchant"><input value={message} disabled={call.busy || call.retry!==undefined} maxLength={2000} onChange={e=>setMessage(e.target.value)}/></Field>
          <Button type="submit" variant="primary" disabled={call.busy||call.retry!==undefined||!message.trim()}>Gửi</Button>
          {voice&&sttSupported()&&<Button type="button" disabled={call.busy||listening||call.retry!==undefined} onClick={()=>void mic()}>{listening?'Đang nghe…':'Nói bằng micro'}</Button>}
        </form><div className="inline wrap">
          <Button disabled={call.busy||call.retry!==undefined} onClick={()=>void call.autoplay()}>Auto-play</Button>
          <Button disabled={call.busy} onClick={()=>void call.stop()}>Kết thúc cuộc gọi</Button>
        </div></>}
      </div>
    </Card>
    {call.finished&&<EnrichCard result={call.finished}/>}
    {call.call?.ended&&<div><Button onClick={call.reset}>Cuộc gọi mới</Button></div>}
  </div>;
}
