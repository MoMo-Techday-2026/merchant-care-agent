import type { Merchant360 } from '@mca/shared';
import { Badge, Card, Reasons } from './ui';
import { careLabels, confidenceText, confidenceTone, groupText, touchChannel } from '../lib/careLabels';
import { label } from '../lib/labels';
import { day, now, plain, shortDate } from '../lib/format';

/** "HH:mm" today, "HH:mm dd/MM" on a later day (an FO deadline is days away). */
const dueText = (d: string) => { const t = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(d)); return shortDate(d) === shortDate(now().toISOString()) ? t : `${t} ${shortDate(d)}`; };

export default function CareSummary({ view }: { view: Merchant360 }) {
  const { row, segment, nextNurtureAt, merchant, decision } = view;
  // model v2 (29/11): confidence = probability of the label; "Nên hỏi thêm" only while it is not Cao
  const p = (g: 'A' | 'B' | 'C') => Math.round(segment.probs[g] * 100);
  return <Card title="Phân nhóm tự xử lý & nhịp chăm sóc"><div className="card-body stack">
    <div className="inline wrap">
      <Badge value={row.group}>{groupText(row)}</Badge><strong>{careLabels[row.group]}</strong>
      <Badge tone={confidenceTone(row.confidence.level)}>{confidenceText(row.confidence)}</Badge><Badge>{label(row.rule)}</Badge>
      {row.needsReview && <Badge tone="orange">Cần duyệt</Badge>}{row.overridden && <Badge tone="purple">Đã ghi đè</Badge>}
    </div>
    <span className="muted">{`Khả năng theo mô hình: A ${p('A')}% · B ${p('B')}% · C ${p('C')}%${row.group === 'B' && row.lean ? ` · ${row.lean === 'A' ? 'gần nhóm A hơn' : 'gần nhóm C hơn'}` : ''}`}</span>
    <Reasons items={segment.reasons}/>
    {segment.askNext.length > 0 && <div className="spread"><span>Nên hỏi thêm</span><span>{segment.askNext.map(a => a.question).join(' · ')}</span></div>}
    {segment.stores.map(s => <div className="spread" key={s.code}><span>{`Cửa hàng ${s.code}`}</span><span className="inline"><Badge value={s.group}>{`Nhóm riêng ${s.group}`}</Badge><small className="muted">{s.why}</small></span></div>)}
    <div className="spread"><span>Thao tác tự xử lý thành công / thất bại</span><strong>{merchant.selfServe.success180} / {merchant.selfServe.fail180}</strong></div>
    <div className="spread"><span>Nhân viên hỗ trợ trực tiếp</span><strong>{merchant.selfServe.foVisits180}</strong></div>
    <div className="spread"><span>Cảm xúc gần đây</span><Badge value={row.sentiment}/></div>
    <div className="spread"><span>Lần chăm sóc kế tiếp</span>{!nextNurtureAt ? <span className="muted">Chưa có lịch</span>
      : Date.parse(nextNurtureAt) <= now().getTime() ? <span className="inline"><Badge tone="orange">Đã đến hạn</Badge><small className="muted">từ {day(nextNurtureAt)}</small></span>
      : <strong>{day(nextNurtureAt)}</strong>}</div>
    <div className="notice"><strong>Kế hoạch tiếp theo</strong><p>{plain(decision.touch?.reason) || (row.openTeams.length ? `Đang chờ ${row.openTeams.map(t => t.team).join(', ')} xử lý · hạn ${dueText(row.openTeams[0]!.dueAt)}` : decision.skipped ? label(decision.skipped) : 'Chưa có kế hoạch')}</p>
      {decision.touch && <Badge>{decision.touch.channel === 'in_app' ? 'Thông báo trong ứng dụng' : touchChannel[decision.touch.channel][0]}</Badge>}
    </div>
  </div></Card>;
}
