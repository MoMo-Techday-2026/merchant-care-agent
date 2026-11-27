import { useEffect, useRef, useState } from 'react';
import type { CallFinished, CallView, Handoff, ToolAction } from '@mca/shared';
import { useInvalidate } from './api';
import { get, HttpError, post, send } from './http';
import { readSse } from './sse';
import { callerVerified, finalizeStep, onRejected, settle } from './turn';
import { speak } from './voice';

export type Direction = 'inbound' | 'outbound';
type Line = { role: 'agent' | 'merchant' | 'tool'; text: string };
type Session = { id: string; merchantId: string; direction: Direction; seq: number; ended: boolean };
const sleep = (ms: number) => new Promise(resolve=>setTimeout(resolve,ms));
const view = (id: string) => get<CallView>('/api/v1/calls/'+encodeURIComponent(id));
const end = (id: string) => send<CallFinished>('POST','/api/ai/calls/'+encodeURIComponent(id)+'/end',{});
/** The server answered 404 for this call: the demo backend restarted or the request reached another instance that never saw it. */
const isGone = (e: unknown) => e instanceof HttpError && e.code==='not_found';
const GONE = 'Máy chủ demo vừa khởi động lại hoặc chuyển phiên nên cuộc gọi này không còn. Bấm "Cuộc gọi mới" để gọi lại.';

