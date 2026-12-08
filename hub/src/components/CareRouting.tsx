import { useState, type FormEvent } from 'react';
import type { Group, Merchant360, MerchantRow } from '@mca/shared';
import { useRoleStore } from '../stores';
import { can } from '../lib/permissions';
import { CAPABILITY, careLabels, careTypes } from '../lib/careLabels';
import { overrideCareType, setDoNotCall, unlockVerify, useActor } from '../services/api';
import { now } from '../lib/format';
import { Badge, Button, Field, Modal, Select, useAction } from './ui';
import GroupReview from './GroupReview';

export default function CareRouting({ row, dnc = false }: { row: MerchantRow; dnc?: boolean }) {
  const role = useRoleStore(s => s.role);
  const by = useActor();
  const { run, pending } = useAction();
  const [mode, setMode] = useState<'group' | 'dnc'>(), [review, setReview] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [group, setGroup] = useState<Group | ''>(row.careOverride ?? row.group);
  const doNotCall = row.flags.includes('DO_NOT_CALL');

  if (!can(role, 'orchestrator', 'edit')) return null;
  function submit(e: FormEvent) {
    e.preventDefault();
    const change = mode === 'group'
      ? () => overrideCareType(row.id, group || null, reason.trim(), by)
      : () => setDoNotCall(row.id, !doNotCall, reason.trim(), by);
    if (reason.trim().length < 3) { setError('Vui lòng nhập lý do từ 3 đến 300 ký tự.'); return; }
    setError('');
    void run(change, 'Đã cập nhật merchant', () => setMode(undefined), setError);
  }

  return <>
    {/* Merchant đang chờ duyệt nhóm: "Đổi nhóm" mở cùng màn Duyệt nhóm (một luồng duy nhất để chốt nhóm) */}
    <Button small onClick={() => { if (row.needsReview) { setReview(true); return; } setGroup(row.careOverride ?? row.group); setReason(''); setError(''); setMode('group'); }}>Đổi {CAPABILITY.toLowerCase()}</Button>
    {review && <GroupReview ids={[row.id]} onClose={() => setReview(false)}/>}
    {dnc && <Button small onClick={() => {setReason(''); setError(''); setMode('dnc');}}>{doNotCall ? 'Cho phép gọi lại' : 'Không gọi'}</Button>}
    <Modal open={!!mode} title={mode === 'group' ? `Đổi ${CAPABILITY.toLowerCase()}` : doNotCall ? 'Cho phép gọi lại' : 'Đưa vào danh sách không gọi'}
      onClose={() => {if (!pending) setMode(undefined);}}>
      <form className="stack" onSubmit={submit}>
        {mode === 'group' && <Field label={CAPABILITY}><Select value={group} onChange={e => setGroup(e.target.value as Group | '')}
          options={[['', 'Theo luật tự động'], ...careTypes.map(g => [g, careLabels[g]] as const)]}/></Field>}
        <Field label="Lý do" hint="Bắt buộc, 3 đến 300 ký tự"><textarea value={reason} onChange={e => {setReason(e.target.value); setError('');}} maxLength={300}/></Field>
        {error && <p className="error-text" role="alert">{error}</p>}
        <Button variant="primary" type="submit" disabled={pending}>Lưu</Button>
      </form>
    </Modal>
  </>;
}

/** Owner-check lock after 3 wrong ID answers; Ops/Admin may lift it early with a reason. Gone once it expires. */
export function VerifyLock({ id, lock }: { id: string; lock: Merchant360['verifyLock'] }) {
  const role = useRoleStore(s => s.role);
  const by = useActor();
  const { run, pending } = useAction();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  if (!lock || new Date(lock.until) <= now()) return null;
  const until = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date(lock.until));
  function submit(e: FormEvent) {
    e.preventDefault();
    if (reason.trim().length < 3) { setError('Vui lòng nhập lý do từ 3 đến 300 ký tự.'); return; }
    void run(() => unlockVerify(id, reason.trim(), by), 'Đã mở khoá xác minh', () => setOpen(false), setError);
  }
  return <>
    <Badge tone="orange">Tạm khoá xác minh đến {until} (đọc sai căn cước {lock.fails} lần)</Badge>
    <small className="muted">Chỉ khoá bước AI xác minh chủ quán qua điện thoại; tài khoản và loa không bị khoá</small>
    {can(role, 'orchestrator', 'edit') && <Button small onClick={() => {setReason(''); setError(''); setOpen(true);}}>Mở khoá</Button>}
    <Modal open={open} title="Mở khoá xác minh" description="AI được hỏi lại 4 số cuối căn cước ngay ở cuộc gọi tiếp theo." onClose={() => {if (!pending) setOpen(false);}}>
      <form className="stack" onSubmit={submit}>
        <Field label="Lý do" hint="Bắt buộc, 3 đến 300 ký tự"><textarea value={reason} onChange={e => {setReason(e.target.value); setError('');}} maxLength={300}/></Field>
        {error && <p className="error-text" role="alert">{error}</p>}
        <Button variant="primary" type="submit" disabled={pending}>Mở khoá</Button>
      </form>
    </Modal>
  </>;
}
