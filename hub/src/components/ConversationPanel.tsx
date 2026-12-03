import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import type { CallFinished, MerchantRow, ToolAction } from '@mca/shared';
import { lookupMerchant, useCallView, useHandoffs, useMerchant, useMerchants } from '../services/api';
import { MAX_UTTERANCE_LENGTH, useCall, type Direction } from '../services/call';
import { bargeInSupported, sttSupported, type AudioOutput } from '../services/voice';
import { Search } from 'lucide-react';
import { date, fold, num } from '../lib/format';
import { label, teams } from '../lib/labels';
import { actionCards, scriptChip } from '../lib/callActions';
import { Badge, Button, Card, Equalizer, Field, Modal, Select } from './ui';
import { Speaker, TranscriptBox } from './Transcript';

export function EnrichCard({ result }: { result: CallFinished }) {
  const { enrich, groupBefore, groupAfter } = result;
  return <Card title="Cập nhật hồ sơ · kết quả cuộc gọi"><div className="card-body stack">
    <div className="inline wrap"><Badge value={enrich.issue}/><Badge value={enrich.sentiment}/>
      <Badge>{'Nhóm '+groupBefore+' → '+groupAfter}</Badge></div>
    <strong>{enrich.summary}</strong><p>{enrich.actionTaken}</p>
    <p>Hài lòng: {enrich.satisfaction1to5===null?'—':enrich.satisfaction1to5+' / 5'}</p>
  </div></Card>;
}

/** What the bot did on the merchant's behalf (committed tool results; ticket cards link to their queue). */
export function ActionCards({ actions }: { actions: ToolAction[] }) {
  const cards=actionCards(actions);
  return cards.length ? <Card title="AI thao tác hệ thống · đã thực hiện"><div className="card-body stack">{cards.map((c,i)=><p key={i} className="inline wrap">
    <span aria-hidden="true">{c.icon}</span>{c.to?<Link className="link" to={c.to}>{c.text}</Link>:c.text}</p>)}</div></Card> : null;
}

