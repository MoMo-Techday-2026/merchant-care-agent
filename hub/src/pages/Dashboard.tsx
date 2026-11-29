import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronDown, ChevronRight, ChevronUp, Clock, Download, PhoneIncoming, Search } from 'lucide-react';
import { toast } from 'sonner';
import type { CareChannel, CareChannelRow, CareItem, CareMode, CarePassiveGroup, CarePassiveItem, CarePassiveOutcome, CareListSort, CareReason, CareStatus, CareView, Stage } from '@mca/shared';
import { fetchCareListAll, useCare, useCareList, useDashboard, useHandoffs, useIncidents, type CareListFilter } from '../services/api';
import { Badge, Button, Card, EmptyState, ErrorState, Modal, PageTitle, Progress, Select, Skeleton, Tabs } from '../components/ui';
import { date, num, now } from '../lib/format';
import { stages, teams } from '../lib/labels';
import { topicLabel } from '../lib/quality';

/** Thống kê (Phong 29/11): bộ lọc ngày onboard → Tầng 1 chỉ số chính → Tầng 2 chủ động / bị động → Tầng 3 chất lượng từng kênh.
 * Mọi số do GET /views/care tính từ cơ sở dữ liệu; không tính nhóm đối chứng. */
const DAY = 86_400_000;
const vnDay = (t: number) => new Date(t + 7 * 3_600_000).toISOString().slice(0, 10);
const PRESETS: [string, string, number | null][] = [['all', 'Tất cả', null], ['7', '7 ngày', 7], ['30', '30 ngày', 30], ['90', '90 ngày', 90], ['custom', 'Tùy chọn', null]];
const dmy = (d: string) => d.split('-').reverse().join('/');
const pct = (part: number, total: number) => total ? `${Math.round(100 * part / total)}%` : '—';
const REASON_LABEL: Record<CareReason, string> = { incident: 'Sự cố hệ thống', device: 'Loa gặp vấn đề', txn: 'Giao dịch giảm bất thường', onboarding: 'Merchant mới', nurturing: 'Chăm sóc định kỳ', other: 'Khác' };
const REASON_HINT: Record<CareReason, string> = { incident: 'Báo sự cố, hướng dẫn xử lý và hỏi thăm sau sự cố', device: 'Loa mất kết nối khi đang bán, pin yếu, SIM sắp hết hạn', txn: 'Giao dịch giảm hoặc bất thường so với thường ngày', onboarding: 'Chào mừng, nhắc map loa, kiểm tra và hỏi thăm sau giao dịch đầu tiên', nurturing: 'Hỏi thăm, nhắc tính năng định kỳ, giữ chân merchant ngừng dùng loa', other: 'Lý do khác' };
/** Bị động: nhóm chủ đề cuộc gọi vào, cùng cách gọi với tầng chủ động. */
const PASSIVE_LABEL: Record<CarePassiveGroup, string> = { device: 'Loa gặp vấn đề', money: 'Tiền & giao dịch', incident: 'Sự cố hệ thống', account: 'Hồ sơ hộ kinh doanh', complaint: 'Khiếu nại, rủi ro, muốn ngừng', question: 'Hỏi cách dùng', other: 'Chưa phân loại' };
const CHANNEL: Record<CareChannel, [string, string]> = { notice: ['Thông báo', '/noti'], ai_call: ['AI Call Center', '/ai-calls'], telesale: ['CS', '/queues/telesale'], field: ['Sale / FO', '/queues/field'] };
const STATUS_COLOR = { done: '#2E9E6A', inProgress: '#3F8FED', waitingHuman: '#F79009', notContacted: '#D92D20' };

