import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import type { MerchantRow } from '@mca/shared';
import { useHandoffs, useMerchants, useSettings } from '../services/api';
import { label, stages } from '../lib/labels';
import { careTypes, touchChannel } from '../lib/careLabels';
import { date, minutes, now, plain, relative } from '../lib/format';
import { Badge, Card, DataTable, EmptyState, ErrorState, Field, MerchantLink, PageTitle, Select, Skeleton } from '../components/ui';
import CareRouting from '../components/CareRouting';
import { merchantColumns } from './Merchants';

const NEW_DAYS = 7, DAY = 86_400_000;
/** Shared Merchant columns picked by key, never by position (the Merchant page may reorder them). No confidence %: hidden everywhere until its formula is decided. */
const col = (key: string) => merchantColumns.find(c => c.id === key || (c as { accessorKey?: string }).accessorKey === key)!;
const STATUS: [string, string][] = [['', 'Tất cả'], ['plan', 'Có kế hoạch chăm sóc'], ['review', 'Cần duyệt'], ['agent', 'AI đã lên kế hoạch'], ['rule', 'Chạy theo quy tắc nhóm'], ['pending', 'Đang phân nhóm']];
const isNew = (m: MerchantRow) => !!m.onboardedAt && now().getTime() - Date.parse(m.onboardedAt) <= NEW_DAYS * DAY;
const inStatus = (m: MerchantRow, s: string) => s === 'plan' ? !!m.touch : s === 'review' ? m.needsReview : s === 'agent' ? m.orchestration?.status === 'done'
  : s === 'rule' ? m.orchestration?.status === 'fallback' : s === 'pending' ? m.orchestration?.status === 'pending' : true;

