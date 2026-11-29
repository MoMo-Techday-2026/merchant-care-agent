import { Link, useParams, useSearchParams } from 'react-router-dom';
import { LoaderCircle } from 'lucide-react';
import type { Group, MerchantRow, AuditRow, TouchpointView } from '@mca/shared';
import type { ColumnDef } from '@tanstack/react-table';
import { useMerchant, useMerchants } from '../services/api';
import { careLabels, careTypes, confidenceText, confidenceTone, groupText, touchChannel } from '../lib/careLabels';
import { auditValue, date, num, pct, plain, relative } from '../lib/format';
import { label, stages } from '../lib/labels';
import { Badge, Button, Card, DataTable, EmptyState, ErrorState, Field, Flags, MerchantLink, PageTitle, Select, Skeleton, Tabs } from '../components/ui';
import { closedNote, deviceNote, MISMATCH_TEXT } from '../lib/deviceConfirm';
import CareRouting, { VerifyLock } from '../components/CareRouting';
import CareSummary from '../components/CareSummary';
import ScheduleCall from '../components/ScheduleCall';
import Handoffs from '../components/Handoffs';
import OrchestrationNote from '../components/OrchestrationNote';
import { OutcomeBadge } from '../components/Quality';

export const merchantColumns: ColumnDef<MerchantRow>[] = [
  { id:'merchant', accessorKey:'storeName', header:'Merchant', cell:({row})=><MerchantLink m={row.original}/> },
  { accessorKey:'group', header:'Nhóm', cell:({row:{original:m}})=><span className="inline wrap" title={careLabels[m.group]}><Badge value={m.group}>{groupText(m)}</Badge><Badge tone={confidenceTone(m.confidence.level)}>{confidenceText(m.confidence)}</Badge> {label(m.rule)}</span> },
  { id:'ai', accessorFn:m=>m.aiNote?.at ?? m.lastTouchAt ?? '', header:'AI đã xử lý', cell:({row:{original:m}})=>m.aiNote ? <div className="ai-note" style={{minWidth:240,maxWidth:360,whiteSpace:'normal',lineHeight:1.5}}><Badge tone="purple">{m.aiNote.agent}</Badge> <span>{plain(m.aiNote.text)}</span>{m.aiNote.at && <small className="muted"> · {relative(m.aiNote.at)}</small>}</div> : <span className="muted">Chưa có lượt chăm sóc</span> },
  { id:'touch', header:'Kế hoạch tiếp', cell:({row:{original:m}})=>m.touch
    ? <span className="inline wrap"><Badge tone={touchChannel[m.touch.channel][1]}>{touchChannel[m.touch.channel][0]}</Badge>
      {m.touch.channel==='ai_call' ? <Link className="link" to={'/ai-calls?merchantId='+encodeURIComponent(m.id)}>{plain(m.touch.reason)}</Link> : plain(m.touch.reason)}</span>
    : label(m.skipped) },
  { accessorKey:'stage', header:'Chặng', cell:({row})=><Badge value={row.original.stage}/> },
  { id:'transactions', accessorFn:m=>m.stats.txn7d, header:'GD 7 ngày' },
  { accessorKey:'district', header:'Khu vực', cell:({row:{original:m}})=><>{[m.district,m.province].filter(Boolean).join(', ')}</> },
  { id:'orchestration', header:'Điều phối', cell:({row:{original:m}})=>{
    const notes=[m.orchestration?.status==='pending'&&<span key="p" className="muted inline"><LoaderCircle className="spin" size={14}/>Đang phân nhóm…</span>,
      m.needsReview&&<Badge key="r" tone="orange">Chờ duyệt nhóm</Badge>, m.overridden&&<Badge key="o" tone="purple">Nhóm do người chốt</Badge>,
      m.openHandoffs>0&&<Badge key="h" tone="blue">{m.openHandoffs} việc đã chuyển người</Badge>].filter(Boolean);
    return notes.length ? <span className="inline wrap">{notes}</span> : <span className="muted">Tự động</span>; } },
  { id:'flags', header:'Cờ', cell:({row})=>{const m=row.original,mismatch=deviceNote(m).mismatch;
    return mismatch||m.flags.length ? <span className="inline wrap">{mismatch&&<Badge tone="red">Lệch dữ liệu</Badge>}<Flags items={m.flags}/></span> : <span className="muted">—</span>; } },
];

