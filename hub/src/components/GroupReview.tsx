import { useEffect, useState, type ReactNode } from 'react';
import type { Group } from '@mca/shared';
import { markLabel, overrideCareType, useActor, useMerchant } from '../services/api';
import { careLabels, careTypes, confidenceText, groupText } from '../lib/careLabels';
import { noShout, num } from '../lib/format';
import { AUDIT_TIP, KEEP_NOTE, reviewChoice } from '../lib/groupReview';
import { Button, Modal, Skeleton, useAction } from './ui';

/** Duyệt nhóm: AI chưa chắc nhóm A/B/C của merchant → người xem vì sao, chọn nhóm, thấy trước MoMo sẽ chăm sóc thế nào, rồi chốt.
 * Duyệt cả hàng chờ liền một mạch: chốt xong tự sang merchant tiếp theo. Không chọn sẵn nhóm nào: người duyệt tự bấm một nhóm, nên mỗi lần chốt là một nhãn thật cho việc hiệu chỉnh ngưỡng.
 * Đồng ý với AI không cần gõ lý do, không ghim nhóm (nhóm vẫn tự cập nhật theo dữ liệu) và giữ nguyên cách chăm sóc (B nghiêng A vẫn gửi thông báo trước). */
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
  const seg = v?.segment, ai = seg?.group, chosen = pick, choice = reviewChoice(pick, ai), plus = seg?.group === 'B' && seg.lean === 'A', audit = !!v?.row.reviewAudit;
  const next = () => i + 1 < ids.length ? setI(i + 1) : onClose();
  function save() {
    if (!chosen || !v) return;
    const r = reason.trim() || choice.fallbackReason || '';
    if (r.length < 3) { setError('Chọn khác đề xuất của AI thì cần ghi lý do, ít nhất 3 ký tự.'); return; }
    // markLabel inside the action: the Hub polls fast for the background proposal from the moment the decision is stored
    void run(() => overrideCareType(id, chosen, r, by, true).then(x => (markLabel(), x)), `Đã chốt ${careLabels[chosen]} cho ${noShout(v.row.storeName)}`, next, setError);
  }
  return <Modal open onClose={() => { if (!pending) onClose(); }} title={v ? <span className="inline">Duyệt khả năng tự xử lý · {noShout(v.row.storeName)}{audit && <AuditTag/>}</span> : 'Duyệt khả năng tự xử lý'}
    description={ids.length > 1 ? `Merchant ${i + 1}/${ids.length} trong hàng chờ duyệt` : undefined}>
    {!v || !seg ? <Skeleton/> : <div className="stack review-body">
      <div className="review-why">
        <strong>Vì sao cần duyệt</strong>
        {audit ? <p>Merchant này được chọn ngẫu nhiên trong số merchant AI đã đủ chắc ({confidenceText(seg.confidence).toLowerCase()}) để kiểm độ chính xác của nhãn AI. AI xếp <b>{groupText(seg)}</b>.</p>
          : <p>AI chưa chắc khả năng tự xử lý của merchant này ({confidenceText(seg.confidence).toLowerCase()}), nên tạm xếp <b>{groupText(seg)}</b>.</p>}
        {!!seg.reasons.length && <div className="inline wrap">{seg.reasons.slice(0, 4).map(r => <span key={r} className="reason-chip badge">{r}</span>)}</div>}
        {!!seg.askNext.length && <p className="muted">Nên hỏi thêm: {seg.askNext.map(a => a.question).join(' · ')}</p>}
      </div>
      <div className="review-options" role="radiogroup" aria-label="Chọn khả năng tự xử lý">
        {careTypes.map(g => <button key={g} type="button" role="radio" aria-checked={chosen === g} className={`review-option ${chosen === g ? 'on' : ''}`} onClick={() => { setPick(g); setError(''); }}>
          <span className="spread"><strong>{careLabels[g]}</strong>{g === ai && <span className="ai-tag">AI đề xuất{g === 'B' && seg.lean ? ` · nghiêng ${careLabels[seg.lean].toLowerCase()}` : ''}</span>}</span>
          <small>{g === 'B' && plus ? 'Nghiêng về tự làm được: merchant mới đăng ký thì gửi thông báo hướng dẫn trước. Chưa xong thì AI gọi.' : NEXT[g]}</small>
        </button>)}
      </div>
      <label className="field"><span>{choice.noteLabel}</span>
        <textarea rows={2} value={reason} maxLength={300} placeholder={choice.placeholder} onChange={e => { setReason(e.target.value); setError(''); }}/></label>
      {error && <p className="error-text" role="alert">{error}</p>}
      <div className="spread">
        <Button type="button" onClick={next} disabled={pending}>{i + 1 < ids.length ? 'Để sau, sang merchant tiếp' : 'Để sau'}</Button>
        <Button variant="primary" type="button" onClick={save} disabled={pending || !choice.ready}>{choice.button}</Button>
      </div>
      <small className="muted">{KEEP_NOTE}</small>
      <small className="muted">Lựa chọn của bạn được dùng để hiệu chỉnh ngưỡng duyệt khả năng tự xử lý.</small>
    </div>}
  </Modal>;
}

/** Merchant trên ngưỡng được chọn ngẫu nhiên hôm nay (MerchantRow.reviewAudit); câu giải thích là của chủ sản phẩm, giữ nguyên. */
export const AuditTag = ({ compact }: { compact?: boolean }) => <span className={`ai-tag${compact ? ' compact' : ''}`} title={AUDIT_TIP}>Kiểm ngẫu nhiên</span>;

/** Banner đầu danh sách khi lọc "Chờ duyệt nhóm" (trang Merchant và Điều phối chăm sóc dùng chung). `hint`: ngưỡng duyệt hiện tại và đề xuất đang chờ (chỉ vai trò xem được Cấu hình chung). */
export function ReviewBanner({ count, onStart, hint, auditCount = 0 }: { count: number; onStart: () => void; hint?: ReactNode; auditCount?: number }) {
  return <div className="review-banner"><div><strong>{num(count)} merchant chờ duyệt khả năng tự xử lý</strong>
    <p>AI chưa đủ chắc khả năng tự xử lý (Tự làm được, Cần hướng dẫn, Cần làm giúp) của các merchant này (độ tin cậy dưới ngưỡng duyệt), thường vì merchant mới, chưa có dữ liệu. Khả năng tự xử lý quyết định MoMo chăm sóc thế nào, nên cần người chốt.
      {auditCount > 0 && ` Trong đó có ${num(auditCount)} merchant được chọn ngẫu nhiên trên ngưỡng để kiểm độ chính xác của nhãn AI.`}</p>{hint}</div>
    <Button variant="primary" onClick={onStart} disabled={!count}>Bắt đầu duyệt</Button></div>;
}
