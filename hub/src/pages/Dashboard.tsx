import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronRight, Clock, PhoneIncoming } from 'lucide-react';
import type { CareChannel, CareChannelRow, CareItem, CareMode, CarePassiveGroup, CarePassiveItem, CarePassiveOutcome, CareReason, CareView } from '@mca/shared';
import { useCare, useDashboard, useIncidents } from '../services/api';
import { Badge, Card, ErrorState, Modal, PageTitle, Progress, Skeleton, Tabs } from '../components/ui';
import { date, num, now } from '../lib/format';
import { stages } from '../lib/labels';
import { topicLabel } from '../lib/quality';

/** Thống kê (Phong 29/11): bộ lọc ngày onboard → Tầng 1 chỉ số chính → Tầng 2 chủ động / bị động → Tầng 3 chất lượng từng kênh.
 * Mọi số do GET /views/care tính từ cơ sở dữ liệu; không tính nhóm đối chứng. */
const DAY = 86_400_000;
const vnDay = (t: number) => new Date(t + 7 * 3_600_000).toISOString().slice(0, 10);
const PRESETS: [string, string, number | null][] = [['all', 'Tất cả', null], ['7', '7 ngày', 7], ['30', '30 ngày', 30], ['90', '90 ngày', 90], ['custom', 'Tùy chọn', null]];
const dmy = (d: string) => d.split('-').reverse().join('/');
const pct = (part: number, total: number) => total ? `${Math.round(100 * part / total)}%` : '—';
const REASON_LABEL: Record<CareReason, string> = { incident: 'Sự cố hệ thống', device: 'Loa gặp vấn đề', txn: 'Giao dịch giảm bất thường', onboarding: 'Merchant mới', nurturing: 'Chăm sóc định kỳ', other: 'Khác' };
const REASON_HINT: Record<CareReason, string> = { incident: 'Báo sự cố, hướng dẫn xử lý và hỏi thăm sau sự cố', device: 'Loa mất kết nối khi đang bán, pin yếu, SIM sắp hết hạn', txn: 'Giao dịch giảm hoặc bất thường so với thường ngày', onboarding: 'Chào mừng, nhắc map loa, kiểm tra giao dịch đầu tiên', nurturing: 'Hỏi thăm, nhắc tính năng định kỳ', other: 'Lý do khác' };
/** Bị động: nhóm chủ đề cuộc gọi vào, cùng cách gọi với tầng chủ động. */
const PASSIVE_LABEL: Record<CarePassiveGroup, string> = { device: 'Loa gặp vấn đề', money: 'Tiền & giao dịch', incident: 'Sự cố hệ thống', account: 'Hồ sơ hộ kinh doanh', complaint: 'Khiếu nại, rủi ro, muốn ngừng', question: 'Hỏi cách dùng', other: 'Chưa phân loại' };
const CHANNEL: Record<CareChannel, [string, string]> = { notice: ['Thông báo', '/noti'], ai_call: ['AI Call Center', '/ai-calls'], telesale: ['CS & nhóm chuyên môn', '/ai-calls?tab=handoffs'], field: ['Sale / FO', '/queues/field'] };
const STATUS_COLOR = { done: '#2E9E6A', inProgress: '#3F8FED', waitingHuman: '#F79009', notContacted: '#D92D20' };

export default function Dashboard() {
  const [params, setParams] = useSearchParams();
  const from = params.get('from') ?? undefined, to = params.get('to') ?? undefined, mode: CareMode = params.get('mode') === 'passive' ? 'passive' : 'active';
  const preset = params.get('range') ?? (from || to ? 'custom' : 'all');
  const [showMissing, setShowMissing] = useState(false);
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
        Cập nhật {date(data.asOf)} · {num(data.merchants)} merchant {data.from || data.to ? `onboard ${data.from ? 'từ ' + dmy(data.from) : ''}${data.to ? ' đến ' + dmy(data.to) : ''}` : 'đã onboard'} · {data.holdout ? `không tính ${num(data.holdout)} merchant nhóm đối chứng · ` : ''}dữ liệu minh họa
      </p>
      {data.merchants === 0 ? <Card className="section-gap"><div className="card-body"><p className="muted">Không có merchant onboard trong khoảng ngày này.</p></div></Card> : <>
        <Tier1 v={data} open={showMissing} toggle={() => setShowMissing(s => !s)}/>
        <Tier2 v={data} mode={mode} setMode={m => set({ mode: m === 'passive' ? m : undefined })}/>
        <Tier3 v={data} mode={mode} setMode={m => set({ mode: m === 'passive' ? m : undefined })}/>
      </>}
    </>}
  </>;
}

