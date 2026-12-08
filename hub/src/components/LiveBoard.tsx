import { useEffect, useRef, useState } from 'react';
import { Headphones, PhoneIncoming, PhoneOutgoing, Search, Volume2, VolumeX } from 'lucide-react';
import type { LiveCall } from '@mca/shared';
import { useActiveCalls, useCallView, useMerchant } from '../services/api';
import { HttpError } from '../services/http';
import { boardColumns, createListenPlayer, listenStatus, listenStep, newestFirst, type ListenLine } from '../services/listen';
import { createSpeechQueue } from '../services/voice';
import { duration, fold, noShout, now } from '../lib/format';
import { Badge, Button, Card, EmptyState, Equalizer, ErrorState, Skeleton } from './ui';
import { ActionCards, EnrichCard, PostCall, usePostCall } from './ConversationPanel';
import { Speaker, TranscriptBox } from './Transcript';
import { scriptChip } from '../lib/callActions';

const STATE: Record<LiveCall['state'], string> = { agent: 'AI đang nói', merchant: 'Merchant đang trả lời', processing: 'Đang xử lý' };
const direction = (c: LiveCall) => c.direction === 'inbound' ? 'Gọi đến' : 'Gọi ra';
const COLUMN = { inbound: 'Cuộc gọi đến', outbound: 'Cuộc gọi ra' };
/** Gọi đến = green, arrow in; Gọi ra = blue, arrow out: told apart at a glance. */
const DirIcon = ({ dir, size = 22 }: { dir: LiveCall['direction']; size?: number }) => <span className={`dir-icon ${dir}`} title={COLUMN[dir]} aria-hidden="true">
  {dir === 'inbound' ? <PhoneIncoming size={size} strokeWidth={2.4}/> : <PhoneOutgoing size={size} strokeWidth={2.4}/>}</span>;

/** Calls that just left the list stay one beat so their card can fade out. */
function useLeaving(items: LiveCall[]) {
  const previous = useRef<LiveCall[]>([]);
  const [gone, setGone] = useState<LiveCall[]>([]);
  useEffect(() => {
    const ids = new Set(items.map(c => c.id)), left = previous.current.filter(c => !ids.has(c.id));
    previous.current = items;
    if (!left.length) return;
    setGone(g => [...g, ...left]);
    setTimeout(() => setGone(g => g.filter(c => !left.includes(c))), 350);
  }, [items]);
  return gone;
}

export default function LiveBoard({ onCall }: { onCall: () => void }) {
  const { data, isPending, refetch } = useActiveCalls();
  const [listen, setListen] = useState<LiveCall>();
  const [find, setFind] = useState('');
  const [, tick] = useState(0);
  useEffect(() => { const i = setInterval(() => tick(n => n + 1), 1000); return () => clearInterval(i); }, []);
  const items = data?.items ?? [];
  const gone = useLeaving(items);
  if (isPending) return <Skeleton/>;
  if (!data) return <ErrorState onRetry={() => void refetch()}/>;
  // newest first, like every call list; a finished call fades out in place
  const all = newestFirst([...items.map(call => ({ call, leaving: false })), ...gone.map(call => ({ call, leaving: true }))]);
  const q = fold(find.trim()); // tên quán, mã merchant hoặc lý do gọi
  const cards = q ? all.filter(({ call: c }) => fold(c.storeName).includes(q) || fold(c.merchantId).includes(q) || fold(c.reason ?? '').includes(q)) : all;
  const open = (c: LiveCall, leaving: boolean) => { if (!leaving) setListen(c); };
  return <div className={listen ? 'grid-main' : undefined}><div className="stack">
    <label className="search-box page-search"><Search size={16}/><input type="search" value={find} onChange={e => setFind(e.target.value)}
      placeholder="Tìm cuộc gọi theo tên quán, mã merchant hoặc lý do gọi" aria-label="Tìm cuộc gọi đang diễn ra"/></label>
    {q && !cards.length && all.length ? <Card title="Cuộc gọi đang diễn ra"><div className="card-body"><EmptyState title={`Không có cuộc gọi khớp “${find.trim()}”`} text="Thử tên quán, mã merchant hoặc lý do gọi khác." action={<Button onClick={() => setFind('')}>Xoá tìm kiếm</Button>}/></div></Card> :
    !cards.length ? <Card title="Cuộc gọi đang diễn ra"><div className="card-body"><EmptyState title="Chưa có cuộc gọi nào đang diễn ra" text="Cuộc gọi mới hiện ở đây ngay khi kết nối." action={<Button onClick={onCall}>Gọi trực tiếp</Button>}/></div></Card> :
      <div className="live-columns">{boardColumns(cards).map(col => <Card key={col.direction} className="live-column-card"
        title={<span className="inline"><DirIcon dir={col.direction}/>{COLUMN[col.direction]}</span>}
        action={<Badge key={col.live} tone={col.direction === 'inbound' ? 'green' : 'blue'}><span className="tabular">{col.live}</span></Badge>}>
        <div className="card-body">
          {!col.cards.length ? <p className="muted tiny">Không có cuộc gọi</p> :
          <div className="live-board">{col.cards.map(({ call: c, leaving }) => <article key={c.id} role="button" tabIndex={leaving ? -1 : 0} aria-label={`Lắng nghe cuộc gọi ${noShout(c.storeName)}`}
            className={`live-card${leaving ? ' leaving' : ''}${listen?.id === c.id ? ' selected' : ''}`}
            onClick={() => open(c, leaving)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(c, leaving); } }}>
            <div className="spread"><span className="inline"><DirIcon dir={c.direction} size={17}/><strong>{noShout(c.storeName)}</strong><span className="live-dot" aria-hidden="true"/></span>{c.group && <Badge value={c.group}/>}</div>
            {c.direction === 'outbound' && c.reason && <span className="muted tiny">{c.reason}</span>}
            <div className="spread tiny">
              <span key={c.state} className={`live-state ${c.state}`}>{c.state === 'agent' && <Equalizer/>}{STATE[c.state]}</span>
              <span className="muted tabular">{duration(Math.max(0, (now().getTime() - Date.parse(c.startedAt)) / 1000))} · {c.turns} lượt</span>
            </div>
            <span className={`live-listen ${listen?.id === c.id ? 'on' : ''}`}><Headphones size={15}/>{listen?.id === c.id ? 'Đang nghe' : 'Bấm để nghe'}</span>
          </article>)}</div>}
        </div>
      </Card>)}</div>}
    </div>
    {listen && <ListenPanel key={listen.id} call={listen} onClose={() => setListen(undefined)}/>}
  </div>;
}

