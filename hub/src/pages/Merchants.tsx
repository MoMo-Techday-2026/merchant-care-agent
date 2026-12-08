import { Link, useParams, useSearchParams } from 'react-router-dom';
import { LoaderCircle, Search } from 'lucide-react';
import type { Group, MerchantRow, AuditRow, TouchpointView, Merchant360, TimelineCase } from '@mca/shared';
import type { ColumnDef } from '@tanstack/react-table';
import { useMerchant, useMerchants, useMerchantTimeline } from '../services/api';
import { CAPABILITY, careLabels, careTypes, confidenceText, groupText } from '../lib/careLabels';
import { rowUrgency } from '../lib/urgency';
import { UrgencyCard, UrgencyPill } from '../components/Urgency';
import GroupPill, { GroupLegend } from '../components/GroupPill';
import GroupTrend from '../components/GroupTrend';
import { auditValue, date, noShout, num, pct, plain, relative } from '../lib/format';
import { label, MERCHANT_TAB_ALIAS, merchantTabs, stages } from '../lib/labels';
import { Badge, Button, Card, DataTable, EmptyState, ErrorState, Field, MerchantLink, PageTitle, Select, Skeleton, Tabs, StoreAvatar } from '../components/ui';
import { closedNote, deviceNote, MISMATCH_TEXT } from '../lib/deviceConfirm';
import CareRouting, { VerifyLock } from '../components/CareRouting';
import CareSummary from '../components/CareSummary';
import ScheduleCall from '../components/ScheduleCall';
import Handoffs from '../components/Handoffs';
import OrchestrationNote from '../components/OrchestrationNote';
import GroupReview, { AuditTag, ReviewBanner } from '../components/GroupReview';
import { ThresholdHint } from '../components/ThresholdCard';
import { backTo, RETURNING } from '../lib/backTo';
import { PillSelect, SortSelect } from '../components/Filters';
import { useState } from 'react';

/** Danh sách Merchant: mỗi dòng một hàng chữ, ít màu. Chi tiết đầy đủ ở hồ sơ 360; chữ dài cắt bớt, rê chuột để xem đủ. */
function MerchantCell({ m }: { m: MerchantRow }) {
  const area = [m.district, m.province].filter(Boolean).join(', ');
  return <Link title={`${noShout(m.storeName)} · ${area}`} className="merchant-link" to={`/merchants/${m.id}`}>
    <StoreAvatar name={m.storeName} industry={m.industry}/>
    <span className="cell-2l"><strong className="ellipsis">{noShout(m.storeName)}</strong><small className="ellipsis">{m.needsReview && m.reviewAudit && <AuditTag compact/>}{m.id} · {area}</small></span>
  </Link>;
}
/** Những điều cần để ý, ưu tiên từ trên xuống; hiện điều đầu tiên, phần còn lại ở số +n. */
function attention(m: MerchantRow): [string, 'red' | 'orange'][] {
  return [
    deviceNote(m).mismatch && ['Lệch dữ liệu', 'red'],
    m.openIncidentId && ['Đang có sự cố', 'red'],
    m.needsReview && ['Chờ duyệt khả năng tự xử lý', 'orange'],
    m.openHandoffs > 0 && [`${m.openHandoffs} việc chờ người`, 'orange'],
    m.orchestration?.status === 'pending' && ['Đang chấm khả năng tự xử lý', 'orange'],
    ...m.flags.filter(f => f !== 'INCIDENT_AFFECTED').map(f => [label(f), 'orange']),
  ].filter(Boolean) as [string, 'red' | 'orange'][];
}
/** Bước tiếp theo: kênh đậm ở dòng trên, lý do mờ ở dòng dưới (trang Merchant và Điều phối dùng chung). */
export function NextStep({ m, idle = '—' }: { m: MerchantRow; idle?: string }) {
  if (m.touch) {
    const why = plain(m.touch.reason), call = m.touch.channel === 'ai_call';
    const body = <span className="cell-2l" title={why}><strong className="cell-main">{call ? 'AI gọi' : 'Gửi thông báo'}</strong><small className="muted ellipsis">{why}</small></span>;
    return body; // chỉ hiển thị: muốn thao tác thì mở hồ sơ merchant
  }
  if (m.openTeams.length) return <span className="cell-2l"><strong className="cell-main">Chờ {m.openTeams.map(t => t.team).join(', ')} xử lý</strong><small className="muted">hạn {date(m.openTeams[0]!.dueAt)}</small></span>;
  if (m.openHandoffs) return <strong className="cell-main">Đang chờ người xử lý</strong>;
  return <span className="muted ellipsis">{m.skipped ? label(m.skipped) : idle}</span>;
}

