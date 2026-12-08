import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Search } from 'lucide-react';
import type { ColumnDef } from '@tanstack/react-table';
import type { MerchantRow } from '@mca/shared';
import { useHandoffs, useMerchants, useSettings } from '../services/api';
import { stages } from '../lib/labels';
import { careTypes } from '../lib/careLabels';
import { rowUrgency, URGENCY_GROUP as urgencyLabels } from '../lib/urgency';
import { date, now, num, plain, relative } from '../lib/format';
import { Button, DataTable, ErrorState, PageTitle, Skeleton } from '../components/ui';
import CareRouting from '../components/CareRouting';
import CountUp from '../components/CountUp';
import CareMatrixView, { careMatrix, isIncidentCase as isIncident } from '../components/CareMatrix';
import GroupReview, { ReviewBanner } from '../components/GroupReview';
import { ThresholdHint } from '../components/ThresholdCard';
import { DateRangeFilter, useDateRange } from '../components/DateRange';
import { merchantColumns, NextStep } from './Merchants';
import { PillSelect } from '../components/Filters';
import { StatsTabs } from '../components/SectionTabs';
import { TERMS } from '../lib/terms';
import { GroupLegend } from '../components/GroupPill';

/** Shared Merchant columns picked by key, never by position (the Merchant page may reorder them). No confidence %: hidden everywhere until its formula is decided. */
const col = (key: string) => merchantColumns.find(c => c.id === key || (c as { accessorKey?: string }).accessorKey === key)!;
const STATUS: [string, string][] = [['', 'Tất cả'], ['plan', 'Có bước tiếp theo'], ['review', 'Chờ duyệt khả năng tự xử lý'], ['agent', 'AI đã lên kế hoạch'], ['rule', 'Theo quy tắc khả năng tự xử lý'], ['pending', 'Đang phân nhóm']];
const inStatus = (m: MerchantRow, s: string) => s === 'plan' ? !!m.touch : s === 'review' ? m.needsReview : s === 'agent' ? m.orchestration?.status === 'done'
  : s === 'rule' ? m.orchestration?.status === 'fallback' : s === 'pending' ? m.orchestration?.status === 'pending' : true;

