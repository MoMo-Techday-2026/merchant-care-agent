import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronDown, Maximize2, PhoneCall as PhoneIcon, X } from 'lucide-react';
import { useMerchant } from '../services/api';
import { useSharedCall } from '../services/callContext';
import { sttSupported } from '../services/voice';
import { noShout } from '../lib/format';
import PhoneCall, { type PhoneState } from './PhoneCall';
import { aiCallTab } from '../lib/aiCallTabs';

type Mode = 'prompt' | 'open' | 'min' | 'off';
const mmss = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

/** A call still running while the tester is on another screen: a popup offers the floating phone, which can be hidden (bubble) or closed. */
export default function FloatingCall() {
  const { call, muted, toggleMute } = useSharedCall();
  const { pathname } = useLocation(), [params] = useSearchParams(), navigate = useNavigate();
  const onCallTab = pathname === '/ai-calls' && aiCallTab(params) === 'live'; // the full phone is already on screen there
  const c = call.call, id = c?.id;
  const [mode, setMode] = useState<Mode>('prompt');
  useEffect(() => setMode('prompt'), [id]); // each new call asks again
  const store = noShout(useMerchant(c?.merchantId ?? '').data?.row.storeName ?? '');

  // the call just ended: keep the floating phone a moment on "Cuộc gọi đã kết thúc", then go
  const [gone, setGone] = useState(false);
  useEffect(() => { setGone(false); if (!c?.ended) return; const t = setTimeout(() => setGone(true), 4000); return () => clearTimeout(t); }, [c?.ended, id]);

  const started = useRef<number>();
  const [sec, setSec] = useState(0);
  const connected = !!c && !c.ended && (!!c.seq || call.speaking || call.lines.length > 0);
  useEffect(() => {
    if (!connected) { if (!c) started.current = undefined; return; }
    started.current ??= Date.now();
    const i = setInterval(() => setSec(Math.floor((Date.now() - started.current!) / 1000)), 500);
    return () => clearInterval(i);
  }, [connected, c]);

  // drag by the header; position = offset from the bottom-right corner
  const [pos, setPos] = useState({ right: 24, bottom: 24 });
  const drag = useRef<{ x: number; y: number; right: number; bottom: number } | null>(null);
  const down = (e: ReactPointerEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, ...pos };
  };
  const move = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current; if (!d) return;
    setPos({ right: Math.max(8, Math.min(window.innerWidth - 120, d.right - (e.clientX - d.x))), bottom: Math.max(8, Math.min(window.innerHeight - 60, d.bottom - (e.clientY - d.y))) });
  };
  const up = () => { drag.current = null; };

  if (!c || onCallTab || gone || mode === 'off') return null;
  if (c.ended && mode !== 'open') return null; // ended while only the popup or bubble showed: nothing left to open
  const inProgress = !!c.seq && !c.ended;
  const phone: PhoneState = c.ended ? 'ended' : connected ? 'active' : 'connecting';
  const openTab = () => navigate('/ai-calls?tab=live');
  const style = { right: pos.right, bottom: pos.bottom };

  if (mode === 'prompt') return <div className="float-prompt" role="dialog" aria-label="Cuộc gọi đang diễn ra" style={style}>
    <span className="float-prompt-icon"><PhoneIcon size={18}/></span>
    <div className="float-prompt-text"><strong>Cuộc gọi đang diễn ra</strong><small>{store || 'Merchant'} · {connected ? mmss(sec) : 'đang kết nối…'}</small></div>
    <button type="button" className="btn btn-primary btn-sm" onClick={() => setMode('open')}>Mở điện thoại</button>
    <button type="button" className="float-icon" aria-label="Ẩn" title="Ẩn" onClick={() => setMode('min')}><ChevronDown size={16}/></button>
    <button type="button" className="float-icon" aria-label="Tắt" title="Tắt" onClick={() => setMode('off')}><X size={16}/></button>
  </div>;

  if (mode === 'min') return <button type="button" className="float-bubble" style={style} onClick={() => setMode('open')} aria-label={`Mở điện thoại · cuộc gọi với ${store}`}>
    <span className={`float-bubble-dot ${call.speaking ? 'speaking' : ''}`}/><PhoneIcon size={16}/>{connected ? mmss(sec) : '…'}
  </button>;

  return <section className="float-phone" style={style} aria-label="Điện thoại đang gọi">
    <header className="float-phone-head" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      <span className="ellipsis"><span className="live-dot" aria-hidden="true"/>{store || 'Cuộc gọi'}</span>
      <span className="inline">
        <button type="button" className="float-icon" aria-label="Mở trang cuộc gọi" title="Mở trang cuộc gọi" onClick={openTab}><Maximize2 size={14}/></button>
        <button type="button" className="float-icon" aria-label="Ẩn" title="Ẩn" onClick={() => setMode('min')}><ChevronDown size={16}/></button>
        <button type="button" className="float-icon" aria-label="Tắt" title="Tắt (cuộc gọi vẫn tiếp tục)" onClick={() => setMode('off')}><X size={16}/></button>
      </span>
    </header>
    <div className="float-phone-body">
      <PhoneCall state={phone} status={call.status} speaking={call.speaking} canStart={false} onAnswer={() => undefined}
        onEnd={() => { if (!c.ending) void call.stop(); }} speaker muted={muted} onMute={inProgress && sttSupported() ? toggleMute : undefined}/>
    </div>
  </section>;
}
