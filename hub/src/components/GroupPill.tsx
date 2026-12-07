import type { Group } from '@mca/shared';
import { careLabels, groupText } from '../lib/careLabels';

/** Nhãn nhóm gọn cho bảng: chữ cái nhóm, B có độ nghiêng thì thêm "→A" / "→C" nhỏ bên cạnh. Câu đầy đủ ("B nghiêng A · Tự xử lý được nếu được hỗ trợ") nằm trong tooltip. */
export default function GroupPill({ m, detail }: { m: { group: Group; lean?: 'A' | 'C' | null }; detail?: string }) {
  const lean = m.group === 'B' ? m.lean : null, text = `${groupText(m)} · ${careLabels[m.group]}${detail ? ` · ${detail}` : ''}`;
  return <span className={`group-pill g-${m.group}`} title={text} aria-label={text}>{m.group}{lean && <i className="group-lean" aria-hidden>→{lean}</i>}</span>;
}
