import type { OrchestrationView } from '@mca/shared';
import { LoaderCircle } from 'lucide-react';
import { Badge, Card } from './ui';
import { date, plain } from '../lib/format';

/** What the orchestrator agent did at registration, step by step (scoring engine → Điều phối note → action → write-back). */
export default function OrchestrationNote({ o }: { o: OrchestrationView }) {
  return <Card title="Lên kế hoạch chăm sóc" description={o.finishedAt ? `Hoàn tất ${date(o.finishedAt)}` : `Bắt đầu ${date(o.createdAt)}`}
    action={o.status === 'pending' ? undefined : <Badge tone={o.status === 'done' ? 'green' : 'orange'}>{o.status === 'done' ? 'AI đã lên kế hoạch' : 'Chạy theo quy tắc khả năng tự xử lý'}</Badge>}>
    <div className="card-body stack">
      {o.status === 'pending' ? <p className="inline"><LoaderCircle className="spin" size={16}/>Lên kế hoạch chăm sóc đang chấm khả năng tự xử lý…</p>
        : <div className="step-list">{o.steps.map((s, i) => <div key={i} className="step-row"><span className="step-agent">{s.agent}</span><p>{plain(s.text)}</p></div>)}</div>}
    </div>
  </Card>;
}