/** Điều phối chăm sóc: one table (was 3 tabs) of merchants with a planned touch, a review flag, an orchestration record or a fresh onboarding; newest onboarding first. */
export default function Orchestrator() {
  const [params, setParams] = useSearchParams();
  const legacy = params.get('tab'); // old links: ?tab=review (bell, dashboard), ?tab=new
  const status = params.get('status') ?? (legacy === 'review' ? 'review' : ''), onlyNew = params.get('new') === '1' || legacy === 'new';
  const group = params.get('group') ?? '', stage = params.get('stage') ?? '', q = (params.get('q') ?? '').trim().toLocaleLowerCase('vi'), oldest = params.get('sort') === 'old';
  const { data, isPending, refetch } = useMerchants(), { data: handoffs } = useHandoffs(), { data: settings } = useSettings();
  function filter(key: string, value: string) {
    const next = new URLSearchParams(params); next.delete('tab');
    if (value) next.set(key, value); else next.delete(key);
    setParams(next, { replace: true });
  }
  const pool = (data?.items ?? []).filter(m => m.touch || m.needsReview || m.orchestration || isNew(m));
  const items = pool.filter(m => inStatus(m, status) && (!onlyNew || isNew(m)) && (!group || m.group === group) && (!stage || m.stage === stage)
    && (!q || m.storeName.toLocaleLowerCase('vi').includes(q) || m.id.toLowerCase().includes(q)))
    .sort((a, b) => (oldest ? 1 : -1) * (a.onboardedAt ?? '').localeCompare(b.onboardedAt ?? '') || a.id.localeCompare(b.id));
  const open = (team: string) => new Set((handoffs?.items ?? []).filter(h => !h.doneAt && h.to === team).map(h => h.merchantId)).size;
  const ladder: [string, number, string, string][] = [
    ['Thông báo', pool.filter(m => m.touch?.channel === 'in_app').length, 'merchant sắp nhận', settings ? `chưa làm sau ${minutes(settings.rules.inAppFollowupMinutes)} thì AI gọi nhắc` : ''],
    ['AI Call Center', pool.filter(m => m.touch?.channel === 'ai_call').length, 'merchant sắp được gọi', 'gọi hướng dẫn, làm giúp nếu merchant kẹt'],
    ['CS', open('TELESALE'), 'merchant đang chờ xử lý', 'gọi merchant nhóm C, nhận ca AI chưa xử lý xong'],
    ['Sale / FO', open('FO'), 'merchant đang chờ xử lý', 'việc cần đến tận điểm bán'],
  ];
  return <>
    <PageTitle title="Điều phối chăm sóc"/>
    <p className="muted mb16">AI phân nhóm A/B/C cho từng merchant và chọn bước chăm sóc kế tiếp theo thứ tự Thông báo → AI Call Center → CS → Sale/FO; merchant nhóm C do CS gọi, AI không gọi chủ động. Ops duyệt các trường hợp cần duyệt và đổi nhóm khi cần.</p>
    {isPending ? <Skeleton/> : !data ? <ErrorState onRetry={() => void refetch()}/> : <>
      <Card className="mb16"><div className="card-body" aria-label="Thứ tự leo thang" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
        {ladder.map(([name, n, unit, hint], i) => <div key={name} className="inline" style={{ alignItems: 'flex-start' }}>
          {i > 0 && <ArrowRight size={16} className="muted" style={{ marginTop: 3 }}/>}
          <div><strong>{name}</strong><div className="mt4"><Badge tone={i === 0 ? 'blue' : i === 1 ? 'purple' : 'gray'}>{n} {unit}</Badge></div><small className="muted">{hint}</small></div>
        </div>)}
      </div></Card>
      <Card><div className="card-body inline wrap">
        <Field label="Tìm merchant"><input value={params.get('q') ?? ''} onChange={e => filter('q', e.target.value)} placeholder="Tên cửa hàng hoặc mã merchant"/></Field>
        <Field label="Nhóm"><Select value={group} options={[['', 'Tất cả'], ...careTypes]} onChange={e => filter('group', e.target.value)}/></Field>
        <Field label="Chặng"><Select value={stage} options={[['', 'Tất cả'], ...Object.entries(stages)]} onChange={e => filter('stage', e.target.value)}/></Field>
        <Field label="Trạng thái điều phối"><Select value={status} options={STATUS} onChange={e => filter('status', e.target.value)}/></Field>
        <Field label="Sắp xếp"><Select value={oldest ? 'old' : ''} options={[['', 'Mới nhận loa trước'], ['old', 'Nhận loa lâu nhất trước']]} onChange={e => filter('sort', e.target.value)}/></Field>
        <label className="inline"><input type="checkbox" checked={onlyNew} onChange={e => filter('new', e.target.checked ? '1' : '')}/> Merchant mới ({NEW_DAYS} ngày)</label>
      </div></Card>
      <div className="section-gap">
        <p className="muted mb16">{items.length} merchant</p>
        {items.length ? <DataTable className="sticky-first" data={items} columns={[
          { id: 'merchant', accessorKey: 'storeName', header: 'Merchant', cell: ({ row: { original: m } }) => <div><MerchantLink m={m}/>{(isNew(m) || m.needsReview) && <div className="inline mt4">{isNew(m) && <Badge tone="green">Mới</Badge>}{m.needsReview && <Badge tone="orange">Cần duyệt</Badge>}</div>}</div> },
          col('group'),
          { accessorKey: 'stage', header: 'Chặng', cell: ({ row }) => <Badge value={row.original.stage}/> },
          { id: 'onboarded', accessorFn: m => m.onboardedAt ?? '', header: 'Ngày nhận loa', cell: ({ row: { original: m } }) => m.onboardedAt ? <span>{date(m.onboardedAt).split(' ').at(-1)}<br/><small className="muted">{relative(m.onboardedAt)}</small></span> : '—' },
          { id: 'next', header: 'Bước tiếp', cell: ({ row: { original: m } }) => m.touch
            ? <span className="inline wrap" style={{ maxWidth: 280, whiteSpace: 'normal' }}><Badge tone={touchChannel[m.touch.channel][1]}>{m.touch.channel === 'in_app' ? 'Thông báo' : touchChannel[m.touch.channel][0]}</Badge>
              {m.touch.channel === 'ai_call' ? <Link className="link" to={'/ai-calls?merchantId=' + encodeURIComponent(m.id)}>{plain(m.touch.reason)}</Link> : plain(m.touch.reason)}</span>
            : m.openHandoffs ? <Badge tone="gray">Đang chuyển người xử lý</Badge> : <span className="muted">{m.skipped ? label(m.skipped) : 'Chưa đến lượt chăm sóc'}</span> },
          col('ai'),
          { id: 'note', header: 'Ghi chú điều phối', cell: ({ row: { original: m } }) => !m.orchestration ? <span className="muted">—</span>
            : m.orchestration.status === 'pending' ? <span className="muted">Đang phân nhóm…</span>
            : <span style={{ display: 'block', maxWidth: 300, whiteSpace: 'normal' }}><Badge tone={m.orchestration.status === 'done' ? 'green' : 'orange'}>{m.orchestration.status === 'done' ? 'AI đã lên kế hoạch' : 'Chạy theo quy tắc nhóm'}</Badge> {plain(m.orchestration.headline ?? m.orchestration.note ?? '')}</span> },
          { id: 'action', header: 'Thao tác', cell: ({ row }) => <CareRouting row={row.original}/> },
        ]}/> : <EmptyState title="Không có merchant khớp bộ lọc" text="Bỏ bớt bộ lọc để xem lại. Merchant mới đăng ký sẽ hiện ở đây ngay sau khi AI phân nhóm."/>}
      </div>
    </>}
  </>;
}
