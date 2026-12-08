import { useEffect, useRef, useState } from 'react';
import { BellRing, Lock, Phone as PhoneIcon } from 'lucide-react';
import type { PhoneState as Polled } from '@mca/shared';
import { LIVE_DEMO_ID } from '../lib/livePhone';
import PhoneCall, { CALLER, type PhoneState } from '../components/PhoneCall';
import { useCall } from '../services/call';
import { get, HttpError, send, setPhone } from '../services/http';
import { muteMic, primeAudio, primedContext } from '../services/voice';

/** /phone: anh Tân's own phone, held by the judges. Only a phone screen, full-bleed: passcode, home with MoMo's notices, incoming call, call, home again.
 * No access code here: the 6-digit passcode (MERCHANT_VIEW_CODE, checked on the server) gives a session token; a newer unlock elsewhere locks this one. */
const SESSION = 'mca.phone.session', SEEN = 'mca.phone.seen', SALUTATION = 'anh Tân';
const store = { get: (k: string) => { try { return localStorage.getItem(k) ?? ''; } catch { return ''; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private window */ } },
  drop: (k: string) => { try { localStorage.removeItem(k); } catch { /* private window */ } } };

export default function Phone() {
  const [session, setSession] = useState(() => { const s = store.get(SESSION); setPhone({ session: s || undefined }); return s; });
  const [note, setNote] = useState<string>();
  useEffect(() => { document.title = 'MoMo'; }, []);
  useWakeLock();
  const lock = (why?: string) => { store.drop(SESSION); setPhone({ session: undefined, call: undefined }); setSession(''); setNote(why); };
  const unlock = (token: string) => { store.set(SESSION, token); setPhone({ session: token }); setSession(token); setNote(undefined); };
  return <main className="phone-page">{session ? <Unlocked key={session} onLock={lock}/> : <Passcode note={note} onUnlock={unlock}/>}</main>;
}

