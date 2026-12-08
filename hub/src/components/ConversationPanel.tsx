import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import type { CallFinished, CallScenario, Merchant360, MerchantRow, ToolAction } from '@mca/shared';
import { isLiveDemo } from '../lib/livePhone';
import { shouldPop } from '../lib/postCall';
import { SCENARIOS, scenarioLabel } from '../lib/callScenarios';
import { lookupMerchant, useCallView, useHandoffs, useMerchant, useMerchants } from '../services/api';
import { send } from '../services/http';
import { MAX_UTTERANCE_LENGTH, type Direction } from '../services/call';
import { useSharedCall } from '../services/callContext';
import { bargeInSupported, sttSupported } from '../services/voice';
import { ArrowRight, BrainCircuit, Gauge, GraduationCap, PhoneCall as PhoneCallIcon, Sparkles, UserCheck } from 'lucide-react';
import { date, noShout, num } from '../lib/format';
import { label, teams } from '../lib/labels';
import { actionCards, scriptChip } from '../lib/callActions';
import { Badge, Button, Card, Equalizer, Field, Modal, Select } from './ui';
import { Speaker, TranscriptBox } from './Transcript';
import PhoneCall, { CALLER, type PhoneState } from './PhoneCall';
import MerchantPicker from './MerchantPicker';
import VoiceOrb from './VoiceOrb';
import { characteristic, merchantNotes, moodOf, MOODS, type Mood } from '../lib/merchantNotes';
import { CAPABILITY, careDefinitions, careLabels, confidenceText } from '../lib/careLabels';
import { UrgencyChangeView, UrgencyPill } from './Urgency';

/** Before the call: what needs attention in the merchant's data, and how the AI should talk to them. Sits under the phone.
 * Thẻ "Cách trò chuyện phù hợp", dòng đầu: khả năng tự xử lý (Tự làm được / Cần hướng dẫn / Cần làm giúp, cùng nhãn chữ như cột Khả năng tự xử lý
 * ở Dữ liệu merchant); B đang nghiêng thì thêm chữ nhỏ bên cạnh, tooltip có độ tin cậy và cách chăm sóc của nhóm. */
export function MerchantNotes({ m }: { m: Merchant360 }) {
  const notes = merchantNotes(m), c = characteristic(m);
  const g = m.row.group, lean = g === 'B' ? m.row.lean : null;
  const selfTip = `${CAPABILITY}: ${careLabels[g]}${lean ? ` · đang nghiêng về ${careLabels[lean].toLowerCase()}` : ''} · ${confidenceText(m.row.confidence)}. ${careDefinitions[g]}`;
  const self = <div className="trait" title={selfTip}><small><UserCheck size={14}/> {CAPABILITY}</small>
    <span className="self-row" aria-label={selfTip}><span className="group-pill">{careLabels[g]}</span>{lean && <small className="self-lean">nghiêng {careLabels[lean].toLowerCase()}</small>}</span>
  </div>;
  const dot = { bad: 'red', warn: 'orange', ok: 'green', info: 'blue' } as const;
  const long = (v: string) => v.length > 26, short = notes.filter(n => !long(n.value));
  const lone = short.length % 2 ? short.at(-1) : undefined; // số ô ngắn lẻ: ô cuối trải hết hàng, không để trống
  return <div className="merchant-notes stack" aria-label="Dữ liệu cần lưu ý của merchant">
    <Card title="Cần lưu ý" description={noShout(m.row.storeName)} className="notes-card">
      <div className="card-body"><div className="note-grid">{notes.map(n => <div key={n.key} className={`note-box ${long(n.value) || n === lone ? 'wide' : ''}`}>
        <small><span className={`status-dot ${dot[n.tone]}`} aria-hidden="true"/>{n.title}</small><strong>{n.value}</strong></div>)}</div></div>
    </Card>
    <Card title="Cách trò chuyện phù hợp" className="notes-card">
      <div className="card-body stack">
        {self}
        <div className="trait"><small><Gauge size={14}/> Tốc độ</small><Scale value={c.speed} steps={['Chậm', 'Trung bình', 'Cao']}/></div>
        <div className="trait"><small><GraduationCap size={14}/> Mức độ hướng dẫn</small><Scale value={c.guidance} steps={['Ít', 'Vừa', 'Cao']}/></div>
      </div>
    </Card>
  </div>;
}
function Scale({ value, steps }: { value: string; steps: readonly string[] }) {
  return <div className="trait-scale" role="img" aria-label={value}>{steps.map(s => <span key={s} className={s === value ? 'on' : ''}>{s}</span>)}</div>;
}

