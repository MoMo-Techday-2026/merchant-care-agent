import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { HandoffResult, HandoffRow, HandoffTeam } from '@mca/shared';
import { label } from '../lib/labels';
import { acceptHandoff, completeHandoff, useActor } from '../services/api';
import { date, noShout, plain } from '../lib/format';
import { useRoleStore } from '../stores';
import { can } from '../lib/permissions';
import { Badge, Button, Card, EmptyState, Field, Modal, Select, Sla, useAction } from './ui';
import { OutcomeBadge, SentimentBadge } from './Quality';
import { UrgencyChangeView } from './Urgency';

/** Sale/FO handover: the dossier the Callbot hands over, so the person picking it up does not ask the merchant again. */
function Dossier({ h }: { h: HandoffRow }) {
  const d = h.dossier;
  if (!d) return null;
  return <div className="notice info stack" data-testid="dossier">
    <strong>Hồ sơ từ cuộc gọi AI · {noShout(d.storeName)} · Khả năng tự xử lý {d.label || '—'}{d.contact && ` · ${d.contact}`}</strong>
    <div><small className="muted">Vấn đề</small><p>{plain(d.issue)}</p></div>
    {!!d.tried.length && <div><small className="muted">AI đã thử</small><ul>{d.tried.map((t,i)=><li key={i}>{plain(t)}</li>)}</ul></div>}
    <div><small className="muted">Vì sao chưa xong</small><p>{plain(d.whyFailed)}</p></div>
    <div><small className="muted">Đề xuất bước tiếp</small><p>{plain(d.nextStep)}</p></div>
  </div>;
}

/** What the AI learned on the ticket's call (or the merchant's newest scored call), so Telesale / Sale-FO know the merchant before calling. */
function TicketInsight({ h }: { h: HandoffRow }) {
  const [params, setParams] = useSearchParams();
  const i = h.insight;
  if (!i) return null;
  return <div className="notice stack" data-testid="ticket-insight">
    <strong>{i.own ? 'Insight từ cuộc gọi tạo ca' : 'Insight cuộc gọi AI gần nhất với merchant'} · {date(i.at)}</strong><p>{i.text}</p>
    <span className="inline wrap"><OutcomeBadge outcome={i.outcome}/><SentimentBadge value={i.sentiment}/><small className="muted">Điểm {i.rating}/5</small>
      <Button small variant="ghost" onClick={() => { const next = new URLSearchParams(params); next.set('callId', i.callId); setParams(next); }}>Xem cuộc gọi</Button></span>
  </div>;
}

/** The close results the data-service accepts (HANDOFF_RESULTS); wording in lib/labels. */
const RESULTS: HandoffResult[] = ['fixed_on_site', 'done_for_merchant', 'merchant_guided', 'not_done'];
export const resultLabel = (r: HandoffResult) => r === 'not_done' ? label('ticket_not_done') : label(r);

/** Sale/FO and Telesale tickets: only that team edits (Ops/Admin read only); other tickets follow the AI Call Center right. */
export const canEditHandoff = (role: Parameters<typeof can>[0], h: HandoffRow) => role === 'ADMIN' || can(role, h.to === 'FO' ? 'field' : h.to === 'TELESALE' ? 'telesale' : 'ai-calls', 'edit');

