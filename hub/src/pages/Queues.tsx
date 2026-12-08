import { Link, useSearchParams } from 'react-router-dom';
import { Map as MapIcon, MapPin, Search, Users } from 'lucide-react';
import CaseMap, { type CaseTone } from '../components/CaseMap';
import type { ColumnDef } from '@tanstack/react-table';
import type { HandoffRow } from '@mca/shared';
import { acceptHandoff, useActor, useHandoffs, useMerchants } from '../services/api';
import { date, noShout, now, num, plain, relative } from '../lib/format';
import { useRoleStore } from '../stores';
import { Badge, Button, DataTable, ErrorState, Modal, PageTitle, Skeleton, StoreAvatar, useAction } from '../components/ui';
import Handoffs, { canEditHandoff, resultLabel } from '../components/Handoffs';
import { DateRangeFilter, useDateRange } from '../components/DateRange';
import { PillSelect, SortSelect } from '../components/Filters';
import { UrgencyPill } from '../components/Urgency';
import { rowUrgency } from '../lib/urgency';
import { TERMS } from '../lib/terms';
import { splitAddress } from '../lib/address';

/** CS và Sale/FO: cùng quy tắc với các trang khác — lọc ngày tạo ca, 4 ô số bấm để lọc, thanh tìm/lọc tách khỏi sắp xếp,
 * bảng gọn 2 dòng mỗi ô; bấm một ca mở ngăn chi tiết (hồ sơ AI, insight, nhận / đóng ca).
 * CS = mọi đội ở văn phòng (CS, CS chung, CS thanh toán, Rủi ro, Giữ chân…), Sale/FO = đội đến tận điểm bán — cùng cách chia với Thống kê và Điều phối. */
type View = 'open' | 'waiting' | 'late' | 'done';
const late = (h: HandoffRow) => !h.doneAt && (h.overdue || Date.parse(h.slaDueAt) < now().getTime());
const inView = (h: HandoffRow, v: View) => v === 'done' ? !!h.doneAt : !h.doneAt && (v === 'open' || (v === 'waiting' ? !h.takenAt : late(h)));
const TILES: [View, string, string][] = [
  ['open', 'Đang mở', 'Chưa đóng, gồm cả ca đã có người nhận'],
  ['waiting', 'Chờ nhận', 'Chưa ai nhận, cần nhận sớm'],
  ['late', 'Quá hạn', 'Quá hạn xử lý (SLA), chưa đóng'],
  ['done', 'Đã đóng', 'Kết quả đã ghi vào hồ sơ merchant'],
];
const SORTS: [string, string][] = [['due', 'Hạn gần nhất'], ['new', 'Mới tạo nhất']];
/** "còn 3h 20m" / "quá 45m" / "còn 2 ngày" so với hạn xử lý. */
function left(due: string) {
  const m = Math.round((Date.parse(due) - now().getTime()) / 60000), a = Math.abs(m);
  const t = a >= 1440 ? `${Math.floor(a / 1440)} ngày` : a >= 60 ? `${Math.floor(a / 60)}h${a % 60 ? ` ${a % 60}m` : ''}` : `${a}m`;
  return m < 0 ? `quá ${t}` : `còn ${t}`;
}
/** Màu ghim trên bản đồ: cùng màu chấm trạng thái; ca khẩn chưa đóng cũng đỏ. */
const caseTone = (h: HandoffRow): CaseTone => h.doneAt ? 'gray' : late(h) || h.priority === 'urgent' ? 'red' : h.takenAt ? 'blue' : 'orange';
function Status({ h }: { h: HandoffRow }) {
  const [text, tone, sub]: [string, string, string] = h.doneAt ? ['Đã đóng', 'gray', h.doneResult ? resultLabel(h.doneResult) : date(h.doneAt)]
    : late(h) ? ['Quá hạn', 'red', `${h.takenAt ? 'Đã nhận' : 'Chưa nhận'} · ${left(h.slaDueAt)}`]
    : h.takenAt ? ['Đang xử lý', 'blue', `${plain(h.takenBy) || 'Đã nhận'} · ${left(h.slaDueAt)}`]
    : ['Chờ nhận', 'orange', `Hạn ${left(h.slaDueAt)}`];
  return <span className="cell-2l"><span className="inline orch-status"><span className={`status-dot ${tone}`}/>{text}</span><small className="muted ellipsis" title={sub}>{sub}</small></span>;
}

