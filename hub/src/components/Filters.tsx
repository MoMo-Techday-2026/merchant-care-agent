import { useEffect, useRef, useState } from 'react';
import { addDays, addMonths, format, isSameMonth, startOfMonth, startOfWeek } from 'date-fns';
import { CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';

/** Bộ lọc dùng chung: thay hộp chọn và lịch mặc định của trình duyệt bằng giao diện riêng, cùng một kiểu ở mọi trang. */

/** Đóng khi bấm ra ngoài hoặc nhấn Esc. */
function useDismiss<T extends HTMLElement>(open: boolean, close: () => void) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) close(); };
    // bắt Esc ở pha capture của window và chặn lan tiếp: trong ngăn trượt / hộp thoại, Esc chỉ đóng menu chứ không đóng cả ngăn
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); } };
    document.addEventListener('mousedown', down); window.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('mousedown', down); window.removeEventListener('keydown', key, true); };
  }, [open, close]);
  return ref;
}

/** Ô chọn một giá trị. variant "pill": nhãn mờ + giá trị đậm trong một ô (thanh lọc); "plain": chữ trên dòng (Sắp xếp). */
export function Dropdown({ label, value, options, onChange, variant = 'pill', align = 'left', disabled }: { label: string; value: string; options: [string, string][]; onChange: (v: string) => void; variant?: 'pill' | 'plain' | 'field'; align?: 'left' | 'right'; disabled?: boolean }) {
  const [open, setOpen] = useState(false), [flip, setFlip] = useState(false), ref = useDismiss<HTMLDivElement>(open, () => setOpen(false));
  const current = options.find(o => o[0] === value) ?? options[0];
  const toggle = () => { const r = ref.current?.getBoundingClientRect(); setFlip(!!r && r.left + 260 > window.innerWidth); setOpen(!open); }; // sát mép phải thì mở sang trái
  const cls = variant === 'pill' ? `pill-select ${value ? 'active' : ''}` : variant === 'field' ? `field-select ${open ? 'open' : ''}` : 'sort-select';
  return <div className={`dd ${variant === 'field' ? 'dd-field' : ''}`} ref={ref}>
    <button type="button" className={cls} disabled={disabled} aria-haspopup="listbox" aria-expanded={open} aria-label={`${label}: ${current?.[1] ?? ''}`} onClick={toggle}>
      {variant !== 'field' && <span>{label}</span>}<b>{current?.[1]}</b><ChevronDown size={variant === 'plain' ? 14 : 15} className={open ? 'flip' : ''}/>
    </button>
    {open && <ul className={`dd-menu ${variant === 'field' ? 'full' : flip ? 'right' : align}`} role="listbox" aria-label={label}>{options.map(([v, t]) =>
      <li key={v} role="option" aria-selected={v === value}><button type="button" className={v === value ? 'on' : ''} onClick={() => { onChange(v); setOpen(false); }}>
        <span>{t}</span>{v === value && <Check size={15}/>}</button></li>)}</ul>}
  </div>;
}
export const PillSelect = (p: { label: string; value: string; options: [string, string][]; onChange: (v: string) => void }) => <Dropdown {...p}/>;
/** Ô chọn trong biểu mẫu: rộng bằng ô nhập, cùng menu với bộ lọc (thay <select> mặc định của trình duyệt). */
export const FieldSelect = (p: { label: string; value: string; options: [string, string][]; onChange: (v: string) => void; disabled?: boolean }) => <Dropdown variant="field" {...p}/>;
export const SortSelect = (p: { value: string; options: [string, string][]; onChange: (v: string) => void }) => <Dropdown label="Sắp xếp" variant="plain" align="right" {...p}/>;

const iso = (d: Date) => format(d, 'yyyy-MM-dd');
const parse = (s: string) => { const [y, m, d] = s.split('-').map(Number); return new Date(y!, m! - 1, d!); };
const dmy = (s?: string) => s ? s.split('-').reverse().join('/') : '…';
const WEEKDAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

/** Chọn khoảng ngày: bấm ngày bắt đầu rồi ngày kết thúc trên lịch hai tháng; ngày sau `max` (hôm nay) không chọn được.
 * `quick`: nhãn chọn nhanh ở đầu lịch (vd 7 ngày, 30 ngày); `quickValue` là nhãn đang chọn. `openKey` đổi (khác 0) thì mở lịch. */
