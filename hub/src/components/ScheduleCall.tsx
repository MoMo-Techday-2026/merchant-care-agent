import { useState, type FormEvent } from 'react';
import { useRoleStore } from '../stores';
import { can } from '../lib/permissions';
import { fold, noShout, now } from '../lib/format';
import { windowWarning } from '../lib/callWindow';
import { createSchedules, useActor, useMerchants, useSettings } from '../services/api';
import { Badge, Button, Field, Modal, useAction } from './ui';

// Keep the form and the schedule list in Vietnam time, even on a laptop in another timezone.
const MAX_BULK = 20; // server rejects more ids per request
const vnInput = (d: Date) => new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 16);

/** "Gọi ngay" / "Hẹn giờ gọi" for one merchant, or several picked from the list when no merchantId is given. Guardrails run server-side when the call is due. */
export default function ScheduleCall({ merchantId }: { merchantId?: string }) {
  const role = useRoleStore(s => s.role);
  const by = useActor();
  const { run, pending } = useAction();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [find, setFind] = useState('');
  const [at, setAt] = useState('');
  const [reason, setReason] = useState('');
  const merchants = useMerchants();
  const hours = useSettings().data?.rules.callWindow;
  if (!can(role, 'ai-calls', 'edit')) return null;
  const list = merchantId ? [merchantId] : picked;
  const q = fold(find.trim());
  const options = (merchants.data?.items ?? []).filter(m => !q || fold(m.storeName).includes(q) || fold(m.id).includes(q));
  const warning = windowWarning(at, hours?.startHour, hours?.endHour, hours?.careEndHour);
  const [confirm, setConfirm] = useState(false), store = noShout(merchants.data?.items.find(m => m.id === merchantId)?.storeName ?? merchantId ?? ''); // shown only (modal title)
  const callNow = () => void run(() => createSchedules([merchantId!], by), 'Đã xếp cuộc gọi · theo dõi ở AI Call Center → Đang diễn ra', () => setConfirm(false));
  const toggle = (id: string) => setPicked(v => v.includes(id) ? v.filter(x => x !== id) : [...v, id]);
  function submit(e: FormEvent) {
    e.preventDefault();
    void run(() => createSchedules(list, by, new Date(`${at}+07:00`).toISOString(), reason.trim() || undefined), `Đã hẹn ${list.length} cuộc gọi`, () => setOpen(false));
  }
  return <>
    {merchantId && <Button small disabled={pending} onClick={() => setConfirm(true)}>Gọi ngay</Button>}
    {merchantId && <Modal open={confirm} title={`Gọi ngay ${store}?`} description="AI sẽ gọi merchant trong ít phút, nếu đang trong khung giờ cho phép gọi. Kết quả ghi vào hồ sơ merchant." onClose={() => { if (!pending) setConfirm(false); }}>
      <div className="spread"><Button onClick={() => setConfirm(false)} disabled={pending}>Hủy</Button><Button variant="primary" onClick={callNow} disabled={pending}>Gọi ngay</Button></div>
    </Modal>}
    <Button small variant={merchantId ? 'secondary' : 'primary'} onClick={() => { setAt(vnInput(new Date(now().getTime() + 10 * 60_000))); setReason(''); setPicked([]); setFind(''); setOpen(true); }}>Hẹn giờ gọi</Button>
    <Modal open={open} title="Hẹn giờ gọi" description="AI tự gọi đúng giờ hẹn, trong khung giờ cho phép." onClose={() => { if (!pending) setOpen(false); }}>
      <form className="stack" onSubmit={submit}>
        {!merchantId && <>
          <Field label="Merchant" hint={`Chọn tối đa ${MAX_BULK} · đã chọn ${picked.length}`}>
            <input value={find} onChange={e => setFind(e.target.value)} placeholder="Tìm tên cửa hàng hoặc mã merchant…" aria-label="Tìm merchant để hẹn gọi"/></Field>
          <div className="console-merchant-list" style={{ maxHeight: 240 }} role="group" aria-label="Danh sách merchant">
            {merchants.isPending ? <p className="muted tiny" style={{ padding: 12 }}>Đang tải danh sách merchant…</p>
              : merchants.isError ? <p className="error-text tiny" style={{ padding: 12 }} role="alert">Chưa tải được danh sách merchant. <Button type="button" small onClick={() => void merchants.refetch()}>Thử lại</Button></p>
              : !options.length ? <p className="muted tiny" style={{ padding: 12 }}>Không có merchant khớp “{find}”.</p>
              : options.map(m => {
                const dnc = m.flags.includes('DO_NOT_CALL'), on = picked.includes(m.id);
                return <label key={m.id} className={`console-merchant ${on ? 'selected' : ''}`} style={{ minHeight: 52, cursor: dnc ? 'not-allowed' : undefined }}>
                  <input type="checkbox" checked={on} disabled={dnc || (!on && picked.length >= MAX_BULK)} onChange={() => toggle(m.id)}/>
                  <span><strong>{noShout(m.storeName)}</strong><small>{m.id} · {[m.district, m.province].filter(Boolean).join(', ')}</small></span>
                  {dnc && <Badge tone="gray">Không gọi</Badge>}
                </label>;
              })}
          </div>
        </>}
        <Field label="Thời gian gọi (giờ Việt Nam)"><input type="datetime-local" value={at} onChange={e => setAt(e.target.value)} required/></Field>
        {warning && <p className="notice warning" role="status">{warning}</p>}
        <Field label="Lý do (không bắt buộc)"><textarea value={reason} onChange={e => setReason(e.target.value)} maxLength={300}/></Field>
        <Button variant="primary" type="submit" disabled={pending || !list.length || list.length > MAX_BULK || !at || (reason.trim().length > 0 && reason.trim().length < 3)}>Lưu lịch</Button>
      </form>
    </Modal>
  </>;
}