/** Flow v2: which agent acted on each journey row. */
const touchAgent = (t: TouchpointView) => t.trigger==='noti_response' ? 'Merchant trả lời thông báo' : t.trigger==='verify_unlocked' ? 'Ops mở khoá xác minh' : t.channel==='ai_call' ? 'Cuộc gọi AI' : t.channel==='field'||t.channel==='telesale' ? 'Chuyển Sale/FO' : t.outcome==='self_done' ? 'Cập nhật hồ sơ' : t.outcome==='not_done' ? 'Lên kế hoạch chăm sóc' : 'AI thao tác hệ thống';

export default function Merchants() {
  const [params, setParams] = useSearchParams();
  const group = careTypes.find(g=>g===params.get('careType'));
  const review = params.get('review') === '1';
  const q = params.get('q') ?? '';
  const stage = params.get('stage') ?? '';
  const { data, isPending, refetch } = useMerchants({ group, review, q });
  function filter(key: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    setParams(next, {replace:true});
  }
  const items = data?.items.filter(m=>!stage || m.stage===stage) ?? [];
  return <>
    <PageTitle title="Merchant"/>
    <Card><div className="card-body inline wrap">
      <Field label="Tìm merchant"><input value={q} onChange={e=>filter('q',e.target.value)} placeholder="Tên, mã hoặc số điện thoại"/></Field>
      <Field label="Nhóm chăm sóc"><Select value={group ?? ''} options={[[ '', 'Tất cả'], ...careTypes]} onChange={e=>filter('careType',e.target.value)}/></Field>
      <Field label="Chặng"><Select value={stage} options={[[ '', 'Tất cả'], ...Object.entries(stages)]} onChange={e=>filter('stage',e.target.value)}/></Field>
      <label className="inline"><input type="checkbox" checked={review} onChange={e=>filter('review',e.target.checked?'1':'')}/> Cần duyệt</label>
    </div></Card>
    <div className="section-gap">{isPending ? <Skeleton/> : !data ? <ErrorState onRetry={()=>void refetch()}/> : <>
      {items.some(m=>m.orchestration?.status==='pending') && <div className="notice info mb16" role="status"><LoaderCircle className="spin" size={16}/>Lên kế hoạch chăm sóc đang phân nhóm…</div>}
      <p className="muted mb16">{items.length} merchant</p><DataTable className="sticky-first" data={items} columns={merchantColumns} empty={{title:'Không có merchant phù hợp',text:'Thử đổi từ khóa hoặc bộ lọc.'}}/>
    </>}</div>
  </>;
}

const tabs = [['map','Bản đồ 360'],['journey','Hành trình'],['device','Thiết bị & dịch vụ'],['transactions','Giao dịch'],['care','Chăm sóc & cuộc gọi'],['incidents','Sự cố'],['audit','Nhật ký']];
export const auditColumns: ColumnDef<AuditRow>[] = [
  {accessorKey:'at',header:'Thời gian',cell:({row})=>date(row.original.at)}, {accessorKey:'actor',header:'Người thực hiện',cell:({row})=>plain(row.original.actor)},
  {accessorKey:'kind',header:'Thao tác',cell:({row})=>label(row.original.kind)}, {accessorKey:'before',header:'Trước',cell:({row:{original:a}})=>auditValue(a.kind,a.before)}, {accessorKey:'after',header:'Sau',cell:({row:{original:a}})=>auditValue(a.kind,a.after)}, {accessorKey:'reason',header:'Lý do',cell:({row})=>plain(row.original.reason)},
];