/** The merchant's mood right now, read from what they just said. */
/** `fromEnrich`: after the call, Cập nhật hồ sơ's sentiment; during the call, an estimate from keywords in what the merchant said. */
export function MoodBox({ mood, live, fromEnrich, title = 'Trạng thái merchant' }: { mood: Mood; live: boolean; fromEnrich?: boolean; title?: string }) {
  return <div className={`mood-box ${live ? 'live' : ''}`} role="status" aria-label={title + ': ' + MOODS.find(x => x.key === mood)!.label}>
    <span className="mood-title">{live && <span className="live-dot" aria-hidden="true"/>}{title} <small className="muted">{fromEnrich ? '· theo Cập nhật hồ sơ' : '· ước lượng'}</small></span>
    <div className="mood-options">{MOODS.map(x => <span key={x.key} className={`mood ${x.key} ${x.key === mood ? 'on' : ''}`}><span aria-hidden="true">{x.emoji}</span>{x.label}</span>)}</div>
  </div>;
}

/** The capability label after the call, named as such (the urgency group is the other A/B/C). */
const capabilityLine = (r: CallFinished) => `${CAPABILITY}: ${r.groupBefore !== r.groupAfter ? `${careLabels[r.groupBefore]} → ` : ''}${careLabels[r.groupAfter]}`;
const groupLine = (r: CallFinished, storeName?: string) => `${storeName ? noShout(storeName) + ' · ' : ''}${capabilityLine(r)}`;

