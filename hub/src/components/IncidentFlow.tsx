import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { useHandoffs, useMerchants, useSettings } from '../services/api';
import { num } from '../lib/format';
import { TERMS } from '../lib/terms';
import CareMatrixView, { careMatrix, type CareCounts } from './CareMatrix';
import { Button, Modal, Skeleton } from './ui';

/** Gửi kèm khi chuyển từ trang duyệt sang chi tiết sự cố (router state): số trong ma trận trước lúc duyệt và những gì vừa gửi đi. */
export interface IncidentFlowState { before?: CareCounts; notified: number; speaker: number; calls: number }

/** Ma trận Điều phối hiện tại (mọi ngày, như trang Điều phối mặc định), đếm cùng một cách với trang Điều phối. */
export function useCareSteps() {
  const merchants = useMerchants().data?.items, handoffs = useHandoffs().data?.items, settings = useSettings().data;
  return merchants && handoffs ? careMatrix(merchants, handoffs, settings?.rules.inAppFollowupMinutes).steps : undefined;
}

const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
/** Số chạy từ giá trị cũ sang giá trị mới trong ~4 giây (đều tay, không vụt lên ngay) để kịp quan sát ô nào đổi; ô tăng thì nhấp nháy viền đỏ
 * như ô ca sự cố ở trang Điều phối cho tới khi chạy xong. Giảm chuyển động thì hiện thẳng số mới. */
function Tween({ from, to, ms = 4000, delay = 600 }: { from: number; to: number; ms?: number; delay?: number }) {
  const [shown, setShown] = useState(from), [running, setRunning] = useState(false), cur = useRef(from);
  useEffect(() => {
    const start = cur.current;
    if (start === to || reduced()) { cur.current = to; setShown(to); setRunning(false); return; }
    let raf = 0; const t0 = performance.now() + delay; // chờ popup hiện xong rồi mới chạy số
    setRunning(to > start);
    const tick = (t: number) => {
      const p = Math.max(0, Math.min(1, (t - t0) / ms)), n = Math.round(start + (to - start) * p);
      cur.current = n; setShown(n);
      if (p < 1) raf = requestAnimationFrame(tick); else setRunning(false);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to, ms, delay]);
  return <span className={`count-up ${running ? 'counting' : ''}`}>{num(shown)}</span>;
}

/** Duyệt xong một sự cố: popup luồng điều phối chăm sóc, cùng ma trận 4 bước như trang Điều phối. Ô nào đổi vì sự cố vừa duyệt thì số chạy từ số cũ
 * sang số mới và có nhãn +N / −N (merchant bị ảnh hưởng chuyển từ hàng nuôi dưỡng lên hàng ca sự cố). CTA: vào trang Điều phối. */
export default function IncidentFlowModal({ title, affected, flow, onClose }: { title: string; affected: number; flow: IncidentFlowState; onClose: () => void }) {
  const navigate = useNavigate(), loc = useLocation(), steps = useCareSteps();
  // bỏ state của trang chi tiết trước khi đi, để nút Back của trình duyệt không mở lại popup
  const go = () => { navigate(loc.pathname + loc.search, { replace: true, state: null }); navigate('/orchestrator'); };
  const sent = [flow.notified && `gửi thông báo cho ${num(flow.notified)} merchant`, flow.speaker && `${num(flow.speaker)} loa đọc thông báo`, flow.calls && `xếp ${num(flow.calls)} cuộc AI gọi`].filter(Boolean);
  return <Modal open wide onClose={onClose} title="Luồng điều phối chăm sóc"
    description={`Đã duyệt “${title}” · ${num(affected)} merchant bị ảnh hưởng. Ô có nhãn +/− là thay đổi do sự cố này.`}>
    <div className="incident-flow stack">
      {!steps ? <Skeleton/> : <CareMatrixView className="incident-flow-matrix" steps={steps} corner={<img className="care-matrix-logo" src="/assets/argus-logo.png" alt="Argus" width={256} height={256}/>} cell={(s, t) => {
        const after = s.n[t.key], before = flow.before?.[s.key][t.key] ?? after, d = after - before;
        return <div className={`care-matrix-cell ${d ? 'changed' : ''}`} aria-label={`${s.name} · ${t.label}: ${num(after)} merchant${d ? `, ${d > 0 ? 'tăng' : 'giảm'} ${num(Math.abs(d))} do sự cố này` : ''}`}>
          <strong><Tween from={before} to={after}/></strong>
          {d !== 0 && <span className={`flow-delta ${d > 0 ? 'up' : 'down'}`} aria-hidden="true">{d > 0 ? '+' : '−'}{num(Math.abs(d))}</span>}
        </div>; }}/>}
      {sent.length > 0 && <p className="incident-flow-sent">Đã {sent.join(' · ')}.</p>}
    </div>
    <div className="modal-actions">
      <Button onClick={onClose}>Xem chi tiết sự cố</Button>
      <Button variant="primary" onClick={go}>Vào trang {TERMS.orchestrator}<ArrowRight size={16}/></Button>
    </div>
  </Modal>;
}
