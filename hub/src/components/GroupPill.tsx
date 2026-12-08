import type { Group } from '@mca/shared';
import { careLabels, groupText, urgencyColors, urgencyLabels, urgencyTone } from '../lib/careLabels';
import GroupFlow from './GroupFlow';

/** Nhãn nhóm gọn cho bảng: chữ cái nhóm, B có độ nghiêng thì thêm "→A" / "→C" nhỏ bên cạnh. Câu đầy đủ ("B nghiêng A · Cần hướng dẫn") nằm trong tooltip.
 * `urgency` (tab Mức độ urgent): chữ cái A / B / C theo màu mức urgent (A đỏ Khẩn · B cam Hơi khẩn · C xanh biển Bình thường), B nghiêng thì thêm "→A" / "→C".
 * `words` (cột Mức độ tự xử lý ở tab Mức độ urgent): chữ Tự làm được / Cần hướng dẫn / Cần làm giúp thay chữ cái, cùng một màu hồng thương hiệu
 * (không lẫn với màu mức gấp ngay bên cạnh); độ nghiêng của B nằm trong tooltip. */
export default function GroupPill({ m, detail, urgency = false, words = false }: { m: { group: Group; lean?: 'A' | 'C' | null }; detail?: string; urgency?: boolean; words?: boolean }) {
  const lean = m.group === 'B' ? m.lean : null;
  if (urgency) {
    const text = `${groupText(m)} · ${urgencyLabels[m.group]}${lean ? ` (đang nghiêng về ${urgencyLabels[lean].toLowerCase()})` : ''}${detail ? ` · ${detail}` : ''}`;
    return <span className={`group-pill u-${urgencyTone[m.group]}`} title={text} aria-label={text}>{m.group}{lean && <i className="group-lean" aria-hidden>→{lean}</i>}</span>;
  }
  if (words) {
    const text = `${careLabels[m.group]}${lean ? ` · đang nghiêng về ${careLabels[lean].toLowerCase()}` : ''}${detail ? ` · ${detail}` : ''}`;
    return <span className="group-pill" title={text} aria-label={text}>{careLabels[m.group]}</span>;
  }
  const text = `${groupText(m)} · ${careLabels[m.group]}${detail ? ` · ${detail}` : ''}`;
  return <span className={`group-pill g-${m.group}`} title={text} aria-label={text}>{m.group}{lean && <i className="group-lean" aria-hidden>→{lean}</i>}</span>;
}

/** Chú thích nhóm đặt ngay trên bảng: nghĩa của A / B / C và mũi tên "→A / →C" đọc được không cần rê chuột (bàn phím, màn cảm ứng).
 * `boxes` (Dữ liệu merchant): 3 box A, B, C cạnh nhau; ý "→A / →C" nằm trong box B. Có `onPick` thì box là nút lọc theo nhóm (thay cho bộ lọc Nhóm):
 * bấm một box để chỉ xem nhóm đó, bấm lại box đang chọn để xem tất cả. Mặc định là một dòng chú thích (Điều phối chăm sóc). */
export function GroupLegend({ boxes = false, value = '', onPick, urgency = false }: { boxes?: boolean; value?: Group | ''; onPick?: (g: Group | '') => void; urgency?: boolean }) {
  // avatar merchant + dây Liquid glass nối xuống 3 box (GroupFlow). `urgency`: box A Khẩn / B Hơi khẩn / C Bình thường (cùng nhóm A / B / C), màu theo mức gấp
  if (boxes) return <GroupFlow value={value} tints={urgency ? urgencyColors : undefined}><ul className={`group-legend-boxes ${value ? 'has-pick' : ''}`} aria-label={onPick ? (urgency ? 'Lọc theo mức độ' : 'Lọc theo nhóm') : 'Chú thích nhóm'}>
    {(['A', 'B', 'C'] as const).map(g => {
      const on = value === g, look = urgency ? `u-${urgencyTone[g]}` : `g-${g}`, body = urgency ? <>
        <span className={`group-tile ${look}`} aria-hidden>{g}</span>
        <span className="group-box-text"><strong>{urgencyLabels[g]}</strong>
          {g === 'B' && <small>→A / →C: đang nghiêng về A hoặc C</small>}</span>
      </> : <>
        <span className={`group-tile g-${g}`} aria-hidden>{g}</span>
        <span className="group-box-text"><strong>Nhóm {g}</strong><span>{careLabels[g]}</span>
          {g === 'B' && <small>→A / →C: đang nghiêng về A hoặc C</small>}</span>
      </>;
      return <li key={g}>{onPick
        ? <button type="button" className={`group-box ${look} ${on ? 'on' : ''}`} aria-pressed={on} title={on ? (urgency ? 'Bấm lại để xem tất cả mức độ' : 'Bấm lại để xem tất cả nhóm') : urgency ? `Chỉ xem nhóm ${g} (${urgencyLabels[g].toLowerCase()})` : `Chỉ xem nhóm ${g}`} onClick={() => onPick(on ? '' : g)}>{body}</button>
        : <div className={`group-box ${look}`}>{body}</div>}</li>;
    })}
  </ul></GroupFlow>;
  // `urgency` (Điều phối chăm sóc, cột Mức urgent): chú thích A Khẩn / B Hơi khẩn / C Bình thường theo màu mức gấp
  return <p className="group-legend" aria-label={urgency ? 'Chú thích mức urgent' : 'Chú thích nhóm'}>
    <span className="muted">{urgency ? 'Mức urgent:' : 'Nhóm:'}</span>
    {(['A', 'B', 'C'] as const).map(g => <span key={g} className="inline"><span className={`group-pill ${urgency ? `u-${urgencyTone[g]}` : `g-${g}`}`} aria-hidden>{g}</span>{urgency ? urgencyLabels[g] : careLabels[g]}</span>)}
    <span className="muted">· →A / →C: nhóm B đang nghiêng về A hoặc C</span>
  </p>;
}