/** The screen stays on while the page is open (the call must not sleep); re-asked when the page comes back. */
function useWakeLock() {
  useEffect(() => {
    let lock: { release: () => Promise<void> } | undefined;
    const ask = () => { if (document.visibilityState === 'visible') void (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request('screen').then(l => { lock = l; }, () => {}); };
    ask();
    document.addEventListener('visibilitychange', ask);
    return () => { document.removeEventListener('visibilitychange', ask); void lock?.release().catch(() => {}); };
  }, []);
}

const KEYS: [string, string][] = [['1', ''], ['2', 'ABC'], ['3', 'DEF'], ['4', 'GHI'], ['5', 'JKL'], ['6', 'MNO'], ['7', 'PQRS'], ['8', 'TUV'], ['9', 'WXYZ']];
const minutesLeft = (until: string) => Math.max(1, Math.ceil((Date.parse(until) - Date.now()) / 60_000));

/** iPhone passcode screen. Six digits are sent once; a wrong code shakes the dots, the server counts the tries per IP and locks after 5. */
function Passcode({ note, onUnlock }: { note?: string; onUnlock: (token: string) => void }) {
  const [digits, setDigits] = useState(''), [shake, setShake] = useState(false), [message, setMessage] = useState(note ?? ''), [busy, setBusy] = useState(false);
  async function check(code: string) {
    setBusy(true);
    try {
      const r = await fetch('/api/v1/phone/unlock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ passcode: code }) });
      const b = await r.json().catch(() => ({})) as { token?: string; error?: string; until?: string };
      if (r.ok && b.token) return onUnlock(b.token);
      setMessage(b.error === 'phone_locked_out' && b.until ? `iPhone không khả dụng, thử lại sau ${minutesLeft(b.until)} phút` : b.error === 'phone_passcode' ? 'Sai mật mã' : 'Chưa mở khóa được');
    } catch { setMessage('Không có kết nối mạng'); }
    setShake(true);
    setTimeout(() => { setShake(false); setDigits(''); setBusy(false); }, 450);
  }
  function press(d: string) {
    primeAudio({ mic: false }); // a tap: unlock sound for the ring tone later (iOS)
    if (busy || digits.length >= 6) return;
    const next = digits + d;
    setDigits(next);
    if (next.length === 6) void check(next);
  }
  return <div className="iphone phone-full">
    <div className="iphone-screen passcode">
      <StatusBar/>
      <div className="passcode-head"><Lock size={20}/><h1>Nhập mật mã</h1>
        <div className={`passcode-dots ${shake ? 'shake' : ''}`} aria-label={`Đã nhập ${digits.length} trên 6 số`}>{Array.from({ length: 6 }, (_, i) => <i key={i} className={i < digits.length ? 'on' : ''}/>)}</div>
        <p role="alert" className="passcode-note">{message}</p></div>
      <div className="passcode-pad">
        {KEYS.map(([d, l]) => <button key={d} type="button" onClick={() => press(d)} aria-label={d}><b>{d}</b><small>{l}</small></button>)}
        <span/><button type="button" onClick={() => press('0')} aria-label="0"><b>0</b></button>
        <button type="button" className="passcode-text" onClick={() => setDigits(digits.slice(0, -1))} disabled={!digits || busy}>{digits ? 'Xóa' : ''}</button>
      </div>
    </div>
  </div>;
}

function StatusBar() {
  const clock = useNow();
  return <div className="iphone-status"><span>{clock}</span><span/><span className="iphone-icons" aria-hidden="true"><b className="sig"><i/><i/><i/><i/></b><b className="bat">86</b></span></div>;
}
function useNow() {
  const fmt = () => new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
  const [t, setT] = useState(fmt);
  useEffect(() => { const i = setInterval(() => setT(fmt()), 15_000); return () => clearInterval(i); }, []);
  return t;
}

// a marimba-like ringtone phrase (Hz, seconds into the phrase), played twice per ring with a pause, like a phone
const RING_NOTES = [[1319, 0], [988, 0.16], [1319, 0.32], [1661, 0.48], [1319, 0.64], [988, 0.8], [1319, 0.96], [1661, 1.12]] as const;
const RING_EVERY_MS = 2600;
type Nav = Navigator & { vibrate?: (p: number | number[]) => boolean };

/** iPhone has no navigator.vibrate: Safari (iOS 18+) gives a light haptic tick when a switch checkbox is toggled through its label.
 * shortcut: a tick, not a real buzz, and only where Safari allows it without a fresh tap; Android uses navigator.vibrate instead. */
function hapticTick() {
  const label = document.createElement('label'), input = document.createElement('input');
  input.type = 'checkbox'; input.setAttribute('switch', ''); label.style.display = 'none'; label.ariaHidden = 'true';
  label.append(input); document.head.append(label); label.click(); label.remove();
}

/** The ring: a ringtone on the context a tap unlocked (silent until a first tap on this page load, see the sound prompt), plus vibration.
 * The page's audio session is never switched (navigator.audioSession): switching it around the answer tap broke the call's mic and voice
 * on iPhone (preview 08/12), so with the silent switch on the ring stays silent; the runbook says to turn the switch off. */
function useRingTone(on: boolean) {
  useEffect(() => {
    const ctx = primedContext(), nav = navigator as Nav; if (!on || !ctx) return;
    void ctx.resume().catch(() => {}); // iOS suspends a context after the screen locked or another app played
    let stopped = false;
    const ring = () => {
      if (stopped) return;
      const t0 = ctx.currentTime;
      for (const [f, at] of RING_NOTES) {
        const o = ctx.createOscillator(), g = ctx.createGain(), t = t0 + at;
        o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.3, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3); // struck, then decays
        o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 0.32);
      }
      if (nav.vibrate) nav.vibrate([500, 250, 500]);
      else for (const ms of [0, 120, 240, 900, 1020, 1140]) setTimeout(() => { if (!stopped) hapticTick(); }, ms);
    };
    ring();
    const i = setInterval(ring, RING_EVERY_MS);
    return () => { stopped = true; clearInterval(i); nav.vibrate?.(0); };
  }, [on]);
}

