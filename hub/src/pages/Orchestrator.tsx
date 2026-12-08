import { Fragment, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertTriangle, ArrowRight, Search, Sprout } from 'lucide-react';
import type { ColumnDef } from '@tanstack/react-table';
import type { HandoffRow, MerchantRow } from '@mca/shared';
import { useHandoffs, useMerchants, useSettings } from '../services/api';
import { stages } from '../lib/labels';
import { careTypes } from '../lib/careLabels';
import { date, minutes, now, num, relative } from '../lib/format';
import { Button, DataTable, ErrorState, PageTitle, Skeleton } from '../components/ui';
import CareRouting from '../components/CareRouting';
import CountUp from '../components/CountUp';
import GroupReview, { ReviewBanner } from '../components/GroupReview';
import { ThresholdHint } from '../components/ThresholdCard';
import { DateRangeFilter, useDateRange } from '../components/DateRange';
import { merchantColumns, NextStep } from './Merchants';
import { PillSelect } from '../components/Filters';

/** Shared Merchant columns picked by key, never by position (the Merchant page may reorder them). No confidence %: hidden everywhere until its formula is decided. */
const col = (key: string) => merchantColumns.find(c => c.id === key || (c as { accessorKey?: string }).accessorKey === key)!;
const STATUS: [string, string][] = [['', 'Tất cả'], ['plan', 'Có bước tiếp theo'], ['review', 'Chờ duyệt nhóm'], ['agent', 'AI đã lên kế hoạch'], ['rule', 'Theo quy tắc nhóm'], ['pending', 'Đang phân nhóm']];
const NEW_DAYS = 7, DAY = 86_400_000;
/** Merchant nhận loa trong 7 ngày luôn có mặt ở trang này, kể cả khi chưa có bước chăm sóc nào. */
const isNew = (m: MerchantRow) => !!m.onboardedAt && now().getTime() - Date.parse(m.onboardedAt) <= NEW_DAYS * DAY;
const isIncident = (m: MerchantRow) => !!m.openIncidentId;
const TIERS = [{ key: 'incident', label: 'Case sự cố', Icon: AlertTriangle }, { key: 'care', label: 'Chăm sóc nuôi dưỡng', Icon: Sprout }] as const;
const inStatus = (m: MerchantRow, s: string) => s === 'plan' ? !!m.touch : s === 'review' ? m.needsReview : s === 'agent' ? m.orchestration?.status === 'done'
  : s === 'rule' ? m.orchestration?.status === 'fallback' : s === 'pending' ? m.orchestration?.status === 'pending' : true;

