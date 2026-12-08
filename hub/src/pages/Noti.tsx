import { useUrlState } from '../lib/urlState';
import { PillSelect } from '../components/Filters';
import { Link, useSearchParams } from 'react-router-dom';
import { Bell, CheckCircle2, Clock, MousePointerClick, PhoneCall, Search, Smartphone, ThumbsUp, Volume2, Wrench } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { NotiLogRow, NotiLogView } from '@mca/shared';
import { useNotiConfig, useNotiLog } from '../services/api';
import { label } from '../lib/labels';
import { date, fold, minutes, noShout, num, pct, shortDate } from '../lib/format';
import { can } from '../lib/permissions';
import { useRoleStore } from '../stores';
import { Badge, Card, DataTable, EmptyState, ErrorState, Kpi, PageTitle, Skeleton, Tabs } from '../components/ui';
import SpeakerSettings from '../components/SpeakerSettings';

const KIND_COLOR: Record<string, string> = { 'Kích hoạt': '#3F8FED', 'Chăm sóc định kỳ': '#D82C8B', 'Thiết bị': '#7759D2', 'Sự cố': '#C8553D', 'Trong cuộc gọi': '#007F6F' };
const rate = (part: number, all: number) => all ? pct(Math.round(part / all * 1000) / 10) : '—';
const outcomeTone = (o: string | null) => o === 'self_done' || o === 'done_by_agent' || o === 'checked_ok' ? 'green' : o === 'call_booked' || o === 'not_done' ? 'purple' : o === 'not_done_no_call' ? 'orange' : 'gray';

/** Kênh tiếp cận › Thông báo: first rung of the ladder. What the AI sent (in-app with 2 buttons, speaker), what merchants tapped and what happened next. */
const PARTS = [
  { key: 'inapp', title: 'Thông báo trong ứng dụng', text: 'Tin có câu hỏi và 2 nút trong ứng dụng MoMo', icon: Smartphone },
  { key: 'speaker', title: 'Loa thông báo', text: 'Câu loa đọc và thứ tự ưu tiên phát', icon: Volume2 },
] as const;

/** Trang chia 2 phần: thông báo trong ứng dụng (nhật ký, hiệu quả, mẫu) và loa thông báo (chọn câu, thứ tự phát). Phần đang xem lưu trên URL (?phan=loa). */
export default function Noti() {
  const [params, setParams] = useSearchParams();
  const part = params.get('phan') === 'loa' ? 'speaker' : 'inapp';
  const open = (key: string) => { const next = new URLSearchParams(); if (key === 'speaker') next.set('phan', 'loa'); setParams(next, { replace: true }); };
  return <>
    <PageTitle title="Thông báo"/>
    <div className="part-switch mb16" role="tablist" aria-label="Loại thông báo">{PARTS.map(({ key, title, text, icon: Icon }) =>
      <button key={key} type="button" role="tab" aria-selected={part === key} className={part === key ? 'active' : ''} onClick={() => open(key)}>
        <Icon size={20}/><span><strong>{title}</strong><small>{text}</small></span>
      </button>)}</div>
    {part === 'inapp' ? <InApp/> : <><SpeakerKpis/><SpeakerSettings/></>}
  </>;
}

/** Loa thông báo: bao nhiêu loa đã phát thông báo thành công (loa báo đã đọc) trong cùng khoảng ngày với phần trong ứng dụng. */
function SpeakerKpis() {
  const { data } = useNotiLog();
  if (!data) return null;
  const days = data.stats.days, since = Date.parse(data.serverNow) - days * 86_400_000;
  const sent = data.items.filter(r => r.channel === 'soundbox' && Date.parse(r.at) >= since), played = sent.filter(r => r.outcome === 'played');
  const loaSent = new Set(sent.map(r => r.merchantId)).size, loaPlayed = new Set(played.map(r => r.merchantId)).size;
  return <div className="kpi-grid kpi-3 mb16">
    <Kpi title="Loa phát thông báo thành công" value={<>{num(loaPlayed)} <small className="kpi-unit">loa</small></>} detail={`${num(played.length)} lượt loa đã đọc · ${days} ngày`} icon={Volume2}/>
    <Kpi title="Loa đã được gửi thông báo" value={<>{num(loaSent)} <small className="kpi-unit">loa</small></>} detail={`${rate(loaPlayed, loaSent)} phát thành công`} icon={Bell}/>
    <Kpi title="Chờ loa xác nhận" value={num(sent.length - played.length)} detail="Lượt đã gửi, loa chưa báo đã đọc" icon={Clock}/>
  </div>;
}