/** Sale/FO đến tận điểm bán: địa chỉ cửa hàng 2 dòng — số nhà + đường ở trên, phường / quận / tỉnh ở dưới; chưa có địa chỉ đầy đủ thì quận, tỉnh. */
export function AddressCell({ address, fallback = '' }: { address: string | null; fallback?: string }) {
  const a = (address ?? '').trim() || fallback; if (!a) return <span className="muted">—</span>;
  const [top, rest] = splitAddress(a);
  return <span className="cell-2l" title={a}><span className="ellipsis">{top}</span>{rest && <small className="muted ellipsis">{rest}</small>}</span>;
}

export default function Queues({ queue }: { queue: 'TELESALE' | 'FIELD' }) {
  const fo = queue === 'FIELD', title = fo ? TERMS.fieldNav : TERMS.telesaleNav;
  const [params, setParams] = useSearchParams();
  const range = useDateRange();
  const { data, isPending, refetch } = useHandoffs();
  const role = useRoleStore(s => s.role), by = useActor(), { run, pending } = useAction();
  const view: View = (['waiting', 'late', 'done'] as const).find(v => v === params.get('view')) ?? (params.get('tab') === 'done' ? 'done' : 'open');
  const team = params.get('team') ?? '', urgent = params.get('urgent') === '1', q = (params.get('q') ?? '').trim().toLocaleLowerCase('vi');
  const sort = params.get('sort') ?? (view === 'done' ? 'new' : 'due');
  function filter(key: string, value: string) {
    const next = new URLSearchParams(params); next.delete('tab'); if (key !== 'ca') next.delete('trang'); // mở / đóng ngăn chi tiết thì giữ trang
    if (value) next.set(key, value); else next.delete(key);
    setParams(next, { replace: true });
  }
  // Ngày tạo ca áp cho cả 4 ô số lẫn bảng
  const mine = (data?.items ?? []).filter(h => (h.to === 'FO') === fo && range.inRange(h.createdAt));
  const count = (v: View) => mine.filter(h => inView(h, v)).length;
  const teams = [...new Set(mine.map(h => h.team))].sort((a, b) => a.localeCompare(b, 'vi'));
  const items = mine.filter(h => inView(h, view) && (!team || h.team === team) && (!urgent || h.priority === 'urgent')
    && (!q || h.storeName.toLocaleLowerCase('vi').includes(q) || h.merchantId.toLowerCase().includes(q) || plain(h.reason).toLocaleLowerCase('vi').includes(q) || (fo && !!h.address?.toLocaleLowerCase('vi').includes(q))))
    .sort((a, b) => sort === 'new' ? b.createdAt.localeCompare(a.createdAt) : a.slaDueAt.localeCompare(b.slaDueAt) || b.createdAt.localeCompare(a.createdAt));
  const caId = Number(params.get('ca')) || null, selected = caId ? (data?.items ?? []).find(h => h.id === caId) : undefined;
  const open = (h: HandoffRow) => filter('ca', String(h.id));
  const showMap = fo && params.get('map') === '1', merchants = useMerchants().data?.items ?? [], byId = new Map(merchants.map(m => [m.id, m]));
  const urgencyOf = (h: HandoffRow) => { const m = byId.get(h.merchantId); return m ? rowUrgency(m) : undefined; };
  const columns: ColumnDef<HandoffRow>[] = [
    { id: 'merchant', accessorKey: 'storeName', header: 'Merchant', size: fo ? 19 : 20, cell: ({ row: { original: h } }) => <Link className="merchant-link" to={'/merchants/' + h.merchantId} title={noShout(h.storeName)}>
      <StoreAvatar name={h.storeName}/><span className="cell-2l"><strong className="ellipsis">{noShout(h.storeName)}</strong><small className="ellipsis">{h.merchantId}</small></span></Link> },
    ...(fo ? [{ id: 'address', accessorFn: h => h.address ?? '', header: 'Địa chỉ', size: 19, cell: ({ row: { original: h } }) => { const m = byId.get(h.merchantId);
      return <AddressCell address={h.address} fallback={m ? [m.district, m.province].filter(Boolean).join(', ') : ''}/>; } } as ColumnDef<HandoffRow>] : []),
    { id: 'urgency', accessorFn: h => urgencyOf(h)?.display ?? -1, header: 'Mức khẩn', size: 8, cell: ({ row: { original: h } }) => urgencyOf(h) ? <UrgencyPill u={urgencyOf(h)}/> : <span className="muted">—</span> },
    { id: 'issue', header: 'Vấn đề', size: fo ? 24 : 26, cell: ({ row: { original: h } }) => <button type="button" className="cell-btn" title={plain(h.summary)} onClick={() => open(h)}>
      <span className="cell-2l"><strong className="cell-main ellipsis">{h.priority === 'urgent' && !h.doneAt && <span className="urgent-tag">Khẩn</span>}{plain(h.reason)}</strong><small className="muted ellipsis">{plain(h.summary)}</small></span></button> },
    ...(fo ? [] : [{ id: 'team', accessorKey: 'team', header: 'Đội', size: 11, cell: ({ row }) => <span className="ellipsis">{row.original.team}</span> } as ColumnDef<HandoffRow>]),
    { id: 'created', accessorKey: 'createdAt', header: 'Tạo ca', size: fo ? 10 : 11, cell: ({ row: { original: h } }) => <span className="cell-2l"><span>{date(h.createdAt).split(' ').at(-1)}</span><small className="muted">{relative(h.createdAt)}</small></span> },
    { id: 'status', header: 'Trạng thái', size: 14, cell: ({ row }) => <Status h={row.original}/> },
    { id: 'action', header: '', size: 10, cell: ({ row: { original: h } }) => !h.doneAt && !h.takenAt && canEditHandoff(role, h)
      ? <Button small variant="primary" disabled={pending} onClick={() => void run(() => acceptHandoff(h.id, by), `Đã nhận ca · ${noShout(h.storeName)}`)}>Nhận ca</Button>
      : <Button small onClick={() => open(h)}>Xem</Button> },
  ];
  const urgentChip = <button type="button" className={`chip-toggle ${urgent ? 'on' : ''}`} aria-pressed={urgent} onClick={() => filter('urgent', urgent ? '' : '1')}>Chỉ ca khẩn</button>;
  return <>
    <PageTitle title={title} actions={fo && <Button variant={showMap ? 'primary' : 'secondary'} aria-pressed={showMap} onClick={() => filter('map', showMap ? '' : '1')}>
      <MapIcon size={15}/> {showMap ? 'Ẩn bản đồ' : 'Xem ca trên bản đồ'}</Button>}/>
    <div className="queue-toolbar">
      <label className="search-box page-search"><Search size={16}/><input value={params.get('q') ?? ''} onChange={e => filter('q', e.target.value)} placeholder={fo ? 'Tìm theo tên, mã merchant, vấn đề hoặc địa chỉ' : 'Tìm theo tên, mã merchant hoặc vấn đề'} aria-label="Tìm ca"/></label>
      <DateRangeFilter label="Ngày tạo ca" range={range}>
        {!fo && <PillSelect label="Đội" value={team} options={[['', 'Tất cả'], ...teams.map(t => [t, t] as [string, string])]} onChange={v => filter('team', v)}/>}
        {urgentChip}</DateRangeFilter>
    </div>
    {fo && <div className="team-size" aria-label="Quy mô đội Sale/FO (minh họa)">
      <Badge tone="gray">minh họa</Badge>
      <div className="team-size-box"><Users size={18}/><span>Tổng số sale</span><strong>{num(450)}</strong></div>
      <div className="team-size-box"><MapPin size={18}/><span>Tổng số FO</span><strong>{num(10)}</strong></div>
    </div>}
    {isPending ? <Skeleton/> : !data ? <ErrorState onRetry={() => void refetch()}/> : <>
      <div className="stat-tiles section-gap">
        {TILES.map(([k, name, hint]) => <button key={k} type="button" className={`ladder-step ${view === k ? 'on' : ''}`} aria-pressed={view === k} onClick={() => filter('view', k === 'open' ? '' : k)}>
          <span className="ladder-name">{name}</span><strong className={k === 'late' && count(k) ? 'late' : ''}>{num(count(k))} <span className="ladder-unit">ca</span></strong><small>{hint}</small>
        </button>)}
      </div>
      {showMap && <CaseMap cases={items} merchants={merchants} tone={caseTone} onOpen={open}/>}
      <div className="list-head"><span><b>{num(items.length)}</b> ca {TILES.find(t => t[0] === view)![1].toLowerCase()}{range.text && <span className="muted"> · tạo {range.text}</span>}</span>
        <SortSelect value={sort} options={SORTS} onChange={v => filter('sort', v)}/>
      </div>
      <DataTable key={view + sort} className="merchant-table" data={items} columns={columns} pageParam="trang" onRowClick={open}
        empty={view === 'done' ? { title: 'Chưa có ca đã đóng', text: 'Thử chọn khoảng ngày khác.' } : { title: 'Không có ca đang chờ', text: 'Khi AI cần người hỗ trợ, ca mới hiện ở đây kèm hồ sơ cuộc gọi.' }}/>
      {selected && <Modal open drawer onClose={() => filter('ca', '')} title={noShout(selected.storeName)} description={`${selected.team} · tạo ${date(selected.createdAt)}`}>
        <div className="stack">
          <div className="spread"><Status h={selected}/><Link className="link" to={'/merchants/' + selected.merchantId}>Mở hồ sơ merchant →</Link></div>
          <Handoffs items={[selected]} bare/>
        </div>
      </Modal>}
    </>}
  </>;
}
