import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { Grid3x3, MessageCircle, Mic, MicOff, MoreHorizontal, Phone, Video, Voicemail, Volume2 } from 'lucide-react';

/** Who the merchant sees calling: MoMo's care line, whichever side dialled. */
export const CALLER = { name: 'Chăm sóc chủ quán MoMo', number: '1900 5454 41' };

/** standby: a merchant is picked but nobody has called yet (the lock screen waits for the call). */
export type PhoneState = 'idle' | 'standby' | 'ringing' | 'dialing' | 'connecting' | 'active' | 'ended';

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
export function useClock() {
  const fmt = () => new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
  const [t, setT] = useState(fmt);
  useEffect(() => { const i = setInterval(() => setT(fmt()), 15_000); return () => clearInterval(i); }, []);
  return t;
}
export const today = () => new Intl.DateTimeFormat('vi-VN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());

/** Keyboard on the answer slider: each separate → / ↑ press moves the knob a quarter and the 4th press answers.
 *  A held key (auto-repeat), Enter and Space do nothing, so no single key press places a call; ← / ↓ go back a step, Esc / Home back to the start. */
export const SLIDE_STEPS = 4;
export function slideKey(step: number, key: string, repeat = false): { step: number; answer: boolean } | undefined {
  if (key === 'ArrowRight' || key === 'ArrowUp') return repeat ? { step, answer: false } : step + 1 >= SLIDE_STEPS ? { step: 0, answer: true } : { step: step + 1, answer: false };
  if (key === 'ArrowLeft' || key === 'ArrowDown') return { step: Math.max(0, step - 1), answer: false };
  if (key === 'Escape' || key === 'Home') return { step: 0, answer: false };
  return undefined; // not ours (Tab, Enter, Space…)
}
/** A pointer drag answers only when let go past 85% of the track. */
export const slideDone = (x: number, max: number) => max > 0 && x >= max * 0.85;

/** iOS "trượt để trả lời": only dragging the knob to the end answers. A tap, a click or Enter does nothing: a stray click must not place a real call.
 *  Keyboard: the knob is a slider (see slideKey). */
function SlideToAnswer({ onAnswer, disabled }: { onAnswer: () => void; disabled?: boolean }) {
  const track = useRef<HTMLDivElement>(null), [x, setX] = useState(0), [step, setStep] = useState(0), drag = useRef<{ from: number; max: number } | null>(null), hint = useId();
  const maxOf = (knob: HTMLElement) => (track.current?.clientWidth ?? 0) - knob.offsetWidth - 8;
  const reset = () => { drag.current = null; setX(0); setStep(0); };
  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || !track.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { from: e.clientX - x, max: maxOf(e.currentTarget) };
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    setX(Math.max(0, Math.min(drag.current.max, e.clientX - drag.current.from)));
  };
  const up = () => {
    if (!drag.current) return;
    const done = slideDone(x, drag.current.max);
    reset();
    if (done) onAnswer();
  };
  const key = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const r = disabled ? undefined : slideKey(step, e.key, e.repeat);
    if (!r) return;
    e.preventDefault();
    setStep(r.step); setX(r.answer ? 0 : maxOf(e.currentTarget) * r.step / SLIDE_STEPS);
    if (r.answer) onAnswer();
  };
  return <div ref={track} className={`iphone-slider ${x && !step ? 'dragging' : ''}`}>
    <div role="slider" tabIndex={disabled ? -1 : 0} aria-disabled={disabled || undefined} className="iphone-slider-knob" style={{ transform: `translateX(${x}px)` }}
      aria-label="Trượt để trả lời" aria-valuemin={0} aria-valuemax={SLIDE_STEPS} aria-valuenow={step} aria-valuetext={`${step}/${SLIDE_STEPS}`} aria-describedby={hint}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={reset} onKeyDown={key} onBlur={() => { if (!drag.current) reset(); }}>
      <Phone size={24} fill="currentColor"/></div>
    <span className="iphone-slider-text" style={{ opacity: Math.max(0, 1 - x / 120) }}>trượt để trả lời</span>
    <span id={hint} hidden>Kéo nút sang phải hết cỡ để trả lời. Bàn phím: bấm phím mũi tên phải {SLIDE_STEPS} lần.</span>
  </div>;
}

function Key({ icon: Icon, label, onClick, active, disabled, tone }: { icon: typeof Phone; label: string; onClick?: () => void; active?: boolean; disabled?: boolean; tone?: 'end' | 'answer' }) {
  return <div className="iphone-key">
    <button type="button" className={`${active ? 'on' : ''} ${tone ?? ''}`} aria-label={label} aria-pressed={tone ? undefined : !!active} disabled={disabled || !onClick} onClick={onClick}>
      <Icon size={tone ? 30 : 26} fill={tone ? 'currentColor' : 'none'}/></button>
    <span>{label}</span>
  </div>;
}

