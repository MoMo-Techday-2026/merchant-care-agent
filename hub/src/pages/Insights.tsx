import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { DateRangeFilter, RANGE_PRESETS, useDateRange } from '../components/DateRange';
import { useUrlState } from '../lib/urlState';
import { PillSelect } from '../components/Filters';
import { ChevronRight, TrendingDown, TrendingUp } from 'lucide-react';
import type { CallTopic, ChurnReason, InsightPair, MerchantInsightsView } from '@mca/shared';
import { useMerchantInsights, useMerchantInsightsList, useMerchants } from '../services/api';
import { rowUrgency, URGENCY_GROUP, URGENCY_SIGNAL, urgencyMix } from '../lib/urgency';
import { CAPABILITY, careLabels, careTypes } from '../lib/careLabels';
import { StatsTabs } from '../components/SectionTabs';
import { Badge, Button, Card, ErrorState, Modal, PageTitle, Progress, Skeleton, Tabs } from '../components/ui';
import { date, noShout, num } from '../lib/format';
import { outcomeLabel, outcomeTone, sentimentLabel, sentimentTone, topicLabel } from '../lib/quality';

/** Insight khách hàng: merchant đang nói gì, cảm thấy thế nào, có ai sắp rời đi.
 * Thiết kế cho quy mô lớn: trang chỉ có số tổng và tên vấn đề; bấm vào mới mở chi tiết và danh sách merchant (theo trang), bấm merchant vào hồ sơ. */
const pct = (part: number, total: number) => total ? `${Math.round(100 * part / total)}%` : '—';
/** 61.234 → 61,2K; 1.250.000 → 1,3 tr: số lớn đọc nhanh. */
const big = (n: number) => n >= 1e6 ? `${num(Math.round(n / 1e5) / 10)} tr` : n >= 1e4 ? `${num(Math.round(n / 100) / 10)}K` : num(n);
/** Kỳ so sánh: hôm nay ↔ cùng giờ hôm qua; 7/30 ngày ↔ N ngày trước đó; tùy chọn ↔ khoảng liền trước; Tất cả thì không so. */
const since = (period: string) => period === 'today' ? 'cùng giờ hôm qua' : period === 'custom' ? 'khoảng liền trước' : `${period} ngày trước`;
type Filters = { period: string; from?: string; to?: string; group: string; province: string };
/** Vấn đề → nhóm nên nhận việc và việc nên làm. */
const OWNER: Record<CallTopic, [string, string]> = {
  speaker_offline: ['Kỹ thuật loa · Sale/FO', 'Kiểm tra theo vùng và dòng loa; reset từ xa không được thì cử FO'],
  sim_renewal: ['Product', 'Nhắc gia hạn sớm hơn, đường dẫn gia hạn một chạm'],
  payment_missing: ['CS thanh toán', 'Tra soát giao dịch, báo lại merchant trong ngày'],
  transaction_check: ['Product', 'Làm rõ chỗ tra cứu giao dịch trong ứng dụng'],
  incident: ['Ops trực sự cố', 'Cập nhật tiến độ cho merchant bị ảnh hưởng'],
  business_account: ['Nhóm hộ kinh doanh', 'Gọi lại hướng dẫn hồ sơ, thuế'],
  fraud: ['Rủi ro', 'Kiểm tra giao dịch, hướng dẫn bảo vệ mã QR'],
  complaint: ['CS · Giữ chân', 'Gọi lại trong ngày, xử lý nguyên nhân gốc'],
  feature_question: ['Product · Nội dung', 'Bổ sung hướng dẫn ngay trong ứng dụng'],
  check_in: ['—', ''],
  stop_calls: ['CRM', 'Tôn trọng yêu cầu, giảm tần suất liên hệ'],
  txn_drop: ['Sale/FO', 'Hỏi nguyên nhân doanh thu giảm, kiểm tra loa'],
};
const CHURN: Record<ChurnReason, [string, string, string]> = {
  leave: ['Nói muốn ngừng dùng, chuyển đơn vị khác', 'Giữ chân', 'Gọi lại trong 24 giờ, tìm lý do và đề xuất giữ chân'],
  complaint: ['Khiếu nại, đang bức xúc', 'CS · Giữ chân', 'Xử lý khiếu nại trong ngày, báo lại kết quả cho merchant'],
  revenue: ['Doanh thu giảm, nghi loa lỗi', 'Sale/FO', 'Kiểm tra loa và giao dịch tại điểm bán, giải thích rõ cho merchant'],
};
type Open = { kind: 'problem' | 'churn'; key: string } | null;

