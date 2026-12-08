import { useId, useState, type KeyboardEvent } from 'react';
import { Search } from 'lucide-react';
import type { MerchantRow } from '@mca/shared';
import { fold, noShout } from '../lib/format';
import { Button } from './ui';
import GroupPill from './GroupPill';
import { UrgencyPill } from './Urgency';
import { rowUrgency } from '../lib/urgency';

/** Rows matching a free-text query (store name without diacritics, id, or the last digits of the masked phone), planned rows first. */
export function pickerMatches(rows: MerchantRow[], query: string, planned: (row: MerchantRow) => boolean): MerchantRow[] {
  const f = fold(query.trim());
  const hit = (row: MerchantRow) => !f || fold(row.storeName).includes(f) || fold(row.id).includes(f) || row.phoneMasked.endsWith(f);
  return [...rows.filter(planned), ...rows.filter(row => !planned(row))].filter(hit);
}

const MAX_SHOWN = 50;

/** One searchable picker (combobox) instead of a search box plus a separate dropdown. Nothing is picked until the user picks. */
export default function MerchantPicker({ label, rows, value, onPick, disabled, planned, reasonOf }: {
  label: string; rows: MerchantRow[]; value: string; onPick: (id: string) => void; disabled?: boolean;
  planned: (row: MerchantRow) => boolean; reasonOf: (row: MerchantRow) => string;
}) {
  const id = useId();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const picked = rows.find(row => row.id === value);
  const list = pickerMatches(rows, query, planned).slice(0, MAX_SHOWN);
  const choose = (row: MerchantRow) => { onPick(row.id); setQuery(''); setOpen(false); };

  if (picked && !open) return <div className="field"><span>{label}</span>
    <div className="picker-picked inline wrap"><strong>{noShout(picked.storeName)}</strong>
      <span className="muted">{picked.id} · {picked.phoneMasked}</span><UrgencyPill u={rowUrgency(picked)}/><GroupPill m={picked}/>
      <Button small variant="ghost" disabled={disabled} onClick={() => { setOpen(true); setActive(0); }}>Đổi</Button></div></div>;

  function key(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive(i => Math.min(i + 1, list.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(i => Math.max(i - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (open && list[active]) choose(list[active]!); }
    else if (e.key === 'Escape') setOpen(false);
  }

  return <div className="field picker"><span>{label}</span>
    <label className="search-box"><Search size={16}/>
      <input type="search" role="combobox" aria-label={label} aria-expanded={open} aria-controls={id + '-list'} aria-autocomplete="list"
        aria-activedescendant={open && list[active] ? `${id}-o${active}` : undefined}
        value={query} disabled={disabled} placeholder="Tìm theo tên quán, mã hoặc số cuối SĐT"
        onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onKeyDown={key}
        onChange={e => { setQuery(e.target.value); setOpen(true); setActive(0); }}/></label>
    {open && <ul className="picker-list" role="listbox" id={id + '-list'} aria-label={label}>
      {list.length ? list.map((row, i) => <li key={row.id} id={`${id}-o${i}`} role="option" aria-selected={i === active}
        className={'picker-option' + (i === active ? ' active' : '')}
        onMouseDown={e => { e.preventDefault(); choose(row); }} onMouseEnter={() => setActive(i)}>
        <span><strong>{noShout(row.storeName)}</strong> <span className="muted">· {row.id} · {row.phoneMasked}</span></span>
        <span className="inline"><UrgencyPill u={rowUrgency(row)}/><GroupPill m={row}/><span className="muted">{reasonOf(row)}</span></span></li>)
        : <li className="picker-empty muted">{query.trim() ? `Không có merchant khớp “${query.trim()}”` : 'Chưa có merchant'}</li>}
    </ul>}
  </div>;
}
