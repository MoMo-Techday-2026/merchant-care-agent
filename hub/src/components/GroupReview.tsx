import { useEffect, useState } from 'react';
import type { Group } from '@mca/shared';
import { overrideCareType, useActor, useMerchant } from '../services/api';
import { careLabels, careTypes, confidenceText, groupText } from '../lib/careLabels';
import { noShout, num } from '../lib/format';
import { Button, Modal, Skeleton, useAction } from './ui';

/** Duyệt nhóm: AI chưa chắc nhóm A/B/C của merchant → người xem vì sao, chọn nhóm, thấy trước MoMo sẽ chăm sóc thế nào, rồi chốt.
 * Duyệt cả hàng chờ liền một mạch: chốt xong tự sang merchant tiếp theo. Đồng ý đề xuất của AI không cần gõ lý do và giữ nguyên cách chăm sóc (B nghiêng A vẫn gửi thông báo trước). */
const NEXT: Record<Group, string> = {
  A: 'Gửi thông báo hướng dẫn, merchant tự làm. Chưa xong thì AI gọi nhắc.',
  B: 'AI gọi hướng dẫn từng bước. Chưa xong thì chuyển Sale/FO kèm hồ sơ.',
  C: 'AI gọi hỗ trợ từ xa trước. Chưa xong thì chuyển Sale/FO kèm hồ sơ.',
};

export default function GroupReview({ ids, start = 0, onClose }: { ids: string[]; start?: number; onClose: () => void }) {
  const [i, setI] = useState(start), id = ids[i]!;
  const { data: v } = useMerchant(id);
  const by = useActor(), { run, pending } = useAction();
  const [pick, setPick] = useState<Group | null>(null), [reason, setReason] = useState(''), [error, setError] = useState('');
  useEffect(() => { setPick(null); setReason(''); setError(''); }, [id]);
  const seg = v?.segment, ai = seg?.group, chosen = pick ?? ai ?? null, same = chosen === ai, plus = seg?.group === 'B' && seg.lean === 'A';
  const next = () => i + 1 < ids.length ? setI(i + 1) : onClose();
  function save() {
    if (!chosen || !v) return;
    const r = reason.trim() || (same ? 'Đồng ý nhóm AI đề xuất' : '');
    if (r.length < 3) { setError('Chọn khác đề xuất của AI thì cần ghi lý do, ít nhất 3 ký tự.'); return; }
    void run(() => overrideCareType(id, chosen, r, by), `Đã chốt nhóm ${chosen} cho ${noShout(v.row.storeName)}`, next, setError);
  }
  return <Modal open onClose={() => { if (!pending) onClose(); }} title={v ? `Duyệt nhóm · ${noShout(v.row.storeName)}` : 'Duyệt nhóm'}
    description={ids.length > 1 ? `Merchant ${i + 1}/${ids.length} trong hàng chờ duyệt` : undefined}>
    {!v || !seg ? <Skeleton/> : <div className="stack review-body">
      <div className="review-why">
        <strong>Vì sao cần duyệt</strong>
        <p>AI chưa chắc nhóm của merchant này ({confidenceText(seg.confidence).toLowerCase()}), nên tạm xếp nhóm <b>{groupText(seg)}</b>.</p>
        {!!seg.reasons.length && <div className="inline wrap">{seg.reasons.slice(0, 4).map(r => <span key={r} className="reason-chip badge">{r}</span>)}</div>}
        {!!seg.askNext.length && <p className="muted">Nên hỏi thêm: {seg.askNext.map(a => a.question).join(' · ')}</p>}
      </div>
      <div className="review-options" role="radiogroup" aria-label="Chọn nhóm">
        {careTypes.map(g => <button key={g} type="button" role="radio" aria-checked={chosen === g} className={`review-option ${chosen === g ? 'on' : ''}`} onClick={() => { setPick(g); setError(''); }}>
          <span className="spread"><strong>Nhóm {g} · {careLabels[g]}</strong>{g === ai && <span className="ai-tag">AI đề xuất{g === 'B' && seg.lean ? ` · nghiêng ${seg.lean}` : ''}</span>}</span>
          <small>{g === 'B' && plus ? 'Nghiêng về A: merchant mới đăng ký thì gửi thông báo hướng dẫn trước. Chưa xong thì AI gọi.' : NEXT[g]}</small>
        </button>)}
      </div>
      <label className="field"><span>{same ? 'Ghi chú (không bắt buộc)' : 'Lý do chọn khác AI (bắt buộc)'}</span>
        <textarea rows={2} value={reason} maxLength={300} placeholder={same ? 'Đồng ý nhóm AI đề xuất' : 'Ví dụ: chủ quán đã quen dùng app, tự gắn loa được'} onChange={e => { setReason(e.target.value); setError(''); }}/></label>
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="spread">
        <Button type="button" onClick={next} disabled={pending}>{i + 1 < ids.length ? 'Để sau, sang merchant tiếp' : 'Để sau'}</Button>
        <Button variant="primary" type="button" onClick={save} disabled={pending || !chosen}>{same ? `Đồng ý nhóm ${chosen}` : `Chốt nhóm ${chosen}`}</Button>
      </div>
      <small className="muted">Nhóm đã chốt không tự đổi theo mô hình nữa. Muốn trả lại cho AI tự xếp: "Đổi nhóm" → "Theo luật tự động".</small>
    </div>}
  </Modal>;
}

/** Banner đầu danh sách khi lọc "Chờ duyệt nhóm" (trang Merchant và Điều phối chăm sóc dùng chung). */
export function ReviewBanner({ count, onStart }: { count: number; onStart: () => void }) {
  return <div className="review-banner"><div><strong>{num(count)} merchant chờ duyệt nhóm</strong>
    <p>AI chưa đủ chắc nhóm A/B/C của các merchant này (độ tin cậy thấp), thường vì merchant mới, chưa có dữ liệu. Nhóm quyết định MoMo chăm sóc thế nào, nên cần người chốt.</p></div>
    <Button variant="primary" onClick={onStart} disabled={!count}>Bắt đầu duyệt</Button></div>;
}
