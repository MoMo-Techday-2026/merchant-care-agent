import { useState, type FormEvent } from 'react';
import type { Group, MerchantRow } from '@mca/shared';
import { useRoleStore } from '../stores';
import { can } from '../lib/permissions';
import { careTypes } from '../lib/careLabels';
import { overrideCareType, setDoNotCall, useActor } from '../services/api';
import { Button, Field, Modal, Select, useAction } from './ui';

export default function CareRouting({ row, dnc = false }: { row: MerchantRow; dnc?: boolean }) {
  const role = useRoleStore(s => s.role);
  const by = useActor();
  const { run, pending } = useAction();
  const [mode, setMode] = useState<'group' | 'dnc'>();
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
    <Button small onClick={() => {setGroup(row.careOverride ?? row.group); setReason(''); setError(''); setMode('group');}}>Đổi nhóm</Button>
    {dnc && <Button small onClick={() => {setReason(''); setError(''); setMode('dnc');}}>{doNotCall ? 'Cho phép gọi lại' : 'Không gọi'}</Button>}
    <Modal open={!!mode} title={mode === 'group' ? 'Đổi nhóm chăm sóc' : doNotCall ? 'Cho phép gọi lại' : 'Đưa vào danh sách không gọi'}
      onClose={() => {if (!pending) setMode(undefined);}}>
      <form className="stack" onSubmit={submit}>
        {mode === 'group' && <Field label="Nhóm"><Select value={group} onChange={e => setGroup(e.target.value as Group | '')}
          options={[['', 'Theo luật tự động'], ...careTypes]}/></Field>}
        <Field label="Lý do" hint="Bắt buộc, 3 đến 300 ký tự"><textarea value={reason} onChange={e => {setReason(e.target.value); setError('');}} maxLength={300}/></Field>
        {error && <p className="error-text" role="alert">{error}</p>}
        <Button variant="primary" type="submit" disabled={pending}>Lưu</Button>
      </form>
    </Modal>
  </>;
}
