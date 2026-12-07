import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LogOut, PhoneCall as PhoneCallIcon, PhoneIncoming } from 'lucide-react';
import { useMerchant, useMerchants } from '../services/api';
import { useCall, type Direction } from '../services/call';
import { sttSupported } from '../services/voice';
import { noShout } from '../lib/format';
import { Button, Select } from '../components/ui';
import PhoneCall, { type PhoneState } from '../components/PhoneCall';

/** Merchant view: only the shop owner's phone. Pick which shop you are, then call MoMo's care line or let the AI call you. */
export default function MerchantView() {
  const navigate = useNavigate();
  const merchants = useMerchants().data?.items ?? [];
  const [merchantId, setMerchantId] = useState('');
  const [direction, setDirection] = useState<Direction>();
  const call = useCall(true);
  const m = useMerchant(call.call?.merchantId ?? merchantId).data;
  useEffect(() => { if (!merchantId && merchants.length) setMerchantId(merchants.find(x => !x.flags.includes('DO_NOT_CALL'))?.id ?? merchants[0]!.id); }, [merchants, merchantId]);
  useEffect(() => { if (call.audioOutput !== 'speaker') call.changeAudioOutput('speaker'); }, [call.audioOutput]); // eslint-disable-line react-hooks/exhaustive-deps
  const [muted, setMuted] = useState(false);
  useEffect(() => { if (call.listening) setMuted(false); }, [call.listening]);

  const hasCall = !!call.call?.seq, inProgress = hasCall && !call.call?.ended;
  const canReply = inProgress && !call.busy && call.retry === undefined && !call.call?.quotaExhausted;
  const blocked = !!m?.row.flags.find(f => f === 'DO_NOT_CALL' || f === 'SUSPENDED');
  const connected = inProgress || (!!call.call && !call.call.ended && (call.speaking || call.lines.length > 0));
  const phone: PhoneState = call.call?.ended ? 'ended' : connected ? 'active' : call.busy && call.call ? 'connecting'
    : !m ? 'idle' : direction === 'outbound' ? 'ringing' : direction === 'inbound' ? 'dialing' : 'standby';
  const canStart = !!m && !blocked && !call.busy && call.retry === undefined && !call.call?.quotaExhausted;
  const start = () => { if (canStart && direction && !hasCall) void call.start(merchantId, direction, m!.row.salutation); };
  const toggleMute = () => { if (muted) { setMuted(false); if (canReply && sttSupported()) call.mic(); } else { setMuted(true); if (call.listening) call.stopListening(); } };
  const fresh = () => { call.reset(); setDirection(undefined); };
  const last = [...call.lines].reverse().find(l => l.role === 'agent');
  const idle = !call.call && !direction;

  return <main className="mview">
    <header className="mview-top">
      <span className="mview-brand"><img src="/assets/argus-logo.png" alt=""/>Merchant view</span>
      <Button small onClick={() => { fresh(); navigate('/login'); }}><LogOut size={15}/> Đăng xuất</Button>
    </header>
    <div className="mview-stage">
      <label className="mview-who">Bạn là chủ quán
        <Select value={merchantId} disabled={!idle} aria-label="Chọn cửa hàng của bạn"
          options={merchants.map(r => [r.id, noShout(r.storeName) + ' · ' + r.id] as const)} onChange={e => { fresh(); setMerchantId(e.target.value); }}/></label>
      <PhoneCall state={phone} status={call.status} speaking={call.speaking} canStart={canStart} onAnswer={start}
        onEnd={() => { if (!call.call?.ending) void call.stop(); }} speaker muted={muted} onMute={inProgress && sttSupported() ? toggleMute : undefined}
        lockHint={m ? noShout(m.row.storeName) : 'Đang tải…'}/>
      {phone === 'active' && last && <p className="mview-caption" aria-live="polite">{last.text}</p>}
      {idle && <div className="mview-actions">
        <Button variant="primary" disabled={!canStart} onClick={() => setDirection('outbound')}><PhoneIncoming size={16}/> AI MoMo gọi đến</Button>
        <Button disabled={!canStart} onClick={() => setDirection('inbound')}><PhoneCallIcon size={16}/> Gọi tổng đài MoMo</Button>
      </div>}
      {!idle && !call.call && <Button small variant="ghost" onClick={fresh}>Huỷ</Button>}
      {blocked && <p className="notice warning">Cửa hàng này đang tắt nhận cuộc gọi.</p>}
      {call.voiceError && <p className="error-text" role="alert">{call.voiceError}</p>}
      {call.retry !== undefined && <Button disabled={call.busy} onClick={() => void call.tryAgain()}>Thử lại</Button>}
      {call.call?.ended && <Button onClick={fresh}>Cuộc gọi mới</Button>}
    </div>
  </main>;
}