export default function Dashboard() {
  const [params, setParams] = useSearchParams();
  const from = params.get('from') ?? undefined, to = params.get('to') ?? undefined, mode: CareMode = params.get('mode') === 'passive' ? 'passive' : 'active';
  const preset = params.get('range') ?? (from || to ? 'custom' : 'all');
  const openList = STATUS_KEYS.find(k => k === params.get('list')) ?? null;
  const { data, isPending, refetch } = useCare({ from, to });
  const set = (patch: Record<string, string | undefined>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) if (v) next.set(k, v); else next.delete(k);
    setParams(next, { replace: true });
  };
  const pick = (key: string) => {
    const days = PRESETS.find(p => p[0] === key)?.[2] ?? null, today = vnDay(now().getTime());
    if (key === 'all') set({ range: undefined, from: undefined, to: undefined });
    else if (key === 'custom') set({ range: 'custom', from: from ?? vnDay(now().getTime() - 29 * DAY), to: to ?? today });
    else if (days) set({ range: key, from: vnDay(now().getTime() - (days - 1) * DAY), to: today });
  };
  return <>
    <PageTitle title="Thống kê"/>
    <TodayStrip/>
    <section className="care-filter section-gap" aria-label="Lọc theo ngày onboard">
      <strong className="tiny">Ngày onboard merchant</strong>
      <Tabs items={PRESETS.map(([k, t]) => [k, t])} value={preset} onChange={pick}/>
      {preset === 'custom' && <span className="inline">
        <input type="date" aria-label="Từ ngày" value={from ?? ''} max={to} onChange={e => set({ range: 'custom', from: e.target.value || undefined })}/>
        <span className="muted">đến</span>
        <input type="date" aria-label="Đến ngày" value={to ?? ''} min={from} onChange={e => set({ range: 'custom', to: e.target.value || undefined })}/>
      </span>}
    </section>
    {isPending ? <Skeleton/> : !data ? <ErrorState onRetry={() => void refetch()}/> : <>
      <p className="care-meta">
        Cập nhật {date(data.asOf)} · {num(data.merchants)} merchant {data.from || data.to ? `onboard ${data.from ? 'từ ' + dmy(data.from) : ''}${data.to ? ' đến ' + dmy(data.to) : ''}` : 'đã onboard'}
      </p>
      {data.merchants === 0 ? <Card className="section-gap"><div className="card-body"><p className="muted">Không có merchant onboard trong khoảng ngày này.</p></div></Card> : <>
        <Tier1 v={data} onOpen={k => set({ ...CLEAR_LIST, list: k })}/>
        {openList && <CareListDrawer status={openList} total={data.status[openList]} from={from} to={to} onClose={() => set({ ...CLEAR_LIST, list: undefined })}/>}
        <Tier2 v={data}/>
        <Tier3 v={data} mode={mode} setMode={m => set({ mode: m === 'passive' ? m : undefined })}/>
      </>}
    </>}
  </>;
}

/** Việc cần làm (không phải chỉ số): giữ từ trang cũ. */
function TodayStrip() {
  const { data } = useDashboard(), { data: incidents } = useIncidents(), { data: handoffs } = useHandoffs();
  // Ca chưa ai nhận, tách theo trang xử lý: CS (mọi đội văn phòng) và Sale/FO — bấm vào mở đúng trang, lọc sẵn "Chờ nhận"
  const open = (handoffs?.items ?? []).filter(h => !h.doneAt), waiting = open.filter(h => !h.takenAt), cs = waiting.filter(h => h.to !== 'FO').length, fo = waiting.length - cs;
  const late = open.filter(h => h.overdue || Date.parse(h.slaDueAt) < now().getTime()), lateFo = late.filter(h => h.to === 'FO').length;
  const p1 = incidents?.items.filter(i => i.severity === 'P1' && i.status === 'PENDING_APPROVAL') ?? [];
  return <section className="today-strip section-gap" aria-label="Việc cần làm hôm nay">
    <strong><Clock size={17}/>Việc cần làm hôm nay</strong>
    <Link to={p1[0] ? '/incidents/' + p1[0].id + '/approve' : '/incidents'}><Badge tone="red">{p1.length}</Badge> sự cố P1 chờ duyệt</Link>
    <Link to="/merchants?review=1"><Badge tone="purple">{data?.review ?? 0}</Badge> merchant chờ duyệt nhóm</Link>
    <Link to="/queues/telesale?view=waiting"><Badge tone="orange">{cs}</Badge> ca CS chờ nhận</Link>
    <Link to="/queues/field?view=waiting"><Badge tone="orange">{fo}</Badge> ca Sale/FO chờ nhận</Link>
    {!!late.length && <Link to={lateFo > late.length - lateFo ? '/queues/field?view=late' : '/queues/telesale?view=late'}><Badge tone="red">{late.length}</Badge> ca quá hạn</Link>}
  </section>;
}

/** Bấm một ô để mở danh sách merchant của ô đó (drawer, lọc và phân trang ở server). */
const LIST: Record<CareStatus, { title: string; hint: string; desc: string }> = {
  done: { title: 'Đã chăm sóc xong', hint: 'Mọi lượt chủ động đã có kết quả, không còn ca chờ người', desc: 'Mọi lượt chủ động đã có kết quả, không còn ca chờ người.' },
  inProgress: { title: 'Đang xử lý', hint: 'Còn lượt chờ merchant làm theo hoặc AI gọi lại', desc: 'Cột "Còn chờ" là lý do chăm sóc chưa xong.' },
  waitingHuman: { title: 'Đang chờ người', hint: 'Có ca chuyển CS hoặc Sale/FO chưa xong', desc: 'Cột "Đang ở" là đội đang giữ ca chưa xong.' },
  notContacted: { title: 'Chưa được liên hệ', hint: 'MoMo chưa có lượt chủ động nào đến được merchant', desc: 'Merchant đã tự gọi vào vẫn nằm ở đây vì MoMo chưa liên hệ trước.' },
};
const STATUS_KEYS: CareStatus[] = ['done', 'inProgress', 'waitingHuman', 'notContacted'];
const day = (iso: string | null) => iso ? date(iso).split(' ').at(-1) : '—';
const PAGE_SIZE = 50;