/** Listen-in: AI lines are spoken with the call's TTS voice, merchant lines appear as text only. Never opens the microphone. */
function ListenPanel({ call, onClose }: { call: LiveCall; onClose: () => void }) {
  const query = useCallView(call.id, true);
  const salutation = useMerchant(call.merchantId).data?.row.salutation;
  const [shown, setShown] = useState<ListenLine[]>([]);
  const [typing, setTyping] = useState(false), [speaking, setSpeaking] = useState(false), [busy, setBusy] = useState(false), [muted, setMuted] = useState(false);
  const mutedRef = useRef(false), speech = useRef<ReturnType<typeof createSpeechQueue>>(), player = useRef<ReturnType<typeof createListenPlayer>>();
  const seen = useRef(0), joined = useRef(false);
  useEffect(() => {
    const p = createListenPlayer({
      speak: text => { const queue = speech.current ??= createSpeechQueue(setSpeaking); queue.enqueue(text); return queue.drain(); },
      wait: (ms, signal) => new Promise(done => { const t = setTimeout(done, ms); signal.addEventListener('abort', () => { clearTimeout(t); done(); }, { once: true }); }),
      muted: () => mutedRef.current, onLine: line => setShown(lines => [...lines, line]), onTyping: setTyping, onBusy: setBusy,
    });
    player.current = p;
    return () => { p.stop(); speech.current?.cancel(); speech.current = undefined; };
  }, []);
  const c = query.data, transcript = c?.transcript, fresh = query.isFetchedAfterMount;
  // joining shows the call as it is now (no replay); only lines said after that are played, at the call's pace
  useEffect(() => {
    if (!transcript) return;
    const step = listenStep(transcript, seen.current, !joined.current);
    if (step.show) setShown(step.show);
    player.current?.push(step.play);
    seen.current = transcript.length; joined.current ||= fresh;
  }, [transcript, fresh]);
  function toggleMute() {
    const next = !mutedRef.current;
    mutedRef.current = next; setMuted(next);
    if (next) { speech.current?.cancel(); speech.current = undefined; setSpeaking(false); }
  }
  const { text: status, done } = listenStatus({ call: c, notFound: query.error instanceof HttpError && query.error.status === 404, typing, busy, shown: shown.length });
  const post = usePostCall(done ? call.id : undefined, c?.finished); // the post-call pop, once the played-back transcript has caught up
  return <div className="stack listen-panel">
    {post.result && <PostCall key={post.key} result={post.result} storeName={call.storeName} onClose={post.close}/>}
    <Card title={<span className="inline"><Headphones size={18}/>{noShout(call.storeName)}</span>} description={`${direction(call)} · ${call.reason}`}
      action={<div className="inline"><Button small aria-pressed={muted} onClick={toggleMute}>{muted ? <VolumeX size={15}/> : <Volume2 size={15}/>}{muted ? 'Bật tiếng' : 'Tắt tiếng'}</Button>
        <Button small onClick={onClose}>Dừng nghe</Button></div>}>
      <div className="card-body stack">
        <div><Badge tone="purple">Kịch bản · {scriptChip({ group: call.group, reason: call.reason, salutation })}</Badge></div>
        <p role="status" key={status} className="inline muted state-fade">{speaking && <Equalizer/>}{status}</p>
        {done && c?.finished && <EnrichCard result={c.finished}/>}
        {c && <ActionCards actions={c.actions}/>}
        {(shown.length > 0 || typing) && <TranscriptBox live>
          {shown.map((line, i) => <div key={i} className={`context-block bubble-in ${line.role === 'agent' ? 'notice info' : ''}`}><Speaker role={line.role} at={line.at}/><p>{line.text}</p></div>)}
          {typing && <div className="context-block bubble-in"><strong>Merchant</strong><span className="typing" aria-label="Merchant đang trả lời"><i/><i/><i/></span></div>}
        </TranscriptBox>}
      </div>
    </Card>
  </div>;
}
