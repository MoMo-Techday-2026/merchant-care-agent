import { useState, type FormEvent } from 'react';
import { useRoleStore } from '../stores';
import { can } from '../lib/permissions';
import { now } from '../lib/format';
import { createSchedules, useActor } from '../services/api';
import { Button, Field, Modal, useAction } from './ui';

// Keep the form and the schedule list in Vietnam time, even on a laptop in another timezone.
const MAX_BULK = 20; // server rejects more ids per request
const vnInput = (d: Date) => new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 16);

/** FR-20/US-09: "Gọi ngay" / "Hẹn giờ gọi" for one merchant, or a pasted list when no merchantId is given. Guardrails run server-side when the call is due. */
export default function ScheduleCall({ merchantId }: { merchantId?: string }) {
  const role = useRoleStore(s => s.role);
  const by = useActor();
  const { run, pending } = useAction();
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState('');
  const [at, setAt] = useState('');
  const [reason, setReason] = useState('');
  if (!can(role, 'ai-calls', 'edit')) return null;
  const list = merchantId ? [merchantId] : ids.split(/[\s,;]+/).filter(Boolean);
  const callNow = () => void run(() => createSchedules([merchantId!], by), 'Đã xếp cuộc gọi');
  function submit(e: FormEvent) {
    e.preventDefault();
    void run(() => createSchedules(list, by, new Date(`${at}+07:00`).toISOString(), reason.trim() || undefined), `Đã hẹn ${list.length} cuộc gọi`, () => setOpen(false));
  }
  return <>
    {merchantId && <Button small disabled={pending} onClick={callNow}>Gọi ngay</Button>}
    <Button small variant={merchantId ? 'secondary' : 'primary'} onClick={() => { setAt(vnInput(new Date(now().getTime() + 10 * 60_000))); setReason(''); setIds(''); setOpen(true); }}>Hẹn giờ gọi</Button>
    <Modal open={open} title="Hẹn giờ gọi" description="AI tự gọi trong khung giờ cho phép khi Hub đang mở." onClose={() => { if (!pending) setOpen(false); }}>
      <form className="stack" onSubmit={submit}>
        {!merchantId && <Field label="Merchant ID" hint={`Mỗi dòng hoặc cách nhau bằng dấu phẩy · tối đa ${MAX_BULK} · ${list.length} merchant`}>
          <textarea value={ids} onChange={e => setIds(e.target.value)} placeholder={'M-000001\nM-000002'} required/></Field>}
        <Field label="Thời gian gọi (giờ Việt Nam)"><input type="datetime-local" value={at} onChange={e => setAt(e.target.value)} required/></Field>
        <Field label="Lý do (không bắt buộc)"><textarea value={reason} onChange={e => setReason(e.target.value)} maxLength={300}/></Field>
        <Button variant="primary" type="submit" disabled={pending || !list.length || list.length > MAX_BULK || !at || (reason.trim().length > 0 && reason.trim().length < 3)}>Lưu lịch</Button>
      </form>
    </Modal>
  </>;
}
