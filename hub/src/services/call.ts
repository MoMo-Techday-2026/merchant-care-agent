import { useEffect, useRef, useState } from 'react';
import type { CallFinished, CallScenario, CallView, Handoff, ToolAction } from '@mca/shared';
import { useInvalidate } from './api';
import { get, HttpError, leave, post, send } from './http';
import { readSse } from './sse';
import { toolLine } from '../lib/callActions';
import { now } from '../lib/format';
import { callerVerified, finalizeStep, onRejected, settle } from './turn';
import { bargeInSupported, createSpeechQueue, diagTurn, lastSpoken, marks, phoneDiag, listenOnce, pausePlayback, releaseMic, soundsUnfinished, sttSupported, voiceFlag, VoiceInputError, type AudioOutput } from './voice';

export type Direction = 'inbound' | 'outbound';
export const MAX_UTTERANCE_LENGTH = 1000;
type Line = { role: 'agent' | 'merchant' | 'tool'; text: string; at?: string }; // at: when the line was said (live: when it reached this screen)
type Session = { id: string; merchantId: string; direction: Direction; seq: number; ended: boolean; ending?: boolean; quotaExhausted?: boolean; rate?: number; salutation?: string; scenario?: CallScenario }; // rate: latest server voice event, sent with each TTS request
type TurnOutcome = 'ok' | 'busy' | 'lost';
const sleep = (ms: number) => new Promise(resolve=>setTimeout(resolve,ms));
const view = (id: string) => get<CallView>('/api/v1/calls/'+encodeURIComponent(id));
const end = (id: string) => send<CallFinished>('POST','/api/ai/calls/'+encodeURIComponent(id)+'/end',{});
/** The server answered 404 for this call: the backend restarted or the request reached another instance that never saw it. */
const isGone = (e: unknown) => e instanceof HttpError && e.code==='not_found';
const GONE = 'Hệ thống vừa đồng bộ lại nên cuộc gọi này không còn. Vui lòng bấm "Cuộc gọi mới" để gọi lại.';
const SILENCE_RETRIES = 2; // hands-free: re-listen twice on silence, then show the message (nudge: three spoken nudges, the last ends the call)
const NUDGE_FIRST_MS = 5000; // nudge: the first silence ends after ~5 s, the next ones after the usual 6 s
/** What the AI says on the step-th silence in a row (1–3), fixed lines, no LLM. Step 1 repeats the AI's last sentence when it was a question. */
export function nudgeLine(step: number, you: string, lastAgent: string) {
  if (step===1) {
    const question=lastAgent.trim().split(/(?<=[.!?…])\s+/).at(-1) ?? '';
    return question.endsWith('?') ? `Dạ, ${you} còn nghe em không ạ? ${question}` : `Dạ, ${you} cần em hỗ trợ tiếp phần nào ạ?`;
  }
  return step===2 ? `Dạ, ${you} còn nghe máy không ạ?` : `Dạ em xin phép kết thúc cuộc gọi, khi cần ${you} gọi lại MoMo nha.`;
}
/** The merchant spoke but nothing usable came back (STT failed, timed out or found no words): asked again, never a silent call. */
const reaskLine = (you: string) => `Dạ em chưa nghe rõ, ${you} nói lại giúp em nha.`;
const HEARING = 'Đang nghe…', RECOGNIZING = 'Đang nhận dạng…', GO_AHEAD = 'Chị/anh cứ nói, em đang nghe…';
const OUTPUT_KEY = 'mca.audioOutput';
/** An AI line asking for the 4 digits of the merchant's ID: the answer is transcribed for digits. */
const ASKS_FOR_ID = /(4|bốn) số cuối|căn cước|cccd/i;
const HOLD_MS = 3000; // a trailing-off utterance ("ờ, để chị xem"): wait up to 3 s more for the rest before the agent answers
/** Leaving mid-call (route change, closed tab): end it so it gets its summary and the merchant is not held "đang trong cuộc gọi khác".
 * A turn still running holds the call lock (409 call_busy): retry while this page lives; a closed tab gets one try, then the server's idle release. */
