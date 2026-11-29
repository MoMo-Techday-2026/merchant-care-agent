import { useState, type FormEvent } from 'react';
import { Bell } from 'lucide-react';
import type { NotiConfigView, NotiWave } from '@mca/shared';
import { saveNotiConfig, useActor, useNotiConfig } from '../services/api';
import { useRoleStore } from '../stores';
import { can } from '../lib/permissions';
import { date, minutes, plain } from '../lib/format';
import { Badge, CharField, ErrorState, Field, Skeleton, Switch, useAction } from './ui';
import SaveBar from './SaveBar';

const LIMIT = { text: 120, ask: 120, button: 24 };
const valid = (w: NotiWave) => w.text.trim().length >= 5 && w.text.length <= LIMIT.text && w.ask.trim().length >= 5 && w.ask.length <= LIMIT.ask
  && w.yes.trim().length >= 2 && w.yes.length <= LIMIT.button && w.no.trim().length >= 2 && w.no.length <= LIMIT.button && (w.waitMinutes === null || (w.waitMinutes >= 1 && w.waitMinutes <= 10_080));

/** Cấu hình chung › Tin nhắn chăm sóc: Admin turns each wave on/off, sets its wait before the check and its texts; saved in the data service (settings 'noti').
 * Phong 29/11: mỗi đợt hiện như thông báo merchant thấy (nội dung, câu hỏi, 2 nút); bấm "Sửa nội dung" mới mở ô nhập, lưu ở thanh dính đáy. */
export default function NotiSettings() {
  const { data, isPending, refetch } = useNotiConfig();
  if (isPending) return <div className="section-gap"><Skeleton/></div>;
  if (!data) return <div className="section-gap"><ErrorState onRetry={() => void refetch()}/></div>;
  return <Form key={JSON.stringify(data)} config={data}/>;
}

function Form({ config }: { config: NotiConfigView }) {
  const edit = useRoleStore(s => can(s.role, 'settings', 'edit'));
  const [waves, setWaves] = useState(config.waves), [reason, setReason] = useState(''), [open, setOpen] = useState<string | null>(null);
  const by = useActor(), { run, pending } = useAction();
  const set = (i: number, patch: Partial<NotiWave>) => setWaves(waves.map((w, k) => k === i ? { ...w, ...patch } : w));
  const changed = waves.filter((w, i) => JSON.stringify(w) !== JSON.stringify(config.waves[i])).length, allValid = waves.every(valid);
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!allValid || reason.trim().length < 3) return;
    void run(() => saveNotiConfig(waves.map(({ trigger, enabled, waitMinutes, text, ask, yes, no }) => ({ trigger, enabled, waitMinutes, text: text.trim(), ask: ask.trim(), yes: yes.trim(), no: no.trim() })), reason.trim(), by),
      'Đã lưu tin nhắn chăm sóc', () => setReason(''));
  }
  return <form className="section-gap stack" onSubmit={submit}>
    <p className="muted">Mỗi đợt là một thông báo trong ứng dụng có câu hỏi và 2 nút. Đợt có kiểm tra lại: hết thời gian chờ mà merchant chưa làm thì AI gọi nhắc.
      {config.updatedAt && <> Cập nhật {date(config.updatedAt)}{config.updatedBy ? ' · ' + plain(config.updatedBy) : ''}.</>}</p>
    <div className="wave-grid">{waves.map((w, i) => {
      const isOpen = open === w.trigger, bad = !valid(w);
      return <section key={w.trigger} className={`card wave-card ${isOpen ? 'open' : ''} ${w.enabled ? '' : 'off'}`}>
        <div className="wave-head"><div><h3>{w.title} <Badge tone="gray">{w.kind}</Badge></h3><p className="muted tiny">{w.when}</p></div>
          <span className="inline"><small className="muted">{w.enabled ? 'Đang gửi' : 'Đã tắt'}</small><Switch checked={w.enabled} disabled={!edit || pending} label={`Bật đợt ${w.title}`} onChange={() => set(i, { enabled: !w.enabled })}/></span></div>
        {isOpen ? <fieldset disabled={!edit || pending} className="wave-edit">
          <CharField label="Nội dung thông báo" value={w.text} max={LIMIT.text} area rows={2} onChange={v => set(i, { text: v })}/>
          <CharField label="Câu hỏi cho merchant" value={w.ask} max={LIMIT.ask} area rows={2} onChange={v => set(i, { ask: v })}/>
          <CharField label="Nút chính" value={w.yes} max={LIMIT.button} onChange={v => set(i, { yes: v })}/>
          <CharField label="Nút phụ" value={w.no} max={LIMIT.button} onChange={v => set(i, { no: v })}/>
          <Field label="Khi bấm nút chính"><input value={w.effect} readOnly/></Field>
          {w.followUp ? <Field label="Chờ trước khi kiểm tra lại (phút)" hint={`Để trống = theo Luật chăm sóc (${minutes(config.defaultWaitMinutes)})`}>
            <input type="number" min={1} max={10_080} value={w.waitMinutes ?? ''} placeholder={String(config.defaultWaitMinutes)} onChange={e => set(i, { waitMinutes: e.target.value ? Math.round(Number(e.target.value)) : null })}/>
          </Field> : <Field label="Kiểm tra lại"><input value="Đợt này không kiểm tra lại" readOnly/></Field>}
        </fieldset> : <div className="wave-preview">
          <div className="noti-bubble"><Bell size={15}/><div><p>{w.text}</p><p className="ask">{w.ask}</p><div className="noti-btns"><span className="yes">{w.yes}</span><span>{w.no}</span></div></div></div>
          <small className="muted">Bấm "{w.yes}": {w.effect}{w.followUp ? ` · kiểm tra lại sau ${minutes(w.waitMinutes ?? config.defaultWaitMinutes)}` : ''}</small>
        </div>}
        {(edit || bad) && <div className="wave-foot">{bad && <small className="error-text">Nội dung, câu hỏi 5–120 ký tự; mỗi nút 2–24 ký tự</small>}
          {edit && <button type="button" className="link" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : w.trigger)}>{isOpen ? 'Xong' : 'Sửa nội dung'}</button>}</div>}
      </section>;
    })}</div>
    {edit && <SaveBar count={changed} reason={reason} onReason={setReason} onReset={() => { setWaves(config.waves); setReason(''); setOpen(null); }} pending={pending}
      disabled={!allValid} error={allValid ? undefined : 'Kiểm tra lại các ô đỏ trước khi lưu.'} label="Lưu tin nhắn chăm sóc"/>}
  </form>;
}