export const merchantColumns: ColumnDef<MerchantRow>[] = [
  // size = % chiều rộng bảng (DataTable đọc khi bảng có class merchant-table)
  { id:'merchant', accessorKey:'storeName', header:'Merchant', size:19, cell:({row})=><MerchantCell m={row.original}/> },
  // sort key: the score; no score sorts last
  { id:'urgency', accessorFn:m=>rowUrgency(m)?.display ?? -1, header:'Mức khẩn', size:8, cell:({row:{original:m}})=>rowUrgency(m) ? <UrgencyPill u={rowUrgency(m)}/> : <span className="muted">—</span> },
  { accessorKey:'group', header:CAPABILITY, size:12, cell:({row:{original:m}})=><GroupPill m={m} detail={`${label(m.rule)} · ${confidenceText(m.confidence).toLowerCase()}`}/> },
  { accessorKey:'stage', header:'Chặng', size:10, cell:({row})=><span className="ellipsis narrow">{stages[row.original.stage] ?? row.original.stage}</span> },
  { id:'ai', accessorFn:m=>m.updatedAt ?? '', header:'Hoạt động gần nhất', size:18, cell:({row:{original:m}})=>{ const t = plain(m.aiNote?.text) || 'Chưa có hoạt động';
    return <span className="cell-2l"><span className="ellipsis" title={t}>{t}</span><small className="muted">{m.aiNote?.at ? relative(m.aiNote.at) : m.createdAt ? `Tạo ${relative(m.createdAt).toLowerCase()}` : '—'}</small></span>; } },
  { id:'touch', header:'Bước tiếp theo', size:14, cell:({row})=><NextStep m={row.original}/> },
  { id:'transactions', accessorFn:m=>m.stats.txn7d, header:'GD 7 ngày', size:7, cell:({row})=><span className="num-cell">{num(row.original.stats.txn7d)}</span> },
  { id:'attention', header:'Cần chú ý', size:12, cell:({row})=>{ const a = attention(row.original);
    return a.length ? <span className="attn" title={a.map(x => x[0]).join(' · ')}><i className={a[0]![1]}/><span className="ellipsis">{a[0]![0]}</span>{a.length > 1 && <small className="muted">+{a.length - 1}</small>}</span> : <span className="muted">—</span>; } },
];



/** Danh sách merchant nay là tab Mức khẩn trong Dữ liệu merchant; /merchants chuyển về đây. */
export const MERCHANT_LIST = '/master-data?tab=urgent';
const SORTS: [string, string][] = [['updated', 'Cập nhật gần nhất'], ['created', 'Tạo gần nhất']];
/** Danh sách merchant; `embedded` = nằm trong tab của Dữ liệu merchant (trang đó có tiêu đề riêng).
 * `urgency` (tab Mức khẩn): biểu đồ số merchant theo mức khẩn 30 ngày ở đầu trang. 3 box mức khẩn (A Khẩn đỏ · B Cần theo dõi cam · C Ổn định xanh biển)
 * lọc theo điểm khẩn (`?muc=`), bộ lọc Khả năng tự xử lý vẫn theo nhãn cũ (`?careType=`). */