export function useCall(voice: boolean) {
  const invalidate = useInvalidate();
  const active = useRef<Session>();
  const running = useRef(false);
  const [call, setCall] = useState<Session>();
  const [committed, setCommitted] = useState<Line[]>([]);
  const [pending, setPending] = useState<Line[]>([]);
  const [status, setStatus] = useState('Sẵn sàng');
  const [busy, setBusy] = useState(false);
  const [verified, setVerified] = useState(false);
  const [finished, setFinished] = useState<CallFinished>();
  const [handoff, setHandoff] = useState<Handoff>();
  const [retry, setRetry] = useState<string | null>();
  useEffect(()=>()=>{active.current=undefined;},[]);

  function update(s: Session, seq: number, ended: boolean) {
    s.seq=seq;
    s.ended=ended;
    setCall({...s});
  }

  function finish(s: Session, result: CallFinished) {
    if (active.current!==s) return;
    update(s,s.seq,true);
    setFinished(result);
    setStatus('Đã kết thúc');
    void invalidate();
  }

  function gone(s: Session) {
    if (active.current!==s) return;
    setPending([]);setRetry(undefined);
    update(s,s.seq,true);
    setStatus(GONE);
  }

  async function awaitFinished(s: Session) {
    setStatus('Đang ghi kết quả…');
    let endTried=false;
    for (let i=0;i<20 && active.current===s;i++) {
      const c=await view(s.id).catch(e=>isGone(e) ? 'gone' as const : null);
      if (c==='gone') {gone(s);return;}
      if (active.current!==s) return;
      if (c) {
        const step=finalizeStep(c,endTried);
        if (step==='done' && c.finished) {finish(s,c.finished);return;}
        if (step==='end') {
          endTried=true;
          const result=await end(s.id).catch(()=>null);
          if (result) {finish(s,result);return;}
        }
      }
      await sleep(1500);
    }
    if (active.current===s) setStatus('Chưa ghi được kết quả. Kiểm tra nhật ký cuộc gọi.');
  }

  async function resync(s: Session, utterance: string | null) {
    const before=s.seq;
    const c=await view(s.id).catch(e=>isGone(e) ? 'gone' as const : null);
    if (active.current!==s) return false;
    if (c==='gone') {gone(s);return false;}
    if (c) {
      update(s,c.seq,c.ended);
      setCommitted(c.transcript);
      setVerified(callerVerified(c.actions));
      if (c.finished) {finish(s,c.finished);return true;}
      if (c.ended) {await awaitFinished(s);return true;}
      if (c.seq>before) {setStatus('Đã đồng bộ lại cuộc gọi');return true;}
    }
    setRetry(utterance);
    setStatus('Mất kết nối, bấm Thử lại');
    return false;
  }

  async function turn(s: Session, utterance: string | null): Promise<'ok'|'busy'|'lost'> {
    const lines: Line[]=[];
    const actions: ToolAction[]=[];
    let result: CallFinished | undefined, transfer: Handoff | undefined;
    let audio=Promise.resolve();
    const add=(line: Line)=>{lines.push(line); if(active.current===s)setPending([...lines]);};
    if (utterance!==null) add({role:'merchant',text:utterance});
    setRetry(undefined);
    setStatus('Agent đang trả lời…');
    const response=await post('/api/ai/calls/turn',{callId:s.id,merchantId:s.merchantId,direction:s.direction,utterance,seq:s.seq}).catch(()=>null);
    if (active.current!==s) return 'lost';
    if (!response) {setPending([]);return await resync(s,utterance) ? 'ok' : 'lost';}
    if (!response.ok) {
      const body=await response.json().catch(()=>({})) as {error?:string};
      setPending([]);
      const action=onRejected(body.error);
      if (action==='resync') return await resync(s,utterance) ? 'ok' : 'lost';
      if (action==='gone') {gone(s);return 'lost';}
      if (action==='retry' || body.error==='busy') {
        setRetry(utterance);
        setStatus('Hệ thống bận, bấm Thử lại');
        return 'busy';
      }
      throw new HttpError(response.status,body.error??'http_'+response.status);
    }
    const events: [string, Record<string,unknown>][]=[];
    await readSse(response,(event,payload)=>{
      if (active.current!==s) return;
      const data=payload as Record<string,unknown>;
      events.push([event,data]);
      if (event==='say' && typeof data.text==='string') {
        const text=data.text;
        add({role:'agent',text});
        if (voice) audio=audio.then(()=>active.current===s ? speak(text) : undefined);
      }
      if (event==='tool' && typeof data.name==='string') {
        actions.push({tool:data.name,input:data.input,result:data.result});
        add({role:'tool',text:data.name+(data.isError?' ✗':' ✓')});
      }
      if (event==='handoff') transfer=data.handoff as Handoff;
      if (event==='enriched') result=data as unknown as CallFinished;
    }).catch(()=>undefined);
    await audio;
    if (active.current!==s) return 'lost';
    const outcome=settle(events);
    setPending([]);
    if (outcome.kind==='busy') {setRetry(utterance);setStatus('Hệ thống bận, bấm Thử lại');return 'busy';}
    if (outcome.kind==='lost') return await resync(s,utterance) ? 'ok' : 'lost';
    if (actions.some(action=>action.tool==='verify_caller')) setVerified(callerVerified(actions));
    if (transfer) setHandoff(transfer);
    setCommitted(current=>[...current,...lines]);
    update(s,outcome.seq,outcome.ended);
    if (result) finish(s,result);
    else if (s.ended) await awaitFinished(s);
    else {
      setStatus('Đến lượt merchant');
      if (actions.some(action=>action.tool==='add_to_do_not_call')) void invalidate();
    }
    return 'ok';
  }

  async function run(s: Session, operation: ()=>Promise<unknown>) {
    if (running.current) return;
    running.current=true;
    setBusy(true);
    try {await operation();}
    catch (e) {
      if (isGone(e)) gone(s); // /merchant-sim or /end on an instance that lost the call
      else if (active.current===s) {
        setPending([]);
        setStatus(e instanceof Error ? e.message : 'Chưa thực hiện được cuộc gọi');
      }
    } finally {running.current=false;setBusy(false);}
  }

  function reset() {
    active.current=undefined;
    setCall(undefined);setCommitted([]);setPending([]);setFinished(undefined);
    setHandoff(undefined);setRetry(undefined);setVerified(false);setStatus('Sẵn sàng');
  }

  function start(merchantId: string,direction: Direction) {
    if (running.current || (active.current && !active.current.ended && active.current.seq>0)) return;
    reset();
    const s={id:crypto.randomUUID(),merchantId,direction,seq:0,ended:false};
    active.current=s;
    setCall({...s});
    return run(s,()=>turn(s,null));
  }

  function say(text: string) {
    const s=active.current;
    if (s && !s.ended && s.seq>0 && text.trim()) return run(s,()=>turn(s,text.trim()));
  }

  function tryAgain() {
    const s=active.current;
    if (s && !s.ended && retry!==undefined) return run(s,()=>turn(s,retry));
  }

  function autoplay() {
    const s=active.current;
    if (!s || s.ended || s.seq===0 || retry!==undefined) return;
    return run(s,async()=>{
      for (let i=0;i<8 && !s.ended && active.current===s;i++) {
        const {utterance}=await send<{utterance:string}>('POST','/api/ai/merchant-sim',{callId:s.id});
        if (active.current!==s) return;
        let outcome=await turn(s,utterance);
        if (outcome==='busy' && active.current===s) outcome=await turn(s,utterance);
        if (outcome!=='ok') return;
      }
      if (!s.ended && active.current===s) finish(s,await end(s.id));
    });
  }

  function stop() {
    const s=active.current;
    if (s && !s.ended && s.seq>0) return run(s,async()=>finish(s,await end(s.id)));
    if (!running.current) reset();
  }

  return { call, start, say, tryAgain, autoplay, stop, reset, lines:[...committed,...pending], status, busy, verified, handoff, finished, retry };
}
