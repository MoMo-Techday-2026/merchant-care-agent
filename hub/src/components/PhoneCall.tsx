import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import VoiceOrb from './VoiceOrb';
import { Grid3x3, MessageCircle, Mic, MicOff, MoreHorizontal, Phone, Video, Voicemail, Volume2 } from 'lucide-react';

/** Who the merchant sees calling: MoMo's care line, whichever side dialled. */
export const CALLER = { name: 'Chăm sóc chủ quán MoMo', number: '1900 5454 41' };

export type PhoneState = 'idle' | 'ringing' | 'dialing' | 'connecting' | 'active' | 'ended';

const mmss = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

/** Seconds since the call went active; frozen when it ends, back to 0 on the next call. */
function useTimer(state: PhoneState) {
  const [sec, setSec] = useState(0), start = useRef<number | null>(null);
  useEffect(() => {
    if (state === 'active') {
      start.current ??= Date.now();
      const i = setInterval(() => setSec(Math.floor((Date.now() - start.current!) / 1000)), 500);
      return () => clearInterval(i);
    }
    if (state !== 'ended') { start.current = null; setSec(0); }
  }, [state]);
  return sec;
}

/** Status-bar clock like the phone's own (HH:mm, Vietnam time). */
function useClock() {
  const fmt = () => new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
  const [t, setT] = useState(fmt);
  useEffect(() => { const i = setInterval(() => setT(fmt()), 15_000); return () => clearInterval(i); }, []);
  return t;
}

/** iOS "trượt để trả lời": drag the knob to the end (or press it / Enter) to answer. */
function SlideToAnswer({ onAnswer, disabled }: { onAnswer: () => void; disabled?: boolean }) {
  const track = useRef<HTMLDivElement>(null), [x, setX] = useState(0), drag = useRef<{ from: number; max: number } | null>(null), moved = useRef(false);
  const down = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (disabled || !track.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { from: e.clientX - x, max: track.current.clientWidth - e.currentTarget.offsetWidth - 8 };
    moved.current = false;
  };
  const move = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (!drag.current) return;
    const nx = Math.max(0, Math.min(drag.current.max, e.clientX - drag.current.from));
    if (nx > 4) moved.current = true;
    setX(nx);
  };
  const up = () => {
    if (!drag.current) return;
    const done = x >= drag.current.max * 0.85;
    drag.current = null;
    setX(0);
    if (done) onAnswer();
  };
  return <div ref={track} className={`iphone-slider ${x ? 'dragging' : ''}`}>
    <button type="button" className="iphone-slider-knob" style={{ transform: `translateX(${x}px)` }} disabled={disabled} aria-label="Trượt để trả lời"
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { drag.current = null; setX(0); }}
      onClick={() => { if (!moved.current) onAnswer(); moved.current = false; }}><Phone size={24} fill="currentColor"/></button>
    <span className="iphone-slider-text" style={{ opacity: Math.max(0, 1 - x / 120) }}>trượt để trả lời</span>
  </div>;
}

function Key({ icon: Icon, label, onClick, active, disabled, tone }: { icon: typeof Phone; label: string; onClick?: () => void; active?: boolean; disabled?: boolean; tone?: 'end' | 'answer' }) {
  return <div className="iphone-key">
    <button type="button" className={`${active ? 'on' : ''} ${tone ?? ''}`} aria-label={label} aria-pressed={tone ? undefined : !!active} disabled={disabled || !onClick} onClick={onClick}>
      <Icon size={tone ? 30 : 26} fill={tone ? 'currentColor' : 'none'}/></button>
    <span>{label}</span>
  </div>;
}

/** An iPhone showing MoMo's care line calling (or being called), driven by the call in ConversationPanel. Buttons without a matching action in the browser call stay greyed. */
export default function PhoneCall({ state, status, onAnswer, onEnd, canStart, speaker, onSpeaker, muted, onMute, speaking }: {
  state: PhoneState; status?: string; onAnswer: () => void; onEnd: () => void; canStart: boolean;
  speaker?: boolean; onSpeaker?: () => void; muted: boolean; onMute?: () => void; speaking?: boolean;
}) {
  const sec = useTimer(state), clock = useClock();
  const top = state === 'active' ? mmss(sec) : state === 'ringing' ? 'Cuộc gọi đến…' : state === 'dialing' ? 'Sẵn sàng gọi' : state === 'connecting' ? 'đang gọi…'
    : state === 'ended' ? `Cuộc gọi kết thúc · ${mmss(sec)}` : 'Chọn merchant để bắt đầu';
  const inCall = state === 'active' || state === 'connecting';
  return <div className="iphone" aria-label={`Màn hình điện thoại merchant: ${CALLER.name}, ${top}`}>
    <div className="iphone-screen">
      <div className="iphone-status"><span>{clock}</span><span className="iphone-island" aria-hidden="true">{inCall && <i/>}</span>
        <span className="iphone-icons" aria-hidden="true"><b className="sig"><i/><i/><i/><i/></b><b className="bat"/></span></div>
      <div className="iphone-caller">
        <small className={state === 'ended' ? 'ended' : ''}>{top}</small>
        <h2>{CALLER.name}</h2>
        <p>{CALLER.number}</p>
        {state === 'active' && status && <span className={`iphone-live ${speaking ? 'speaking' : ''}`}>{speaking ? <span className="eq" aria-hidden="true"><i/><i/><i/><i/></span> : <span className="live-dot" aria-hidden="true"/>}{status}</span>}
      </div>
      {state === 'active' && <VoiceOrb speaking={!!speaking}/>}
      <div className="iphone-bottom">
        {state === 'ringing' || state === 'idle' ? <>
          <div className="iphone-pair"><div className="iphone-mini"><span><MessageCircle size={18}/></span>Tin nhắn</div><div className="iphone-mini"><span><Voicemail size={18}/></span>Thư thoại</div></div>
          <SlideToAnswer onAnswer={onAnswer} disabled={!canStart}/>
        </> : state === 'dialing' ? <div className="iphone-grid single">
          <Key icon={Phone} label="Gọi" tone="answer" onClick={canStart ? onAnswer : undefined}/>
        </div> : state === 'ended' ? <p className="iphone-ended">Cuộc gọi đã kết thúc</p> : <div className="iphone-grid">
          <Key icon={Volume2} label="Loa ngoài" active={speaker} onClick={onSpeaker}/>
          <Key icon={Video} label="FaceTime"/>
          <Key icon={muted ? MicOff : Mic} label={muted ? 'Bật tiếng' : 'Tắt tiếng'} active={muted} onClick={onMute}/>
          <Key icon={MoreHorizontal} label="Thêm"/>
          <Key icon={Phone} label="Kết thúc" tone="end" onClick={onEnd}/>
          <Key icon={Grid3x3} label="Bàn phím"/>
        </div>}
      </div>
      <span className="iphone-home" aria-hidden="true"/>
    </div>
  </div>;
}
