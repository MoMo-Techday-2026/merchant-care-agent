import type { Merchant360 } from '@mca/shared';
import { Badge, Card } from './ui';
import { careLabels, confidenceText, confidenceTone, groupText } from '../lib/careLabels';
import { label } from '../lib/labels';
import { day, now, plain, shortDate } from '../lib/format';

/** "HH:mm" today, "HH:mm dd/MM" on a later day (an FO deadline is days away). */
const dueText = (d: string) => { const t = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(d)); return shortDate(d) === shortDate(now().toISOString()) ? t : `${t} ${shortDate(d)}`; };

/** Mô hình v2 (shared/src/abc.ts): xác suất từng nhóm, cộng lại 100%. Thanh xếp C → B → A cho cùng chiều "càng sang phải càng tự xử lý được". */
const ORDER = ['C', 'B', 'A'] as const;

/** Một lý do phân nhóm → câu dễ đọc + nhãn (luật cứng / người chốt) hoặc điểm cộng trừ. */
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
function why(r: string): { text: string; tag?: string; weight?: string } {
  const t = plain(r);
  let m = t.match(/^Luật cứng [A-Z]\d+ · (.*)$/); if (m) return { text: cap(m[1]!), tag: 'Luật cứng' };
  m = t.match(/^Care lead sửa nhóm: (.*)$/); if (m) return { text: cap(m[1]!), tag: 'Người chốt' };
  const s = t.replace(/^[A-Z]\d{1,2}\s+/, ''), w = s.match(/\s*\(([+-]?\d+(?:[.,]\d+)?)\)$/);
  return w ? { text: s.slice(0, w.index), weight: w[1]!.replace('-', '−') } : { text: s };
}

export default function CareSummary({ view }: { view: Merchant360 }) {
  const { row, segment, nextNurtureAt, decision } = view;
  const p = (g: 'A' | 'B' | 'C') => Math.round(segment.probs[g] * 100);
  const plan = plain(decision.touch?.reason) || (row.openTeams.length ? `Đang chờ ${row.openTeams.map(t => t.team).join(', ')} xử lý · hạn ${dueText(row.openTeams[0]!.dueAt)}` : decision.skipped ? label(decision.skipped) : 'Chưa có kế hoạch');
  const due = nextNurtureAt && Date.parse(nextNurtureAt) <= now().getTime();
  // model v2: độ tin cậy = xác suất của nhãn; "Nên hỏi thêm" chỉ hiện khi độ tin cậy chưa Cao
  return <Card title="Phân nhóm & kế hoạch chăm sóc"><div className="card-body stack care-summary">
    <div className="group-head">
      <span className={`group-tile g-${row.group}`}>{row.group}</span>
      <div><strong>{careLabels[row.group]}</strong><small>{row.group === 'B' && row.lean ? `Nghiêng về nhóm ${row.lean} · ` : ''}{label(row.rule)}</small></div>
      <span className="inline wrap"><Badge tone={confidenceTone(row.confidence.level)}>{confidenceText(row.confidence)}</Badge>
        {row.needsReview ? <Badge tone="orange">Chờ duyệt nhóm</Badge> : row.overridden ? <Badge tone="gray">Người đã chốt</Badge> : null}</span>
    </div>
    <div className="score-scale">
      <div className="spread"><span>Khả năng theo mô hình</span>{row.group === 'B' && row.lean && <span className="muted">{row.lean === 'A' ? 'Gần nhóm A hơn' : 'Gần nhóm C hơn'}</span>}</div>
      <div className="scale-bar" role="img" aria-label={`Khả năng: A ${p('A')}%, B ${p('B')}%, C ${p('C')}%`}>
        {ORDER.map(g => <span key={g} className={`g-${g} ${row.group === g ? 'on' : ''}`} style={{ flex: `${Math.max(p(g), 1)} 1 0` }}/>)}{/* flex chia theo tỉ lệ: tối thiểu 1 phần mỗi nhóm mà tổng không tràn khung */}
      </div>
      <div className="prob-legend">{ORDER.map(g => <b key={g} className={`g-${g} ${row.group === g ? 'on' : ''}`}>Nhóm {g} · {p(g)}%</b>)}</div>
    </div>
    {!!segment.reasons.length && <div><h4 className="kv-head">Vì sao nhóm {groupText(row)}</h4>
      <ul className="why-list">{segment.reasons.map((r, i) => { const w = why(r); return <li key={i}><span>{w.text}</span>{w.tag && <small className="why-tag">{w.tag}</small>}{w.weight && <span className={`why-w ${w.weight.startsWith('−') ? 'neg' : 'pos'}`}>{w.weight}</span>}</li>; })}</ul>
    </div>}
    {segment.askNext.length > 0 && <div className="spread"><span>Nên hỏi thêm</span><span>{segment.askNext.map(a => a.question).join(' · ')}</span></div>}
    {segment.stores.map(s => <div className="spread" key={s.code}><span>{`Cửa hàng ${s.code}`}</span><span className="inline"><Badge value={s.group}>{`Nhóm riêng ${groupText(s)}`}</Badge><small className="muted">{s.why}</small></span></div>)}
    <div className="plan-box">
      <div><small>Kế hoạch tiếp theo</small><p>{decision.touch && <strong>{decision.touch.channel === 'ai_call' ? 'AI gọi' : 'Gửi thông báo'} · </strong>}{plan}</p></div>
      <div className="plan-when"><small>Lần chăm sóc kế tiếp</small><p>{view.merchant.openIncident ? <span className="muted">Sau khi sự cố được khắc phục</span> : !nextNurtureAt ? <span className="muted">Chưa có lịch</span> : due ? <><strong className="warning-text">Đã đến hạn</strong> <small className="muted">từ {day(nextNurtureAt)}</small></> : <strong>{day(nextNurtureAt)}</strong>}</p></div>
    </div>
  </div></Card>;
}