export default function Merchants({ embedded = false, urgency = false }: { embedded?: boolean; urgency?: boolean }) {
  const [params, setParams] = useSearchParams();
  const group = careTypes.find(g=>g===params.get('careType')), urgent = careTypes.find(g=>g===params.get('muc'));
  const review = params.get('review') === '1';
  const q = params.get('q') ?? '';
  const stage = params.get('stage') ?? '';
  const sort = params.get('sort') === 'created' ? 'created' : 'updated';
  const { data, isPending, refetch } = useMerchants({ group, review, q });
  function filter(key: string, value: string) {
    const next = new URLSearchParams(params); next.delete('trang'); // đổi bộ lọc thì về trang 1
    if (value) next.set(key, value); else next.delete(key);
    setParams(next, {replace:true});
  }
  const key = (m: MerchantRow) => (sort === 'created' ? m.createdAt : m.updatedAt) ?? '';
  const items = (data?.items.filter(m=>(!stage || m.stage===stage) && (!urgent || rowUrgency(m)?.group===urgent)) ?? []).sort((a, b) => key(b).localeCompare(key(a)) || a.storeName.localeCompare(b.storeName, 'vi'));
  // Chờ duyệt khả năng tự xử lý: cột "Cần chú ý" đổi thành nút Duyệt; duyệt liền một mạch theo thứ tự đang hiện
  const [reviewing, setReviewing] = useState<{ ids: string[]; start: number } | null>(null);
  const startReview = (id?: string) => { const ids = items.filter(m => m.needsReview).map(m => m.id); if (ids.length) setReviewing({ ids, start: Math.max(0, id ? ids.indexOf(id) : 0) }); };
  const columns = review ? merchantColumns.map(c => c.id === 'attention' ? { id: 'review', header: '', size: 13, cell: ({ row }: { row: { original: MerchantRow } }) => row.original.needsReview
    ? <Button small variant="primary" onClick={() => startReview(row.original.id)}>Duyệt khả năng tự xử lý</Button> : <span className="muted">Đã duyệt</span> } as ColumnDef<MerchantRow> : c) : merchantColumns;
  return <>
    {!embedded && <PageTitle title="Merchant"/>}
    {urgency && <div className="urgent-top">{/* tab Mức khẩn: biểu đồ số merchant A / B / C theo ngày, bên cạnh là avatar + 3 box mức khẩn (bấm để lọc bảng) */}
      <GroupTrend/>
      <Card className="group-flow-card"><div className="card-body">
        <GroupLegend boxes value={urgent ?? ''} onPick={g=>filter('muc',g)}/>
        <small className="group-flow-note">Bấm một mức khẩn để chỉ xem merchant mức đó ở bảng bên dưới; bấm lại để xem tất cả.</small>
      </div></Card>
    </div>}
    {/* Tìm và lọc ở thanh công cụ; sắp xếp đặt ngay trên bảng */}
    <div className="list-toolbar">
      <label className="search-box"><Search size={16}/><input value={q} onChange={e=>filter('q',e.target.value)} placeholder="Tìm theo tên, mã merchant hoặc số điện thoại" aria-label="Tìm merchant"/></label>
      <div className="toolbar-filters">
        <PillSelect label={CAPABILITY} value={group ?? ''} options={[['', 'Tất cả'], ...careTypes.map(g => [g, careLabels[g]] as [string, string])]} onChange={v=>filter('careType',v)}/>
        <PillSelect label="Chặng" value={stage} options={[['', 'Tất cả'], ...Object.entries(stages)]} onChange={v=>filter('stage',v)}/>
        <button type="button" className={`chip-toggle ${review ? 'on' : ''}`} aria-pressed={review} onClick={()=>filter('review', review ? '' : '1')}>Chờ duyệt khả năng tự xử lý</button>
      </div>
    </div>
    <div>{isPending ? <Skeleton/> : !data ? <ErrorState onRetry={()=>void refetch()}/> : <>
      {items.some(m=>m.orchestration?.status==='pending') && <div className="notice info mb16" role="status"><LoaderCircle className="spin" size={16}/>Lên kế hoạch chăm sóc đang chấm khả năng tự xử lý…</div>}
      {review && <ReviewBanner count={items.filter(m => m.needsReview).length} auditCount={items.filter(m => m.needsReview && m.reviewAudit).length} hint={<ThresholdHint/>} onStart={() => startReview()}/>}
      <div className="list-head"><span><b>{num(items.length)}</b> merchant</span>
        <SortSelect value={sort} options={SORTS} onChange={v=>filter('sort', v === 'updated' ? '' : v)}/>
      </div>
      {!urgency && <GroupLegend boxes value={urgent ?? ''} onPick={g=>filter('muc',g)}/>}{/* 3 box mức khẩn A Khẩn / B Cần theo dõi / C Ổn định, lọc theo điểm khẩn (tab Mức khẩn: nằm cạnh biểu đồ ở đầu trang) */}
      <DataTable key={sort + (review ? 'r' : '')} className="sticky-first merchant-table num-col-7" data={items} columns={columns} pageParam="trang" empty={review ? {title:'Không còn merchant chờ duyệt khả năng tự xử lý',text:'Mọi merchant đã có khả năng tự xử lý chắc chắn.'} : {title:'Không có merchant phù hợp',text:'Thử đổi từ khóa hoặc bộ lọc.'}}/>
      {reviewing && <GroupReview ids={reviewing.ids} start={reviewing.start} onClose={() => setReviewing(null)}/>}
    </>}</div>
  </>;
}