export function endOnLeave(id: string, tries = 20) {
  void leave('/api/ai/calls/'+encodeURIComponent(id)+'/end').then(r=>{ if (r.status===409 && tries>0) setTimeout(()=>endOnLeave(id,tries-1),3000); },()=>undefined);
}
/** Loa ngoài unless this browser chose Tai nghe before (storage may be blocked, e.g. a private window). */
function savedOutput(): AudioOutput {
  try { return localStorage.getItem(OUTPUT_KEY)==='headset' ? 'headset' : 'speaker'; } catch { return 'speaker'; }
}

/** `initialVoice`: open with the AI's voice and the mic on (the Gọi trực tiếp page); `changeVoice` still switches it later. */
export function useCall(initialVoice = false) {
  const invalidate = useInvalidate();
  const active = useRef<Session>();
  const running = useRef(false);
  const mounted = useRef(false);
  const voiceEnabled = useRef(initialVoice);
  const playback = useRef<ReturnType<typeof createSpeechQueue>>();
  const capture = useRef<AbortController>();
  const watching = useRef<AbortController>(); // the capture that listens over the AI's voice, until the merchant barges in
  const bargeInEnabled = useRef(true);
  const output = useRef(savedOutput());
  const queuedUtterance = useRef<string>();
  const interruptedTurn = useRef(false);
  const missed = useRef(false); // words heard during the AI's turn were lost (STT): re-ask once the turn ends
  const lastAgent = useRef(''); // the AI's last sentence of the latest turn, for the first nudge
  const askedForId = useRef(false); // the AI's latest turn asked for the 4 digits of the ID (set as its lines stream in)
  const [voice, setVoice] = useState(initialVoice);
  const [bargeIn, setBargeIn] = useState(true);
  const [audioOutput, setAudioOutput] = useState(output.current);
  const [speaking, setSpeaking] = useState(false);
  const [listening, setListening] = useState(''); // '' or the status line while the mic is busy
  const [voiceError, setVoiceError] = useState('');
  const [call, setCall] = useState<Session>();
  const [committed, setCommitted] = useState<Line[]>([]);
  const [pending, setPending] = useState<Line[]>([]);
  const [status, setStatus] = useState('Sẵn sàng');
  const [busy, setBusy] = useState(false);
  const [verified, setVerified] = useState(false);
  const [finished, setFinished] = useState<CallFinished>();
  const [handoff, setHandoff] = useState<Handoff>();
  const [retry, setRetry] = useState<string | null>();
  useEffect(()=>{
    mounted.current=true;
    const live=()=>{const s=active.current;return s && !s.ended && (s.seq>0 || running.current) ? s : undefined;};
    const warn=(e: BeforeUnloadEvent)=>{ if (live()) e.preventDefault(); }; // the browser asks before a closed tab drops the call
    const hide=()=>{const s=live(); if (s) {s.ended=true; endOnLeave(s.id);}};
    window.addEventListener('beforeunload',warn);
    window.addEventListener('pagehide',hide);
    return ()=>{
      window.removeEventListener('beforeunload',warn);
      window.removeEventListener('pagehide',hide);
      hide();
      mounted.current=false;
      active.current=undefined;
      playback.current?.cancel();
      pausePlayback(false);
      capture.current?.abort();
      releaseMic();
    };
  },[]);

  function stopPlayback() {
    const queue=playback.current;
    playback.current=undefined;
    queue?.cancel();
    pausePlayback(false);
    setSpeaking(false);
    stopWatching();
  }

  function stopWatching() {
    const watch=watching.current;
    watching.current=undefined;
    watch?.abort();
    if (watch && capture.current===watch) capture.current=undefined;
  }

  function stopListening() {
    pausePlayback(false); // a call ended or listening cancelled mid-check never leaves the AI paused
    capture.current?.abort();
    capture.current=undefined;
    watching.current=undefined;
    queuedUtterance.current=undefined;
    setListening('');
    setVoiceError('');
  }

  async function listen(s: Session, silenceRetries: number, delay = 0, overAi = false) {
    if (capture.current || !voiceEnabled.current || s.ended || s.ending || s.quotaExhausted) return;
    if (!sttSupported()) {
      setVoiceError('Trình duyệt này chưa hỗ trợ nhận giọng nói. Bạn có thể nhập câu trả lời.');
      return;
    }
    const controller=new AbortController();
    const { signal }=controller;
    capture.current=controller;
    if (overAi) watching.current=controller; // the status keeps "AI đang nói…" until the merchant barges in
    else setListening(HEARING);
    setVoiceError('');
    try {
      if (delay) await sleep(delay);
      const first=!overAi && silenceRetries===SILENCE_RETRIES && voiceFlag('nudge'), digits=()=>askedForId.current; // read when the words are transcribed: a listen over the AI starts before its question arrives
      let text=await listenOnce(signal,()=>{ if (!signal.aborted) setListening(RECOGNIZING); },overAi ? {
        output: output.current,
        onCheck: checking=>{
          if (!checking) pausePlayback(false); // the AI's own echo, or a check outliving its listen: it plays on
          if (signal.aborted || active.current!==s) return;
          if (checking) {watching.current=undefined; if (voiceFlag('pause')) pausePlayback(true); return;} // may hold the merchant's words: the end of the AI's audio must not end it
          if (playback.current && bargeInEnabled.current) {watching.current=controller;return;} // the AI's own echo: keep watching
          controller.abort();
          capture.current=undefined;
          if (!playback.current) void listen(s,SILENCE_RETRIES); // the AI finished during the check: listen normally
        },
        onBargeIn: ()=>{
          if (signal.aborted || active.current!==s) return;
          watching.current=undefined;
          interruptedTurn.current=true;
          stopPlayback();
          setListening(GO_AHEAD);
        },
      } : undefined,first ? NUDGE_FIRST_MS : undefined,digits);
      if (signal.aborted || active.current!==s) return;
      if (voiceFlag('hold') && soundsUnfinished(text)) { // one extra listen, then the turn goes with what was heard
        setListening(HEARING);
        const rest=await listenOnce(signal,()=>{ if (!signal.aborted) setListening(RECOGNIZING); },undefined,HOLD_MS,digits).catch(error=>{ if (signal.aborted) throw error; return ''; });
        if (signal.aborted || active.current!==s) return;
        text=`${text} ${rest}`.trim();
      }
      capture.current=undefined;
      setListening('');
      if (text.length>MAX_UTTERANCE_LENGTH) {
        setVoiceError('Câu vừa nói quá dài. Hãy nói ngắn hơn hoặc nhập câu trả lời.');
        return;
      }
      if (running.current) queuedUtterance.current=text;
      else void say(text);
    } catch (error) {
      pausePlayback(false); // an STT error mid-check: the AI plays on
      if (signal.aborted || active.current!==s) return;
      capture.current=undefined;
      if (error instanceof VoiceInputError && error.code==='unclear' && voiceFlag('nudge')) {
        if (running.current) missed.current=true; // the turn still runs: re-asked when it ends
        else void nudge(s,silenceRetries,true);
        return;
      }
      if (error instanceof VoiceInputError && error.code==='silence' && voiceFlag('nudge') && !running.current) {
        void nudge(s,silenceRetries);
        return;
      }
      if (silenceRetries>0 && error instanceof VoiceInputError && error.code==='silence') {
        void listen(s,silenceRetries-1,350);
        return;
      }
      setListening('');
      setVoiceError(error instanceof VoiceInputError ? error.message : 'Chưa nhận được giọng nói. Bạn có thể nhập câu trả lời.');
    }
  }

  /** The merchant stayed silent: the AI speaks a fixed nudge (shown as its line, never a server turn), then listens again; the third ends the call.
   * The merchant may talk over it like over any AI sentence. */
  async function nudge(s: Session, silenceRetries: number, reask = false) {
    const you=s.salutation||'anh/chị', text=reask && silenceRetries>0 ? reaskLine(you) : nudgeLine(SILENCE_RETRIES-silenceRetries+1,you,lastAgent.current); // the last try still says goodbye
    setListening('');
    setCommitted(current=>[...current,{role:'agent',text,at:now().toISOString()}]);
    const audio=speech(s);
    playback.current=audio;
    audio.enqueue(text);
    await audio.drain();
    if (active.current!==s || playback.current!==audio || s.ended || s.ending) return; // barge-in, Ngắt lời, voice off or the call ended meanwhile
    stopPlayback();
    if (silenceRetries>0) void listen(s,silenceRetries-1,350);
    else void stop();
  }

  /** The AI's voice for this call; while it plays, the mic listens over it for a barge-in. */
  function speech(s: Session) {
    const audio: ReturnType<typeof createSpeechQueue>=createSpeechQueue(playing=>{
      if (active.current!==s || playback.current!==audio) return;
      setSpeaking(playing);
      if (playing && bargeInEnabled.current && bargeInSupported()) void listen(s,SILENCE_RETRIES,0,true); // no-op while already listening
    },()=>s.rate);
    return audio;
  }

  function interrupt(s: Session) {
    if (active.current!==s || !playback.current || s.ending) return;
    interruptedTurn.current=true;
    stopPlayback(); // also ends the listen over the AI's voice
    void listen(s,SILENCE_RETRIES,250); // let the last sound leave the speakers
  }

  function changeBargeIn(enabled: boolean) {
    bargeInEnabled.current=enabled;
    setBargeIn(enabled);
    if (!enabled) stopWatching();
  }

  function changeAudioOutput(next: AudioOutput) {
    output.current=next;
    setAudioOutput(next);
    try { localStorage.setItem(OUTPUT_KEY,next); } catch { /* blocked storage: the choice lasts until reload */ }
    stopWatching(); // the AI's next sentence listens with the new bar
  }

  function changeVoice(enabled: boolean) {
    voiceEnabled.current=enabled;
    setVoice(enabled);
    if (!enabled) {
      stopPlayback();
      stopListening();
      releaseMic();
      return;
    }
    const s=active.current;
    if (s && s.seq>0 && !running.current && retry===undefined) void listen(s,SILENCE_RETRIES);
  }

  function update(s: Session, seq: number, ended: boolean) {
    s.seq=seq;
    s.ended=ended;
    if (ended) {stopListening();releaseMic();phoneDiag('end');}
    setCall({...s});
  }

  function quotaExhausted(s: Session, status: number) {
    stopPlayback();
    stopListening();
    releaseMic();
    s.quotaExhausted=true;
    setPending([]);
    setRetry(undefined);
    setCall({...s});
    setStatus(new HttpError(status,'daily_cap').message);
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

  async function turn(s: Session, utterance: string | null): Promise<TurnOutcome> {
    const lines: Line[]=[];
    const actions: ToolAction[]=[];
    let result: CallFinished | undefined, transfer: Handoff | undefined;
    const add=(line: Line)=>{lines.push(line); if(active.current===s)setPending([...lines]);};
    if (utterance!==null) add({role:'merchant',text:utterance,at:now().toISOString()});
    askedForId.current=false;
    marks.reply=marks.audio=undefined;
    setRetry(undefined);
    setStatus(voiceEnabled.current ? 'Đang xử lý…' : 'AI đang trả lời…');
    const response=await post('/api/ai/calls/turn',{callId:s.id,merchantId:s.merchantId,direction:s.direction,utterance,seq:s.seq,...(s.scenario&&s.direction==='outbound'&&{scenario:s.scenario})}).catch(()=>null);
    if (active.current!==s) return 'lost';
    if (!response) {setPending([]);return await resync(s,utterance) ? 'ok' : 'lost';}
    if (!response.ok) {
      const body=await response.json().catch(()=>({})) as {error?:string};
      if (active.current!==s) return 'lost';
      if (body.error==='daily_cap') {quotaExhausted(s,response.status);return 'lost';}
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
    const audio=voiceEnabled.current && !s.ending ? speech(s) : undefined;
    playback.current=audio;
    const events: [string, Record<string,unknown>][]=[];
    let capped=false;
    await readSse(response,(event,payload)=>{
      if (active.current!==s || capped) return;
      const data=payload as Record<string,unknown>;
      events.push([event,data]);
      if (event==='error' && data.code==='daily_cap') {
        capped=true;
        quotaExhausted(s,429);
        return;
      }
      if (event==='voice' && typeof data.rate==='number') s.rate=data.rate;
      if (event==='say' && typeof data.text==='string') {
        marks.reply??=Date.now();
        const text=data.text, joined=typeof data.line==='string' ? lines.map(line=>line.role).lastIndexOf('agent') : -1;
        const at=joined>=0 ? lines[joined]!.at : now().toISOString(); // a joined line keeps the time its opening was said
        if (joined>=0) lines.splice(joined,1); // the opening and the clip that continues it are one line (heard as two)
        add({role:'agent',text:joined>=0 ? data.line as string : text,at});
        if (ASKS_FOR_ID.test(text)) askedForId.current=true;
        audio?.enqueue(text);
      }
      if (event==='tool' && typeof data.name==='string') {
        actions.push({tool:data.name,input:data.input,result:data.result});
        add({role:'tool',text:toolLine(data.name,!!data.isError,data.result)});
      }
      if (event==='handoff') transfer=data.handoff as Handoff;
      if (event==='enriched') result=data as unknown as CallFinished;
    }).catch(()=>undefined);
    await audio?.drain();
    if (active.current!==s || capped) return 'lost';
    const cut=!!audio && playback.current!==audio; // a barge-in or Ngắt lời stopped the AI's voice during this turn
    diagTurn();
    if (audio && playback.current===audio) stopPlayback();
    const outcome=settle(events);
    setPending([]);
    if (outcome.kind==='busy') {setRetry(utterance);setStatus('Hệ thống bận, bấm Thử lại');return 'busy';}
    if (outcome.kind==='lost') return await resync(s,utterance) ? 'ok' : 'lost';
    if (actions.some(action=>action.tool==='verify_caller')) setVerified(callerVerified(actions));
    if (transfer) setHandoff(transfer);
    setCommitted(current=>[...current,...lines]);
    lastAgent.current=lines.filter(line=>line.role==='agent').at(-1)?.text ?? lastAgent.current;
    // the turn ends the call: talk in the pause before its closing line (a handoff's is held until the end commits) cancelled it, and the
    // merchant's words have no turn left; the closing is still said, mic off, then the call ends
    const goodbye=lines.filter(line=>line.role==='agent').at(-1)?.text;
    if (outcome.ended && cut && goodbye && goodbye!==lastSpoken() && voiceEnabled.current && !s.ending) {
      stopListening();
      const bye: ReturnType<typeof createSpeechQueue>=createSpeechQueue(playing=>{ if (active.current===s && playback.current===bye) setSpeaking(playing); },()=>s.rate);
      playback.current=bye;
      bye.enqueue(goodbye);
      await bye.drain();
      if (active.current!==s) return 'lost';
      if (playback.current===bye) stopPlayback();
    }
    update(s,outcome.seq,outcome.ended);
    if (result) finish(s,result);
    else if (s.ended) await awaitFinished(s);
    else {
      setStatus('Đến lượt merchant');
      if (actions.some(action=>action.tool==='add_to_do_not_call')) void invalidate();
    }
    return 'ok';
  }

  async function run(s: Session, operation: ()=>Promise<TurnOutcome | void>) {
    if (running.current) return;
    running.current=true;
    interruptedTurn.current=false;
    missed.current=false;
    setBusy(true);
    stopPlayback(); // a nudge still playing when the merchant types
    stopListening();
    let outcome: TurnOutcome | void = undefined;
    try {
      try { outcome=await operation(); }
      finally {
        if (active.current===s && s.ending && !s.ended) {
          if (s.seq>0) finish(s,await end(s.id));
          else reset();
        }
      }
    }
    catch (e) {
      if (isGone(e)) gone(s); // /end on an instance that lost the call
      else if (active.current===s && e instanceof HttpError && e.code==='daily_cap') quotaExhausted(s,e.status);
      else if (active.current===s) {
        setPending([]);
        setStatus(e instanceof Error ? e.message : 'Chưa thực hiện được cuộc gọi');
      }
    } finally {
      running.current=false;
      if (mounted.current) setBusy(false);
      if (active.current===s) {
        const ending=s.ending;
        if (ending) {
          s.ending=false;
          setCall({...s});
        }
        if (outcome==='ok' && !ending && !s.ended && !s.quotaExhausted && voiceEnabled.current) {
          const text=queuedUtterance.current;
          queuedUtterance.current=undefined;
          if (text) void say(text);
          else if (missed.current && !capture.current) void nudge(s,SILENCE_RETRIES,true);
          else if (!interruptedTurn.current) void listen(s,SILENCE_RETRIES);
        } else stopListening();
      }
    }
  }

  /** keepMic: start() keeps the mic the call's tap just opened (primeAudio, iOS); an ended call has already released its own. */
  function reset(keepMic = false) {
    active.current=undefined;
    lastAgent.current='';
    askedForId.current=false;
    stopPlayback();
    stopListening();
    if (!keepMic) releaseMic();
    setCall(undefined);setCommitted([]);setPending([]);setFinished(undefined);
    setHandoff(undefined);setRetry(undefined);setVerified(false);setStatus('Sẵn sàng');
  }

  /** salutation: how the profile addresses the merchant ("chị Ba"), for the nudges. */
  /** scenario: the demo situation picked before an outbound call (CALL_SCENARIOS). */
  /** callId: a call the server already opened (the live phone: rung and answered, or dialled from the phone). */
  function start(merchantId: string,direction: Direction,salutation?: string,scenario?: CallScenario,callId?: string) {
    if (running.current || (active.current && !active.current.ended && active.current.seq>0)) return;
    reset(true);
    const s: Session={id:callId??crypto.randomUUID(),merchantId,direction,seq:0,ended:false,salutation,scenario};
    active.current=s;
    setCall({...s});
    return run(s,()=>turn(s,null));
  }

  function say(text: string) {
    const s=active.current;
    if (s && !s.ended && !s.ending && !s.quotaExhausted && s.seq>0 && text.trim()) {
      return run(s,()=>turn(s,text.trim()));
    }
  }

  function tryAgain() {
    const s=active.current;
    if (s && !s.ended && !s.ending && !s.quotaExhausted && retry!==undefined) return run(s,()=>turn(s,retry));
  }

  function stop() {
    const s=active.current;
    if (!s || s.ended || s.ending) return;
    s.ending=true;
    setCall({...s});
    stopPlayback();
    stopListening();
    if (!running.current) return run(s,async()=>undefined);
  }

  return {
    call, start, say, tryAgain, stop, reset: ()=>reset(), voice, changeVoice, bargeIn, changeBargeIn, audioOutput, changeAudioOutput, speaking, listening: !!listening, stopListening, voiceError,
    interrupt: ()=>{ if (active.current) interrupt(active.current); },
    mic: ()=>{ if (active.current && !running.current && retry===undefined) void listen(active.current,voiceFlag('nudge') ? SILENCE_RETRIES : 0); }, // nudge: a silent press starts the nudges, never ends the call at once
    lines:[...committed,...pending],
    status: call?.ending ? 'Đang kết thúc…' : listening || (speaking ? 'AI đang nói…' : status),
    busy, verified, handoff, finished, retry,
  };
}
