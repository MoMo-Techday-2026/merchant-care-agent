import { Children, useLayoutEffect, useRef, type ReactNode } from 'react';
import { time } from '../lib/format';
import { ArgusIcon } from './ui';

/** Who said the line and when (Vietnam time, HH:mm:ss). A line without a stored time shows only the speaker. */
export function Speaker({ role, at }: { role: 'agent' | 'merchant'; at?: string }) {
  return <strong>{role==='agent'&&<ArgusIcon size={18}/>}{role==='agent'?'AI Call Center':'Merchant'}{at&&<small className="muted tabular"> · <time dateTime={at}>{time(at)}</time></small>}</strong>;
}

/** The whole transcript in one scrolling box, newest line at the top. Pass the lines oldest first, as stored (a typing
 * indicator last): the box only reverses them for display. A finished call opens on its newest line. A live one (`live`) keeps the
 * newest line in view while the reader is within 40px of the top; once they scroll down to older lines, what they are reading stays put. */
export function TranscriptBox({ live, children }: { live?: boolean; children: ReactNode }) {
  const box=useRef<HTMLDivElement>(null), atTop=useRef(true), height=useRef(0);
  useLayoutEffect(()=>{
    const el=box.current; if (!el) return;
    const grew=el.scrollHeight-height.current; height.current=el.scrollHeight;
    if (!live) return;
    if (atTop.current) el.scrollTop=0;
    else if (grew>0) el.scrollTop+=grew; // new lines land above what they are reading
  });
  return <div ref={box} tabIndex={0} role={live?'log':'region'} aria-label="Nội dung cuộc gọi" aria-live={live?'polite':undefined} className={`stack listen-transcript${live?' live':''}`}
    onScroll={e=>{ atTop.current=e.currentTarget.scrollTop<40; }}>{Children.toArray(children).reverse()}</div>;
}
