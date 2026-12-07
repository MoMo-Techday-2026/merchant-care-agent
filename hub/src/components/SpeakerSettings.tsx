import { useState, type FormEvent } from 'react';
import { ArrowDown, ArrowUp, Lock, Volume2 } from 'lucide-react';
import type { SpeakerConfigView, SpeakerMessage } from '@mca/shared';
import { saveSpeakerConfig, useActor, useSpeakerConfig } from '../services/api';
import { useRoleStore } from '../stores';
import { can } from '../lib/permissions';
import { date, plain } from '../lib/format';
import { Badge, Card, ErrorState, Skeleton, useAction } from './ui';
import SaveBar from './SaveBar';

/** Sample values so "Nghe thử" reads a full sentence instead of the {…} placeholders. */
const SAMPLE: Record<string, string> = { '{số tiền}': '150.000', '{số ngày}': '3', '{pin}': '15' };
const sample = (text: string) => text.replace(/\{[^}]+\}/g, k => SAMPLE[k] ?? '');

/** Reads one sentence with the browser's Vietnamese voice; nothing happens when the browser has no speech synthesis. */
function preview(text: string) {
  if (typeof speechSynthesis === 'undefined') return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(sample(text));
  u.lang = 'vi-VN';
  u.voice = speechSynthesis.getVoices().find(v => v.lang.toLowerCase().startsWith('vi')) ?? null;
  speechSynthesis.speak(u);
}

/** Kênh tiếp cận › Thông báo › Loa thông báo: Admin picks the sentence the speaker reads for each message and the play order; other roles see the same page read-only. */
export default function SpeakerSettings() {
  const { data, isPending, refetch } = useSpeakerConfig();
  if (isPending) return <Skeleton/>;
  if (!data) return <ErrorState onRetry={() => void refetch()}/>;
  return <Form key={JSON.stringify(data)} config={data}/>;
}

function Form({ config }: { config: SpeakerConfigView }) {
  const edit = useRoleStore(s => can(s.role, 'settings', 'edit'));
  const [list, setList] = useState(config.messages), [reason, setReason] = useState('');
  const by = useActor(), { run, pending } = useAction();
  const pick = (key: string, selected: number) => setList(list.map(m => m.key === key ? { ...m, selected } : m));
  const move = (i: number, d: -1 | 1) => { const next = [...list]; [next[i], next[i + d]] = [next[i + d]!, next[i]!]; setList(next); };
  const orderChanged = list.some((m, i) => m.key !== config.messages[i]?.key);
  const changed = list.filter(m => m.selected !== config.messages.find(c => c.key === m.key)?.selected).length + (orderChanged ? 1 : 0);
  function submit(e: FormEvent) {
    e.preventDefault();
    if (reason.trim().length < 3) return;
    void run(() => saveSpeakerConfig(list.map(({ key, selected }) => ({ key, selected })), reason.trim(), by), 'Đã lưu cấu hình loa thông báo', () => setReason(''));
  }
  return <form className="stack" onSubmit={submit}>
    <p className="muted">Loa chỉ đọc thông báo, không có nút bấm. Chọn câu loa đọc cho từng loại thông báo và thứ tự phát khi nhiều thông báo cùng chờ.
      {config.updatedAt && <> Cập nhật {date(config.updatedAt)}{config.updatedBy ? ' · ' + plain(config.updatedBy) : ''}.</>}</p>
    <div className="speaker-layout">
      <Card title="Chọn câu cho loa thông báo" description="Mỗi loại thông báo có vài câu đã duyệt. Phần trong {…} được điền theo từng merchant lúc gửi.">
        <div className="card-body stack">{list.map(m => <Choice key={m.key} m={m} disabled={!edit || pending || m.locked} onPick={i => pick(m.key, i)}/>)}</div>
      </Card>
      <Card title="Thứ tự ưu tiên phát trên loa" description="Khi nhiều thông báo cùng chờ, loa phát từ trên xuống. Báo nhận tiền luôn phát trước.">
        <ol className="card-body priority-list">{list.map((m, i) => {
          const top = list.filter(x => x.locked).length;
          return <li key={m.key} className={m.locked ? 'locked' : ''}>
            <span className="priority-rank">{i + 1}</span>
            <span className="priority-text"><strong>{m.title}</strong><small className="muted">{m.kind}</small></span>
            {m.locked ? <span className="priority-lock" title="Luôn phát đầu tiên"><Lock size={14}/></span> : edit && <span className="inline">
              <button type="button" className="icon-btn" aria-label={`Đưa ${m.title} lên`} title="Lên" disabled={pending || i <= top} onClick={() => move(i, -1)}><ArrowUp size={15}/></button>
              <button type="button" className="icon-btn" aria-label={`Đưa ${m.title} xuống`} title="Xuống" disabled={pending || i === list.length - 1} onClick={() => move(i, 1)}><ArrowDown size={15}/></button>
            </span>}
          </li>;
        })}</ol>
      </Card>
    </div>
    {edit && <SaveBar count={changed} reason={reason} onReason={setReason} onReset={() => { setList(config.messages); setReason(''); }} pending={pending} label="Lưu loa thông báo"/>}
  </form>;
}

function Choice({ m, disabled, onPick }: { m: SpeakerMessage; disabled: boolean; onPick: (i: number) => void }) {
  return <fieldset className="speaker-choice">
    <legend><strong>{m.title}</strong> <Badge tone="gray">{m.kind}</Badge></legend>
    <small className="muted">{m.when}</small>
    {m.locked && <small className="muted inline"><Lock size={13}/> Câu cố định, không chỉnh sửa</small>}
    {m.options.map((o, i) => <div key={i} className={`speaker-option ${m.selected === i ? 'on' : ''}`}>
      <label className="inline"><input type="radio" name={'speaker-' + m.key} checked={m.selected === i} disabled={disabled} onChange={() => onPick(i)}/><span>{o}</span></label>
      <button type="button" className="icon-btn" aria-label={`Nghe thử: ${o}`} title="Nghe thử" onClick={() => preview(o)}><Volume2 size={15}/></button>
    </div>)}
  </fieldset>;
}
