import { useState, type FormEvent } from 'react';
import type { NotiConfigView, NotiWave } from '@mca/shared';
import { saveNotiConfig, useActor, useNotiConfig } from '../services/api';
import { useRoleStore } from '../stores';
import { can } from '../lib/permissions';
import { date, minutes, plain } from '../lib/format';
import { Badge, Button, Card, CharField, ErrorState, Field, Skeleton, Switch, useAction } from './ui';

const LIMIT = { text: 120, ask: 120, button: 24 };
const valid = (w: NotiWave) => w.text.trim().length >= 5 && w.text.length <= LIMIT.text && w.ask.trim().length >= 5 && w.ask.length <= LIMIT.ask
  && w.yes.trim().length >= 2 && w.yes.length <= LIMIT.button && w.no.trim().length >= 2 && w.no.length <= LIMIT.button && (w.waitMinutes === null || (w.waitMinutes >= 1 && w.waitMinutes <= 10_080));

/** Cấu hình chung › Tin nhắn chăm sóc: Admin turns each wave on/off, sets its wait before the check and its texts; saved in the data service (settings 'noti'). */
export default function NotiSettings() {
  const { data, isPending, refetch } = useNotiConfig();
  if (isPending) return <div className="section-gap"><Skeleton/></div>;
  if (!data) return <div className="section-gap"><ErrorState onRetry={() => void refetch()}/></div>;
  return <Form key={JSON.stringify(data)} config={data}/>;
}

function Form({ config }: { config: NotiConfigView }) {
  const edit = useRoleStore(s => can(s.role, 'settings', 'edit'));
  const [waves, setWaves] = useState(config.waves), [reason, setReason] = useState('');
  const by = useActor(), { run, pending } = useAction();
  const set = (i: number, patch: Partial<NotiWave>) => setWaves(waves.map((w, k) => k === i ? { ...w, ...patch } : w));
  const ok = waves.every(valid) && reason.trim().length >= 3;
  function submit(e: FormEvent) {
    e.preventDefault();
    void run(() => saveNotiConfig(waves.map(({ trigger, enabled, waitMinutes, text, ask, yes, no }) => ({ trigger, enabled, waitMinutes, text: text.trim(), ask: ask.trim(), yes: yes.trim(), no: no.trim() })), reason.trim(), by),
      'Đã lưu cấu hình thông báo', () => setReason(''));
  }
  return <form className="section-gap stack" onSubmit={submit}>
    <p className="muted">Mỗi đợt là một thông báo trong ứng dụng có câu hỏi và 2 nút. Đợt có kiểm tra lại: hết thời gian chờ mà merchant chưa làm thì AI gọi nhắc.
      {config.updatedAt && <> Cập nhật {date(config.updatedAt)}{config.updatedBy ? ' · ' + plain(config.updatedBy) : ''}.</>}</p>
    {waves.map((w, i) => <Card key={w.trigger} title={<span className="inline wrap">{w.title}<Badge tone="gray">{w.kind}</Badge>{!w.enabled && <Badge tone="orange">Đã tắt</Badge>}</span>}
      description={w.when} action={<span className="inline"><small className="muted">{w.enabled ? 'Đang gửi' : 'Không gửi'}</small><Switch checked={w.enabled} disabled={!edit || pending} label={`Bật đợt ${w.title}`} onChange={() => set(i, { enabled: !w.enabled })}/></span>}>
      <fieldset disabled={!edit || pending} style={{ border: 0, padding: 0, margin: 0 }}><div className="card-body grid2">
        <CharField label="Nội dung thông báo" value={w.text} max={LIMIT.text} area onChange={v => set(i, { text: v })}/>
        <CharField label="Câu hỏi cho merchant" value={w.ask} max={LIMIT.ask} area onChange={v => set(i, { ask: v })}/>
        <CharField label="Nút chính" value={w.yes} max={LIMIT.button} onChange={v => set(i, { yes: v })}/>
        <CharField label="Nút phụ" value={w.no} max={LIMIT.button} onChange={v => set(i, { no: v })}/>
        <Field label="Khi bấm nút chính"><input value={w.effect} readOnly/></Field>
        {w.followUp ? <Field label="Thời gian chờ trước khi kiểm tra lại (phút)" hint={`Để trống = theo Luật chăm sóc (${minutes(config.defaultWaitMinutes)})`}>
          <input type="number" min={1} max={10_080} value={w.waitMinutes ?? ''} placeholder={String(config.defaultWaitMinutes)} onChange={e => set(i, { waitMinutes: e.target.value ? Math.round(Number(e.target.value)) : null })}/>
        </Field> : <Field label="Thời gian chờ trước khi kiểm tra lại"><input value="Đợt này không kiểm tra lại" readOnly/></Field>}
      </div></fieldset>
    </Card>)}
    {edit && <Card><div className="card-body stack">
      <Field label="Lý do thay đổi"><textarea required minLength={3} maxLength={300} value={reason} onChange={e => setReason(e.target.value)}/></Field>
      {!waves.every(valid) && <p className="error-text">Kiểm tra lại các ô đỏ: nội dung và câu hỏi 5–120 ký tự, mỗi nút 2–24 ký tự, thời gian chờ 1–10080 phút.</p>}
      <Button type="submit" variant="primary" disabled={pending || !ok}>Lưu cấu hình thông báo</Button>
    </div></Card>}
  </form>;
}