/** Chấm màu cho tình trạng: đỏ = sắp mất merchant, cam = đang có vấn đề, xám = ghi chú. */
const flagDot = (f: string) => f === 'CHURN_INTENT' ? 'red' : /COMPLAINT|INCIDENT|REPEATED|SUSPENDED/.test(f) ? 'orange' : 'gray';
/** Tab Hành trình: trên là các mốc của merchant, dưới là từng lần chăm sóc (mới nhất trước), bên trong đọc từ trên xuống theo thời gian. */
const STATUS_TEXT: Record<TimelineCase['status'], [string, string]> = { done: ['Xong', 'green'], open: ['Chưa xong', 'orange'], watch: ['Đang theo dõi', 'blue'] };
/** "11:10 29/11/2026" → "29/11 11:10". */
const shortTime = (d: string) => { const [t = '', day = ''] = date(d).split(' '); return `${day.slice(0, 5)} ${t}`; };
function Journey({ v, onCall }: { v: Merchant360; onCall: (id: string) => void }) {
  const { data, isPending } = useMerchantTimeline(v.row.id, true);
  const lc = v.merchant.lifecycle, stage = v.row.stage, open = v.handoffs.filter(h => !h.doneAt); // ca đang chờ người: giữ hồ sơ + nút nhận/đóng ca ngay trong hồ sơ merchant
  const marks: [string, string | undefined][] = [['Mua loa', lc.purchasedAt], ['Nhận loa', lc.deliveredAt], ['Gắn loa vào cửa hàng', lc.mappedAt], ['Giao dịch đầu tiên', lc.firstTxnAt]];
  return <>
    <Card title="Các mốc của merchant"><div className="card-body">
      <ol className="milestones">
        {marks.map(([t, at]) => <li key={t} className={at ? 'done' : 'todo'}><i/><strong>{t}</strong><small>{at ? date(at).split(' ').at(-1) : 'Chưa có'}</small></li>)}
        <li className="current"><i/><strong>Hiện tại: {stages[stage] ?? stage}</strong><small>{lc.churnedAt ? `Rời đi ${date(lc.churnedAt).split(' ').at(-1)}` : 'cập nhật theo giao dịch'}</small></li>
      </ol>
    </div></Card>
    {!!open.length && <Handoffs items={open}/>}
    <Card title="Các lần chăm sóc" description="Mỗi khối là một lần chăm sóc: một sự cố, một lý do MoMo chủ động liên hệ, hoặc một lần merchant gọi vào. Mới nhất ở trên; trong khối đọc từ trên xuống theo thời gian.">
      <div className="card-body stack">{isPending ? <Skeleton/> : !data?.cases.length ? <EmptyState title="Chưa có lần chăm sóc nào"/> : data.cases.map(c => <section key={c.key} className="care-case">
        <div className="care-case-head"><strong>{c.title}</strong><span className="inline"><span className={`status-dot ${STATUS_TEXT[c.status][1]}`}/>{STATUS_TEXT[c.status][0]}<small className="muted">· {date(c.from).split(' ').at(-1)}{c.to.slice(0, 10) !== c.from.slice(0, 10) && ` – ${date(c.to).split(' ').at(-1)}`}</small></span></div>
        <ol className="care-steps">{c.steps.map((s, i) => <li key={i}>
          <time>{shortTime(s.at)}</time><span className="step-actor">{noShout(s.actor)}</span><span className="step-text" title={plain(s.text)}>{plain(s.text) || '—'}</span>
          <span className="step-result">{s.result && <><span className={`status-dot ${s.tone}`}/>{s.result}</>}</span>
          <span>{s.callId && <button type="button" className="link tiny" onClick={() => onCall(s.callId!)}>Xem cuộc gọi</button>}</span>
        </li>)}</ol>
      </section>)}</div>
    </Card>
  </>;
}

