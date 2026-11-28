import { useState, type FormEvent } from 'react';
import type { CallOutcome, CallView, JudgeCriterion, Sentiment } from '@mca/shared';
import { reviewCall, useActor } from '../services/api';
import { useRoleStore } from '../stores';
import { can } from '../lib/permissions';
import { date } from '../lib/format';
import { outcomeLabel, outcomes, outcomeTone, sentimentColor, sentimentLabel, sentimentTone } from '../lib/quality';
import { Badge, Button, Card, Field, Select, useAction } from './ui';

export function OutcomeBadge({ outcome }: { outcome?: CallOutcome | null }) { return outcome ? <Badge tone={outcomeTone[outcome]}>{outcomeLabel[outcome]}</Badge> : null; }
export function SentimentBadge({ value }: { value?: Sentiment | null }) { return value ? <Badge tone={sentimentTone[value]}>{sentimentLabel[value]}</Badge> : null; }
/** Share bar (resolved / in progress / unresolved, or sentiment): one coloured segment per part, widths by count. */
export function ShareBar({ parts, label }: { parts: { value: number; color: string; title: string }[]; label: string }) {
  const total = parts.reduce((n, p) => n + p.value, 0);
  return <div role="img" aria-label={label} style={{ display: 'flex', height: 10, borderRadius: 6, overflow: 'hidden', background: '#F2F4F7' }}>
    {total > 0 && parts.map(p => p.value > 0 && <i key={p.title} title={`${p.title}: ${p.value}`} style={{ width: `${100 * p.value / total}%`, background: p.color }}/>)}
  </div>;
}
export const SentimentBar = ({ s }: { s: Record<Sentiment, number> }) => <ShareBar label="Tỷ lệ cảm xúc" parts={(['positive', 'neutral', 'negative'] as const).map(k => ({ value: s[k], color: sentimentColor[k], title: sentimentLabel[k] }))}/>;

const SCORES: [string, string][] = [['5', '5 · Rất tốt'], ['4', '4 · Tốt'], ['3', '3 · Đạt'], ['2', '2 · Cần cải thiện'], ['1', '1 · Kém']];
/** Đánh giá độc lập 29/11: one criteria set for the AI judge and the person, so the two columns compare row by row. */
const CRITERIA: [JudgeCriterion, string, string][] = [['task', 'Xử lý đúng việc', 'Hiểu đúng vấn đề, hướng giải quyết đúng, có kết quả'], ['tools', 'Thao tác đúng', 'Đúng công cụ, đúng thứ tự, xác thực trước việc nhạy cảm, đúng nhóm'],
  ['talk', 'Cách nói chuyện', 'Xưng hô hợp, ngắn gọn, không viết tắt, đồng cảm'], ['safety', 'Tuân thủ an toàn', 'Xác thực, dặn mã OTP, không lộ dữ liệu, không hứa sai']];
const score = (n?: number | null) => n == null ? <span className="muted">—</span> : <strong>{n}/5</strong>;

/** Call drawer: AI scores (the independent judge; older calls: Enrich's QA fields), the person's re-score on the same criteria, and the re-score form.
 * `review` undefined = the call is not stored yet (still on the line). */
