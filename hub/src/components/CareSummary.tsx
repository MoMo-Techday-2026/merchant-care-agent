import type { Merchant360 } from '@mca/shared';
import { Badge, Card, Reasons } from './ui';
import { careLabels } from '../lib/careLabels';
import { label } from '../lib/labels';
import { date, pct, plain } from '../lib/format';

export default function CareSummary({ view }: { view: Merchant360 }) {
  const { row, segment, nextNurtureAt, merchant, decision } = view;
  return <Card title="Phân nhóm tự xử lý & nhịp chăm sóc"><div className="card-body stack">
    <div className="inline wrap">
      <Badge value={row.group}>{row.band ?? row.group}</Badge><strong>{careLabels[row.group]}</strong>
      {row.provisional && <Badge tone="orange">tạm tính</Badge>}<Badge>{label(row.rule)}</Badge><span>{pct(segment.confidence * 100)} tin cậy</span>
      {row.needsReview && <Badge tone="orange">Cần duyệt</Badge>}{row.overridden && <Badge tone="purple">Đã ghi đè</Badge>}
    </div>
    {segment.score !== undefined && segment.coverage !== undefined && <span className="muted">{`Điểm ${segment.score.toFixed(2)} · độ phủ ${segment.coverage}`}</span>}
    <Reasons items={segment.reasons}/>
    <div className="spread"><span>Thao tác tự xử lý thành công / thất bại</span><strong>{merchant.selfServe.success180} / {merchant.selfServe.fail180}</strong></div>
    <div className="spread"><span>Nhân viên hỗ trợ trực tiếp</span><strong>{merchant.selfServe.foVisits180}</strong></div>
    <div className="spread"><span>Cảm xúc gần đây</span><Badge value={row.sentiment}/></div>
    <div className="spread"><span>Đợt nuôi dưỡng kế tiếp</span><strong>{date(nextNurtureAt)}</strong></div>
    <div className="notice"><strong>Kế hoạch tiếp theo</strong><p>{plain(decision.touch?.reason) || (decision.skipped ? label(decision.skipped) : 'Chưa có kế hoạch')}</p>
      {decision.touch && <Badge>{decision.touch.channel === 'ai_call' ? 'AI gọi' : 'Thông báo trong ứng dụng'}</Badge>}
    </div>
  </div></Card>;
}