export default function Insights() {
  const [params, setParams] = useSearchParams();
  // Cùng bộ lọc ngày với các trang khác (Tất cả · Hôm nay · Tùy chọn, 7/30 ngày chọn nhanh trong lịch); chưa chọn thì 7 ngày như trước
  const range = useDateRange(RANGE_PRESETS, '7'), period = range.preset, group = params.get('group') ?? '', province = params.get('province') ?? '';
  const filters: Filters = { period, from: period === 'custom' ? range.from : undefined, to: period === 'custom' ? range.to : undefined, group, province };
  const { data, isPending, refetch } = useMerchantInsights({ period, from: filters.from, to: filters.to, group: group || undefined, province: province || undefined });
  const span = period === 'all' ? 'toàn bộ thời gian' : period === 'today' ? 'từ 0 giờ hôm nay' : period === 'custom' ? range.text || 'khoảng đã chọn' : `${period} ngày gần nhất`;
  // Ngăn chi tiết lưu trên URL (?xem=problem:speaker_offline): mở merchant rồi bấm "←" thì ngăn vẫn mở đúng chỗ
  const view = params.get('xem') ?? '', cut = view.indexOf(':');
  const open: Open = cut > 0 && /^(problem|churn)$/.test(view.slice(0, cut)) ? { kind: view.slice(0, cut) as 'problem' | 'churn', key: view.slice(cut + 1) } : null;
  const setOpen = (o: Open) => setParams(prev => { const next = new URLSearchParams(prev); next.delete('trang'); if (o) next.set('xem', `${o.kind}:${o.key}`); else next.delete('xem'); return next; }, { replace: true });
  const set = (k: string, v: string) => { const next = new URLSearchParams(params); if (v) next.set(k, v); else next.delete(k); setParams(next, { replace: true }); };
  return <>
    <PageTitle title="Thống kê"/>
    <StatsTabs value="insights"/>
    {/* Nhóm A/B/C và khu vực nằm cùng hàng với bộ lọc ngày */}
    <DateRangeFilter label="Khoảng thời gian" range={range}>
      <PillSelect label={CAPABILITY} value={group} options={[['', 'Tất cả'], ...careTypes.map(g => [g, careLabels[g]] as [string, string])]} onChange={v => set('group', v)}/>
      <PillSelect label="Khu vực" value={province} options={[['', 'Tất cả'], ...(data?.provinces ?? []).map(p => [p, p] as [string, string])]} onChange={v => set('province', v)}/>
    </DateRangeFilter>
    {isPending ? <Skeleton/> : !data ? <ErrorState onRetry={() => void refetch()}/> : <>
      {data.merchants === 0 ? <Card className="section-gap"><div className="card-body"><p className="muted">Không có merchant khớp bộ lọc.</p></div></Card> : <>
        <Health v={data} period={period}/>
        <UrgencyMix/>
        <div className="grid2 care-tier">
          <Problems v={data} onOpen={key => setOpen({ kind: 'problem', key })}/>
          <Churn v={data} onOpen={key => setOpen({ kind: 'churn', key })}/>
        </div>
        {open && <Detail v={data} open={open} filters={{ ...filters, span }} onClose={() => setOpen(null)}/>}
      </>}
    </>}
  </>;
}

const URGENCY_COLOR = { A: '#F04438', B: '#F79009', C: '#2E90FA' } as const;
/** Mức khẩn hiện tại của mọi merchant (không theo bộ lọc ngày): tỷ lệ theo nhóm khẩn và theo tín hiệu nặng nhất. Điểm có phần từ model minh họa. */
function UrgencyMix() {
  const { total, groups, leads } = urgencyMix((useMerchants().data?.items ?? []).map(rowUrgency));
  if (!total) return null;
  return <Card className="section-gap" title="Mức khẩn hiện tại" description={`${num(total)} merchant · theo nhóm khẩn và tín hiệu nặng nhất của từng merchant`} action={<Badge tone="gray">minh họa</Badge>}>
    <div className="card-body grid2">
      <div className="stack"><h4 className="kv-head">Theo nhóm khẩn</h4>
        {(['A', 'B', 'C'] as const).map(g => <Progress key={g} label={`Nhóm ${g} · ${URGENCY_GROUP[g]} · ${pct(groups[g], total)}`} value={groups[g]} max={total} color={URGENCY_COLOR[g]}/>)}</div>
      <div className="stack"><h4 className="kv-head">Theo tín hiệu nặng nhất</h4>
        {leads.map(([code, n]) => <Progress key={code ?? 'none'} label={`${code ? URGENCY_SIGNAL[code] : 'Không có tín hiệu'} · ${pct(n, total)}`} value={n} max={total} color="#7759D2"/>)}</div>
    </div>
  </Card>;
}

