import type { Merchant360 } from '@mca/shared';
import { Badge, Card, Reasons } from './ui';
import { careLabels } from '../lib/careLabels';
import { label } from '../lib/labels';
import { day, now, pct, plain, shortDate, signed } from '../lib/format';

/** "HH:mm" today, "HH:mm dd/MM" on a later day (an FO deadline is days away). */
const dueText = (d: string) => { const t = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(d)); return shortDate(d) === shortDate(now().toISOString()) ? t : `${t} ${shortDate(d)}`; };

/** Sum of the scoring weights that can hold data (shared/src/abc.ts ABC_MODEL; the age signal is off): coverage shown as a share of it. */
const MAX_COVERAGE = 57;

export default function CareSummary({ view }: { view: Merchant360 }) {
  const { row, segment, nextNurtureAt, merchant, decision } = view;
  // the % confidence is hidden until the team settles its formula (feedback 29/11): it read 92–93% for almost everyone
  return <Card title="Phân nhóm tự xử lý & nhịp chăm sóc"><div className="card-body stack">
    <div className="inline wrap">
      <Badge value={row.group}>{row.band ?? row.group}</Badge><strong>{careLabels[row.group]}</strong>
      {row.provisional && <Badge tone="orange">tạm tính</Badge>}<Badge>{label(row.rule)}</Badge>
      {row.needsReview && <Badge tone="orange">Cần duyệt</Badge>}{row.overridden && <Badge tone="purple">Đã ghi đè</Badge>}
    </div>
    {segment.score !== undefined && segment.coverage !== undefined && <span className="muted">{`Điểm tự xử lý ${signed(segment.score)} (nhóm A từ ${signed(0.8)}, nhóm C từ ${signed(-0.6)} trở xuống) · Độ phủ dữ liệu ${pct(Math.min(100, Math.round(segment.coverage / MAX_COVERAGE * 100)))}`}</span>}
    <Reasons items={segment.reasons}/>
    <div className="spread"><span>Thao tác tự xử lý thành công / thất bại</span><strong>{merchant.selfServe.success180} / {merchant.selfServe.fail180}</strong></div>
    <div className="spread"><span>Nhân viên hỗ trợ trực tiếp</span><strong>{merchant.selfServe.foVisits180}</strong></div>
    <div className="spread"><span>Cảm xúc gần đây</span><Badge value={row.sentiment}/></div>
    <div className="spread"><span>Lần chăm sóc kế tiếp</span>{!nextNurtureAt ? <span className="muted">Chưa có lịch</span>
      : Date.parse(nextNurtureAt) <= now().getTime() ? <span className="inline"><Badge tone="orange">Đã đến hạn</Badge><small className="muted">từ {day(nextNurtureAt)}</small></span>
      : <strong>{day(nextNurtureAt)}</strong>}</div>
    <div className="notice"><strong>Kế hoạch tiếp theo</strong><p>{plain(decision.touch?.reason) || (row.openTeams.length ? `Đang chờ ${row.openTeams.map(t => t.team).join(', ')} xử lý · hạn ${dueText(row.openTeams[0]!.dueAt)}` : decision.skipped ? label(decision.skipped) : 'Chưa có kế hoạch')}</p>
      {decision.touch && <Badge>{decision.touch.channel === 'ai_call' ? 'AI gọi' : 'Thông báo trong ứng dụng'}</Badge>}
    </div>
  </div></Card>;
}
