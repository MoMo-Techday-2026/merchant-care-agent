import { Children, useLayoutEffect, useRef, type ReactNode } from 'react';
import { time } from '../lib/format';
import { ArgusIcon } from './ui';

/** Who said the line and when (Vietnam time, HH:mm:ss). A line without a stored time shows only the speaker. */
export function Speaker({ role, at }: { role: 'agent' | 'merchant'; at?: string }) {
  return <strong>{role==='agent'&&<ArgusIcon size={18}/>}{role==='agent'?'AI Call Center':'Merchant'}{at&&<small className="muted tabular"> · <time dateTime={at}>{time(at)}</time></small>}</strong>;
}

/** One line as a chat bubble: the merchant on the left, AI Call Center on the right (MoMo's side), speaker and time under the bubble. */
export function ChatBubble({ role, at, text }: { role: 'agent' | 'merchant'; at?: string; text: string }) {
  return <div className={`chat-row ${role} bubble-in`}>
    <p className="chat-bubble">{text}</p>
    <small className="chat-meta">{role==='agent'?'AI Call Center':'Merchant'}{at&&<> · <time className="tabular" dateTime={at}>{time(at)}</time></>}</small>
  </div>;
}

/** The whole transcript in one scrolling box, newest line at the top. Pass the lines oldest first, as stored (a typing
 * indicator last): the box only reverses them for display. A finished call opens on its newest line. A live one (`live`) keeps the
 * newest line in view while the reader is within 40px of the top; once they scroll down to older lines, what they are reading stays put.
 * `chat` (khung điện thoại): như ứng dụng nhắn tin, câu cũ ở trên, câu mới nhất ở dưới cùng; mở ra ở câu mới nhất và bám theo câu mới
 * khi người đọc đang ở trong 40px cuối, cuộn lên đọc câu cũ thì đứng yên. */
export function TranscriptBox({ live, chat, children }: { live?: boolean; chat?: boolean; children: ReactNode }) {
  const box=useRef<HTMLDivElement>(null), pinned=useRef(true), height=useRef(0);
  useLayoutEffect(()=>{
    const el=box.current; if (!el) return;
    const grew=el.scrollHeight-height.current; height.current=el.scrollHeight;
    if (chat) { if (pinned.current) el.scrollTop=el.scrollHeight; return; } // new lines land below what they are reading
    if (!live) return;
    if (pinned.current) el.scrollTop=0;
    else if (grew>0) el.scrollTop+=grew; // new lines land above what they are reading
  });
  const items=Children.toArray(children);
  return <div ref={box} tabIndex={0} role={live?'log':'region'} aria-label="Nội dung cuộc gọi" aria-live={live?'polite':undefined}
    className={chat?`chat-log${live?' live':''}`:`stack listen-transcript${live?' live':''}`}
    onScroll={e=>{ const el=e.currentTarget; pinned.current=chat?el.scrollHeight-el.scrollTop-el.clientHeight<40:el.scrollTop<40; }}>{chat?items:items.reverse()}</div>;
}