/** bare: chỉ nội dung ca, không khung thẻ và không dòng tiêu đề (dùng trong ngăn chi tiết của trang CS, Sale/FO). */
export default function Handoffs({ items, bare = false }: { items: HandoffRow[]; queue?: HandoffTeam; bare?: boolean }) {
  const role = useRoleStore(s=>s.role);
  const by = useActor();
  const { run, pending } = useAction();
  const [closing, setClosing] = useState<HandoffRow>();
  const [note, setNote] = useState('');
  const [result, setResult] = useState<HandoffResult | ''>('');
  const canEdit = (h: HandoffRow) => canEditHandoff(role, h);
  function submit(e: FormEvent) {
    e.preventDefault();
    if (closing && result) void run(()=>completeHandoff(closing.id,by,note.trim(),result),h=>(h.forwardedToFo==='created'?'Đã đóng ca · Đã chuyển Sale/FO':h.forwardedToFo==='already_open'?'Đã đóng ca · Đã có ca Sale/FO đang xử lý':'Đã đóng ca · đã cập nhật hồ sơ')+(h.urgencyChange?` · Điểm khẩn ${h.urgencyChange.before.display} → ${h.urgencyChange.after.display}`:''),()=>setClosing(undefined));
  }
  const list = <>
    {!bare && !items.length && <EmptyState title="Chưa có ca trong hàng đợi" text="Khi AI cần người hỗ trợ, ca mới hiện ở đây kèm hồ sơ cuộc gọi."/>}
    {items.map(h=><article className={bare ? 'stack' : 'context-block stack'} key={h.id}>
      {!bare && <div className="spread wrap">
        <span className="inline wrap">{h.priority==='urgent' && !h.doneAt && <Badge tone="red">Khẩn</Badge>}<Link className="link" to={'/merchants/'+h.merchantId}>{noShout(h.storeName)}</Link></span>
        <div className="inline wrap"><Badge>{h.team}</Badge>
          {h.doneAt ? <Badge tone="gray">Đã đóng</Badge> : h.takenAt ? <Badge tone="blue">Đã nhận</Badge> : <Sla due={h.slaDueAt}/>}
          {h.overdue && h.takenAt && <Badge tone="red">Quá SLA</Badge>}{/* not taken: the countdown already reads "Quá SLA …" */}
        </div>
      </div>}
      <div><strong>{plain(h.reason)}</strong><p>{plain(h.summary)}</p><small className="muted">Tạo {date(h.createdAt)} · Hạn {date(h.slaDueAt)} · Báo {plain(h.escalateTo)}{h.takenBy && ' · Đã nhận: '+noShout(h.takenBy)}</small></div>
      <Dossier h={h}/>
      <TicketInsight h={h}/>
      {h.doneAt && <p className="inline wrap"><Badge tone={h.doneResult==='not_done' ? 'orange' : 'green'}>{h.doneResult ? resultLabel(h.doneResult) : 'Đã đóng'}</Badge>{h.doneNote && <span>{plain(h.doneNote)}</span>}<small className="muted">{date(h.doneAt)}</small></p>}
      {h.urgencyChange && <UrgencyChangeView change={h.urgencyChange} waitNote/>}
      {h.notifications.map((n,i)=><p className="notice warning" key={i}>{plain(n.message)} {plain(n.recipients.join(', '))} · {date(n.at)}</p>)}
      {!h.doneAt && canEdit(h) && <div className="inline">
        {h.takenAt ? <Button small onClick={()=>{setNote('');setResult('');setClosing(h);}}>Đóng ca</Button> :
          <Button small variant="primary" disabled={pending} onClick={()=>void run(()=>acceptHandoff(h.id,by),'Đã nhận ca')}>Nhận ca</Button>}
      </div>}
    </article>)}
  </>;
  const modal = <Modal open={!!closing} title="Đóng ca" description={closing?.to === 'FO' || closing?.to === 'TELESALE' ? 'Kết quả được ghi vào hồ sơ merchant và chấm lại khả năng tự xử lý.' : 'Kết quả được ghi vào hồ sơ merchant.'} onClose={()=>{if(!pending)setClosing(undefined);}}>
    <form className="stack" onSubmit={submit}>
      <Field label="Kết quả xử lý"><Select required aria-label="Kết quả xử lý" value={result} options={[['','Chọn kết quả'],...RESULTS.map(r=>[r,resultLabel(r)] as [string,string])]} onChange={e=>setResult(e.target.value as HandoffResult | '')}/></Field>
      <Field label="Ghi chú kết quả"><textarea required minLength={3} maxLength={300} value={note} onChange={e=>setNote(e.target.value)}/></Field>
      <Button type="submit" variant="primary" disabled={pending || !result || note.trim().length<3}>Đóng ca</Button>
    </form>
  </Modal>;
  return bare ? <>{list}{modal}</> : <Card title="Chuyển người xử lý" description="Việc AI chuyển cho nhân viên, kèm hồ sơ cuộc gọi và hạn xử lý (SLA)."><div className="card-body stack">{list}</div>{modal}</Card>;
}