export const auditColumns: ColumnDef<AuditRow>[] = [
  {accessorKey:'at',header:'Thời gian',cell:({row})=>date(row.original.at)}, {accessorKey:'actor',header:'Người thực hiện',cell:({row})=>plain(row.original.actor)},
  {accessorKey:'kind',header:'Thao tác',cell:({row})=>label(row.original.kind)}, {accessorKey:'before',header:'Trước',cell:({row:{original:a}})=>auditValue(a.kind,a.before)}, {accessorKey:'after',header:'Sau',cell:({row:{original:a}})=>auditValue(a.kind,a.after)}, {accessorKey:'reason',header:'Lý do',cell:({row})=>plain(row.original.reason)},
];

export function Merchant360() {
  const { merchantId = '' } = useParams();
  const { data: v, refetch, isPending, error } = useMerchant(merchantId);
  const [params, setParams] = useSearchParams();
  const asked = params.get('tab') ?? '', tab = merchantTabs.find(t=>t[0]===(MERCHANT_TAB_ALIAS[asked] ?? asked))?.[0] ?? 'detail';
  const [reviewOne, setReviewOne] = useState(false);
  if (isPending) return <Skeleton/>;
  if (!v) return error && 'status' in error && error.status === 404 ? <EmptyState title="Không tìm thấy merchant" text="Mã merchant không đúng hoặc hồ sơ không còn."/> : <ErrorState onRetry={()=>void refetch()}/>;
  const { row, merchant, devices, txnDaily, audit, incidents } = v;
  const openCall = (id:string) => { const next = new URLSearchParams(params); next.set('callId',id); setParams(next); };
  const note = deviceNote(row), closed = closedNote(row), back = backTo(`/merchants/${merchantId}`, { to: MERCHANT_LIST, label: 'Danh sách merchant' });
  const sentiment = row.sentiment ? [label(row.sentiment), row.sentiment === 'negative' ? 'red' : row.sentiment === 'positive' ? 'green' : 'gray'] : null;
  const self = merchant.selfServe;
  const profile = <Card title="Hồ sơ merchant"><div className="card-body">
    <dl className="kv-list">
      <div><dt>Chủ cửa hàng</dt><dd>{noShout(row.ownerName)}</dd></div>
      <div><dt>Điện thoại</dt><dd>{row.phoneMasked}</dd></div>
      <div><dt>Khu vực</dt><dd>{[row.district,row.province].filter(Boolean).join(', ') || '—'}</dd></div>
      <div><dt>Mở app (30 ngày)</dt><dd>{merchant.appOpenDays30} ngày</dd></div>
    </dl>
    <h4 className="kv-head">Tình trạng</h4>
    {!!row.flags.length && <ul className="flag-list">{row.flags.map(f => <li key={f}><span className={`status-dot ${flagDot(f)}`}/>{label(f)}</li>)}</ul>}
    <dl className="kv-list">
      <div><dt>Cảm xúc gần đây</dt><dd>{sentiment ? <span className="inline"><span className={`status-dot ${sentiment[1]}`}/>{sentiment[0]}</span> : <span className="muted">Chưa có</span>}</dd></div>
      <div><dt>Tự xử lý (180 ngày)</dt><dd>{self.success180} thành công · {self.fail180} thất bại</dd></div>
      <div><dt>Nhân viên hỗ trợ tận nơi (180 ngày)</dt><dd>{self.foVisits180} lần</dd></div>
    </dl>
  </div></Card>;
  const deviceList = <Card title="Thiết bị & dịch vụ"><div className="card-body stack">{devices.length ? devices.map(d=><div key={d.id} className="context-block">
    <div className="spread"><strong>{d.model} · {d.serial}</strong><Badge tone={d.online?'green':'red'}>{d.online?'Đang kết nối':'Mất kết nối'}</Badge></div>
    {note.text && <p>{note.text}</p>}
    {note.mismatch && <p><Badge tone="red">{MISMATCH_TEXT}</Badge></p>}
    <p>{d.connection} {d.simProvider} · Pin {d.batteryPct === null ? '—' : pct(d.batteryPct)}</p>
    {!d.online && <p>Mất kết nối từ {date(d.offlineSince)}{merchant.device.offlineSinceDays > 0 && ` · ${merchant.device.offlineSinceDays} ngày`}</p>}
    <p>Hạn SIM {date(d.simExpiresAt)} · Tín hiệu gần nhất {date(d.lastHeartbeatAt)}</p>
  </div>) : <EmptyState title="Chưa có thiết bị"/>}</div></Card>;
  const summary = <CareSummary view={v}/>;
  return <>
    <Link className="link" to={back.to} state={RETURNING}>← {back.label}</Link>
    <PageTitle title={noShout(row.storeName)} actions={<><ScheduleCall merchantId={row.id}/><CareRouting key={row.id} row={row} dnc/></>}/>
    <div className="inline wrap mb16"><strong>{row.id}</strong><Badge value={row.stage}/><UrgencyPill u={merchant.urgency}/><Badge tone="gray">{`${CAPABILITY}: ${groupText(row)}`}</Badge><span className="muted">{label(row.industry)}</span>{closed && <Badge tone="orange">{closed.text}</Badge>}{closed?.reason && <small className="muted">{closed.reason}</small>}<VerifyLock key={v.verifyLock?.until} id={row.id} lock={v.verifyLock}/></div>
    {row.needsReview && <div className="review-banner"><div><strong className="inline">{CAPABILITY} của merchant này chờ duyệt{row.reviewAudit && <AuditTag/>}</strong>
      <p>{row.reviewAudit ? `Merchant được chọn ngẫu nhiên để Ops kiểm nhãn AI xếp (${groupText(row)}, ${confidenceText(row.confidence).toLowerCase()}).`
        : `AI tạm xếp ${groupText(row)} nhưng chưa chắc (${confidenceText(row.confidence).toLowerCase()}).`} Chốt khả năng tự xử lý để MoMo chăm sóc đúng cách.</p></div>
      <Button variant="primary" onClick={() => setReviewOne(true)}>Duyệt khả năng tự xử lý</Button></div>}
    {reviewOne && <GroupReview ids={[row.id]} onClose={() => setReviewOne(false)}/>}
    <Tabs items={merchantTabs} value={tab}/>
    <div className="section-gap stack">
      {tab==='detail' && <><UrgencyCard v={v}/><div className="grid2">{profile}{summary}</div>{row.orchestration && <OrchestrationNote o={row.orchestration}/>}</>}
      {tab==='device' && deviceList}
      {tab==='journey' && <Journey v={v} onCall={openCall}/>}
      {tab==='transactions' && <Card title="Giao dịch theo ngày" description={`7 ngày: ${row.stats.txn7d} giao dịch · Gần nhất ${date(row.stats.lastTxnAt)}`}>
        <DataTable data={txnDaily} columns={[{accessorKey:'date',header:'Ngày'},{accessorKey:'count',header:'Số giao dịch'},{accessorKey:'amount',header:'Số tiền',cell:({row:r})=>num(r.original.amount)+'đ'}]}/>
      </Card>}
      {tab==='incidents' && <Card title="Sự cố ảnh hưởng"><div className="card-body stack">{incidents.map(i=><Link className="feed-item" key={i.id} to={'/incidents/'+i.id}><Badge value={i.severity}/>{i.title}<Badge value={i.status}/></Link>)}
        {!incidents.length && <EmptyState title="Chưa có sự cố"/>}</div></Card>}
      {tab==='audit' && <Card title="Nhật ký thay đổi"><DataTable data={audit} columns={auditColumns}/></Card>}
    </div>
  </>;
}
