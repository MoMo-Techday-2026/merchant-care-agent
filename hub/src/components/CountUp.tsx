import { useEffect, useRef, useState } from 'react';
import { countAt, startFrom } from '../lib/countUp';
import { num } from '../lib/format';

const store = (id: string) => 'mca.seen.' + id;
const read = (id: string) => { try { return sessionStorage.getItem(store(id)); } catch { return null; } };
const save = (id: string, n: number) => { try { sessionStorage.setItem(store(id), String(n)); } catch { /* private mode */ } };

/** A number that, when it goes up (e.g. a new incident), blinks and climbs to the new value over `ms` instead of jumping.
 * The last number shown is kept per `id` for the tab, so coming back to the page after creating an incident still counts up.
 * Render with key={id} so a different filter starts fresh. */
export default function CountUp({ id, value, ms = 10_000 }: { id: string; value: number; ms?: number }) {
  const [shown, setShown] = useState(() => startFrom(read(id), value));
  const current = useRef(shown); current.current = shown;
  useEffect(() => {
    const from = current.current;
    if (value <= from) { setShown(value); save(id, value); return; }
    const start = Date.now();
    const t = setInterval(() => {
      const n = countAt(from, value, Date.now() - start, ms);
      setShown(n); save(id, n);
      if (n >= value) clearInterval(t);
    }, 200);
    return () => clearInterval(t);
  }, [id, value, ms]);
  return <span className={`count-up ${shown < value ? 'counting' : ''}`} aria-live="polite">{num(shown)}</span>;
}