/** What the AI learned about the merchant: the body of both the in-page card and the post-call dialog. */
function KnowledgeBody({ result }: { result: CallFinished }) {
  const e = result.enrich;
  const insights = [
    e.summary && ['Tóm tắt', e.summary],
    e.actionTaken && ['AI đã làm', e.actionTaken],
    ['Vấn đề', label(e.issue)],
    ['Cảm xúc', label(e.sentiment)],
    ['Tự xử lý', e.selfServiceOutcome === 'succeeded' || e.selfResolved ? 'Merchant tự làm được' : e.selfServiceOutcome === 'failed' ? 'Đã thử nhưng chưa được' : 'Chưa thử'],
    e.helpPhrase && ['Cách hỗ trợ phù hợp', e.helpPhrase === 'self' ? 'Tự làm, chỉ cần nhắc' : e.helpPhrase === 'guided' ? 'Cần hướng dẫn từng bước' : 'Cần người làm giúp'],
    e.listener && e.listener !== 'unknown' && ['Người nghe máy', e.listener === 'owner' ? 'Chủ quán' : e.listener === 'family' ? 'Người nhà' : 'Nhân viên'],
    ['Cần người hỗ trợ', e.needsHuman ? 'Có' : 'Không'],
    ['Hài lòng', e.satisfaction1to5 === null ? '—' : e.satisfaction1to5 + ' / 5'],
  ].filter(Boolean) as [string, string][];
  return <div className="knowledge">
    <div className="knowledge-art"><span className="knowledge-icon"><BrainCircuit size={56}/></span></div>
    <div className="stack">
      <h3 className="inline"><Sparkles size={16}/> Insight sau cuộc gọi</h3>
      <dl className="knowledge-list">{insights.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
    </div>
  </div>;
}

/** After the call, on the page: the same insight as the dialog, kept above the transcript once the dialog is closed. */
export function KnowledgeCard({ result, storeName }: { result: CallFinished; storeName?: string }) {
  return <Card title="Kiến thức về merchant được cập nhật" description={groupLine(result, storeName)}><div className="card-body"><KnowledgeBody result={result}/></div></Card>;
}

/** Call ids whose post-call pop was shown, for the page's lifetime: switching tabs (a remount) or the live board does not show it again. */
const popped = new Set<string>();
/** Right after a call ends: a short pop when the urgency group (else the capability label) changed, then the urgency change and the insight in a dialog. Shown once per call:
 * `key` is the call id (the polled result object changes on every poll). */
export function usePostCall(key: string | undefined, finished: CallFinished | undefined) {
  const [shown, setShown] = useState<{ key: string; result: CallFinished }>();
  useEffect(() => { if (shouldPop(popped, key, finished)) { popped.add(key!); setShown({ key: key!, result: finished! }); } }, [key, finished]);
  return { ...shown, close: () => setShown(undefined) };
}

/** `result`: pass the live polled result so Điều phối's note shows up once written. */
export function PostCall({ result, storeName, onClose }: { result: CallFinished; storeName?: string; onClose: () => void }) {
  const u = result.urgency, moved = !!u && u.before.group !== u.after.group, changed = moved || result.groupBefore !== result.groupAfter;
  const [stage, setStage] = useState<'group' | 'knowledge'>(changed ? 'group' : 'knowledge');
  useEffect(() => { if (stage !== 'group') return; const t = setTimeout(() => setStage('knowledge'), 1200); return () => clearTimeout(t); }, [stage]);
  return <>
    {stage === 'group' && (moved ? <div className="group-pop" role="alertdialog" aria-label={`Điểm khẩn ${u.before.display} → ${u.after.display}, nhóm ${u.before.group} → ${u.after.group}`}>
      <div className="group-pop-card"><small>Điểm khẩn thay đổi</small>
        <div className="group-pop-flow"><span className={`grp u${u.before.group}`}>{u.before.display}</span><ArrowRight size={28}/><span className={`grp u${u.after.group}`}>{u.after.display}</span></div>
        <p>Nhóm {u.before.group} → {u.after.group}</p></div>
    </div> : <div className="group-pop" role="alertdialog" aria-label={capabilityLine(result)}>
      <div className="group-pop-card"><small>{CAPABILITY} thay đổi</small>
        <p>{careLabels[result.groupBefore]} → {careLabels[result.groupAfter]}</p></div>
    </div>)}
    <Modal open={stage === 'knowledge'} onClose={onClose} title="Kiến thức về merchant được cập nhật" description={groupLine(result, storeName)} wide>
      {u && <UrgencyChangeView change={u} capability={[result.groupBefore, result.groupAfter]} waitNote/>}
      <KnowledgeBody result={result}/>
      <div className="modal-actions"><Button variant="primary" onClick={onClose}>Đã xem</Button></div>
    </Modal>
  </>;
}

export function EnrichCard({ result }: { result: CallFinished }) {
  const { enrich, urgency: u } = result;
  return <Card title="Cập nhật hồ sơ · kết quả cuộc gọi"><div className="card-body stack">
    <div className="inline wrap"><Badge value={enrich.issue}/><Badge value={enrich.sentiment}/>
      {u && <Badge tone={u.after.group === 'A' ? 'red' : 'gray'}>{`Điểm khẩn ${u.before.display} → ${u.after.display} · Nhóm ${u.before.group} → ${u.after.group}`}</Badge>}
      <Badge>{capabilityLine(result)}</Badge></div>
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
  const {call,muted,toggleMute}=useSharedCall(); // the call outlives this tab: other screens show it in the floating phone
  const [direction,setDirection]=useState<Direction>(call.call?.direction??'outbound'); // mở sẵn MoMo gọi ra; merchant chỉ được chọn sẵn khi URL có merchantId (initialMerchant), để không ai gọi nhầm
  const [merchantId,setMerchantId]=useState(call.call?.merchantId??initialMerchant??'');
  const [query,setQuery]=useState('');
  const [matches,setMatches]=useState<Awaited<ReturnType<typeof lookupMerchant>>['items']>();
  const [lookupBusy,setLookupBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const [guide,setGuide]=useState(false); // opened by "Hướng dẫn": no demo guide over the tab on its own
  const [scenario,setScenario]=useState<CallScenario>();
  const [dialed,setDialed]=useState(false); // "Gọi điện": only then does the merchant's phone ring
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
  const reasonOf=(row: MerchantRow)=>planned(row)?row.touch!.reason:'Chưa có kế hoạch AI gọi';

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

  // Đã kết nối ngay khi AI bắt đầu nói câu chào (lượt đầu chưa xong nên seq còn 0): đồng hồ chạy, quả cầu hiện từ câu đầu tiên
  const connected=inProgress||(!!call.call&&!call.call.ended&&(call.speaking||call.lines.length>0));
  // anh Tân (the live phone): "MoMo gọi ra" rings his real phone; this page only listens (the phone drives the call). Inbound: he calls from his phone.
  const live=!!merchantId&&isLiveDemo(merchantId)&&!call.call;
  const [ringId,setRingId]=useState<string>();
  const ring=useCallView(live&&ringId?ringId:'',true).data;
  const ringOver=!!ring&&(ring.ended||ring.ring==='missed'||ring.ring==='declined');
  const ringStatus=!ring?'Đang gọi…':ring.ring==='ringing'?'Đang đổ chuông trên điện thoại của chủ quán…':ring.ring==='missed'?'Không nghe máy':ring.ring==='declined'?'Chủ quán từ chối cuộc gọi'
    :ring.ended?'Cuộc gọi đã kết thúc':'Chủ quán đang nói chuyện với AI';
  const ringPhone=async()=>{setError('');try{setRingId((await send<{callId:string}>('POST','/api/v1/phone/ring',{merchantId,...(scenario?{scenario}:{})})).callId);}catch(e){setError(e instanceof Error?e.message:'Chưa gọi được');}};
  const listen=live&&!!ringId;
  // the polled view carries Điều phối's note once it is written (the call's own result never does)
  const lines=listen?ring?.transcript??[]:call.lines, finished=listen?ring?.finished:view?.finished??call.finished, status=listen?ringStatus:call.status;
  const post=usePostCall(listen?ringId:call.call?.id,finished);
  const phone: PhoneState=listen?(ringOver?'ended':ring?.ring==='ringing'||!ring?'ringing':'active')
    :call.call?.ended?'ended':connected?'active':call.busy&&call.call?'connecting':!m?'idle':outbound?(dialed?'ringing':'standby'):'dialing';
  const start=()=>{if(m&&!blocked&&!call.busy&&!hasCall&&!call.call?.quotaExhausted&&call.retry===undefined)void call.start(merchantId,direction,m.row.salutation,outbound?scenario:undefined);};
  const newCall=()=>{call.reset();setDialed(false);setRingId(undefined);};
  useEffect(()=>{setDialed(false);},[merchantId,direction]);
  const mood:Mood=finished?({positive:'happy',negative:'angry',neutral:'neutral'} as const)[finished.enrich.sentiment]:moodOf(lines);

  const recent=m?.merchant.transactions.slice().sort((a,b)=>b.at.localeCompare(a.at)).slice(0,3)??[];
  return <div className="section-gap stack">
    {post.result&&<PostCall key={post.key} result={finished??post.result} storeName={m?.row.storeName} onClose={post.close}/>}
    <Modal open={guide} onClose={()=>setGuide(false)} title="Thử cuộc gọi và được chăm sóc bởi AI Call center" wide>
      <div className="stack">
        <p className="muted">Bạn đóng vai chủ quán và nói chuyện trực tiếp với AI Call center của MoMo.</p>
        <ol className="guide-steps">
          <li className="guide-step"><span className="guide-step-num" aria-hidden="true">1</span><div>
            <h3>Chọn hướng gọi và merchant</h3>
            <p>Chọn <b>Merchant gọi đến</b> rồi tìm quán (ví dụ: nhập <b>802</b> để chọn Tạp Hóa Minh Anh), hoặc chọn <b>MoMo gọi ra</b> rồi chọn một merchant có sẵn trong danh sách.</p>
          </div></li>
          <li className="guide-step"><span className="guide-step-num" aria-hidden="true">2</span><div>
            <h3>Kết nối cuộc gọi <span className="muted">(nên dùng Chrome)</span></h3>
            <p>Merchant gọi đến: bấm <b>Gọi</b> trên điện thoại của chủ quán. MoMo gọi ra: chọn <b>tình huống</b> (nếu muốn), bấm <b>Gọi điện (thực tế AI tự động)</b> rồi kéo nút <b>trượt để trả lời</b> sang phải. Sau đó cho phép trình duyệt dùng micro.</p>
          </div></li>
          <li className="guide-step"><span className="guide-step-num" aria-hidden="true">3</span><div>
            <h3>Trò chuyện và thử thách với AI</h3>
            <p>Nói chuyện tự nhiên và chia sẻ vấn đề, vd: <i>"loa không kêu"</i> hoặc <i>"khách chuyển 2 triệu mà chưa thấy tiền về"</i>.</p>
            <p>Khi AI yêu cầu xác minh, đọc 4 số cuối căn cước công dân của chủ quán:</p>
            <ul className="guide-ids">
              <li>Tạp Hóa Minh Anh: <b>1074</b></li><li>Cơm Tấm Cô Ba: <b>1037</b></li>
              <li>Trà Sữa Mây: <b>1111</b></li><li>Trà sữa Nhà Mình: <b>3014</b></li>
              <li>Quán Bún Chị Trang: <b>6784</b></li>
            </ul>
          </div></li>
          <li className="guide-step"><span className="guide-step-num" aria-hidden="true">4</span><div>
            <h3>Xem kết quả</h3>
            <p>Sau khi kết thúc, mở tab <b>Lịch sử cuộc gọi</b> để xem lại toàn bộ lời thoại, các thao tác AI đã thực hiện và điểm đánh giá chất lượng.</p>
          </div></li>
        </ol>
        <div className="modal-actions"><Button variant="primary" onClick={()=>setGuide(false)}>Đã hiểu, bắt đầu thử</Button></div>
      </div>
    </Modal>
    <div className="call-stage">
      <div className="call-phone"><PhoneCall state={phone} status={status} speaking={!live&&call.speaking} canStart={!live&&!!m&&!blocked&&!call.busy&&call.retry===undefined&&!call.call?.quotaExhausted}
        onAnswer={start} onEnd={()=>{if(!call.call?.ending)void call.stop();}}
        speaker
        muted={muted} onMute={inProgress&&sttSupported()?toggleMute:undefined}
        lockHint={!m?'Chọn merchant để bắt đầu':outbound?'Bấm “Gọi điện” để AI gọi tới máy này':undefined}/>
</div>
      <div className={`stack call-side ${call.call||listen?'on-call':''}`}>{/* during and after a call (in the browser or on anh Tân's phone): results, then the transcript beside the phone, setup below */}
      <Card title="AI Call Center" action={<Button small variant="ghost" onClick={()=>setGuide(true)}>Hướng dẫn</Button>}>
        <div className="card-body stack">
          <Field label="Hướng gọi"><Select value={direction} disabled={locked}
            options={[[ 'inbound','Merchant gọi đến'],['outbound','MoMo gọi ra']]}
            onChange={e=>{newCall();setDirection(e.target.value as Direction);setMerchantId('');setMatches(undefined);setError('');}}/></Field>
          {outbound&&<div className="scenario-pick" role="group" aria-label="Lý do gọi">
            <span className="scenario-title">Lý do gọi</span>
            <div className="inline wrap">{SCENARIOS.map(({key:k,label:l})=><button key={k} type="button" disabled={locked}
              className={`scenario-chip nurture ${scenario===k?'on':''}`} aria-pressed={scenario===k} onClick={()=>{newCall();setScenario(scenario===k?undefined:k);}}>{l}</button>)}</div>
            <p className="tiny muted">{scenario?'AI gọi với lý do: '+scenarioLabel(scenario).toLowerCase()+'.':'Không chọn: AI gọi theo kế hoạch chăm sóc của merchant.'}</p>
          </div>}
          {outbound ? <MerchantPicker label="Merchant gọi ra" rows={all} value={merchantId} disabled={locked}
            planned={planned} reasonOf={reasonOf} onPick={id=>{newCall();setMerchantId(id);}}/> :
            <><form className="inline wrap" onSubmit={search}>
              <Field label="Mã hoặc số điện thoại merchant"><input value={query} maxLength={40} disabled={locked||lookupBusy} onChange={e=>setQuery(e.target.value)} placeholder="Ví dụ: 802"/></Field>
              <Button type="submit" disabled={locked||lookupBusy||!query.trim()}>Tìm merchant</Button>
            </form>
            {matches && (matches.length?<div className="inline wrap">{matches.map(hit=><Button key={hit.id} small
              variant={merchantId===hit.id?'primary':'secondary'} disabled={locked} onClick={()=>{newCall();setMerchantId(hit.id);}}>{noShout(hit.storeName)} · {hit.phoneMasked}</Button>)}</div>:<p className="muted">Không tìm thấy merchant.</p>)}</>}
          {m && <div className="context-block stack">
            <div className="inline wrap"><strong>{noShout(m.row.storeName)}</strong><UrgencyPill u={m.merchant.urgency}/><Badge tone="gray">{`${CAPABILITY}: ${careLabels[m.row.group]}`}</Badge><Badge>{label(m.row.rule)}</Badge>
              {call.verified&&<Badge tone="green">Đã xác thực</Badge>}</div>
            {hasCall&&<div><Badge tone="purple">Kịch bản · {scriptChip({group:m.row.group,reason:view?.reason??m.row.touch?.reason,salutation:m.row.salutation})}</Badge></div>}
            {m.devices.map(d=><p key={d.id}>{d.model} · {d.online?'Đang kết nối':'Mất kết nối'} · {d.connection} {d.simProvider} · Hạn SIM {date(d.simExpiresAt)}</p>)}
            {recent.length>0 && <div><strong>Giao dịch gần nhất</strong>{recent.map((t,i)=><p key={i}>{date(t.at)} · {call.verified?num(t.amount)+'đ':'••••••'} · {label(t.status)}</p>)}</div>}
            {m.merchant.openIncident&&<p className="notice warning">{m.merchant.openIncident.title} · {m.merchant.openIncident.approvedMessage}</p>}
            {outbound&&<p>{noCall?label(noCall):planned(m.row)?m.row.touch!.reason:m.merchant.openIncident?`Sự cố đang mở: ${m.merchant.openIncident.title}`:'Hỏi thăm định kỳ'}</p>}{/* an open incident: the call is about it (calls.ts) */}
          </div>}
          {m&&outbound&&!call.call&&(live?(!ringId||ringOver)&&<Button variant="primary" className="dial-btn" disabled={blocked} onClick={()=>{setRingId(undefined);void ringPhone();}}>
            <PhoneCallIcon size={16}/>Gọi điện (thực tế AI tự động)</Button>
            :<Button variant="primary" className="dial-btn" disabled={blocked||dialed||call.busy} onClick={()=>setDialed(true)}>
            <PhoneCallIcon size={16}/>{dialed?'Đang đổ chuông máy merchant…':'Gọi điện (thực tế AI tự động)'}</Button>)}
          {live&&!outbound&&<p className="notice info">Chủ quán gọi tới MoMo từ điện thoại của mình. Cuộc gọi hiện ở thẻ Đang diễn ra.</p>}
          {error&&<p className="error-text" role="alert">{error}</p>}
          {call.voiceError&&<p className="error-text" role="alert">{call.voiceError}</p>}
          {bargeInSupported()&&<label className="inline"><input type="checkbox" checked={call.bargeIn} onChange={e=>call.changeBargeIn(e.target.checked)}/> Nói để ngắt lời AI</label>}
        </div>
      </Card>
      <div className="stack call-results">{/* kết quả cuộc gọi luôn nằm trên lời thoại (khóa bởi callLayout.test.ts): Cập nhật hồ sơ, AI thao tác hệ thống, Kiến thức về merchant */}
        {finished&&<EnrichCard result={finished}/>}
        {(listen?ring:view)&&<ActionCards actions={(listen?ring:view)!.actions}/>}
        {finished&&<KnowledgeCard result={finished} storeName={m?.row.storeName}/>}
      </div>
      <div className={`live-row ${m?'with-notes':''}`}>{/* lời thoại và ghi chú về merchant đặt cạnh nhau */}
      <Card className="call-live" title="Lời thoại trực tiếp" action={inProgress||(listen&&!ringOver)?<Badge tone="green">{listen&&ring?.ring==='ringing'?'Đang đổ chuông':'Đang gọi'}</Badge>:call.call?.ended||(listen&&ringOver)?<div className="ended-actions"><Badge tone="gray">Đã kết thúc</Badge><Button small variant="primary" onClick={newCall}>Cuộc gọi mới</Button></div>:undefined}>
        <div className="card-body stack">
          {!call.call?.ended&&!(listen&&ringOver)&&<div className="inline wrap">{/* đã kết thúc: chỉ giữ nhãn "Đã kết thúc" ở góc thẻ */}
            <p role="status" key={status} className="inline muted state-fade">{!listen&&call.speaking?<Equalizer/>:(listen?!ringOver:call.listening)&&<span className="live-dot" aria-hidden="true"/>}{status}</p>
            {(call.speaking||call.listening)&&<Button small onClick={call.speaking?call.interrupt:call.stopListening}>
              {call.speaking?'Ngắt lời':'Dừng nghe'}
            </Button>}
          </div>}
          {(m||call.call)&&<MoodBox mood={mood} live={phone==='active'} fromEnrich={!!finished}/>}
          <div className="call-chat">{/* quả cầu giọng AI lơ lửng phía sau lời thoại, chỉ khi đang gọi */}
            {phone==='active'&&<VoiceOrb speaking={call.speaking}/>}
            {lines.length>0?<TranscriptBox live>
              {lines.map((line,i)=>line.role==='tool'?<div key={i}><Badge tone="gray">{line.text}</Badge></div>:
                <div className={`context-block bubble-in ${line.role==='agent'?'notice info':''}`} key={i}><Speaker role={line.role} at={line.at}/><p>{line.text}</p></div>)}
            </TranscriptBox>:<div className="call-live-empty muted">
              <p>{listen?ringStatus:!m?'Chọn merchant ở trên. Điện thoại bên cạnh là máy của chủ quán.'
                :outbound?(dialed?`${CALLER.name} đang gọi tới máy chủ quán. Trượt để trả lời để bắt đầu.`:'Bấm “Gọi điện (thực tế AI tự động)” để AI gọi tới máy chủ quán.')
                :`Bấm Gọi trên điện thoại để chủ quán gọi tới ${CALLER.name} (${CALLER.number}).`}</p>
              <p className="tiny">Lời thoại hiện ở đây ngay khi cuộc gọi bắt đầu, câu mới nhất ở trên cùng.</p>
            </div>}
          </div>
          {(handoff||call.handoff)&&<div className="notice warning"><strong>Chuyển {handoff?.team??teams[call.handoff?.to??'']??call.handoff?.to}</strong>
            <p>{handoff?.reason??call.handoff?.reason}{handoff&&' · Hạn '+date(handoff.slaDueAt)}</p></div>}
          {call.retry!==undefined&&<div><Button disabled={call.busy} onClick={()=>void call.tryAgain()}>Thử lại</Button></div>}
          {inProgress&&(!sttSupported()||!!call.voiceError)&&<form className="inline wrap" onSubmit={e=>{e.preventDefault();if(canReply) void reply(message);}}>
            <Field label="Câu của merchant"><input value={message} disabled={!canReply} maxLength={MAX_UTTERANCE_LENGTH} onChange={e=>setMessage(e.target.value)}/></Field>
            <Button type="submit" variant="primary" disabled={!canReply||!message.trim()}>Gửi</Button>
          </form>}
          {inProgress&&sttSupported()&&!call.listening&&!muted&&<div><Button disabled={!canReply} onClick={call.mic}>Nói bằng micro</Button></div>}
          {blocked&&<p className="notice warning">Merchant này không nhận cuộc gọi ({label(noCall!)}).</p>}
        </div>
      </Card>
      {m&&<MerchantNotes m={m}/>}
      </div>
      </div>
    </div>
    {call.call?.quotaExhausted&&!hasCall&&!call.call?.ended&&<div><Button onClick={newCall}>Cuộc gọi mới</Button></div>}
  </div>;
}