/** Điều phối chăm sóc: thang 4 bước, bước nào cũng bấm để lọc bảng, thanh tìm/lọc tách khỏi sắp xếp, bảng ít cột, ít màu; duyệt nhóm cùng luồng với trang Merchant. */
export default function Orchestrator() {
  const [params, setParams] = useSearchParams();
  const legacy = params.get('tab'); // old links: ?tab=review, ?tab=new / ?new=1 (→ nhận loa 7 ngày)
  const status = params.get('status') ?? (legacy === 'review' ? 'review' : '');
  // Ngày chăm sóc: merchant đang chờ gửi thông báo / chờ AI gọi = hôm nay; còn lại = lần chăm sóc gần nhất.
  // Ở bước CS, Sale/FO thì là ngày tạo ca. Bộ lọc ngày áp cho cả thang 4 bước lẫn bảng.
  const range = useDateRange(), nowIso = now().toISOString();
  const careAt = (m: MerchantRow) => m.touch ? nowIso : m.lastTouchAt ?? m.orchestration?.finishedAt ?? m.orchestration?.createdAt ?? null;
  useEffect(() => {
    if (legacy !== 'new' && params.get('new') !== '1') return;
    const next = new URLSearchParams(params); next.delete('new'); next.delete('tab'); // link cũ "merchant mới": bỏ, bộ lọc ngày giờ là ngày chăm sóc
    setParams(next, { replace: true });
  }, [legacy, params, setParams]);
  const group = params.get('group') ?? '', stage = params.get('stage') ?? '', next = params.get('next') ?? '';
  const kind = params.get('loai') === 'su-co' ? 'incident' : params.get('loai') === 'nuoi-duong' ? 'care' : ''; // tầng trên (case sự cố) / tầng dưới (nuôi dưỡng) của một bước
  const q = (params.get('q') ?? '').trim().toLocaleLowerCase('vi'), oldest = params.get('sort') === 'old';
  const { data, isPending, refetch } = useMerchants(), { data: handoffs } = useHandoffs(), { data: settings } = useSettings(), hours = settings?.rules.callWindow;
  const [reviewing, setReviewing] = useState<{ ids: string[]; start: number } | null>(null);
  function filter(key: string, value: string) {
    const nextParams = new URLSearchParams(params); nextParams.delete('tab'); nextParams.delete('trang');
    if (legacy === 'review' && key !== 'status' && !nextParams.has('status')) nextParams.set('status', 'review');
    if (value) nextParams.set(key, value); else nextParams.delete(key);
    setParams(nextParams, { replace: true });
  }
  /** Bấm một tầng của một bước: lọc bảng theo bước + loại case; bấm lại tầng đang chọn để bỏ lọc. */
  function pick(key: string, k: 'incident' | 'care') {
    const nextParams = new URLSearchParams(params); nextParams.delete('tab'); nextParams.delete('trang');
    if (next === key && kind === k) { nextParams.delete('next'); nextParams.delete('loai'); }
    else { nextParams.set('next', key); nextParams.set('loai', k === 'incident' ? 'su-co' : 'nuoi-duong'); }
    setParams(nextParams, { replace: true });
  }
  // Bộ lọc ngày nhận loa áp cho cả thang 4 bước lẫn bảng (giống Thống kê: chọn khoảng ngày thì mọi số nhảy theo); cách đếm dùng chung với popup sau khi duyệt sự cố
  const all = data?.items ?? [];
  const { pool, waiting, steps } = careMatrix(all, handoffs?.items ?? [], settings?.rules.inAppFollowupMinutes, { care: m => range.inRange(careAt(m)), handoff: h => range.inRange(h.createdAt) });
  const desk = next === 'cs' || next === 'fo' ? waiting[next] : null;
  const dayOf = (m: MerchantRow) => desk?.get(m.id)?.createdAt ?? careAt(m) ?? '';
  const items = (desk ? all.filter(m => desk.has(m.id)) : pool).filter(m => inStatus(m, status) && (!group || rowUrgency(m)?.group === group) && (!stage || m.stage === stage)
    && (desk || !next || m.touch?.channel === next) && (!kind || (kind === 'incident') === isIncident(m)) && (!q || m.storeName.toLocaleLowerCase('vi').includes(q) || m.id.toLowerCase().includes(q)))
    .sort((a, b) => (oldest ? 1 : -1) * dayOf(a).localeCompare(dayOf(b)) || a.id.localeCompare(b.id));
  const startReview = (id?: string) => { const ids = items.filter(m => m.needsReview).map(m => m.id); if (ids.length) setReviewing({ ids, start: Math.max(0, id ? ids.indexOf(id) : 0) }); };
  // số case sự cố đã thấy được nhớ theo bước + khoảng ngày (lọc khác thì hiện thẳng, không đếm)
  const countId = (step: string) => `orch.incident.${step}.${range.preset}.${range.from ?? ''}.${range.to ?? ''}`;
  const columns: ColumnDef<MerchantRow>[] = [
    { ...col('merchant'), size: 21 },
    { ...col('urgency'), size: 8 }, // mức khẩn: điểm khẩn thật (UrgencyPill)
    { ...col('group'), size: 11 }, // khả năng tự xử lý, bằng chữ
    { ...col('stage'), size: 11 },
    // Một cột thay cho "Ngày chăm sóc" + "Bước tiếp theo": điều khác nhau giữa các dòng (lý do) lên trước, kênh + giờ dự kiến bên dưới
    { id: 'next', accessorFn: dayOf, header: desk ? 'Ca đang chờ' : 'Việc tiếp theo', size: 24, cell: ({ row: { original: m } }) => {
      const h = desk?.get(m.id);
      if (h) { const late = Date.parse(h.slaDueAt) < now().getTime();
        return <span className="cell-2l" title={plain(h.reason)}><strong className="cell-main ellipsis">{plain(h.reason)}</strong>
          <small className={late ? 'warning-text' : 'muted'}>{h.team}{h.takenAt ? ' đã nhận' : ' chờ nhận'} · {late ? 'quá hạn ' : 'hạn '}{date(h.slaDueAt)}</small></span>; }
      if (m.touch) { const why = plain(m.touch.reason), call = m.touch.channel === 'ai_call';
        const until = call ? (isIncident(m) ? hours?.endHour ?? 21 : hours?.careEndHour ?? 17) : null;
        return <span className="cell-2l" title={why}><strong className="cell-main ellipsis">{why}</strong>
          <small className="muted">{call ? 'AI gọi' : 'Gửi thông báo'} · hôm nay{until ? `, trước ${until}:00` : ''}</small></span>; }
      const at = careAt(m);
      if (m.openTeams.length || m.openHandoffs || !at) return <NextStep m={m} idle="Chưa đến lượt chăm sóc"/>;
      return <span className="cell-2l"><span className="muted">Chưa đến lượt chăm sóc</span><small className="muted">Chăm sóc lần cuối {relative(at)}</small></span>; } },
    { id: 'action', header: '', size: 16, cell: ({ row: { original: m } }) => m.needsReview
      ? <Button small variant="primary" onClick={() => startReview(m.id)}>Duyệt khả năng tự xử lý</Button> : <CareRouting row={m}/> },
  ];
  return <>
    <PageTitle title="Thống kê"/>
    <StatsTabs value="orchestrator"/>{/* Điều phối chăm sóc là tab con của Thống kê */}
    <p className="tab-desc">{TERMS.orchestratorHint}</p>
    <div className="queue-toolbar">
      <label className="search-box page-search"><Search size={16}/><input value={params.get('q') ?? ''} onChange={e => filter('q', e.target.value)} placeholder="Tìm theo tên hoặc mã merchant" aria-label="Tìm merchant"/></label>
      <DateRangeFilter label="Ngày chăm sóc" range={range}>
        <PillSelect label="Mức khẩn" value={group} options={[['', 'Tất cả'], ...careTypes.map(g => [g, `${g} · ${urgencyLabels[g]}`] as [string, string])]} onChange={v => filter('group', v)}/>
        <PillSelect label="Chặng" value={stage} options={[['', 'Tất cả'], ...Object.entries(stages)]} onChange={v => filter('stage', v)}/>
        <PillSelect label="Điều phối" value={status} options={STATUS} onChange={v => filter('status', v)}/>
      </DateRangeFilter>
    </div>
    {isPending ? <Skeleton/> : !data ? <ErrorState onRetry={() => void refetch()}/> : <>
      {/* 4 bước leo thang theo cột; 2 hàng: case sự cố (đỏ) và chăm sóc nuôi dưỡng. Bấm một ô để lọc bảng theo bước + loại case. */}
      <CareMatrixView className="section-gap" steps={steps} cell={(s, t) => { const on = next === s.key && (!kind || kind === t.key);
        return <button type="button" className={`care-matrix-cell ${on ? 'on' : ''}`} aria-pressed={on} aria-label={`${s.name} · ${t.label}: ${s.n[t.key]} merchant`} onClick={() => pick(s.key, t.key)}>
          <strong>{t.key === 'incident' // sự cố mới: số nhấp nháy, tăng dần trong 10 giây
            ? <CountUp key={countId(s.key)} id={countId(s.key)} value={s.n.incident}/> : num(s.n[t.key])}</strong>
        </button>; }}/>
      <GroupLegend/>
      {status === 'review' && <ReviewBanner count={items.filter(m => m.needsReview).length} auditCount={items.filter(m => m.needsReview && m.reviewAudit).length} hint={<ThresholdHint/>} onStart={() => startReview()}/>}
      <DataTable key={oldest ? 'old' : 'new'} className="sticky-first merchant-table" data={items} columns={columns} pageParam="trang" rowOpen={false}
        empty={{ title: 'Không có merchant khớp bộ lọc', text: 'Bỏ bớt bộ lọc để xem lại. Merchant mới đăng ký sẽ hiện ở đây ngay sau khi AI chấm khả năng tự xử lý.' }}/>
      {reviewing && <GroupReview ids={reviewing.ids} start={reviewing.start} onClose={() => setReviewing(null)}/>}
    </>}
  </>;
}
