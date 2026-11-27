import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import type { HandoffRow, HandoffTeam } from '@mca/shared';
import { acceptHandoff, completeHandoff, useActor } from '../services/api';
import { date } from '../lib/format';
import { useRoleStore } from '../stores';
import { Badge, Button, Card, EmptyState, Field, Modal, Sla, useAction } from './ui';

export default function Handoffs({ items, queue }: { items: HandoffRow[]; queue?: HandoffTeam }) {
  const role = useRoleStore(s=>s.role);
  const by = useActor();
  const { run, pending } = useAction();
  const [closing, setClosing] = useState<HandoffRow>();
  const [note, setNote] = useState('');
  const canEdit = role === 'OPS_TEAM' || role === 'ADMIN' || (role === 'TELESALE' && queue === 'TELESALE') || (role === 'FIELD_SALE' && queue === 'FO');
  function submit(e: FormEvent) {
    e.preventDefault();
    if (closing) void run(()=>completeHandoff(closing.id,by,note.trim()),'Đã đóng ca',()=>setClosing(undefined));
  }
  return <Card title="Giao ca & SLA"><div className="card-body stack">
    {!items.length && <EmptyState title="Chưa có ca trong hàng đợi"/>}
    {items.map(h=><article className="context-block stack" key={h.id}>
      <div className="spread wrap">
        <Link className="link" to={'/merchants/'+h.merchantId}>{h.storeName}</Link>
        <div className="inline wrap"><Badge>{h.team}</Badge>
          {h.doneAt ? <Badge tone="green">Đã xong</Badge> : h.takenAt ? <Badge tone="blue">Đã nhận</Badge> : <Sla due={h.slaDueAt}/>}
          {h.overdue && <Badge tone="red">Quá SLA</Badge>}
        </div>
      </div>
      <div><strong>{h.reason}</strong><p>{h.summary}</p><small className="muted">Hạn {date(h.slaDueAt)} · Báo {h.escalateTo}{h.takenBy && ' · Đã nhận: '+h.takenBy}</small></div>
      {h.notifications.map((n,i)=><p className="notice warning" key={i}>{n.message} {n.recipients.join(', ')} · {date(n.at)}</p>)}
      {!h.doneAt && canEdit && <div className="inline">
        {h.takenAt ? <Button small onClick={()=>{setNote('');setClosing(h);}}>Đã xong</Button> :
          <Button small variant="primary" disabled={pending} onClick={()=>void run(()=>acceptHandoff(h.id,by),'Đã nhận ca')}>Nhận ca</Button>}
      </div>}
    </article>)}
  </div>
  <Modal open={!!closing} title="Đóng ca" onClose={()=>{if(!pending)setClosing(undefined);}}>
    <form className="stack" onSubmit={submit}>
      <Field label="Ghi chú kết quả"><textarea required minLength={3} maxLength={300} value={note} onChange={e=>setNote(e.target.value)}/></Field>
      <Button type="submit" variant="primary" disabled={pending || note.trim().length<3}>Đã xong</Button>
    </form>
  </Modal></Card>;
}
