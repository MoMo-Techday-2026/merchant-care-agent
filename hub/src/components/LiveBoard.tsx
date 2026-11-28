import { useEffect, useRef, useState } from 'react';
import { Headphones, PhoneIncoming, PhoneOutgoing, Volume2, VolumeX } from 'lucide-react';
import type { LiveCall } from '@mca/shared';
import { useActiveCalls, useCallView, useMerchant } from '../services/api';
import { HttpError } from '../services/http';
import { boardColumns, catchUp, createListenPlayer, listenStatus, type ListenLine } from '../services/listen';
import { createSpeechQueue } from '../services/voice';
import { duration, now } from '../lib/format';
import { Badge, Button, Card, EmptyState, Equalizer, ErrorState, Skeleton } from './ui';
import { ActionCards, EnrichCard } from './ConversationPanel';
import { scriptChip } from '../lib/callActions';

const STATE: Record<LiveCall['state'], string> = { agent: 'AI đang nói', merchant: 'Merchant đang trả lời', processing: 'Đang xử lý' };
const direction = (c: LiveCall) => c.direction === 'inbound' ? 'Gọi đến' : 'Gọi ra';
const COLUMN = { inbound: 'Cuộc gọi đến', outbound: 'Cuộc gọi ra' };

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
  const [, tick] = useState(0);
  useEffect(() => { const i = setInterval(() => tick(n => n + 1), 1000); return () => clearInterval(i); }, []);
  const items = data?.items ?? [];
  const gone = useLeaving(items);
  if (isPending) return <Skeleton/>;
  if (!data) return <ErrorState onRetry={() => void refetch()}/>;
  // oldest first: a new call joins at the bottom and a finished one fades in place, so "Lắng nghe" never moves under the cursor
  const cards = [...items.map(call => ({ call, leaving: false })), ...gone.map(call => ({ call, leaving: true }))]
    .sort((a, b) => a.call.startedAt.localeCompare(b.call.startedAt) || a.call.id.localeCompare(b.call.id));
  return <div className={listen ? 'grid-main' : undefined}>
    <Card title="Cuộc gọi đang diễn ra" description="Gọi đến và gọi ra giữa AI và merchant, cập nhật liên tục.">
      <div className="card-body">
        {!cards.length ? <EmptyState title="Chưa có cuộc gọi nào đang diễn ra" text="Cuộc gọi mới hiện ở đây ngay khi kết nối." action={<Button onClick={onCall}>Gọi trực tiếp</Button>}/> :
          <div className="live-columns">{boardColumns(cards).map(col => <section key={col.direction} className="live-column" aria-label={COLUMN[col.direction]}>
            <h4 className="live-column-head"><span className="inline">{col.direction === 'inbound' ? <PhoneIncoming size={16}/> : <PhoneOutgoing size={16}/>}{COLUMN[col.direction]}</span>
              <Badge key={col.live} tone={col.direction === 'inbound' ? 'blue' : 'purple'}><span className="tabular">{col.live}</span></Badge></h4>
            {!col.cards.length ? <p className="muted tiny">Không có cuộc gọi</p> :
            <div className="live-board">{col.cards.map(({ call: c, leaving }) => <article key={c.id} className={`live-card${leaving ? ' leaving' : ''}${listen?.id === c.id ? ' selected' : ''}`}>
              <div className="spread"><span className="inline"><span className="live-dot" aria-hidden="true"/><strong>{c.storeName}</strong></span>{c.group && <Badge value={c.group}/>}</div>
              <div className="inline wrap"><Badge tone={c.direction === 'inbound' ? 'blue' : 'purple'}>{direction(c)}</Badge><span className="muted tiny">{c.reason}</span></div>
              <div className="spread tiny">
                <span key={c.state} className={`live-state ${c.state}`}>{c.state === 'agent' && <Equalizer/>}{STATE[c.state]}</span>
                <span className="muted tabular">{duration(Math.max(0, (now().getTime() - Date.parse(c.startedAt)) / 1000))} · {c.turns} lượt</span>
              </div>
              {c.lastLine && <p key={c.lastLine.text} className="live-last tiny"><strong>{c.lastLine.role === 'agent' ? 'AI' : 'Merchant'}:</strong> {c.lastLine.text}</p>}
              <div><Button small variant={listen?.id === c.id ? 'primary' : 'secondary'} disabled={leaving} onClick={() => setListen(c)}><Headphones size={15}/>Lắng nghe</Button></div>
            </article>)}</div>}
          </section>)}</div>}
      </div>
    </Card>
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
  const seen = useRef(-1), box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const p = createListenPlayer({
      speak: text => { const queue = speech.current ??= createSpeechQueue(setSpeaking); queue.enqueue(text); return queue.drain(); },
      wait: (ms, signal) => new Promise(done => { const t = setTimeout(done, ms); signal.addEventListener('abort', () => { clearTimeout(t); done(); }, { once: true }); }),
      muted: () => mutedRef.current, onLine: line => setShown(lines => [...lines, line]), onTyping: setTyping, onBusy: setBusy,
    });
    player.current = p;
    return () => { p.stop(); speech.current?.cancel(); speech.current = undefined; };
  }, []);
  const c = query.data, transcript = c?.transcript;
  useEffect(() => {
    if (!transcript) return;
    if (seen.current < 0) { seen.current = catchUp(transcript); setShown(transcript.slice(0, seen.current)); }
    if (transcript.length > seen.current) { player.current?.push(transcript.slice(seen.current)); seen.current = transcript.length; }
  }, [transcript]);
  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight, behavior: 'smooth' }); }, [shown.length, typing]);
  function toggleMute() {
    const next = !mutedRef.current;
    mutedRef.current = next; setMuted(next);
    if (next) { speech.current?.cancel(); speech.current = undefined; setSpeaking(false); }
  }
  const { text: status, done } = listenStatus({ call: c, notFound: query.error instanceof HttpError && query.error.status === 404, typing, busy, shown: shown.length });
  return <div className="stack">
    <Card title={<span className="inline"><Headphones size={18}/>{call.storeName}</span>} description={`${direction(call)} · ${call.reason}`}
      action={<div className="inline"><Button small aria-pressed={muted} onClick={toggleMute}>{muted ? <VolumeX size={15}/> : <Volume2 size={15}/>}{muted ? 'Bật tiếng' : 'Tắt tiếng'}</Button>
        <Button small onClick={onClose}>Dừng nghe</Button></div>}>
      <div className="card-body stack">
        <div><Badge tone="purple">Kịch bản · {scriptChip({ group: call.group, reason: call.reason, salutation })}</Badge></div>
        <p role="status" key={status} className="inline muted state-fade">{speaking && <Equalizer/>}{status}</p>
        <div ref={box} className="stack listen-transcript" aria-label="Hội thoại" aria-live="polite">
          {shown.map((line, i) => <div key={i} className={`context-block bubble-in ${line.role === 'agent' ? 'notice info' : ''}`}><strong>{line.role === 'agent' ? 'Cuộc gọi AI' : 'Merchant'}</strong><p>{line.text}</p></div>)}
          {typing && <div className="context-block bubble-in"><strong>Merchant</strong><span className="typing" aria-label="Merchant đang trả lời"><i/><i/><i/></span></div>}
        </div>
      </div>
    </Card>
    {c && <ActionCards actions={c.actions}/>}
    {done && c?.finished && <EnrichCard result={c.finished}/>}
  </div>;
}