function Tier1({ v, onOpen }: { v: CareView; onOpen: (k: CareStatus) => void }) {
  const n = v.merchants, s = v.status;
  return <div className="care-hero care-tier">
    <div className="card hero">
      <span className="branch-title">Được MoMo chủ động chăm sóc</span>
      <span className="hero-value">{pct(v.proactive, n)}</span>
      <span className="branch-count">{num(v.proactive)}/{num(n)} merchant · mục tiêu 100%</span>
      <Progress value={v.proactive} max={n} color="#D84294"/>
      <small className="muted tiny">Có ít nhất một lượt MoMo liên hệ trước (thông báo, AI gọi, FO ghé) đến được merchant.</small>
    </div>
    <div className="care-branches">
      {STATUS_KEYS.map(k => {
        const { title, hint } = LIST[k], alert = k === 'notContacted' ? 'alert' : '';
        const body = <>
          <span className="branch-title">{title}</span>
          <span className="branch-value">{pct(s[k], n)}</span>
          <span className="branch-count">{num(s[k])}/{num(n)} merchant</span>
          <i style={{ background: STATUS_COLOR[k], width: `${n && s[k] ? Math.max(4, 100 * s[k] / n) : 0}%` }}/>
          <small className="muted tiny">{hint}</small>
        </>;
        return s[k] > 0
          ? <button key={k} type="button" className={`card branch ${alert}`} aria-haspopup="dialog" onClick={() => onOpen(k)}>{body}<small className="link tiny">Xem danh sách</small></button>
          : <div key={k} className="card branch">{body}</div>;
      })}
    </div>
  </div>;
}