export function Merchant360() {
  const { merchantId = '' } = useParams();
  const { data: v, refetch, isPending, error } = useMerchant(merchantId);
  const [params, setParams] = useSearchParams();
  const tab = tabs.find(t=>t[0]===params.get('tab'))?.[0] ?? 'map';
  if (isPending) return <Skeleton/>;
  if (!v) return error && 'status' in error && error.status === 404 ? <EmptyState title="Không tìm thấy merchant" text="Mã merchant không đúng hoặc hồ sơ không còn."/> : <ErrorState onRetry={()=>void refetch()}/>;
  const { row, merchant, devices, txnDaily, touchpoints, audit, calls, incidents, handoffs } = v;
  const openCall = (id:string) => { const next = new URLSearchParams(params); next.set('callId',id); setParams(next); };
  const note = deviceNote(row), closed = closedNote(row);
  const profile = <Card title="Hồ sơ merchant"><div className="card-body stack">
    <div className="spread"><span>Chủ cửa hàng</span><strong>{row.ownerName}</strong></div>
    <div className="spread"><span>Điện thoại</span><strong>{row.phoneMasked}</strong></div>
    <div className="spread"><span>Khu vực</span><strong>{[row.district,row.province].filter(Boolean).join(', ') || '—'}</strong></div>
    <div className="spread"><span>Ngày mở app trong 30 ngày</span><strong>{merchant.appOpenDays30}</strong></div>
    <Flags items={row.flags}/>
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
    <Link className="link" to="/merchants">← Danh sách merchant</Link>
    <PageTitle title={row.storeName} actions={<><ScheduleCall merchantId={row.id}/><CareRouting key={row.id} row={row} dnc/></>}/>
    <div className="inline wrap mb16"><strong>{row.id}</strong><Badge value={row.stage}/><Badge value={row.group}/><span className="muted">{label(row.industry)}</span>{closed && <Badge tone="orange">{closed.text}</Badge>}{closed?.reason && <small className="muted">{closed.reason}</small>}<VerifyLock key={v.verifyLock?.until} id={row.id} lock={v.verifyLock}/></div>
    <Tabs items={tabs} value={tab}/>
    <div className="section-gap stack">
      {tab==='map' && <><div className="grid2">{profile}{summary}</div>{row.orchestration && <OrchestrationNote o={row.orchestration}/>}{deviceList}</>}
      {tab==='device' && deviceList}
      {tab==='journey' && <Card title="Hành trình chăm sóc"><div className="card-body stack">{touchpoints.length ? touchpoints.map(t=>
        <div key={t.id} className="feed-item"><Badge>{label(t.channel)}</Badge><div><strong>{label(t.trigger)}</strong> <small className="muted">· {touchAgent(t)}</small><p>{date(t.at)} · {plain(t.summary) || '—'}</p>{t.outcome && <Badge tone={t.outcome==='not_done'||t.outcome==='no_answer'?'orange':'green'}>{label(t.outcome)}</Badge>}</div>
          {t.callId && <Button small onClick={()=>openCall(t.callId!)}>Xem cuộc gọi</Button>}</div>) : <EmptyState title="Chưa có lượt chăm sóc"/>}</div></Card>}
      {tab==='transactions' && <Card title="Giao dịch theo ngày" description={`7 ngày: ${row.stats.txn7d} giao dịch · Gần nhất ${date(row.stats.lastTxnAt)}`}>
        <DataTable data={txnDaily} columns={[{accessorKey:'date',header:'Ngày'},{accessorKey:'count',header:'Số giao dịch'},{accessorKey:'amount',header:'Số tiền',cell:({row:r})=>num(r.original.amount)+'đ'}]}/>
      </Card>}
      {tab==='care' && <>{summary}{row.orchestration && <OrchestrationNote o={row.orchestration}/>}<Card title="Lịch sử cuộc gọi"><div className="card-body stack">{calls.map(c=><div className="spread" key={c.id}><span style={{whiteSpace:'normal'}}>{date(c.startedAt)} · {plain(c.reason) || label(c.trigger)} <OutcomeBadge outcome={c.outcome}/>{c.insight && <><br/><small className="muted">Insight: {c.insight}</small></>}</span><Button small onClick={()=>openCall(c.id)}>Chi tiết</Button></div>)}
        {!calls.length && <EmptyState title="Chưa có cuộc gọi"/>}</div></Card><Handoffs items={handoffs}/></>}
      {tab==='incidents' && <Card title="Sự cố ảnh hưởng"><div className="card-body stack">{incidents.map(i=><Link className="feed-item" key={i.id} to={'/incidents/'+i.id}><Badge value={i.severity}/>{i.title}<Badge value={i.status}/></Link>)}
        {!incidents.length && <EmptyState title="Chưa có sự cố"/>}</div></Card>}
      {tab==='audit' && <Card title="Nhật ký thay đổi"><DataTable data={audit} columns={auditColumns}/></Card>}
    </div>
  </>;
}