export function DateRangeInput({ from, to, max, onChange, quick = [], quickValue, onQuick, openKey = 0 }: { from?: string; to?: string; max: string; onChange: (from: string, to: string) => void; quick?: [string, string][]; quickValue?: string; onQuick?: (key: string) => void; openKey?: number }) {
  const [open, setOpen] = useState(false), [right, setRight] = useState(false), ref = useDismiss<HTMLDivElement>(open, () => setOpen(false));
  const [start, setStart] = useState<string | null>(null), [hover, setHover] = useState<string | null>(null);
  const [month, setMonth] = useState(() => startOfMonth(parse(to ?? max)));
  const show = () => { const r = ref.current?.getBoundingClientRect(); setRight(!!r && r.left + 580 > window.innerWidth); setStart(null); setHover(null); setMonth(startOfMonth(parse(to ?? max))); setOpen(true); };
  useEffect(() => { if (openKey) show(); }, [openKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const quickLabel = quick.find(q => q[0] === quickValue)?.[1];
  const lo = start ? (hover && hover < start ? hover : start) : from, hi = start ? (hover && hover > start ? hover : start) : to;
  function pick(day: string) {
    if (!start) { setStart(day); return; }
    const [a, b] = day < start ? [day, start] : [start, day];
    onChange(a, b); setStart(null); setOpen(false);
  }
  // gọi như hàm, không phải component: khai báo component trong render làm React gắn lại cả lịch mỗi lần rê chuột qua một ngày
  const renderMonth = (m: Date) => {
    const first = startOfWeek(startOfMonth(m), { weekStartsOn: 1 }), days = Array.from({ length: 42 }, (_, i) => addDays(first, i));
    return <div className="cal-month" key={iso(m)}>
      <div className="cal-title">Tháng {format(m, 'M, yyyy')}</div>
      <div className="cal-grid">{WEEKDAYS.map(w => <span key={w} className="cal-wd">{w}</span>)}
        {days.map(d => { const k = iso(d), out = !isSameMonth(d, m), off = k > max;
          const cls = ['cal-day', out && 'out', off && 'off', k === max && 'today', lo && hi && k >= lo && k <= hi && 'in', k === lo && 'start', k === hi && 'end'].filter(Boolean).join(' ');
          return out ? <span key={k} className="cal-day out"/> : <button key={k} type="button" className={cls} disabled={off} onMouseEnter={() => setHover(k)} onClick={() => pick(k)} aria-label={dmy(k)}>{d.getDate()}</button>; })}
      </div>
    </div>;
  };
  return <div className="dd" ref={ref}>
    <button type="button" className={`date-btn ${open ? 'open' : ''}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => open ? setOpen(false) : show()}>
      <CalendarDays size={16}/>{quickLabel && <span className="date-quick">{quickLabel}</span>}<span>{dmy(from)}</span><span className="muted">→</span><span>{dmy(to)}</span>
    </button>
    {open && <div className={`cal-pop ${right ? 'right' : ''}`} role="dialog" aria-label="Chọn khoảng ngày" onMouseLeave={() => setHover(null)}>
      {quick.length > 0 && onQuick && <div className="cal-quick" role="group" aria-label="Chọn nhanh">
        <span className="muted">Chọn nhanh</span>
        {quick.map(([k, t]) => <button key={k} type="button" className={k === quickValue ? 'on' : ''} aria-pressed={k === quickValue} onClick={() => { onQuick(k); setOpen(false); }}>{t}</button>)}
      </div>}
      <div className="cal-body"><div className="cal-nav">
        <button type="button" className="icon-btn" aria-label="Tháng trước" onClick={() => setMonth(addMonths(month, -1))}><ChevronLeft size={18}/></button>
        <button type="button" className="icon-btn" aria-label="Tháng sau" disabled={iso(addMonths(month, 1)) > max} onClick={() => setMonth(addMonths(month, 1))}><ChevronRight size={18}/></button>
      </div>
      <div className="cal-months">{renderMonth(addMonths(month, -1))}{renderMonth(month)}</div></div>
      <div className="cal-foot"><span className="muted">{start ? `Từ ${dmy(start)} · chọn ngày kết thúc` : 'Chọn ngày bắt đầu'}</span>
        <button type="button" className="link" onClick={() => setOpen(false)}>Đóng</button></div>
    </div>}
  </div>;
}