function InApp() {
  const [params] = useSearchParams();
  const tabs = [['log', 'Nhật ký đã gửi'], ['stats', 'Hiệu quả theo loại'], ['templates', 'Mẫu nội dung']];
  const tab = tabs.find(t => t[0] === params.get('tab'))?.[0] ?? 'log';
  const { data, isPending, refetch } = useNotiLog();
  return <>
    <p className="muted mb16">Merchant có thể click CTA noti để hệ thống làm giúp hoặc hẹn được gọi lại</p>
    {isPending ? <Skeleton/> : !data ? <ErrorState onRetry={() => void refetch()}/> : <>
      <Kpis v={data}/>
      <Tabs items={tabs} value={tab}/>
      <div className="section-gap">{tab === 'log' ? <Log v={data}/> : tab === 'stats' ? <Stats v={data}/> : <Templates/>}</div>
    </>}
  </>;
}

function Kpis({ v }: { v: NotiLogView }) {
  const t = v.stats.totals, days = `${v.stats.days} ngày`;
  return <div className="kpi-grid mb16">
    <Kpi title="Đã gửi" value={num(t.sent)} detail={`${num(t.withButtons)} có nút · ${days}`} icon={Bell}/>
    <Kpi title="Tỷ lệ bấm" value={rate(t.tapped, t.withButtons)} detail={`${num(t.tapped)} lượt bấm`} icon={MousePointerClick}/>
    <Kpi title="Chọn làm ngay" value={num(t.yes)} detail={`${rate(t.yes, t.tapped)} lượt bấm`} icon={ThumbsUp}/>
    <Kpi title="Merchant tự làm xong" value={num(t.selfDone)} detail="Hệ thống kiểm tra lại sau thời gian chờ" icon={CheckCircle2}/>
    <Kpi title="Hệ thống làm giúp" value={num(t.agentDone)} detail="Khởi động lại loa từ xa" icon={Wrench}/>
    <Kpi title="Đã hẹn AI gọi" value={num(t.callBooked)} detail="Chuyển sang AI Call Center" icon={PhoneCall}/>
  </div>;
}

/** Tên quán hoặc mã merchant, không phân biệt dấu và hoa thường ("che anh tan" tìm được "Quán Chè Anh Tân"), như các ô tìm merchant khác. */
export const logHit = (r: Pick<NotiLogRow, 'storeName' | 'merchantId'>, q: string) => { const f = fold(q.trim()); return !f || fold(r.storeName).includes(f) || fold(r.merchantId).includes(f); };