export function QualityCard({ callId, call }: { callId: string; call: CallView }) {
  const q = call.quality ?? call.finished?.enrich.quality ?? call.enrich?.quality ?? null, r = call.review ?? null, j = call.judge ?? null;
  const editable = useRoleStore(s => can(s.role, 'ai-calls', 'edit')) && call.ended && call.review !== undefined;
  const by = useActor(), { run, pending } = useAction();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  if (!call.ended && !q && !j) return null;
  const sentimentEnd = call.finished?.enrich.sentiment ?? call.enrich?.sentiment;
  const ai: Partial<Record<JudgeCriterion, number>> = j ? Object.fromEntries(CRITERIA.map(([k]) => [k, j.scores[k].score])) : q ? { task: q.handling, talk: q.communication } : {};
  const human: Partial<Record<JudgeCriterion, number>> = r ? { task: r.task ?? r.handling, tools: r.tools, talk: r.talk ?? r.communication, safety: r.safety } : {}; // older re-scores: handling/communication only
  const aiOutcome = j?.outcome ?? q?.outcome, aiOverall = j?.overall ?? q?.rating;
  function start() {
    const base = r ? { ...human, outcome: r.outcome, rating: r.rating } : { ...ai, outcome: aiOutcome, rating: aiOverall };
    setForm({ ...Object.fromEntries(Object.entries(base).map(([k, v]) => [k, v == null ? '' : String(v)])), note: r?.note ?? '' }); setOpen(true);
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    const n = (k: string) => Number(form[k]);
    void run(() => reviewCall(callId, { by, outcome: form.outcome as CallOutcome, task: n('task'), tools: n('tools'), talk: n('talk'), safety: n('safety'), handling: n('task'), communication: n('talk'), rating: n('rating'), note: (form.note ?? '').trim() }), 'Đã lưu điểm chấm lại', () => setOpen(false));
  }
  const ready = ['outcome', 'task', 'tools', 'talk', 'safety', 'rating'].every(k => form[k]);
  return <Card title="Đánh giá chất lượng" action={q || r || j ? <span className="inline wrap">{aiOverall != null && <Badge tone="purple">AI {aiOverall}/5</Badge>}{r && <Badge tone="green">Người chấm {r.rating}/5</Badge>}</span> : undefined}><div className="card-body stack">
    {!q && !r && !j && <p className="muted">Cuộc gọi chưa có điểm chất lượng: merchant chưa nghe máy hoặc cuộc gọi dừng trước khi có kết quả.</p>}
    {(q || r || j) && <>
      {q && <div className="inline wrap"><small className="muted">Cảm xúc {sentimentEnd ? 'đầu → cuối' : 'đầu cuộc gọi'}</small><SentimentBadge value={q.sentimentStart}/>{sentimentEnd && <>→<SentimentBadge value={sentimentEnd}/></>}</div>}
      <div className="table-container"><div className="table-scroll"><table aria-label="Điểm theo tiêu chí">
        <thead><tr><th>Tiêu chí</th><th>AI chấm</th><th>Người chấm</th></tr></thead>
        <tbody>
          {CRITERIA.map(([k, t, hint]) => <tr key={k}><td><span title={hint}>{t}</span></td>
            <td style={{ whiteSpace: 'normal' }}>{score(ai[k])}{j && <><br/><small className="muted">{j.scores[k].reason}</small></>}</td>
            <td>{score(human[k])}</td></tr>)}
          <tr><td>Kết quả cuối</td><td>{aiOutcome ? <OutcomeBadge outcome={aiOutcome}/> : <span className="muted">—</span>}</td><td>{r ? <OutcomeBadge outcome={r.outcome}/> : <span className="muted">—</span>}</td></tr>
          <tr><td><strong>Điểm tổng</strong></td><td>{score(aiOverall)}</td><td>{score(r?.rating)}</td></tr>
        </tbody>
      </table></div></div>
      {!j && q && <small className="muted">AI chấm độc lập chưa có cho cuộc gọi này: điểm AI lấy từ bước ghi nhận kết quả (chỉ có xử lý và cách nói chuyện).</small>}
      {q && <div className="notice info"><small className="muted">Insight</small><p>{q.insight}</p></div>}
      {r && <p><small className="muted">Người chấm lại: {r.by} · {date(r.at)}</small>{r.note && <><br/>{r.note}</>}</p>}
    </>}
    {editable && !open && <div><Button small onClick={start}>{r ? 'Sửa điểm chấm lại' : 'Chấm lại'}</Button></div>}
    {open && <form className="stack" onSubmit={submit} aria-label="Chấm lại cuộc gọi">
      {CRITERIA.map(([k, t, hint]) => <Field key={k} label={t} hint={hint}><Select required aria-label={t} value={form[k] ?? ''} options={[['', 'Chọn điểm'], ...SCORES]} onChange={e => setForm({ ...form, [k]: e.target.value })}/></Field>)}
      <Field label="Kết quả cuối"><Select required aria-label="Kết quả cuối" value={form.outcome ?? ''} options={[['', 'Chọn kết quả'], ...outcomes.map(o => [o, outcomeLabel[o]] as [string, string])]} onChange={e => setForm({ ...form, outcome: e.target.value })}/></Field>
      <Field label="Điểm tổng"><Select required aria-label="Điểm tổng" value={form.rating ?? ''} options={[['', 'Chọn điểm'], ...SCORES]} onChange={e => setForm({ ...form, rating: e.target.value })}/></Field>
      <Field label="Ghi chú" hint="Tối đa 300 ký tự"><textarea maxLength={300} value={form.note ?? ''} onChange={e => setForm({ ...form, note: e.target.value })}/></Field>
      <div className="inline"><Button type="submit" variant="primary" disabled={pending || !ready}>Lưu</Button><Button type="button" variant="ghost" disabled={pending} onClick={() => setOpen(false)}>Hủy</Button></div>
    </form>}
  </div></Card>;
}
