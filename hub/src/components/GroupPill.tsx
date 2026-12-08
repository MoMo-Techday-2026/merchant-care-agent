import type { Group } from '@mca/shared';
import { CAPABILITY, careLabels, groupText, urgencyColors, urgencyTone } from '../lib/careLabels';
import { URGENCY_GROUP as urgencyLabels } from '../lib/urgency';
import GroupFlow from './GroupFlow';

/** Nhãn khả năng tự xử lý gọn cho bảng: chữ (Tự làm được / Cần hướng dẫn / Cần làm giúp), một màu trung tính, không chữ cái A/B/C (chữ cái chỉ dành cho mức khẩn, UrgencyPill). Độ nghiêng nằm trong tooltip. */
export default function GroupPill({ m, detail }: { m: { group: Group; lean?: 'A' | 'C' | null }; detail?: string }) {
  const text = `${CAPABILITY}: ${groupText(m)}${detail ? ` · ${detail}` : ''}`;
  return <span className="group-pill" title={text} aria-label={text}>{careLabels[m.group]}</span>;
}

/** Chú thích mức khẩn đặt ngay trên bảng: A Khẩn (đỏ) · B Cần theo dõi (cam) · C Ổn định (xanh biển), theo điểm khẩn (UrgencyPill), không theo khả năng tự xử lý.
 * `boxes` (Dữ liệu merchant): 3 box cạnh nhau nối bằng GroupFlow; có `onPick` thì box là nút lọc theo mức khẩn, bấm lại box đang chọn để xem tất cả. Mặc định là một dòng chú thích (Điều phối chăm sóc). */
export function GroupLegend({ boxes = false, value = '', onPick }: { boxes?: boolean; value?: Group | ''; onPick?: (g: Group | '') => void }) {
  if (boxes) return <GroupFlow value={value} tints={urgencyColors}><ul className={`group-legend-boxes ${value ? 'has-pick' : ''}`} aria-label={onPick ? 'Lọc theo mức khẩn' : 'Chú thích mức khẩn'}>
    {(['A', 'B', 'C'] as const).map(g => {
      const on = value === g, look = `u-${urgencyTone[g]}`, body = <>
        <span className={`group-tile ${look}`} aria-hidden>{g}</span>
        <span className="group-box-text"><strong>{urgencyLabels[g]}</strong></span>
      </>;
      return <li key={g}>{onPick
        ? <button type="button" className={`group-box ${look} ${on ? 'on' : ''}`} aria-pressed={on} title={on ? 'Bấm lại để xem tất cả mức khẩn' : `Chỉ xem mức ${g} (${urgencyLabels[g].toLowerCase()})`} onClick={() => onPick(on ? '' : g)}>{body}</button>
        : <div className={`group-box ${look}`}>{body}</div>}</li>;
    })}
  </ul></GroupFlow>;
  return <p className="group-legend" aria-label="Chú thích mức khẩn">
    <span className="muted">Mức khẩn:</span>
    {(['A', 'B', 'C'] as const).map(g => <span key={g} className="inline"><span className={`group-pill u-${urgencyTone[g]}`} aria-hidden>{g}</span>{urgencyLabels[g]}</span>)}
  </p>;
}