function Log({ v }: { v: NotiLogView }) {
  // Bộ lọc lưu trên URL: mở merchant rồi bấm "←" vẫn giữ nguyên
  const [q, setQ] = useUrlState('q'), [kind, setKind] = useUrlState('kind'), [channel, setChannel] = useUrlState('channel'), [tap, setTap] = useUrlState('tap');
  const items = v.items.filter(r => logHit(r, q)
    && (!kind || r.kind === kind) && (!channel || r.channel === channel)
    && (!tap || (tap === 'tapped' ? !!r.response : tap === 'yes' ? r.response === 'yes' : !!r.buttons && !r.response)));
  return <Card title="Nhật ký đã gửi">
    <div className="card-body list-toolbar">
      <label className="search-box"><Search size={16}/><input value={q} onChange={e => setQ(e.target.value)} placeholder="Tìm theo tên hoặc mã merchant" aria-label="Tìm merchant"/></label>
      <div className="toolbar-filters">
        <PillSelect label="Loại" value={kind} options={[['', 'Tất cả'], ...v.kinds.map(k => [k, k] as [string, string])]} onChange={setKind}/>
        <PillSelect label="Kênh" value={channel} options={[['', 'Tất cả'], ['in_app', 'Trong ứng dụng'], ['soundbox', 'Loa']]} onChange={setChannel}/>
        <PillSelect label="Lượt bấm" value={tap} options={[['', 'Tất cả'], ['tapped', 'Đã bấm'], ['yes', 'Chọn làm ngay'], ['none', 'Chưa bấm']]} onChange={setTap}/>
      </div>
    </div>
    {items.length ? <DataTable data={items} pageParam="trang" columns={[
      { accessorKey: 'at', header: 'Lúc gửi', cell: ({ row }) => { const [time, day] = date(row.original.at).split(' '); return <span className="cell-2l"><span>{day}</span><small className="muted">{time}</small></span>; } }, // ngày trên, giờ dưới (như Lịch sử cuộc gọi)
      { accessorKey: 'storeName', header: 'Merchant', cell: ({ row: { original: r } }) => <Link className="link nowrap" to={'/merchants/' + encodeURIComponent(r.merchantId)}><strong>{noShout(r.storeName)}</strong><br/><small className="muted">{r.merchantId}</small></Link> },
      { accessorKey: 'kind', header: 'Loại', cell: ({ row: { original: r } }) => <span className="nowrap"><Badge tone="gray">{r.kind}</Badge><br/><small className="muted">{r.title}</small></span> },
      { accessorKey: 'channel', header: 'Kênh', cell: ({ row: { original: r } }) => <Badge tone={r.channel === 'in_app' ? 'blue' : 'yellow'}>{r.channel === 'in_app' ? 'Trong ứng dụng' : 'Loa'}</Badge> },
      { id: 'content', header: 'Nội dung', cell: ({ row: { original: r } }) => <Content r={r}/> },
      { id: 'tap', header: 'Lượt bấm', cell: ({ row: { original: r } }) => r.responseLabel
        ? <span><Badge tone={r.response === 'yes' ? 'green' : 'gray'}>{r.responseLabel}</Badge><br/><small className="muted">{date(r.responseAt)}</small></span>
        : <span className="muted">{r.buttons ? 'Chưa bấm' : 'Không có nút'}</span> },
      { accessorKey: 'outcome', header: 'Kết quả', cell: ({ row: { original: r } }) => <span className="wrap-badges"><Badge tone={outcomeTone(r.outcome)}>{label(r.outcome ?? 'sent')}</Badge></span> },
    ]}/> : <EmptyState title="Không có thông báo khớp bộ lọc" text="Đổi loại, kênh, lượt bấm hoặc từ khóa để xem thêm thông báo."/>}
  </Card>;
}

function Content({ r }: { r: NotiLogRow }) {
  return <div style={{ whiteSpace: 'normal', minWidth: 220, maxWidth: 320, lineHeight: 1.5 }}>
    <span>{r.text ?? r.title}</span>
    {r.buttons && <div className="mt4"><small className="muted">{r.ask}</small><div className="inline wrap mt4"><Badge tone="purple">{r.buttons.yes}</Badge><Badge tone="gray">{r.buttons.no}</Badge></div></div>}
  </div>;
}

function Stats({ v }: { v: NotiLogView }) {
  const kinds = v.kinds.filter(k => v.stats.byDay.some(d => d.counts[k]));
  const data = v.stats.byDay.map(d => ({ name: shortDate(`${d.date}T05:00:00Z`), ...d.counts }));
  return <div className="stack">
    <Card title={`Số thông báo theo ngày · ${v.stats.days} ngày`} description="Đếm theo loại thông báo, cả trong ứng dụng và loa.">
      <div className="chart" style={{ height: 260 }}><ResponsiveContainer><BarChart data={data} margin={{ left: 0, top: 15, right: 10 }}>
        <CartesianGrid vertical={false} stroke="#eee9ef"/><XAxis dataKey="name" tick={{ fontSize: 13 }} axisLine={false} tickLine={false}/><YAxis allowDecimals={false} tick={{ fontSize: 13 }} axisLine={false} tickLine={false} width={36}/>
        <Tooltip/><Legend iconType="circle" wrapperStyle={{ fontSize: 13 }}/>
        {kinds.map((k, i) => <Bar key={k} dataKey={k} name={k} stackId="a" fill={KIND_COLOR[k] ?? '#667085'} isAnimationActive={false} radius={i === kinds.length - 1 ? [5, 5, 0, 0] : 0}/>)}
      </BarChart></ResponsiveContainer></div>
    </Card>
    <Card title="Tỷ lệ bấm và kết quả theo loại thông báo" description="Tỷ lệ bấm = lượt bấm / thông báo có nút. Loa không có nút nên không tính.">
      <DataTable data={v.stats.byType} pagination={false} columns={[
        { accessorKey: 'title', header: 'Loại thông báo', cell: ({ row: { original: s } }) => <span><strong>{s.title}</strong><br/><small className="muted">{s.kind}</small></span> },
        { accessorKey: 'sent', header: 'Đã gửi', cell: ({ row }) => num(row.original.sent) },
        { accessorKey: 'tapped', header: 'Đã bấm', cell: ({ row }) => num(row.original.tapped) },
        { id: 'rate', header: 'Tỷ lệ bấm', accessorFn: s => s.withButtons ? s.tapped / s.withButtons : -1, cell: ({ row: { original: s } }) => <strong>{rate(s.tapped, s.withButtons)}</strong> },
        { accessorKey: 'yes', header: 'Chọn làm ngay', cell: ({ row }) => num(row.original.yes) },
        { accessorKey: 'selfDone', header: 'Tự làm xong', cell: ({ row }) => num(row.original.selfDone) },
        { accessorKey: 'agentDone', header: 'Hệ thống làm giúp', cell: ({ row }) => num(row.original.agentDone) },
        { accessorKey: 'callBooked', header: 'Hẹn AI gọi', cell: ({ row }) => num(row.original.callBooked) },
      ]}/>
    </Card>
  </div>;
}