/** Thay đổi so với kỳ trước theo số merchant; `upIsBad` tô đỏ khi tăng. */
function Delta({ now, before, upIsBad, period }: { now: number; before: number | null; upIsBad: boolean; period: string }) {
  if (period === 'all') return null; // Tất cả: không có kỳ trước để so
  if (before === null) return <small className="muted">Chưa có dữ liệu {since(period)} để so</small>;
  const d = now - before;
  if (!d) return <small className="muted">Không đổi so với {since(period)}</small>;
  return <small className={`delta-chip ${(d > 0) === upIsBad ? 'bad' : 'good'}`}>{d > 0 ? '▲' : '▼'} {big(Math.abs(d))} so với {since(period)}</small>;
}

function Health({ v, period }: { v: MerchantInsightsView; period: string }) {
  const h = v.health;
  const cards: [InsightPair, string, string, boolean][] = [
    [h.spoke, 'Merchant có phản hồi', 'với AI hoặc thông báo', false],
    [h.negative, 'Cảm xúc tiêu cực', 'trong call hoặc tin nhắn', true],
    [h.churn, 'Có tín hiệu rời bỏ', 'muốn ngừng, khiếu nại, doanh thu giảm', true],
    [h.open, 'Vấn đề chưa xong', '', true],
  ];
  return <div className="care-branches care-tier">
    {cards.map(([p, title, hint, bad]) => <div key={title} className="card branch">
      <span className="branch-title">{title}</span>
      <span className="branch-value">{pct(p.now, p.base)}</span>
      <span className="branch-count">{big(p.now)}/{big(p.base)} merchant</span>
      <Delta now={p.now} before={p.before} upIsBad={bad} period={period}/>
      {hint && <small className="muted tiny">{hint}</small>}
    </div>)}
  </div>;
}

/** Một dòng chỉ có tên, số merchant và xu hướng; bấm vào mở chi tiết. */
function Row({ title, merchants, before, onClick }: { title: string; merchants: number; before: number | null; onClick: () => void }) {
  const d = before === null ? 0 : merchants - before;
  return <button type="button" className="insight-row" onClick={onClick}>
    <strong>{title}</strong>
    <span className="inline">
      {!!d && <span className={`delta-chip ${d > 0 ? 'bad' : 'good'}`}>{d > 0 ? <TrendingUp size={13}/> : <TrendingDown size={13}/>}{d > 0 ? '+' : '−'}{big(Math.abs(d))}</span>}
      <span><b>{big(merchants)}</b> merchant</span><ChevronRight size={16} className="muted"/>
    </span>
  </button>;
}

/** Mặc định 5 dòng lớn nhất; phần còn lại mở khi cần. */
const TOP = 5;
function Problems({ v, onOpen }: { v: MerchantInsightsView; onOpen: (topic: string) => void }) {
  const [more, setMore] = useState(false), shown = more ? v.problems : v.problems.slice(0, TOP);
  return <Card title="Merchant đang gặp gì" description="Phân loại bằng AI trên nội dung chăm sóc">
    <div className="card-body insight-list">
      {!v.problems.length ? <p className="muted">Không có merchant nào nêu vấn đề trong kỳ.</p>
        : shown.map(p => <Row key={p.topic} title={topicLabel[p.topic]} merchants={p.merchants} before={p.before} onClick={() => onOpen(p.topic)}/>)}
      {v.problems.length > TOP && <button type="button" className="link tiny more-btn" onClick={() => setMore(m => !m)}>{more ? 'Thu gọn' : `Xem thêm ${v.problems.length - TOP} vấn đề`}</button>}
    </div>
  </Card>;
}