type Phase = 'home' | 'ringing' | 'connecting' | 'call' | 'ended';

function Unlocked({ onLock }: { onLock: (why?: string) => void }) {
  const call = useCall(true);
  const [phase, setPhase] = useState<Phase>('home');
  const [ring, setRing] = useState<Polled['ring']>(null);
  const [notices, setNotices] = useState<Polled['notices']>([]);
  const [banner, setBanner] = useState<Polled['notices'][number]>();
  const [muted, setMuted] = useState(false), [speaker, setSpeaker] = useState(true);
  const phaseRef = useRef(phase); phaseRef.current = phase;
  const settling = !!call.call, settlingRef = useRef(settling); settlingRef.current = settling; // the last call is still being closed after a hang-up
  // after a reload the page has had no tap yet, so iOS would ring silently: the first tap anywhere (or the prompt) unlocks the sound
  const [sound, setSound] = useState(() => !!primedContext());
  useRingTone(phase === 'ringing' && sound); // `sound` in the key: a first tap while it already rings starts the tone then, not at the next ring
  useEffect(() => {
    if (sound) return;
    const wake = () => { primeAudio({ mic: false }); setSound(true); };
    for (const e of ['touchend', 'click']) document.addEventListener(e, wake, { once: true });
    return () => { for (const e of ['touchend', 'click']) document.removeEventListener(e, wake); };
  }, [sound]);

  // poll once a second: the ring (several server instances, so it lives in the DB) and MoMo's in-app notices
  useEffect(() => {
    let stop = false, timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const s = await get<Polled>('/api/v1/phone/state');
        if (stop) return;
        setNotices(s.notices);
        const newest = s.notices[0], seen = store.get(SEEN);
        if (seen === '') store.set(SEEN, String(newest?.id ?? 0)); // first open on this device: older notices are history, not a new banner
        else if (newest && newest.id > Number(seen)) {
          store.set(SEEN, String(newest.id));
          setBanner(newest); setTimeout(() => setBanner(b => (b?.id === newest.id ? undefined : b)), 7000);
        }
        setRing(s.ring);
        if (s.ring && phaseRef.current === 'home' && !settlingRef.current) setPhase('ringing'); // a new ring waits until the last call is closed (next poll)
        if (!s.ring && phaseRef.current === 'ringing') setPhase('home'); // stopped ringing: "Không nghe máy" on the server
      } catch (e) {
        if (e instanceof HttpError && e.status === 401) { stop = true; return onLock(e.code === 'phone_replaced' ? 'Đã mở trên thiết bị khác' : undefined); }
      }
      if (!stop) timer = setTimeout(() => void tick(), 1000);
    };
    void tick();
    return () => { stop = true; clearTimeout(timer); };
  }, [onLock]);

  // the AI or the server ended the call: the end screen (a hang-up shows it at once, in onEnd)
  useEffect(() => { if (phase === 'call' && call.call?.ended) setPhase('ended'); }, [phase, call.call?.ended]);
  // the end screen for a moment, then home
  useEffect(() => {
    if (phase !== 'ended') return;
    const t = setTimeout(() => { setMuted(false); setPhase('home'); }, 2500);
    return () => clearTimeout(t);
  }, [phase]);
  // back home, drop the call once its end is settled: after a hang-up the end request (and Cập nhật hồ sơ on the server) finishes in the
  // background a few seconds later; resetting earlier would cancel that request, so the Hub would never get the call's results
  useEffect(() => {
    if (phase !== 'home' || !call.call || call.call.ending) return;
    call.reset(); setPhone({ call: undefined });
  }, [phase, call.call?.ending, call.call?.ended]); // eslint-disable-line react-hooks/exhaustive-deps

  async function begin(direction: 'outbound' | 'inbound', open: () => Promise<{ callId: string }>) {
    primeAudio(); // in the tap: sound out and the mic in (iOS)
    setPhase('connecting');
    try {
      const { callId } = await open();
      setPhone({ call: callId });
      setPhase('call');
      void call.start(LIVE_DEMO_ID, direction, SALUTATION, undefined, callId);
    } catch { setPhone({ call: undefined }); setPhase('home'); }
  }
  const answer = () => { if (ring) void begin('outbound', () => send<{ callId: string }>('POST', `/api/v1/phone/invites/${encodeURIComponent(ring.callId)}/answer`)); };
  const decline = () => { if (ring) { setPhase('home'); void send('POST', `/api/v1/phone/invites/${encodeURIComponent(ring.callId)}/decline`).catch(() => {}); } };
  const dial = () => { if (phase === 'home' && !settling) void begin('inbound', () => send<{ callId: string }>('POST', '/api/v1/phone/call')); };
  const toggleMute = () => { muteMic(!muted); setMuted(!muted); };
  const toggleSpeaker = () => { call.changeAudioOutput(speaker ? 'headset' : 'speaker'); setSpeaker(!speaker); };

  const talking = call.speaking || call.lines.length > 0;
  const state: PhoneState = phase === 'ringing' ? 'ringing' : phase === 'ended' ? 'ended' : phase === 'connecting' || (phase === 'call' && !talking) ? 'connecting' : phase === 'call' ? 'active' : 'idle';
  const said = [...call.lines].reverse().find(l => l.role === 'agent')?.text ?? '';
  const caption = said.length > 150 ? '…' + said.slice(said.indexOf(' ', said.length - 150) + 1) : said || undefined; // captions: the end of what the AI is saying
  const home = <div className="phone-home">
    <div className="phone-notices">
      {!sound && <button type="button" className="phone-sound"><BellRing size={16}/>Chạm để bật chuông cuộc gọi</button>/* the tap itself unlocks it (document listener above) */}
      {notices.slice(0, 3).map(n => <Notice key={n.id} n={n}/>)}</div>
    <button type="button" className="phone-momo" onClick={dial}>
      <img src="/assets/momo-business.png" alt=""/><span><b>MoMo Business</b><small>Gọi MoMo hỗ trợ</small></span><i><PhoneIcon size={20} fill="currentColor"/></i>
    </button>
  </div>;
  return <PhoneCall className="phone-full" state={state} status={call.speaking ? 'MoMo đang nói' : call.listening ? 'Đang nghe anh' : undefined} speaking={call.speaking}
    canStart={phase === 'ringing'} onAnswer={answer} onDecline={decline} onEnd={() => { if (phase !== 'call') return; setPhase('ended'); void call.stop(); }} /* hang up at once; the call is closed on the server in the background */
    speaker={speaker} onSpeaker={toggleSpeaker} muted={muted} onMute={toggleMute} caption={caption} home={home}
    banner={banner && phase === 'home' ? <div className="phone-banner" role="status" onClick={() => setBanner(undefined)}><Notice n={banner} now/></div> : undefined}/>;
}

function Notice({ n, now }: { n: Polled['notices'][number]; now?: boolean }) {
  const [title, ...rest] = n.text.split(': ');
  const at = now ? 'bây giờ' : new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(n.at));
  const [open, setOpen] = useState(false); // a long incident notice (up to 300 characters): tap to read it whole, like iOS
  return <div className={`phone-notice${open ? ' open' : ''}`} onClick={now ? undefined : () => setOpen(o => !o)}><img src="/assets/momo-business.png" alt=""/><div><span><b>MoMo Business</b><time>{at}</time></span>
    <strong>{rest.length ? title : CALLER.name}</strong><em>{rest.length ? rest.join(': ') : title}</em></div></div>;
}
