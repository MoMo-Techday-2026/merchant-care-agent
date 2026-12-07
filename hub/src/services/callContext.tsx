import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { CallFinished } from '@mca/shared';
import { useCall } from './call';
import { sttSupported } from './voice';

type SharedCall = {
  call: ReturnType<typeof useCall>;
  muted: boolean;
  /** Tắt tiếng on the phone = stop the mic until pressed again; the call turns it back on by itself when it starts listening again. */
  toggleMute: () => void;
  /** The finished result already shown as the post-call popup (so it is shown once, wherever the tester is). */
  seen: React.MutableRefObject<CallFinished | undefined>;
};
const Ctx = createContext<SharedCall | null>(null);

/** The Gọi trực tiếp call lives above the pages: moving to another screen keeps the call (and the mic) running; the floating phone shows it. */
export function CallProvider({ children }: { children: ReactNode }) {
  const call = useCall(true);
  // Luôn dùng loa ngoài (bỏ chọn Tai nghe): AI chỉ dừng khi nghe rõ người nói, không vì tiếng của chính nó
  useEffect(() => { if (call.audioOutput !== 'speaker') call.changeAudioOutput('speaker'); }, [call.audioOutput]); // eslint-disable-line react-hooks/exhaustive-deps
  const [muted, setMuted] = useState(false);
  useEffect(() => { if (call.listening) setMuted(false); }, [call.listening]);
  const seen = useRef<CallFinished>();
  const inProgress = !!call.call?.seq && !call.call.ended;
  const canReply = inProgress && !call.busy && call.retry === undefined && !call.call?.quotaExhausted;
  const toggleMute = () => {
    if (muted) { setMuted(false); if (canReply && sttSupported()) call.mic(); }
    else { setMuted(true); if (call.listening) call.stopListening(); }
  };
  return <Ctx.Provider value={{ call, muted, toggleMute, seen }}>{children}</Ctx.Provider>;
}

export function useSharedCall() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSharedCall needs <CallProvider>');
  return v;
}