/** Điều phối chăm sóc: thang 4 bước, bước nào cũng bấm để lọc bảng, thanh tìm/lọc tách khỏi sắp xếp, bảng ít cột, ít màu; duyệt nhóm cùng luồng với trang Merchant. */
export default function Orchestrator() {
  const [params, setParams] = useSearchParams();
  const legacy = params.get('tab'); // old links: ?tab=review, ?tab=new / ?new=1 (→ nhận loa 7 ngày)
  const status = params.get('status') ?? (legacy === 'review' ? 'review' : '');
  // Ngày chăm sóc: merchant đang chờ gửi thông báo / chờ AI gọi = hôm nay; còn lại = lần chăm sóc gần nhất.
  // Ở bước CS, Sale/FO thì là ngày tạo ca. Bộ lọc ngày áp cho cả thang 4 bước lẫn bảng.
  const range = useDateRange(undefined, 'today'), nowIso = now().toISOString();
  const careAt = (m: MerchantRow) => m.touch ? nowIso : m.lastTouchAt ?? m.orchestration?.finishedAt ?? m.orchestration?.createdAt ?? null;
  useEffect(() => {
    if (legacy !== 'new' && params.get('new') !== '1') return;
    const next = new URLSearchParams(params); next.delete('new'); next.delete('tab'); // link cũ "merchant mới": bỏ, bộ lọc ngày giờ là ngày chăm sóc
    setParams(next, { replace: true });
  }, [legacy, params, setParams]);
  const group = params.get('group') ?? '', stage = params.get('stage') ?? '', next = params.get('next') ?? '';
  const kind = params.get('loai') === 'su-co' ? 'incident' : params.get('loai') === 'nuoi-duong' ? 'care' : ''; // tầng trên (case sự cố) / tầng dưới (nuôi dưỡng) của một bước
  const q = (params.get('q') ?? '').trim().toLocaleLowerCase('vi'), oldest = params.get('sort') === 'old';
  const { data, isPending, refetch } = useMerchants(), { data: handoffs } = useHandoffs(), { data: settings } = useSettings();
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
  // Bộ lọc ngày nhận loa áp cho cả thang 4 bước lẫn bảng (giống Thống kê: chọn khoảng ngày thì mọi số nhảy theo)
  const all = data?.items ?? [], pool = all.filter(m => (m.touch || m.needsReview || m.orchestration || isNew(m)) && range.inRange(careAt(m)));
  // Ca đang chờ người, theo merchant: CS = mọi đội ở văn phòng (CS, CS thanh toán, Rủi ro, Giữ chân…), Sale/FO = đội tận điểm bán (cùng cách chia ở Thống kê)
  const waiting = { cs: new Map<string, HandoffRow>(), fo: new Map<string, HandoffRow>() };
  for (const h of handoffs?.items ?? []) if (!h.doneAt && range.inRange(h.createdAt)) { const w = waiting[h.to === 'FO' ? 'fo' : 'cs'], o = w.get(h.merchantId); if (!o || h.slaDueAt < o.slaDueAt) w.set(h.merchantId, h); }
  const desk = next === 'cs' || next === 'fo' ? waiting[next] : null;
  const dayOf = (m: MerchantRow) => desk?.get(m.id)?.createdAt ?? careAt(m) ?? '';
  const items = (desk ? all.filter(m => desk.has(m.id)) : pool).filter(m => inStatus(m, status) && (!group || m.group === group) && (!stage || m.stage === stage)
    && (desk || !next || m.touch?.channel === next) && (!kind || (kind === 'incident') === isIncident(m)) && (!q || m.storeName.toLocaleLowerCase('vi').includes(q) || m.id.toLowerCase().includes(q)))
    .sort((a, b) => (oldest ? 1 : -1) * dayOf(a).localeCompare(dayOf(b)) || a.id.localeCompare(b.id));
  const startReview = (id?: string) => { const ids = items.filter(m => m.needsReview).map(m => m.id); if (ids.length) setReviewing({ ids, start: Math.max(0, id ? ids.indexOf(id) : 0) }); };
  // Case sự cố = merchant đang bị một sự cố mở ảnh hưởng; còn lại là chăm sóc nuôi dưỡng
  const byId = new Map(all.map(m => [m.id, m]));
  const split = (ms: (MerchantRow | undefined)[]) => { const incident = ms.filter(m => m && isIncident(m)).length; return { incident, care: ms.length - incident }; };
  const steps: { key: string; name: string; n: { incident: number; care: number }; unit: string; hint: string }[] = [
    { key: 'in_app', name: 'Thông báo', n: split(pool.filter(m => m.touch?.channel === 'in_app')), unit: 'merchant sắp nhận', hint: settings ? `Chưa làm sau ${minutes(settings.rules.inAppFollowupMinutes)} thì AI gọi nhắc` : 'Merchant tự làm theo hướng dẫn' },
    { key: 'ai_call', name: 'AI Call Center', n: split(pool.filter(m => m.touch?.channel === 'ai_call')), unit: 'merchant sắp được gọi', hint: 'Gọi hướng dẫn, làm giúp nếu merchant kẹt' },
    { key: 'cs', name: 'CS/Telesale', n: split([...waiting.cs.keys()].map(id => byId.get(id))), unit: 'merchant chờ xử lý', hint: 'Các đội CS nhận ca AI chưa xử lý xong' },
    { key: 'fo', name: 'Sale / FO', n: split([...waiting.fo.keys()].map(id => byId.get(id))), unit: 'merchant chờ xử lý', hint: 'Việc cần đến tận điểm bán' },
  ];
  // số case sự cố đã thấy được nhớ theo bước + khoảng ngày (lọc khác thì hiện thẳng, không đếm)
  const countId = (step: string) => `orch.incident.${step}.${range.preset}.${range.from ?? ''}.${range.to ?? ''}`;
  const columns: ColumnDef<MerchantRow>[] = [
    { ...col('merchant'), size: 22 },
    { ...col('group'), size: 7 },
    { ...col('stage'), size: 11 },
    { id: 'care', accessorFn: dayOf, header: desk ? 'Tạo ca' : 'Ngày chăm sóc', size: 10, cell: ({ row: { original: m } }) => { const h = desk?.get(m.id), at = h?.createdAt ?? careAt(m);
      return !at ? <span className="muted">Chưa chăm sóc</span> : !h && m.touch ? <span className="cell-2l"><span>Hôm nay</span><small className="muted">{m.touch.channel === 'ai_call' ? 'chờ AI gọi' : 'chờ gửi thông báo'}</small></span>
        : <span className="cell-2l"><span>{date(at).split(' ').at(-1)}</span><small className="muted">{relative(at)}</small></span>; } },
    { id: 'next', header: desk ? 'Đang chờ' : 'Bước tiếp theo', size: 21, cell: ({ row }) => { const h = desk?.get(row.original.id);
      return h ? <span className="cell-2l"><strong className="cell-main">{h.team} xử lý</strong><small className={Date.parse(h.slaDueAt) < now().getTime() ? 'warning-text' : 'muted'}>{h.takenAt ? 'Đã nhận ca · ' : ''}{Date.parse(h.slaDueAt) < now().getTime() ? 'Quá hạn ' : 'Hạn '}{date(h.slaDueAt)}</small></span>
        : <NextStep m={row.original} idle="Chưa đến lượt chăm sóc"/>; } },
    { id: 'action', header: '', size: 12, cell: ({ row: { original: m } }) => m.needsReview
      ? <Button small variant="primary" onClick={() => startReview(m.id)}>Duyệt nhóm</Button> : <CareRouting row={m}/> },
  ];
  return <>
    <PageTitle title="Điều phối chăm sóc (agent tổng)"/>
    <div className="queue-toolbar">
      <label className="search-box page-search"><Search size={16}/><input value={params.get('q') ?? ''} onChange={e => filter('q', e.target.value)} placeholder="Tìm theo tên hoặc mã merchant" aria-label="Tìm merchant"/></label>
      <DateRangeFilter label="Ngày chăm sóc" range={range}>
        <PillSelect label="Nhóm" value={group} options={[['', 'Tất cả'], ...careTypes.map(g => [g, g] as [string, string])]} onChange={v => filter('group', v)}/>
        <PillSelect label="Chặng" value={stage} options={[['', 'Tất cả'], ...Object.entries(stages)]} onChange={v => filter('stage', v)}/>
        <PillSelect label="Điều phối" value={status} options={STATUS} onChange={v => filter('status', v)}/>
      </DateRangeFilter>
    </div>
    <p className="muted mb16">AI chọn bước chăm sóc kế tiếp cho từng merchant theo thứ tự dưới đây.</p>
    {isPending ? <Skeleton/> : !data ? <ErrorState onRetry={() => void refetch()}/> : <>
      {/* 4 bước leo thang theo cột; 2 hàng: case sự cố (đỏ) và chăm sóc nuôi dưỡng. Bấm một ô để lọc bảng theo bước + loại case. */}
      <div className="care-matrix section-gap" role="group" aria-label="Thứ tự leo thang">
        <div className="care-matrix-row head">
          <span/>
          {steps.map((s, i) => <Fragment key={s.key}>{i > 0 && <ArrowRight className="ladder-arrow" size={16} aria-hidden/>}
            <span className="care-matrix-step"><span className="ladder-name">{s.name}</span><span className="ladder-unit">{s.unit}</span><small>{s.hint}</small></span>
          </Fragment>)}
        </div>
        {TIERS.map(t => <div key={t.key} className={`care-matrix-row ${t.key}`}>
          <span className="care-matrix-label"><t.Icon size={15}/>{t.label}</span>
          {steps.map((s, i) => { const on = next === s.key && (!kind || kind === t.key);
            return <Fragment key={s.key}>{i > 0 && <span aria-hidden/>}
              <button type="button" className={`care-matrix-cell ${on ? 'on' : ''}`} aria-pressed={on} aria-label={`${s.name} · ${t.label}: ${s.n[t.key]} merchant`} onClick={() => pick(s.key, t.key)}>
                <strong>{t.key === 'incident' // sự cố mới: số nhấp nháy, tăng dần trong 10 giây
                  ? <CountUp key={countId(s.key)} id={countId(s.key)} value={s.n.incident}/> : num(s.n[t.key])}</strong>
              </button>
            </Fragment>; })}
        </div>)}
      </div>
      {status === 'review' && <ReviewBanner count={items.filter(m => m.needsReview).length} auditCount={items.filter(m => m.needsReview && m.reviewAudit).length} hint={<ThresholdHint/>} onStart={() => startReview()}/>}
      <DataTable key={oldest ? 'old' : 'new'} className="sticky-first merchant-table" data={items} columns={columns} pageParam="trang"
        empty={{ title: 'Không có merchant khớp bộ lọc', text: 'Bỏ bớt bộ lọc để xem lại. Merchant mới đăng ký sẽ hiện ở đây ngay sau khi AI phân nhóm.' }}/>
      {reviewing && <GroupReview ids={reviewing.ids} start={reviewing.start} onClose={() => setReviewing(null)}/>}
    </>}
  </>;
}