export default function ConversationPanel({ initialMerchant }: { initialMerchant?: string }) {
  const [direction,setDirection]=useState<Direction>(initialMerchant?'outbound':'inbound');
  const [merchantId,setMerchantId]=useState(initialMerchant??'');
  const [query,setQuery]=useState('');
  const [matches,setMatches]=useState<Awaited<ReturnType<typeof lookupMerchant>>['items']>();
  const [lookupBusy,setLookupBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const [guide,setGuide]=useState(true); // shown each time the tab opens, for a first-time tester
  const call=useCall(true); // voice only; the typed reply below is the fallback when speech recognition is unavailable or fails
  const m=useMerchant(call.call?.merchantId??merchantId).data;
  const merchants=useMerchants().data?.items??[];
  const handoffs=useHandoffs().data?.items??[];
  const handoff=call.handoff&&handoffs.find(h=>h.callId===call.call?.id&&h.to===call.handoff!.to); // the call's tickets share its callId; only the transfer is "Chuyển"
  const hasCall=!!call.call?.seq;
  const view=useCallView(hasCall?call.call!.id:'',true).data;
  const inProgress=hasCall&&!call.call?.ended;
  const locked=call.busy||inProgress||call.listening;
  const canReply=inProgress&&!call.busy&&call.retry===undefined&&!call.call?.quotaExhausted;
  const outbound=direction==='outbound';
  // A call from this panel tests the flow: any merchant can be called; without a planned AI call the server opens a routine check-in. Only DNC/risk-hold merchants are never called.
  const noCall=m?.row.flags.find(f=>f==='DO_NOT_CALL'||f==='SUSPENDED');
  const blocked=outbound&&!!noCall;
  const planned=(row: MerchantRow)=>row.touch?.channel==='ai_call';
  const all=m && !merchants.some(x=>x.id===m.row.id) ? [m.row,...merchants] : merchants;
  const [find,setFind]=useState('');
  const f=fold(find.trim());
  const hit=(row: MerchantRow)=>!f||row.id===merchantId||fold(row.storeName).includes(f)||fold(row.id).includes(f)||row.phoneMasked.endsWith(f); // the picked merchant stays in the list
  const options: MerchantRow[]=[...all.filter(planned),...all.filter(row=>!planned(row))].filter(hit);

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

  const recent=m?.merchant.transactions.slice().sort((a,b)=>b.at.localeCompare(a.at)).slice(0,3)??[];
  return <div className="section-gap stack">
    <Modal open={guide} onClose={()=>setGuide(false)} title="Thử cuộc gọi với trợ lý AI">
      <div className="stack">
        <p className="muted">Trên màn hình này, bạn đóng vai chủ quán và nói chuyện trực tiếp với trợ lý AI của MoMo bằng giọng nói. Cuộc gọi chạy trên trình duyệt, không gọi vào điện thoại thật, và toàn bộ dữ liệu merchant là dữ liệu minh họa.</p>
        <ol className="call-guide">
          <li>Chọn <b>Merchant gọi đến</b> rồi tìm merchant, ví dụ nhập <b>802</b> để chọn Tạp Hóa Minh Anh. Hoặc chọn <b>MoMo gọi ra</b> rồi chọn một merchant trong danh sách.</li>
          <li>Bấm <b>Bắt đầu cuộc gọi</b> và cho phép trình duyệt dùng micro. Nên dùng Chrome và đeo tai nghe để AI không nghe lại tiếng của chính nó.</li>
          <li>Khi thấy <b>Đang nghe</b>, hãy nói như một chủ quán, ví dụ: <i>"loa không kêu"</i>, <i>"tiền khách chuyển về chưa em"</i> hoặc <i>"khách chuyển 2 triệu mà chưa thấy tiền về"</i>. Bạn có thể nói chen khi AI đang nói.</li>
          <li>Khi AI hỏi xác minh, đọc 4 số cuối căn cước công dân giả: Tạp Hóa Minh Anh <b>1074</b>, Cơm Tấm Cô Ba <b>1037</b>, Trà Sữa Mây <b>1111</b>, Trà sữa Nhà Mình <b>3014</b>, Quán Bún Chị Trang <b>6784</b>.</li>
        </ol>
        <p className="muted tiny">Sau cuộc gọi, lời thoại, các thao tác AI đã làm và điểm đánh giá chất lượng nằm ở tab Lịch sử cuộc gọi.</p>
        <div className="modal-actions"><Button variant="primary" onClick={()=>setGuide(false)}>Đã hiểu, bắt đầu thử</Button></div>
      </div>
    </Modal>
    <Card title="Cuộc gọi AI" action={<Button small variant="ghost" onClick={()=>setGuide(true)}>Hướng dẫn</Button>}>
      <div className="card-body stack">
        <Field label="Hướng gọi"><Select value={direction} disabled={locked}
          options={[[ 'inbound','Merchant gọi đến'],['outbound','MoMo gọi ra']]}
          onChange={e=>{call.reset();setDirection(e.target.value as Direction);setMerchantId('');setMatches(undefined);setError('');}}/></Field>
        {outbound ? <><label className="search-box"><Search size={16}/><input type="search" value={find} disabled={locked} onChange={e=>setFind(e.target.value)}
            placeholder="Tên, mã hoặc số cuối SĐT" aria-label="Tìm merchant gọi ra"/></label>
          <Field label="Merchant gọi ra"><Select value={merchantId} disabled={locked}
          options={[[ '', options.length||!f?'Chọn merchant':'Không có merchant khớp “'+find.trim()+'”'],...options.map(row=>[row.id,row.storeName+' · '+row.id] as const)]}
          onChange={e=>{call.reset();setMerchantId(e.target.value);}}/></Field></> :
          <><form className="inline wrap" onSubmit={search}>
            <Field label="Mã hoặc số điện thoại merchant"><input value={query} maxLength={40} disabled={locked||lookupBusy} onChange={e=>setQuery(e.target.value)} placeholder="Ví dụ: 802"/></Field>
            <Button type="submit" disabled={locked||lookupBusy||!query.trim()}>Tìm merchant</Button>
          </form>
          {matches && (matches.length?<div className="inline wrap">{matches.map(hit=><Button key={hit.id} small
            variant={merchantId===hit.id?'primary':'secondary'} disabled={locked} onClick={()=>{call.reset();setMerchantId(hit.id);}}>{hit.storeName} · {hit.phoneMasked}</Button>)}</div>:<p className="muted">Không tìm thấy merchant.</p>)}</>}
        {m && <div className="context-block stack">
          <div className="inline wrap"><strong>{m.row.storeName}</strong><Badge value={m.row.group}/><Badge>{label(m.row.rule)}</Badge>
            {call.verified&&<Badge tone="green">Đã xác thực</Badge>}</div>
          {hasCall&&<div><Badge tone="purple">Kịch bản · {scriptChip({group:m.row.group,reason:view?.reason??m.row.touch?.reason,salutation:m.row.salutation})}</Badge></div>}
          {m.devices.map(d=><p key={d.id}>{d.model} · {d.online?'Đang kết nối':'Mất kết nối'} · {d.connection} {d.simProvider} · Hạn SIM {date(d.simExpiresAt)}</p>)}
          {recent.length>0 && <div><strong>Giao dịch gần nhất</strong>{recent.map((t,i)=><p key={i}>{date(t.at)} · {call.verified?num(t.amount)+'đ':'••••••'} · {label(t.status)}</p>)}</div>}
          {m.merchant.openIncident&&<p className="notice warning">{m.merchant.openIncident.title} · {m.merchant.openIncident.approvedMessage}</p>}
          {outbound&&<p>{noCall?label(noCall):planned(m.row)?m.row.touch!.reason:'Hỏi thăm định kỳ'}</p>}
        </div>}
        {error&&<p className="error-text" role="alert">{error}</p>}
        {call.voiceError&&<p className="error-text" role="alert">{call.voiceError}</p>}
        {bargeInSupported()&&<div className="inline wrap">
          <label className="inline"><input type="checkbox" checked={call.bargeIn} onChange={e=>call.changeBargeIn(e.target.checked)}/> Cho phép ngắt lời bằng giọng</label>
          {call.bargeIn&&<Select aria-label="Thiết bị nghe" value={call.audioOutput} options={[['speaker','Loa ngoài'],['headset','Tai nghe']]}
            onChange={e=>call.changeAudioOutput(e.target.value as AudioOutput)}/>}
          {call.bargeIn&&<small className="muted">{call.audioOutput==='speaker'
            ?'AI chỉ dừng khi nghe rõ bạn nói, không dừng vì tiếng của chính nó qua loa.'
            :'Tai nghe giúp micro không bắt tiếng AI, ngắt lời nhạy hơn.'}</small>}
        </div>}
        <div className="inline wrap">
          <p role="status" key={call.status} className="inline muted state-fade">{call.speaking?<Equalizer/>:call.listening&&<span className="live-dot" aria-hidden="true"/>}{call.status}</p>
          {(call.speaking||call.listening)&&<Button small onClick={call.speaking?call.interrupt:call.stopListening}>
            {call.speaking?'Ngắt lời':'Dừng nghe'}
          </Button>}
        </div>
        {call.finished&&<EnrichCard result={call.finished}/>}
        {call.lines.length>0&&<TranscriptBox live>
          {call.lines.map((line,i)=>line.role==='tool'?<div key={i}><Badge tone="gray">{line.text}</Badge></div>:
            <div className={`context-block bubble-in ${line.role==='agent'?'notice info':''}`} key={i}><Speaker role={line.role} at={line.at}/><p>{line.text}</p></div>)}
        </TranscriptBox>}
        {(handoff||call.handoff)&&<div className="notice warning"><strong>Chuyển {handoff?.team??teams[call.handoff?.to??'']??call.handoff?.to}</strong>
          <p>{handoff?.reason??call.handoff?.reason}{handoff&&' · Hạn '+date(handoff.slaDueAt)}</p></div>}
        {!call.call?.quotaExhausted&&!hasCall&&call.retry===undefined&&!call.busy&&<div><Button variant="primary" disabled={!m||blocked} onClick={()=>void call.start(merchantId,direction,m?.row.salutation)}>Bắt đầu cuộc gọi</Button></div>}
        {call.retry!==undefined&&<div><Button disabled={call.busy} onClick={()=>void call.tryAgain()}>Thử lại</Button></div>}
        {inProgress&&(!sttSupported()||!!call.voiceError)&&<form className="inline wrap" onSubmit={e=>{e.preventDefault();if(canReply) void reply(message);}}>
          <Field label="Câu của merchant"><input value={message} disabled={!canReply} maxLength={MAX_UTTERANCE_LENGTH} onChange={e=>setMessage(e.target.value)}/></Field>
          <Button type="submit" variant="primary" disabled={!canReply||!message.trim()}>Gửi</Button>
        </form>}
        {inProgress&&sttSupported()&&!call.listening&&<div><Button disabled={!canReply} onClick={call.mic}>Nói bằng micro</Button></div>}
        {(inProgress||call.busy&&call.call&&!call.call.ended)&&<div className="inline wrap">
          <Button disabled={call.call?.ending} onClick={()=>void call.stop()}>Kết thúc cuộc gọi</Button>
        </div>}
      </div>
    </Card>
    {view&&<ActionCards actions={view.actions}/>}
    {(call.call?.ended||call.call?.quotaExhausted&&!hasCall)&&<div><Button onClick={call.reset}>Cuộc gọi mới</Button></div>}
  </div>;
}