function Templates() {
  const { data, isPending, refetch } = useNotiConfig();
  const admin = useRoleStore(s => can(s.role, 'settings', 'edit'));
  if (isPending) return <Skeleton/>;
  if (!data) return <ErrorState onRetry={() => void refetch()}/>;
  return <div className="stack">
    <Card title="Tin nhắn chăm sóc" description="Nội dung, câu hỏi và nút đang dùng khi gửi. Đợt đã tắt sẽ không gửi." action={admin ? <Link className="btn btn-secondary btn-sm" to="/settings?tab=noti">Sửa trong Cấu hình chung</Link> : undefined}>
      <DataTable data={data.waves} pagination={false} columns={[
        { accessorKey: 'title', header: 'Đợt', cell: ({ row: { original: w } }) => <span><strong>{w.title}</strong><br/><small className="muted">{w.kind}</small></span> },
        { accessorKey: 'when', header: 'Khi nào gửi', cell: ({ row }) => <span style={{ whiteSpace: 'normal' }}>{row.original.when}</span> },
        { accessorKey: 'text', header: 'Nội dung', cell: ({ row }) => <span style={{ whiteSpace: 'normal' }}>{row.original.text}</span> },
        { id: 'ask', header: 'Câu hỏi và nút', cell: ({ row: { original: w } }) => <div style={{ whiteSpace: 'normal', minWidth: 200 }}><small>{w.ask}</small><div className="inline wrap mt4"><Badge tone="purple">{w.yes}</Badge><Badge tone="gray">{w.no}</Badge></div></div> },
        { accessorKey: 'effect', header: 'Khi bấm nút chính', cell: ({ row }) => <span style={{ whiteSpace: 'normal' }}>{row.original.effect}</span> },
        { id: 'wait', header: 'Kiểm tra lại sau', cell: ({ row: { original: w } }) => w.followUp ? minutes(w.waitMinutes ?? data.defaultWaitMinutes) : <span className="muted">Không kiểm tra</span> },
        { accessorKey: 'enabled', header: 'Trạng thái', cell: ({ row }) => <Badge tone={row.original.enabled ? 'green' : 'gray'}>{row.original.enabled ? 'Đang bật' : 'Đã tắt'}</Badge> },
      ]}/>
    </Card>
    <Card title="Mẫu thông báo theo loại sự cố" description="Người phụ trách sự cố dùng mẫu này, chỉnh rồi duyệt trước khi gửi cho merchant bị ảnh hưởng.">
      <DataTable data={data.incidents} pagination={false} columns={[
        { accessorKey: 'systemLabel', header: 'Loại sự cố', cell: ({ row }) => <strong>{row.original.systemLabel}</strong> },
        { accessorKey: 'title', header: 'Tiêu đề trong ứng dụng' },
        { accessorKey: 'body', header: 'Nội dung trong ứng dụng', cell: ({ row }) => <span style={{ whiteSpace: 'normal' }}>{row.original.body}</span> },
        { accessorKey: 'speaker', header: 'Loa đọc', cell: ({ row }) => <span style={{ whiteSpace: 'normal' }}>{row.original.speaker}</span> },
        { id: 'buttons', header: 'Nút', cell: ({ row: { original: t } }) => <div className="inline wrap"><Badge tone="purple">{t.yes}</Badge><Badge tone="gray">{t.no}</Badge></div> },
      ]}/>
    </Card>
  </div>;
}