/** Việc cần làm (không phải chỉ số): giữ từ trang cũ. */
function TodayStrip() {
  const { data } = useDashboard(), { data: incidents } = useIncidents();
  const p1 = incidents?.items.filter(i => i.severity === 'P1' && i.status === 'PENDING_APPROVAL') ?? [];
  return <section className="today-strip section-gap" aria-label="Việc cần làm hôm nay">
    <strong><Clock size={17}/>Việc cần làm hôm nay</strong>
    <Link to={p1[0] ? '/incidents/' + p1[0].id + '/approve' : '/incidents'}><Badge tone="red">{p1.length}</Badge> sự cố P1 chờ duyệt</Link>
    <Link to="/orchestrator?tab=review"><Badge tone="purple">{data?.review ?? 0}</Badge> merchant cần duyệt</Link>
    <Link to="/ai-calls?tab=handoffs"><Badge tone="orange">{data?.handoffs.open ?? 0}</Badge> ca chờ người nhận · {data?.handoffs.overdue ?? 0} quá SLA</Link>
  </section>;
}

function Tier1({ v, open, toggle }: { v: CareView; open: boolean; toggle: () => void }) {
  const n = v.merchants, s = v.status;
  const branches: [keyof typeof s, string, string][] = [
    ['done', 'Đã chăm sóc xong', 'Mọi lượt chủ động đã có kết quả, không còn ca chờ người'],
    ['inProgress', 'Đang xử lý', 'Còn lượt chờ merchant làm theo hoặc AI gọi lại'],
    ['waitingHuman', 'Đang chờ người', 'Có ca chuyển CS, Sale/FO hoặc nhóm chuyên môn chưa xong'],
    ['notContacted', 'Chưa được liên hệ', 'MoMo chưa có lượt chủ động nào đến được merchant'],
  ];
  return <>
    <div className="care-hero care-tier">
      <div className="card hero">
        <span className="branch-title">Được MoMo chủ động chăm sóc</span>
        <span className="hero-value">{pct(v.proactive, n)}</span>
        <span className="branch-count">{num(v.proactive)}/{num(n)} merchant · mục tiêu 100%</span>
        <Progress value={v.proactive} max={n} color="#D84294"/>
        <small className="muted tiny">Có ít nhất một lượt MoMo liên hệ trước (thông báo, AI gọi, FO ghé) đến được merchant.</small>
      </div>
      <div className="care-branches">
        {branches.map(([k, title, hint]) => {
          const body = <>
            <span className="branch-title">{title}</span>
            <span className="branch-value">{pct(s[k], n)}</span>
            <span className="branch-count">{num(s[k])}/{num(n)} merchant</span>
            <i style={{ background: STATUS_COLOR[k], width: `${n && s[k] ? Math.max(4, 100 * s[k] / n) : 0}%` }}/>
            <small className="muted tiny">{hint}</small>
          </>;
          return k === 'notContacted' && s[k] > 0
            ? <button key={k} type="button" className={`card branch alert ${open ? 'active' : ''}`} aria-expanded={open} onClick={toggle}>{body}<small className="link tiny">{open ? 'Ẩn danh sách' : 'Xem danh sách'}</small></button>
            : <div key={k} className="card branch">{body}</div>;
        })}
      </div>
    </div>
    {open && s.notContacted > 0 && <Card className="section-gap" title={`${s.notContacted} merchant chưa được liên hệ`} description="Mới onboard trước. Merchant đã tự gọi vào vẫn nằm ở đây vì MoMo chưa liên hệ trước.">
      <div className="table-scroll"><table>
        <thead><tr><th>Merchant</th><th>Chặng</th><th>Ngày onboard</th><th></th></tr></thead>
        <tbody>{v.notContacted.map(m => <tr key={m.id}>
          <td><Link className="link" to={'/merchants/' + m.id}>{m.storeName}</Link><br/><small className="muted">{m.id}</small></td>
          <td>{stages[m.stage as keyof typeof stages] ?? m.stage}</td>
          <td>{m.onboardedAt ? date(m.onboardedAt).split(' ').at(-1) : '—'}</td>
          <td>{m.calledIn && <Badge tone="orange">Đã tự gọi vào</Badge>}</td>
        </tr>)}</tbody>
      </table></div>
    </Card>}
  </>;
}