function Churn({ v, onOpen }: { v: MerchantInsightsView; onOpen: (reason: string) => void }) {
  return <Card title="Rủi ro rời bỏ">
    <div className="card-body insight-list">
      {!v.churn.length ? <p className="muted">Không có merchant nào có tín hiệu rời bỏ trong kỳ.</p>
        : v.churn.map(c => <Row key={c.reason} title={CHURN[c.reason][0]} merchants={c.merchants} before={c.before} onClick={() => onOpen(c.reason)}/>)}
    </div>
  </Card>;
}

/** Chi tiết một vấn đề hoặc một lý do rời bỏ: số liệu, nên giao cho ai, câu insight mẫu, rồi danh sách merchant theo trang (bấm vào hồ sơ). */
function Detail({ v, open, filters, onClose }: { v: MerchantInsightsView; open: NonNullable<Open>; filters: Filters & { span: string }; onClose: () => void }) {
  const [pageS, setPageS] = useUrlState('trang', '1'), page = Math.max(1, Number(pageS) || 1), setPage = (f: (x: number) => number) => setPageS(String(f(page)));
  const { data, isFetching } = useMerchantInsightsList({ period: filters.period, from: filters.from, to: filters.to, group: filters.group || undefined, province: filters.province || undefined, kind: open.kind, key: open.key, page }, true);
  const p = open.kind === 'problem' ? v.problems.find(x => x.topic === open.key) : undefined, c = open.kind === 'churn' ? v.churn.find(x => x.reason === open.key) : undefined;
  const row = p ?? c; if (!row) return null;
  const title = p ? topicLabel[p.topic] : CHURN[c!.reason][0], [owner, action] = p ? OWNER[p.topic] : [CHURN[c!.reason][1], CHURN[c!.reason][2]];
  const pages = data ? Math.max(1, Math.ceil(data.total / data.size)) : 1;
  return <Modal open drawer onClose={onClose} title={`${title} · ${big(row.merchants)} merchant`} description={`${pct(row.merchants, v.merchants)} tổng merchant · ${filters.span}`}>
    <div className="stack" style={{ gap: 16 }}>
      <div className="item-stats">
        <div><span className="branch-value">{big(row.merchants)}</span><Delta now={row.merchants} before={row.before} upIsBad period={filters.period}/></div>
        {p && <div><span className="branch-value">{pct(p.negative, p.merchants)}</span><small>tiêu cực · {num(p.negative)}/{num(p.merchants)} merchant</small></div>}
        {p && <div><span className="branch-value">{pct(p.unresolved, p.merchants)}</span><small>chưa xong · {num(p.unresolved)}/{num(p.merchants)} merchant</small></div>}
      </div>
      <p className="assign">Nên giao <b>{owner}</b>: {action}</p>
      {row.sample && <q className="quote"><span>{row.sample}</span></q>}
      <div>
        <div className="spread mb8"><strong>Merchant</strong>{data && <small className="muted">{num((page - 1) * data.size + Math.min(1, data.items.length))}–{num((page - 1) * data.size + data.items.length)} / {num(data.total)} · mới nhất trước</small>}</div>
        <div className={`mlist ${isFetching ? 'loading' : ''}`}>{data?.items.map(m => <Link key={m.merchantId} className="mrow" to={'/merchants/' + m.merchantId}>
          <div className="spread"><strong>{noShout(m.storeName)}</strong><span className="inline">{m.outcome && <Badge tone={outcomeTone[m.outcome]}>{outcomeLabel[m.outcome]}</Badge>}{m.sentiment && <Badge tone={sentimentTone[m.sentiment]}>{sentimentLabel[m.sentiment]}</Badge>}<ChevronRight size={15} className="muted"/></span></div>
          <small className="muted">{m.province} · {careLabels[m.group]} · {date(m.at)}</small>
          {m.insight && <p>{m.insight}</p>}
        </Link>)}</div>
        {pages > 1 && <div className="spread mt8"><Button small disabled={page <= 1} onClick={() => setPage(x => x - 1)}>Trang trước</Button><small className="muted">Trang {page}/{pages}</small><Button small disabled={page >= pages} onClick={() => setPage(x => x + 1)}>Trang sau</Button></div>}
      </div>
    </div>
  </Modal>;
}
