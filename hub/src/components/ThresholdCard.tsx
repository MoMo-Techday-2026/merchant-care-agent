import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { LoaderCircle } from 'lucide-react';
import type { ThresholdProposalView, ThresholdView } from '@mca/shared';
import { approveThreshold, rejectThreshold, revertThreshold, thresholdCardMounted, useActor, useThreshold } from '../services/api';
import { useRoleStore } from '../stores';
import { can } from '../lib/permissions';
import { approvedLine, auditLine, bandLabel, costLine, countCell, fmtThreshold, footnote, historyParts, impactLine, keptCell, lowCell, noPendingLine, proposalTitle, queueHint, sameBand, statusLabel, statusTone, when } from '../lib/threshold';
import { Badge, Button, Card, useAction } from './ui';

export const ANCHOR = 'nguong-duyet';
const TITLE = 'Ngưỡng duyệt khả năng tự xử lý';
const SUBTITLE = 'Hệ thống so nhãn AI xếp với nhãn Ops chốt để gợi ý ngưỡng mới; Admin duyệt rồi mới áp dụng.';
let scrolledKey = ''; // scroll to the card once per navigation to #nguong-duyet (the card remounts after every settings change)

/** Cấu hình chung › Khả năng tự xử lý: the review threshold, the Ops decisions behind it, the pending proposal and its history. Sits inside the rules form, so no <form> and only type="button". */
export default function ThresholdCard({ dirty }: { dirty: boolean }) {
  const { data: v, isPending, refetch } = useThreshold();
  const role = useRoleStore(s => s.role), by = useActor(), { run, pending: busy } = useAction(), qc = useQueryClient(), loc = useLocation();
  useEffect(() => thresholdCardMounted(() => void qc.invalidateQueries({ queryKey: ['threshold'] })), [qc]);
  useEffect(() => {
    if (!v || loc.hash !== '#' + ANCHOR || scrolledKey === loc.key) return;
    scrolledKey = loc.key;
    document.getElementById(ANCHOR)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [v, loc.hash, loc.key]);
  if (!v) return <div id={ANCHOR}><Card title={TITLE} description={SUBTITLE}><div className="card-body">
    {isPending ? <p className="muted">Đang tải số liệu duyệt khả năng tự xử lý…</p> : <p className="muted">Chưa tải được số liệu duyệt khả năng tự xử lý. <Button small type="button" onClick={() => void refetch()}>Thử lại</Button></p>}
  </div></Card></div>;
  return <ThresholdPanel v={v} admin={can(role, 'settings', 'edit')} dirty={dirty} busy={busy}
    onApprove={p => void run(() => approveThreshold(p.id, by), `Đã áp dụng ngưỡng ${fmtThreshold(p.to)}`)}
    onReject={(p, note) => run(() => rejectThreshold(p.id, by, note), 'Đã từ chối đề xuất')}
    onRevert={p => void run(() => revertThreshold(p.id, by), `Đã hoàn tác về ngưỡng ${fmtThreshold(p.from)}`)}/>;
}

export function ThresholdPanel({ v, admin, dirty, busy, onApprove, onReject, onRevert }: {
  v: ThresholdView; admin: boolean; dirty: boolean; busy: boolean;
  onApprove: (p: ThresholdProposalView) => void; onReject: (p: ThresholdProposalView, note: string) => Promise<unknown>; onRevert: (p: ThresholdProposalView) => void;
}) {
  const [rejecting, setRejecting] = useState(false), [note, setNote] = useState(''), [error, setError] = useState('');
  const c = v.calibration, p = v.pending, revertable = v.history.find(h => h.id === v.revertableId);
  // the card sits inside the rules form: an unsaved edit would be lost when the decision reloads the settings
  const dirtyHint = (what: string) => admin && dirty ? <small className="warning-text">Lưu cấu hình hoặc bấm Hoàn tác ở thanh lưu bên dưới trước khi {what}.</small> : null;
  function confirmReject() {
    if (!p) return;
    const text = note.trim();
    if (text.length < 3) { setError('Lý do từ chối cần từ 3 đến 300 ký tự.'); return; }
    void onReject(p, text).then(ok => { if (ok !== undefined) { setRejecting(false); setNote(''); } });
  }
  return <div id={ANCHOR}><Card className="nguong-card" description={SUBTITLE}
    title={<span className="inline">{TITLE}{v.illustrative && <Badge tone="gray">minh họa</Badge>}</span>}>
    <div className="card-body stack">
      <p>Ngưỡng hiện tại: <b>{fmtThreshold(v.current)}</b>. Merchant có độ tin cậy dưới ngưỡng này cần Ops duyệt khả năng tự xử lý.</p>
      <p className="muted">{auditLine(v)}</p>

      {p ? <div className="nguong-proposal stack" aria-live="polite">
        <div className="spread"><strong>{proposalTitle(p)}</strong>
          <span className="inline">{p.illustrative && <Badge tone="gray">minh họa</Badge>}<Badge tone={statusTone.pending}>Chờ duyệt</Badge></span></div>
        {p.agentStatus === 'pending'
          ? <p className="muted inline"><LoaderCircle className="spin" size={15}/>AI điều phối đang viết lý do…</p>
          : <p>{p.rationale}{p.rationaleBy === 'agent' && <> <span className="ai-tag">AI điều phối</span></>}</p>}
        {v.impact && <><p><b>{impactLine(v.impact)}</b></p><p className="muted">{costLine(p, v.impact)}</p></>}
        <small className="muted">Tạo lúc {when(p.createdAt)}</small>
        {admin ? <>
          <div className="inline wrap">
            <Button type="button" variant="primary" disabled={dirty || busy} onClick={() => onApprove(p)}>Duyệt</Button>
            {!rejecting && <Button type="button" disabled={busy} onClick={() => { setRejecting(true); setError(''); }}>Từ chối</Button>}
          </div>
          {dirtyHint('duyệt đề xuất')}
          {rejecting && <div className="stack">
            <label className="field"><span>Lý do từ chối</span>
              <textarea rows={2} maxLength={300} value={note} placeholder="Ví dụ: chờ thêm số liệu tuần sau" onChange={e => { setNote(e.target.value); setError(''); }}/></label>
            {error && <p className="error-text" role="alert">{error}</p>}
            <div className="inline">
              <Button type="button" variant="danger" disabled={busy} onClick={confirmReject}>Xác nhận từ chối</Button>
              <Button type="button" variant="ghost" disabled={busy} onClick={() => { setRejecting(false); setNote(''); setError(''); }}>Hủy</Button>
            </div>
          </div>}
        </> : <p className="muted">Chỉ Admin được duyệt đề xuất này.</p>}
      </div> : <p className="muted">{noPendingLine(v)}</p>}

      <h4 className="kv-head">Lượt Ops duyệt khả năng tự xử lý trong 90 ngày</h4>
      <div className="table-container"><div className="table-scroll"><table className="nguong-table">
        <thead><tr><th>Độ tin cậy</th><th>Số lượt duyệt</th><th>Ops giữ nhãn AI</th><th>Cận dưới 95%</th></tr></thead>
        <tbody>{c.bands.map(b => <tr key={b.from} className={sameBand(b, c.deciding) ? 'deciding-row' : undefined}>
          <td>{bandLabel(b)}</td><td>{countCell(b)}</td><td>{keptCell(b)}</td><td>{lowCell(b)}</td>
        </tr>)}</tbody>
      </table></div></div>
      {footnote(v).map(t => <small key={t} className="muted">{t}</small>)}

      <h4 className="kv-head">Lịch sử đề xuất</h4>
      {v.history.length ? <ul className="nguong-history">{v.history.map(h => <li key={h.id} className="spread">
        <span className="stack"><span className="inline wrap"><Badge tone={statusTone[h.status]}>{statusLabel[h.status]}</Badge>{historyParts(h)}</span>
          {h.status === 'rejected' && h.note && <small className="muted">Lý do: {h.note}</small>}
          {h.status === 'reverted' && approvedLine(h) && <small className="muted">{approvedLine(h)}</small>}</span>
        {admin && h.id === v.revertableId && <Button small type="button" disabled={dirty || busy} onClick={() => onRevert(h)}>Hoàn tác về {fmtThreshold(h.from)}</Button>}
      </li>)}</ul> : <p className="muted">Chưa có đề xuất nào được xử lý.</p>}
      {revertable && dirtyHint('hoàn tác ngưỡng')}
    </div>
  </Card></div>;
}

/** Review banner line (Điều phối chăm sóc, Merchant): the current threshold with a link to its numbers, plus the pending proposal's effect on this queue. */
export function ThresholdHint() {
  const role = useRoleStore(s => s.role), show = can(role, 'settings');
  const { data: v } = useThreshold({ enabled: show });
  if (!show || !v) return null;
  const hint = queueHint(v), to = { pathname: '/settings', hash: '#' + ANCHOR };
  return <p className="review-hint"><Link className="link" to={to}>Ngưỡng duyệt hiện tại {fmtThreshold(v.current)} · Xem thống kê</Link>
    {hint && <><br/>{hint} <Link className="link" to={to}>Xem đề xuất</Link></>}</p>;
}