function Tier2({ v, mode, setMode }: { v: CareView; mode: CareMode; setMode: (m: CareMode) => void }) {
  const n = v.merchants, p = v.passive;
  const pick = (m: CareMode) => setMode(m);
  const [drill, setDrill] = useState<CareReason | null>(null), opened = v.active.reasons.find(r => r.reason === drill);
  const [passiveDrill, setPassiveDrill] = useState<CarePassiveGroup | null>(null), openedPassive = p.groups.find(g => g.group === passiveDrill);
  const [params, setParams] = useSearchParams();
  const openCall = (callId: string) => { setPassiveDrill(null); const next = new URLSearchParams(params); next.set('callId', callId); setParams(next); };
  return <>
    <div className="grid2 care-tier">
      <Card className={`mode-card ${mode === 'active' ? 'active' : ''}`} title={<span>Chủ động · MoMo liên hệ trước</span>}
        description="Theo lý do chăm sóc. Một merchant có thể có nhiều lý do. Bấm vào một lý do để xem từng sự cố hoặc từng loại chăm sóc."
        action={<button type="button" className="link tiny" onClick={() => pick('active')}>{mode === 'active' ? 'Đang xem kênh bên dưới ↓' : 'Xem chất lượng kênh'}</button>}>
        <div className="card-body stack">
          <div><span className="branch-value">{pct(v.active.merchants, n)}</span> <span className="branch-count">{num(v.active.merchants)}/{num(n)} merchant</span></div>
          {v.active.reasons.map(r => <button key={r.reason} type="button" className="reason-btn" title={REASON_HINT[r.reason]} onClick={() => setDrill(r.reason)}>
            <span className="spread"><strong>{REASON_LABEL[r.reason]}</strong><span>{num(r.merchants)} merchant · <b>{pct(r.done, r.merchants)}</b> xong <ChevronRight size={15}/></span></span>
            <Progress value={r.done} max={r.merchants} color="#2E9E6A"/>
          </button>)}
        </div>
      </Card>
      <Card className={`mode-card ${mode === 'passive' ? 'active' : ''}`} title={<span>Bị động · Merchant tự liên hệ</span>}
        description="Merchant gọi vào tổng đài AI hoặc CS. Mục tiêu: không còn merchant phải gọi khi MoMo chưa liên hệ. Bấm vào một lý do để xem từng cuộc gọi."
        action={<button type="button" className="link tiny" onClick={() => pick('passive')}>{mode === 'passive' ? 'Đang xem kênh bên dưới ↓' : 'Xem chất lượng kênh'}</button>}>
        <div className="card-body stack">
          <div><span className="branch-value">{pct(p.merchants, n)}</span> <span className="branch-count">{num(p.merchants)}/{num(n)} merchant</span></div>
          <div className="grid2" style={{ gap: 12 }}>
            <div className={`context-block ${p.beforeProactive ? 'warn' : ''}`}><small className="muted">Gọi khi MoMo chưa liên hệ</small><div className="kpi-value">{pct(p.beforeProactive, p.merchants)}</div><small className="muted">{num(p.beforeProactive)}/{num(p.merchants)} merchant · điểm mù</small></div>
            <div className="context-block"><small className="muted">Gọi lại sau khi đã được liên hệ</small><div className="kpi-value">{pct(p.afterProactive, p.merchants)}</div><small className="muted">{num(p.afterProactive)}/{num(p.merchants)} merchant</small></div>
          </div>
          {!!p.groups.length && <small className="muted">Theo chủ đề AI phân loại trên {num(p.calls)} cuộc gọi vào tổng đài AI</small>}
          {p.groups.map(g => <button key={g.group} type="button" className="reason-btn" onClick={() => setPassiveDrill(g.group)}>
            <span className="spread"><strong>{PASSIVE_LABEL[g.group]}</strong><span>{num(g.merchants)} merchant · <b>{pct(g.done, g.merchants)}</b> xong <ChevronRight size={15}/></span></span>
            <Progress value={g.done} max={g.merchants} color="#2E9E6A"/>
          </button>)}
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
  map_reminder: ['Nhắc map loa', 'Nhắc gắn loa vào cửa hàng, kèm hướng dẫn từng bước'],
  nurturing: ['Hỏi thăm định kỳ', 'Hỏi thăm trải nghiệm theo nhu cầu cửa hàng'],
  visit: ['Sale/FO ghé điểm bán', 'Việc cần đến tận nơi'],
  other: ['Khác', 'Lượt chăm sóc khác'],
};
const DONE_COLOR = { notice: '#2E9E6A', ai_call: '#3F8FED', field: '#0E7C66', open: '#F79009', missed: '#C9C3CC' };

/** Một sự cố hoặc một loại chăm sóc: đã báo, đã xong, xong nhờ kênh nào. */
function ItemCard({ it }: { it: CareItem }) {
  const inc = it.incident, total = inc ? Math.max(inc.affected, it.merchants) : it.merchants;
  const [title, hint] = inc ? [inc.title, `${inc.id} · tạo lúc ${date(inc.createdAt)}`] : it.key === 'inc:' ? ['Sự cố chưa gắn mã', 'Lượt báo sự cố không ghi mã sự cố'] : TRIGGER_LABEL[it.trigger ?? 'other'] ?? [it.trigger ?? 'Khác', ''];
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
  active: 'MoMo liên hệ trước: Thông báo → AI gọi ra → CS & nhóm chuyên môn → Sale/FO',
  passive: 'Merchant gọi vào: AI Call Center nghe máy → CS & nhóm chuyên môn → Sale/FO',
};

function Tier3({ v, mode, setMode }: { v: CareView; mode: CareMode; setMode: (m: CareMode) => void }) {
  const steps = v.channels[mode].filter(r => mode !== 'passive' || r.channel !== 'notice');
  return <>
    <div className="spread tier-head care-tier">
      <div><strong>Chất lượng từng kênh · {mode === 'passive' ? 'Bị động' : 'Chủ động'}</strong><p className="muted tiny mt4">{FLOW[mode]}. Thanh màu chia 100% những gì kênh đã nhận.</p></div>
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
      ...(r.agreement && r.agreement.samples > 0 ? [<>Điểm AI tự chấm khớp người chấm lại <b>{r.agreement.matchRate}%</b> ({num(r.agreement.samples)} cuộc)</>] : []),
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