/** Danh sách một ô: tìm, lọc theo chặng / lý do / đội, sắp xếp, 50 dòng mỗi trang; xuất CSV lấy mọi dòng đã lọc. */
const CLEAR_LIST = { lq: undefined, lstage: undefined, lreason: undefined, lteam: undefined, lin: undefined, lsort: undefined, lpage: undefined };
function CareListDrawer({ status, total, from, to, onClose }: { status: CareStatus; total: number; from?: string; to?: string; onClose: () => void }) {
  // Bộ lọc của ngăn lưu trên URL (lq, lstage…): mở merchant rồi bấm "←" thì ngăn, bộ lọc và trang vẫn y như lúc rời đi
  const [params, setParams] = useSearchParams(), g = (k: string) => params.get(k) ?? '';
  const q = g('lq'), stage = g('lstage') as Stage | '', reason = g('lreason') as CareReason | '', team = g('lteam'), calledIn = g('lin') === '1';
  const sort = (g('lsort') || 'recent') as CareListSort, page = Math.max(1, Number(g('lpage')) || 1);
  const put = (patch: Record<string, string>, keepPage = false) => setParams(prev => {
    const next = new URLSearchParams(prev);
    for (const [k, v] of Object.entries(patch)) if (v) next.set(k, v); else next.delete(k);
    if (!keepPage) next.delete('lpage');
    return next;
  }, { replace: true });
  const setStage = (v: Stage | '') => put({ lstage: v }), setReason = (v: CareReason | '') => put({ lreason: v }), setTeam = (v: string) => put({ lteam: v });
  const setCalledIn = (v: boolean) => put({ lin: v ? '1' : '' }), setSort = (v: CareListSort) => put({ lsort: v === 'recent' ? '' : v }), setPage = (n: number) => put({ lpage: n > 1 ? String(n) : '' }, true);
  const [term, setTerm] = useState(q), [exporting, setExporting] = useState(false);
  useEffect(() => { const t = setTimeout(() => { if (term.trim() !== q) put({ lq: term.trim() }); }, 300); return () => clearTimeout(t); }, [term]); // eslint-disable-line react-hooks/exhaustive-deps
  const f: CareListFilter = { status, from, to, q: q || undefined, stage: stage || undefined, reason: reason || undefined, team: team || undefined, calledIn, sort, page, size: PAGE_SIZE };
  const { data, isPending, isFetching, isError, refetch } = useCareList(f);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.size)) : 1, at = data?.page ?? page, filtered = !!(q || stage || reason || team || calledIn);
  const fc = data?.facets, opt = (label: string, n?: number) => n === undefined ? label : `${label} (${num(n)})`;
  const contact = status === 'notContacted' ? 'Ngày onboard' : 'Liên hệ gần nhất';
  async function exportCsv() {
    setExporting(true);
    try {
      const all = await fetchCareListAll(f);
      const head = ['Mã merchant', 'Tên cửa hàng', 'SĐT', 'Tỉnh/TP', 'Chặng', 'Ngày onboard', 'Liên hệ chủ động gần nhất', 'Còn chờ', 'Đang ở', 'Đã tự gọi vào'];
      const rows = all.items.map(m => [m.id, m.storeName, m.phoneMasked, m.province, stages[m.stage] ?? m.stage, day(m.onboardedAt), day(m.lastAt),
        m.openReasons.map(r => REASON_LABEL[r]).join(', '), m.teams.map(t => teams[t] ?? t).join(', '), m.calledIn ? 'Có' : '']);
      const cell = (v = '') => '"' + (/^[=+\-@\t\r]/.test(v) ? "'" + v : v).replaceAll('"', '""') + '"';
      const url = URL.createObjectURL(new Blob(['\ufeff' + [head, ...rows].map(r => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8;' }));
      const a = document.createElement('a'); a.href = url; a.download = `merchant-${status}-${vnDay(now().getTime())}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success(`Đã xuất ${num(all.total)} merchant`);
    } catch { toast.error('Chưa xuất được CSV, thử lại sau'); } finally { setExporting(false); }
  }
  return <Modal open drawer onClose={onClose} title={`${LIST[status].title} · ${num(total)} merchant`} description={LIST[status].desc}>
    <div className="care-list-tools">
      <label className="care-list-search"><Search size={16}/><input type="search" value={term} onChange={e => setTerm(e.target.value)} placeholder="Tên, mã hoặc số cuối SĐT" aria-label="Tìm merchant"/></label>
      <Select aria-label="Chặng" value={stage} onChange={e => setStage(e.target.value as Stage | '')}
        options={[['', 'Mọi chặng'], ...(Object.keys(stages) as Stage[]).filter(k => fc?.stages[k]).map(k => [k, opt(stages[k], fc?.stages[k])] as [string, string])]}/>
      {status === 'inProgress' && <Select aria-label="Còn chờ" value={reason} onChange={e => setReason(e.target.value as CareReason | '')}
        options={[['', 'Mọi lý do'], ...(Object.keys(REASON_LABEL) as CareReason[]).filter(k => fc?.reasons[k]).map(k => [k, opt(REASON_LABEL[k], fc?.reasons[k])] as [string, string])]}/>}
      {status === 'waitingHuman' && <Select aria-label="Đội đang giữ ca" value={team} onChange={e => setTeam(e.target.value)}
        options={[['', 'Mọi đội'], ...Object.entries(fc?.teams ?? {}).sort((a, b) => b[1] - a[1]).map(([k, n]) => [k, opt(teams[k] ?? k, n)] as [string, string])]}/>}
      {status === 'notContacted' && !!fc?.calledIn && <label className="inline tiny"><input type="checkbox" checked={calledIn} onChange={e => setCalledIn(e.target.checked)}/> Đã tự gọi vào ({num(fc.calledIn)})</label>}
      <Select aria-label="Sắp xếp" value={sort} onChange={e => setSort(e.target.value as CareListSort)}
        options={[['recent', status === 'notContacted' ? 'Mới onboard trước' : 'Liên hệ gần nhất trước'], ['oldest', status === 'notContacted' ? 'Onboard lâu nhất trước' : 'Lâu chưa liên hệ trước'], ['name', 'Tên A–Z']]}/>
      <Button small onClick={() => void exportCsv()} disabled={exporting || !data?.total}><Download size={15}/>{exporting ? 'Đang xuất…' : 'Xuất CSV'}</Button>
    </div>
    {isPending ? <Skeleton/> : isError && !data ? <ErrorState onRetry={() => void refetch()}/> : !data?.total ? <EmptyState title="Không có merchant phù hợp" text={filtered ? 'Thử đổi từ khóa hoặc bộ lọc.' : 'Ô này chưa có merchant.'}/> : <>
      <p className="muted tiny care-list-count">{num((at - 1) * data.size + 1)}–{num(Math.min(at * data.size, data.total))} trên {num(data.total)} merchant{filtered ? ' phù hợp' : ''}</p>
      <div className={`table-scroll ${isFetching ? 'is-refreshing' : ''}`}><table>
        <thead><tr><th>Merchant</th><th>Chặng</th>
          {status === 'inProgress' && <th>Còn chờ</th>}{status === 'waitingHuman' && <th>Đang ở</th>}
          <th>{contact}</th>{status === 'notContacted' && <th></th>}</tr></thead>
        <tbody>{data.items.map(m => <tr key={m.id}>
          <td><Link className="link" to={'/merchants/' + m.id}>{m.storeName}</Link><br/><small className="muted">{m.id} · {m.phoneMasked}</small></td>
          <td>{stages[m.stage] ?? m.stage}</td>
          {status === 'inProgress' && <td>{m.openReasons.map(r => REASON_LABEL[r]).join(', ')}</td>}
          {status === 'waitingHuman' && <td>{m.teams.map(t => teams[t] ?? t).join(', ')}</td>}
          <td>{day(status === 'notContacted' ? m.onboardedAt : m.lastAt)}</td>
          {status === 'notContacted' && <td>{m.calledIn && <Badge tone="orange">Đã tự gọi vào</Badge>}</td>}
        </tr>)}</tbody>
      </table></div>
      {pages > 1 && <div className="table-footer">
        <span>Trang {num(at)} / {num(pages)}</span>
        <div className="inline">
          <Button small disabled={at <= 1} onClick={() => setPage(1)}>Đầu</Button>
          <Button small disabled={at <= 1} onClick={() => setPage(at - 1)}>Trước</Button>
          <Button small disabled={at >= pages} onClick={() => setPage(at + 1)}>Sau</Button>
          <Button small disabled={at >= pages} onClick={() => setPage(pages)}>Cuối</Button>
        </div>
      </div>}
    </>}
  </Modal>;
}

/** Danh sách lý do / chủ đề gọn: mỗi dòng một hàng (tên · thanh % xong · số merchant), hiện TOP dòng, phần còn lại xổ xuống. */
const TOP = 3;
function BranchList({ caption, unit, rows }: { caption: string; unit: string; rows: { key: string; name: string; hint?: string; merchants: number; done: number; open: () => void }[] }) {
  const [all, setAll] = useState(false), shown = all ? rows : rows.slice(0, TOP), rest = rows.length - TOP;
  if (!rows.length) return <p className="muted tiny">Chưa có dữ liệu trong khoảng ngày này.</p>;
  return <div>
    <div className="branch-caption">{caption}</div>
    <div className="branch-rows">{shown.map(r => <button key={r.key} type="button" className="branch-row" title={r.hint} onClick={r.open}>
      <span className="br-name">{r.name}</span>
      <span className="br-bar" aria-hidden><i style={{ width: `${r.merchants ? Math.round(100 * r.done / r.merchants) : 0}%` }}/></span>
      <span className="br-pct"><b>{pct(r.done, r.merchants)}</b> xong</span>
      <span className="br-n">{num(r.merchants)} merchant</span>
      <ChevronRight size={15} className="muted"/>
    </button>)}</div>
    {rest > 0 && <button type="button" className="branch-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? <>Thu gọn <ChevronUp size={14}/></> : <>Xem thêm {rest} {unit} <ChevronDown size={14}/></>}</button>}
  </div>;
}

function Tier2({ v }: { v: CareView }) {
  const n = v.merchants, p = v.passive;
  // Ngăn chi tiết lý do lưu trên URL (?drill=, ?pdrill=) để quay về từ hồ sơ merchant vẫn mở đúng ngăn
  const [params, setParams] = useSearchParams();
  const drill = params.get('drill'), opened = v.active.reasons.find(r => r.reason === drill);
  const passiveDrill = params.get('pdrill'), openedPassive = p.groups.find(g => g.group === passiveDrill);
  const put = (key: string, value: string | null) => setParams(prev => { const next = new URLSearchParams(prev); if (value) next.set(key, value); else next.delete(key); return next; }, { replace: true });
  const setDrill = (r: CareReason | null) => put('drill', r), setPassiveDrill = (g: CarePassiveGroup | null) => put('pdrill', g);
  const openCall = (callId: string) => { const next = new URLSearchParams(params); next.delete('pdrill'); next.set('callId', callId); setParams(next); };
  const activeRows = [...v.active.reasons].sort((a, b) => b.merchants - a.merchants), passiveRows = [...p.groups].sort((a, b) => b.merchants - a.merchants);
  return <>
    {/* Tầng 2 (Phong 29/11): hai thẻ cùng khuôn — số chính, một dòng phụ, 3 dòng nhiều merchant nhất, bấm "Xem thêm" để xổ phần còn lại */}
    <div className="grid2 care-tier">
      <Card title="Chủ động · MoMo liên hệ trước" description="MoMo liên hệ merchant trước khi merchant phải gọi.">
        <div className="card-body branch-body">
          <div className="branch-head"><span className="branch-value">{pct(v.active.merchants, n)}</span><span className="branch-count">{num(v.active.merchants)}/{num(n)} merchant</span></div>
          <div className="branch-split">
            <span><b>{pct(v.status.done, v.proactive)}</b> đã chăm sóc xong <small>{num(v.status.done)}/{num(v.proactive)} merchant được liên hệ</small></span>
            <span><b>{pct(v.status.inProgress + v.status.waitingHuman, v.proactive)}</b> còn đang xử lý <small>{num(v.status.inProgress + v.status.waitingHuman)}/{num(v.proactive)} merchant được liên hệ</small></span>
          </div>
          <BranchList caption="Theo lý do chăm sóc" unit="lý do" rows={activeRows.map(r => ({ key: r.reason, name: REASON_LABEL[r.reason], hint: REASON_HINT[r.reason], merchants: r.merchants, done: r.done, open: () => setDrill(r.reason) }))}/>
        </div>
      </Card>
      <Card title="Bị động · Merchant tự liên hệ" description="Merchant gọi vào tổng đài AI hoặc CS.">
        <div className="card-body branch-body">
          <div className="branch-head"><span className="branch-value">{pct(p.merchants, n)}</span><span className="branch-count">{num(p.merchants)}/{num(n)} merchant</span></div>
          <div className="branch-split">
            <span className={p.beforeProactive ? 'warn' : ''} title="Merchant phải tự gọi khi MoMo chưa liên hệ lần nào: điểm mù cần giảm"><b>{pct(p.beforeProactive, p.merchants)}</b> gọi khi MoMo chưa liên hệ <small>{num(p.beforeProactive)}/{num(p.merchants)} · điểm mù</small></span>
            <span><b>{pct(p.afterProactive, p.merchants)}</b> gọi lại sau khi đã được liên hệ <small>{num(p.afterProactive)}/{num(p.merchants)}</small></span>
          </div>
          <BranchList caption={`Theo chủ đề cuộc gọi · ${num(p.calls)} cuộc gọi vào tổng đài AI`} unit="chủ đề" rows={passiveRows.map(g => ({ key: g.group, name: PASSIVE_LABEL[g.group], merchants: g.merchants, done: g.done, open: () => setPassiveDrill(g.group) }))}/>
        </div>
      </Card>
    </div>
    {opened && <Modal open drawer onClose={() => setDrill(null)} title={`${REASON_LABEL[opened.reason]} · ${num(opened.merchants)} merchant`}
      description={opened.reason === 'incident' ? 'Từng sự cố, mới nhất trước. % tính trên merchant bị ảnh hưởng trong bộ lọc.' : 'Từng loại chăm sóc. % tính trên merchant đã được liên hệ vì lý do này.'}>
      <div className="item-list">{opened.items.length ? opened.items.map(it => <ItemCard key={it.key} it={it}/>) : <p className="muted">Chưa có dữ liệu.</p>}</div>
    </Modal>}
    {openedPassive && <Modal open drawer onClose={() => setPassiveDrill(null)} title={`Merchant gọi vào · ${PASSIVE_LABEL[openedPassive.group]} · ${num(openedPassive.merchants)} merchant`}
      description="Từng chủ đề do AI phân loại. Xong = cuộc gọi gần nhất đã xử lý xong: AI xong ngay, hoặc người đã xử lý xong ca được chuyển.">
      <div className="item-list">{openedPassive.items.map(it => <PassiveItemCard key={it.topic} it={it} onOpen={openCall}/>)}</div>
    </Modal>}
  </>;
}

/** Tên từng loại chăm sóc (trigger) cho phần xem chi tiết. */
const TRIGGER_LABEL: Record<string, [string, string]> = {
  soundbox_offline_while_selling: ['Loa mất kết nối khi đang bán', 'Báo loa đang không có mạng và cách kết nối lại'],
  battery_low: ['Pin loa yếu', 'Nhắc merchant sạc loa'],
  sim_expiring: ['SIM loa sắp hết hạn', 'Nhắc gia hạn gói mạng của loa trong app'],
  txn_drop: ['Giao dịch giảm', 'Hỏi thăm khi giao dịch giảm so với thường ngày'],
  anomaly: ['Giao dịch bất thường', 'Giao dịch khác thói quen của cửa hàng'],
  welcome: ['Chào mừng nhận loa', 'Hướng dẫn gắn loa vào cửa hàng'],
  onboarding: ['Gọi hướng dẫn sau khi map', 'AI gọi hướng dẫn dùng loa'],
  first_txn_check: ['Kiểm tra giao dịch đầu tiên', 'Hướng dẫn nhận giao dịch đầu tiên qua loa'],
  first_txn_followup: ['Hỏi thăm sau giao dịch đầu tiên', 'Hỏi loa báo tiền có hoạt động tốt sau giao dịch đầu'],
  map_reminder: ['Nhắc map loa', 'Nhắc gắn loa vào cửa hàng, kèm hướng dẫn từng bước'],
  nurturing: ['Hỏi thăm định kỳ', 'Hỏi thăm trải nghiệm theo nhu cầu cửa hàng'],
  win_back: ['Giữ chân merchant ngừng dùng loa', 'Mời quán dùng lại loa báo tiền, kèm cách bắt đầu lại'],
  visit: ['Sale/FO ghé điểm bán', 'Việc cần đến tận nơi'],
};
const OTHER_TRIGGER: [string, string] = ['Chăm sóc khác', 'Lượt chăm sóc khác'];
const DONE_COLOR = { notice: '#2E9E6A', ai_call: '#3F8FED', field: '#0E7C66', open: '#F79009', missed: '#C9C3CC' };

/** Một sự cố hoặc một loại chăm sóc: đã báo, đã xong, xong nhờ kênh nào. */
function ItemCard({ it }: { it: CareItem }) {
  const inc = it.incident, total = inc ? Math.max(inc.affected, it.merchants) : it.merchants;
  const [title, hint] = inc ? [inc.title, `${inc.id} · tạo lúc ${date(inc.createdAt)}`] : it.key === 'inc:' ? ['Sự cố chưa gắn mã', 'Lượt báo sự cố không ghi mã sự cố'] : TRIGGER_LABEL[it.trigger ?? ''] ?? OTHER_TRIGGER;
  const parts = ([['notice', 'Xong qua thông báo', it.doneBy.notice], ['ai_call', 'Xong qua AI gọi', it.doneBy.ai_call], ['field', 'Xong qua Sale/FO', it.doneBy.field],
    ['open', 'Chưa xong', it.merchants - it.done], ['missed', 'Chưa liên hệ được', total - it.merchants]] as const).filter(([, , n]) => n > 0);
  const note = inc && !it.merchants ? (inc.status === 'PENDING_APPROVAL' ? 'Sự cố đang chờ duyệt nên chưa báo merchant.' : 'Chưa có lượt liên hệ nào gắn với sự cố này.') : '';
  return <section className="card item-card">
    <div className="spread"><strong>{title}</strong>{inc && <span className="inline"><Badge value={inc.severity}/><Badge value={inc.status}/></span>}</div>
    {hint && <small className="muted">{hint}</small>}
    <div className="item-stats">
      {inc && <div><span className="branch-value">{pct(it.merchants, total)}</span><small>đã báo · {num(it.merchants)}/{num(total)} merchant bị ảnh hưởng</small></div>}
      <div><span className="branch-value">{pct(it.done, total)}</span><small>đã xong · {num(it.done)}/{num(total)} merchant</small></div>
    </div>
    {note ? <p className="muted tiny">{note}</p> : <>
      <div className="split-bar" role="img" aria-label={parts.map(([k, t, n]) => `${t} ${n}`).join(', ')}>
        {parts.map(([k, t, n]) => <i key={k} title={`${t}: ${n}`} style={{ flexGrow: n, background: DONE_COLOR[k] }}/>)}
      </div>
      <ul className="split-legend inline-legend">{parts.map(([k, t, n]) => <li key={k}><i style={{ background: DONE_COLOR[k] }}/>{t} <b>{num(n)}</b></li>)}</ul>
    </>}
    {inc && <Link className="link tiny" to={'/incidents/' + inc.id}>Xem sự cố →</Link>}
  </section>;
}

const PASSIVE_OUT: Record<CarePassiveOutcome, [string, string]> = { ai: ['Xong ngay với AI', '#3F8FED'], human: ['Xong nhờ người', '#0E7C66'], waiting: ['Đang chờ người', '#F79009'], open: ['Chưa xong', '#E8590C'], missed: ['Gọi nhỡ', '#C9C3CC'] };

/** Một chủ đề cuộc gọi vào: bao nhiêu merchant đã xong và xong nhờ ai, kèm các cuộc gọi gần nhất để mở ra nghe lại. */
function PassiveItemCard({ it, onOpen }: { it: CarePassiveItem; onOpen: (callId: string) => void }) {
  const parts = (Object.keys(PASSIVE_OUT) as CarePassiveOutcome[]).filter(k => it.split[k] > 0);
  return <section className="card item-card">
    <strong>{topicLabel[it.topic as keyof typeof topicLabel] ?? 'Chưa phân loại'}</strong>
    <div className="item-stats">
      <div><span className="branch-value">{pct(it.done, it.merchants)}</span><small>đã xong · {num(it.done)}/{num(it.merchants)} merchant</small></div>
      <div><span className="branch-value">{num(it.calls)}</span><small>cuộc gọi vào</small></div>
    </div>
    <div className="split-bar" role="img" aria-label={parts.map(k => `${PASSIVE_OUT[k][0]} ${it.split[k]}`).join(', ')}>
      {parts.map(k => <i key={k} title={`${PASSIVE_OUT[k][0]}: ${it.split[k]}`} style={{ flexGrow: it.split[k], background: PASSIVE_OUT[k][1] }}/>)}
    </div>
    <ul className="split-legend inline-legend">{parts.map(k => <li key={k}><i style={{ background: PASSIVE_OUT[k][1] }}/>{PASSIVE_OUT[k][0]} <b>{num(it.split[k])}</b></li>)}</ul>
    <ul className="call-list">{it.recent.map(c => <li key={c.callId}>
      <div className="spread"><span><Link className="link" to={'/merchants/' + c.merchantId}>{c.storeName}</Link> <small className="muted">· {date(c.at)}</small></span>
        <span className="inline"><span className="out-dot" style={{ background: PASSIVE_OUT[c.outcome][1] }}/>{PASSIVE_OUT[c.outcome][0]}</span></div>
      {c.summary && <p>{c.summary}</p>}
      <button type="button" className="link tiny" onClick={() => onOpen(c.callId)}>Xem cuộc gọi →</button>
    </li>)}</ul>
  </section>;
}

/** Thứ tự leo thang theo nhánh ở tầng 2: chủ động bắt đầu từ thông báo; bị động bắt đầu khi merchant gọi vào nên không có bước thông báo. */
const FLOW: Record<CareMode, string> = {
  all: '',
  active: 'MoMo liên hệ trước: Thông báo → AI gọi ra → CS → Sale/FO',
  passive: 'Merchant gọi vào: AI Call Center nghe máy → CS → Sale/FO',
};

function Tier3({ v, mode, setMode }: { v: CareView; mode: CareMode; setMode: (m: CareMode) => void }) {
  const steps = v.channels[mode].filter(r => mode !== 'passive' || r.channel !== 'notice');
  return <>
    <div className="spread tier-head care-tier">
      <div><strong>Chất lượng từng kênh · {mode === 'passive' ? 'Bị động' : 'Chủ động'}</strong><p className="muted tiny mt4">{FLOW[mode]}</p></div>
      <Tabs items={[['active', 'Chủ động'], ['passive', 'Bị động']]} value={mode} onChange={m => setMode(m as CareMode)}/>
    </div>
    {mode === 'passive' && <div className="flow-start"><PhoneIncoming size={15}/>Merchant gọi vào <b>{num(v.passive.merchants)}</b> merchant · <b>{num(v.passive.calls)}</b> cuộc gọi</div>}
    <div className={`channel-flow n${steps.length}`}>{steps.map((r, i) => <ChannelCard key={r.channel} r={r} mode={mode} last={i === steps.length - 1}/>)}</div>
  </>;
}

/** Mỗi kênh một khuôn: số chính = % xong ngay tại kênh, thanh chia 100% (xong · chuyển bước sau · chưa xong · không liên lạc được), rồi 1–3 dòng chất lượng riêng. */
const CARD: Record<CareChannel, { does: string; done: string; unit: string; fwd: string; missed: string }> = {
  notice: { does: 'Thông báo trong ứng dụng MoMo', done: 'xong ngay sau thông báo', unit: 'lượt', fwd: 'Hẹn AI gọi', missed: 'Chưa mở' },
  ai_call: { does: 'AI gọi ra theo lịch chăm sóc', done: 'xong ngay trong cuộc gọi', unit: 'cuộc gọi', fwd: 'Chuyển người', missed: 'Không nghe máy' },
  telesale: { does: 'Ca chuyển sang người: CS, CS thanh toán, rủi ro, giữ chân', done: 'ca đã xử lý xong', unit: 'ca', fwd: '', missed: '' },
  field: { does: 'Việc cần đến tận điểm bán', done: 'ca đã xử lý xong', unit: 'ca', fwd: '', missed: '' },
};
const SPLIT_COLOR = { done: '#2E9E6A', forwarded: '#7759D2', open: '#F79009', missed: '#C9C3CC' };

function ChannelCard({ r, mode, last }: { r: CareChannelRow; mode: CareMode; last: boolean }) {
  const [name, to] = CHANNEL[r.channel], sp = r.split;
  const c = mode === 'passive' && r.channel === 'ai_call' ? { ...CARD.ai_call, does: 'AI nghe máy khi merchant gọi vào', missed: 'Gọi nhỡ' } : CARD[r.channel];
  const parts = ([['done', 'Xong'], ['forwarded', c.fwd], ['open', 'Chưa xong'], ['missed', c.missed]] as const).filter(([k, t]) => t && (sp[k] > 0 || k === 'done'));
  const quality = r.channel === 'notice' ? [<>Merchant tự làm theo hướng dẫn <b>{num(r.selfDone ?? 0)}</b> lượt</>]
    : r.channel === 'ai_call' ? [
      <>Điểm chất lượng <b>{r.rating == null ? '—' : `${num(r.rating)}/5`}</b></>,
      <>Merchant vui vẻ cuối cuộc gọi <b>{pct(r.positive ?? 0, r.scored ?? 0)}</b> ({num(r.positive ?? 0)}/{num(r.scored ?? 0)})</>,
      // đánh giá độc lập: AI chấm so với người chấm lại, trên các cuộc gọi có cả hai (ẩn khi chưa có)
      ...(r.agreement?.samples ? [<>Tỷ lệ AI chấm khớp người chấm lại <b>{r.agreement.matchRate}%</b> trên {num(r.agreement.samples)} cuộc gọi</>] : []),
    ] : [
      <>Đóng đúng hạn SLA <b>{r.closed ? `${num(r.onTime ?? 0)}/${num(r.closed)}` : '—'}</b> ca</>,
      <>Thời gian xử lý trung vị <b>{r.medianHours == null ? '—' : `${num(r.medianHours)} giờ`}</b></>,
    ];
  return <div className="channel-step">
    <section className="card channel-card">
      <div className="spread"><Link className="link" to={to}><strong>{name}</strong></Link><small className="muted">{num(r.handled)} {c.unit}</small></div>
      <small className="muted">{c.does}</small>
      {!r.handled ? <p className="muted channel-empty">Chưa có {c.unit} nào trong bộ lọc này</p> : <>
        <div className="channel-main"><span className="branch-value">{pct(sp.done, r.handled)}</span><span className="muted">{c.done}</span></div>
        <small className="branch-count">{num(sp.done)}/{num(r.handled)} {c.unit}</small>
        <div className="split-bar" role="img" aria-label={parts.map(([k, t]) => `${t} ${sp[k]}`).join(', ')}>
          {parts.map(([k, t]) => sp[k] > 0 && <i key={k} title={`${t}: ${sp[k]}`} style={{ flexGrow: sp[k], background: SPLIT_COLOR[k] }}/>)}
        </div>
        <ul className="split-legend">{parts.map(([k, t]) => <li key={k}><i style={{ background: SPLIT_COLOR[k] }}/>{t} <b>{num(sp[k])}</b></li>)}</ul>
        <ul className="channel-quality">{quality.map((q, i) => <li key={i}>{q}</li>)}</ul>
      </>}
    </section>
    {!last && <span className="flow-arrow" aria-hidden>→</span>}
  </div>;
}