/** The phone's status bar: clock, Dynamic Island (orange dot while on a call), signal and battery. */
function StatusBar({ clock, inCall, battery }: { clock: string; inCall: boolean; battery: number }) {
  return <div className="iphone-status"><span>{clock}</span><span className="iphone-island" aria-hidden="true">{inCall && <i/>}</span>
    <span className="iphone-icons" aria-hidden="true"><b className="sig"><i/><i/><i/><i/></b><b className={`bat ${battery <= 20 ? 'low' : ''}`}>{Math.round(battery)}</b></span></div>;
}

/** An iPhone showing a call as a chat (AI Call Center · Đang diễn ra › nghe một cuộc gọi): title bar, the conversation in bubbles, the call status where the message box would be. */
export function ChatPhone({ title, sub, live, status, speaking, children }: {
  title: string; sub: ReactNode; live: boolean; status: string; speaking?: boolean; children: ReactNode;
}) {
  const clock = useClock();
  return <section className="iphone chat-phone" aria-label={title}>
    <div className="iphone-screen">
      <StatusBar clock={clock} inCall={live} battery={86}/>
      <header className="chat-phone-head"><strong>{title}</strong><small>{live && <span className="live-dot" aria-hidden="true"/>}{sub}</small></header>
      <div className="chat-phone-body">{children}</div>
      <p role="status" key={status} className="chat-phone-foot state-fade">{speaking ? <span className="eq" aria-hidden="true"><i/><i/><i/><i/></span> : live && <span className="live-dot" aria-hidden="true"/>}{status}</p>
      <span className="iphone-home" aria-hidden="true"/>
    </div>
  </section>;
}

/** An iPhone showing MoMo's care line calling (or being called), driven by the call in ConversationPanel. Buttons without a matching action in the browser call stay greyed. */
export default function PhoneCall({ state, status, onAnswer, onEnd, canStart, speaker, onSpeaker, muted, onMute, speaking, battery = 86, lockHint, onDecline, caption, home, banner, className = '' }: {
  state: PhoneState; status?: string; onAnswer: () => void; onEnd: () => void; canStart: boolean;
  speaker?: boolean; onSpeaker?: () => void; muted: boolean; onMute?: () => void; speaking?: boolean;
  /** Phone battery shown inside the status-bar icon. */ battery?: number;
  /** Line under the lock-screen clock (idle / standby). */ lockHint?: string;
  /** The live phone (/phone): decline a ringing call, the AI's line as captions, the home screen under the clock, a notification over the screen. */
  onDecline?: () => void; caption?: string; home?: ReactNode; banner?: ReactNode; className?: string;
}) {
  const sec = useTimer(state), clock = useClock();
  const top = state === 'active' ? mmss(sec) : state === 'ringing' ? 'Cuộc gọi đến…' : state === 'dialing' ? 'Sẵn sàng gọi' : state === 'connecting' ? 'đang gọi…'
    : state === 'ended' ? `Cuộc gọi kết thúc · ${mmss(sec)}` : state === 'standby' ? 'Chờ cuộc gọi' : 'Chọn merchant để bắt đầu';
  const inCall = state === 'active' || state === 'connecting';
  return <div className={`iphone ${className}`} aria-label={`Màn hình điện thoại merchant: ${CALLER.name}, ${top}`}>
    <div className="iphone-screen">
      {banner}
      <StatusBar clock={clock} inCall={inCall} battery={battery}/>
      {state === 'idle' || state === 'standby' ? <div className="iphone-lock">
        <small>{today()}</small>
        <strong>{clock}</strong>
        {home ?? <p>{lockHint ?? top}</p>}
      </div> : <div className={`iphone-caller${state === 'ringing' ? ' ringing' : ''}`}>
        <small className={state === 'ended' ? 'ended' : ''}>{top}</small>
        <h2>{CALLER.name}</h2>
        <p>{CALLER.number}</p>
        {state === 'active' && caption && <p className="iphone-caption" aria-live="polite">{caption}</p>}
        {state === 'active' && status && <span className={`iphone-live ${speaking ? 'speaking' : ''}`}>{speaking ? <span className="eq" aria-hidden="true"><i/><i/><i/><i/></span> : <span className="live-dot" aria-hidden="true"/>}{status}</span>}
      </div>}
      <div className="iphone-bottom">
        {state === 'idle' || state === 'standby' ? <span className="iphone-lock-foot" aria-hidden="true"/> : state === 'ringing' ? <>
          {onDecline ? <div className="iphone-pair"><Key icon={Phone} label="Từ chối" tone="end" onClick={onDecline}/></div>
            : <div className="iphone-pair"><div className="iphone-mini"><span><MessageCircle size={18}/></span>Tin nhắn</div><div className="iphone-mini"><span><Voicemail size={18}/></span>Thư thoại</div></div>}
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
