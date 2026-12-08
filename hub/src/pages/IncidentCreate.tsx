import { useRef, useState, type DragEvent, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Check, ChevronDown, ChevronUp, Circle, Download, FileText, LoaderCircle, Upload, X } from 'lucide-react';
import type { IncidentMessage, IncidentNotiTemplate, IncidentScope, IncidentSeverity, IncidentSystem } from '@mca/shared';
import { createIncident, draftIncident, useActor, useIncidentCatalog, useIncidentPlan, useInvalidate, useNotiConfig } from '../services/api';
import { previewMerchants, validateIncidentInput } from '../types/incident-contract';
import { MAX_CSV_ROWS, parseMerchantCsv, sampleCsv, type MerchantCsv } from '../lib/merchantCsv';
import { RETURNING } from '../lib/backTo';
import { noShout, now, num } from '../lib/format';
import { label } from '../lib/labels';
import IncidentMessageFields, { emptyMessage, messageTooLong } from '../components/IncidentMessage';
import { FieldSelect } from '../components/Filters';
import { Button, Card, ErrorState, Field, IconButton, PageTitle, Skeleton } from '../components/ui';

/** Tạo sự cố: một trang trong Hub, 3 bước gọn, bên phải là tóm tắt và nút tạo.
 * Phạm vi: theo khu vực / thiết bị, hoặc tải file CSV danh sách merchant (thay cho tick từng merchant, trước đây tối đa 20). */
const SEVERITIES: [IncidentSeverity, string][] = [['P1', 'P1 · Nghiêm trọng'], ['P2', 'P2 · Cao'], ['P3', 'P3 · Trung bình'], ['P4', 'P4 · Thấp']];
const STARTS: [string, string][] = [['0', 'Vừa xảy ra'], ['15', '15 phút trước'], ['30', '30 phút trước'], ['60', '1 giờ trước'], ['120', '2 giờ trước'], ['240', '4 giờ trước'], ['480', '8 giờ trước']];
const ALL = (text: string, values: string[] = []): [string, string][] => [['', text], ...values.map(v => [v, v] as [string, string])];
type Csv = { name: string; r: MerchantCsv };
/** Nội dung mẫu theo hệ thống (Cấu hình chung › Tin nhắn chăm sóc): điền sẵn thông báo và câu loa đọc; kịch bản AI gọi để AI soạn. */
const fromTemplate = (t?: IncidentNotiTemplate): IncidentMessage => t ? { approvedMessage: '', soundboxText: t.speaker, inapp: { title: t.title, body: t.body } } : emptyMessage;

export default function IncidentCreate() {
  const catalog = useIncidentCatalog(), me = useActor(), templates = useNotiConfig().data?.incidents;
  if (catalog.isPending) return <Skeleton/>;
  if (!catalog.data) return <ErrorState onRetry={() => void catalog.refetch()}/>;
  return <CreateForm catalog={catalog.data} me={me} templates={templates}/>;
}

/** Tên sự cố điền sẵn theo giờ Việt Nam lúc mở form: "09/12/2026 14:30_incident_", người tạo gõ tiếp hoặc sửa tùy ý. */
export function incidentTitleStamp(at: Date) {
  const v = new Date(at.getTime() + 7 * 3_600_000), p = (n: number) => String(n).padStart(2, '0');
  return `${p(v.getUTCDate())}/${p(v.getUTCMonth() + 1)}/${v.getUTCFullYear()} ${p(v.getUTCHours())}:${p(v.getUTCMinutes())}_incident_`;
}

function CreateForm({ catalog, me, templates }: { catalog: NonNullable<ReturnType<typeof useIncidentCatalog>['data']>; me: string; templates?: IncidentNotiTemplate[] }) {
  const navigate = useNavigate(), invalidate = useInvalidate();
  const [title, setTitle] = useState(() => incidentTitleStamp(now())), [description, setDescription] = useState(''), [etaText, setEtaText] = useState('');
  const [severity, setSeverity] = useState<IncidentSeverity>('P1'), [system, setSystem] = useState<IncidentSystem>('QR_PAYMENT'), [start, setStart] = useState('0');
  const [creator, setCreator] = useState(() => catalog.actors.find(a => a.name === me)?.id ?? catalog.actors[0]?.id ?? '');
  const [mode, setMode] = useState<'filters' | 'csv'>('filters'), [province, setProvince] = useState(''), [model, setModel] = useState(''), [provider, setProvider] = useState('');
  const [csv, setCsv] = useState<Csv | null>(null), [edited, setMessage] = useState<IncidentMessage | null>(null); // null = đang dùng mẫu của hệ thống đã chọn
  const [drafting, setDrafting] = useState(false), [pending, setPending] = useState(false), [error, setError] = useState(''), [note, setNote] = useState<string | null>(null);
  const keys = useRef(new Map<string, { key: string; startedAt?: string }>()), lock = useRef(false);

  const template = templates?.find(t => t.system === system), message = edited ?? fromTemplate(template);
  const scope: IncidentScope = mode === 'csv' ? { merchantIds: csv?.r.ids ?? [] } : { provinces: province ? [province] : [], models: model ? [model] : [], providers: provider ? [provider] : [] };
  const affected = mode === 'csv' && !csv?.r.ids.length ? [] : previewMerchants(catalog, scope);
  // the channel plan by rule, from the server (same function the approval sends by); only asked once the scope has merchants
  const p = useIncidentPlan(affected.length ? { scope, severity, system } : null).data;
  const by = catalog.actors.find(a => a.id === creator)?.name ?? '';
  const checks: [boolean, string][] = [
    [title.trim().length >= 6, 'Tên sự cố (từ 6 ký tự)'],
    [affected.length > 0, mode === 'csv' ? 'File CSV có merchant hợp lệ' : 'Có merchant khớp phạm vi'],
    [!!by, 'Người ghi nhận'],
    [!messageTooLong(message), 'Nội dung trong giới hạn ký tự'],
  ];
  const ready = checks.every(c => c[0]) && !pending && !drafting;

  async function suggest() {
    setError(''); setDrafting(true);
    try { const d = await draftIncident({ title, description, etaText }, affected.length, affected.length ? { severity, system, scope } : {}); setMessage(d.message); setNote(d.note); }
    catch (e) { setError(e instanceof Error ? e.message : 'Chưa soạn được nội dung.'); }
    finally { setDrafting(false); }
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!ready || lock.current) return;
    setError('');
    let input;
    try {
      const startedAt = new Date(now().getTime() - Number(start) * 60_000).toISOString();
      input = validateIncidentInput({ title, description, severity, system, startedAt, scope, by, etaText, ...message }, affected.length, mode === 'csv' ? 'EXPLICIT' : 'FILTERS');
    } catch (err) { setError(err instanceof Error ? err.message : 'Kiểm tra lại thông tin sự cố.'); return; }
    const body = JSON.stringify({ ...input, startedAt: start }); // cùng nội dung bấm lại (mạng chậm) thì dùng lại khóa, máy chủ không tạo trùng
    let sent = keys.current.get(body);
    if (!sent) { sent = { key: crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`, startedAt: input.startedAt }; keys.current.set(body, sent); } // randomUUID chỉ có trên https
    input = { ...input, startedAt: sent.startedAt }; // bấm lại gửi đúng mốc giờ lần đầu: máy chủ so cả thân yêu cầu, lệch startedAt là báo trùng
    lock.current = true; setPending(true);
    try {
      const made = await createIncident(input, sent.key);
      await invalidate();
      toast.success(`Đã tạo sự cố cho ${num(affected.length)} merchant · chờ người phụ trách duyệt`);
      // vào thẳng bước Quyết định (bỏ trang chi tiết ở giữa: cùng thông tin, chỉ thêm một lần bấm "Duyệt sự cố"); "←" ở trang duyệt về chi tiết sự cố
      navigate('/incidents/' + made.id + '/approve', { replace: true, state: RETURNING });
    } catch (err) { setError(err instanceof Error ? err.message : 'Chưa lưu được sự cố. Vui lòng thử lại.'); }
    finally { lock.current = false; setPending(false); }
  }

  return <>
    <Link className="link" to="/incidents">← Sự cố</Link>
    <PageTitle title="Tạo sự cố"/>
    <form className="approve-layout" onSubmit={submit} onKeyDown={e => { if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault(); }}>{/* Enter trong ô nhập không gửi form: phạm vi mặc định là toàn bộ merchant, chỉ tạo khi bấm nút */}
      <div className="stack">
        <Card title={<span className="step-title"><b>1</b>Thông tin sự cố</span>}><div className="card-body stack">
          <Field label="Tên sự cố"><input required minLength={6} maxLength={180} value={title} onChange={e => setTitle(e.target.value)} placeholder="Ví dụ: Gián đoạn thanh toán QR tại TP.HCM"/></Field>
          <Field label="Mô tả" hint="Hiện tượng merchant gặp phải. AI dùng mô tả này để soạn nội dung."><textarea rows={2} maxLength={2000} value={description} onChange={e => setDescription(e.target.value)} placeholder="Giao dịch đã trừ tiền nhưng loa không đọc thông báo…"/></Field>
          <div className="field"><span>Mức độ</span><div className="seg" role="radiogroup" aria-label="Mức độ">{SEVERITIES.map(([k, t]) =>
            <button key={k} type="button" role="radio" aria-checked={severity === k} className={severity === k ? 'on' : ''} onClick={() => setSeverity(k)}>{t}</button>)}</div></div>
          <div className="form-grid">
            <Field label="Hệ thống ảnh hưởng"><FieldSelect label="Hệ thống ảnh hưởng" value={system} options={catalog.systems.map(s => [s, label(s)] as [string, string])} onChange={v => setSystem(v as IncidentSystem)}/></Field>
            <Field label="Bắt đầu"><FieldSelect label="Bắt đầu" value={start} options={STARTS} onChange={setStart}/></Field>
            <Field label="Dự kiến khắc phục"><input maxLength={100} value={etaText} onChange={e => setEtaText(e.target.value)} placeholder="Ví dụ: trước 14:00 hôm nay"/></Field>
            <Field label="Người ghi nhận"><FieldSelect label="Người ghi nhận" value={creator} options={catalog.actors.map(a => [a.id, noShout(a.name)] as [string, string])} onChange={setCreator}/></Field>
          </div>
        </div></Card>

        <Card title={<span className="step-title"><b>2</b>Merchant bị ảnh hưởng</span>}><div className="card-body stack">
          <div className="seg" role="radiogroup" aria-label="Cách chọn merchant">{([['filters', 'Theo khu vực, thiết bị'], ['csv', 'Tải danh sách CSV']] as const).map(([k, t]) =>
            <button key={k} type="button" role="radio" aria-checked={mode === k} className={mode === k ? 'on' : ''} onClick={() => setMode(k)}>{t}</button>)}</div>
          {mode === 'filters' ? <>
            <div className="form-grid three">
              <Field label="Tỉnh / thành"><FieldSelect label="Tỉnh / thành" value={province} options={ALL('Tất cả tỉnh / thành', catalog.provinces)} onChange={setProvince}/></Field>
              <Field label="Model loa"><FieldSelect label="Model loa" value={model} options={ALL('Tất cả model', catalog.models)} onChange={setModel}/></Field>
              <Field label="Nhà mạng"><FieldSelect label="Nhà mạng" value={provider} options={ALL('Tất cả nhà mạng', catalog.providers)} onChange={setProvider}/></Field>
            </div>
            {!province && !model && !provider && <p className="notice info">Chưa chọn bộ lọc nào: sự cố áp dụng cho toàn bộ {num(catalog.merchants.length)} merchant.</p>}
          </> : <CsvDrop known={catalog.merchants.map(m => m.id)} value={csv} onChange={setCsv}/>}
          <MerchantPreview list={affected}/>
        </div></Card>

        <Card title={<span className="step-title"><b>3</b>Nội dung gửi merchant</span>} description={!edited && template ? `Đã điền sẵn mẫu cho sự cố ${label(system)}. Người phụ trách xem và sửa lại khi duyệt.` : 'Người phụ trách xem và sửa lại khi duyệt. Có thể để trống cho người duyệt soạn.'}
          action={<Button type="button" small disabled={drafting || title.trim().length < 6} title={title.trim().length < 6 ? 'Nhập tên sự cố trước' : undefined} onClick={() => void suggest()}>
            {drafting ? <><LoaderCircle size={14} className="spin"/> Đang soạn…</> : 'AI soạn nội dung'}</Button>}>
          <div className="card-body"><IncidentMessageFields value={message} onChange={setMessage} counts={p && affected.length > 0 ? { aiCall: p.call.proposed.length, inApp: p.inApp.length, speaker: p.speaker.length } : undefined}/></div>
        </Card>
      </div>

      <aside className="approve-side"><Card title="Tóm tắt"><div className="card-body stack">
        <div className="create-total"><strong>{num(affected.length)}</strong><span>merchant bị ảnh hưởng</span></div>
        {p && affected.length > 0 && <dl className="kv-list">
          <div><dt>Thông báo trong ứng dụng</dt><dd>{num(p.inApp.length)}</dd></div>
          <div><dt>Loa đọc</dt><dd>{num(p.speaker.length)}</dd></div>
          <div><dt>AI gọi báo (đề xuất)</dt><dd>{p.call.cap ? `${num(p.call.proposed.length)} / tối đa ${num(p.call.cap)}` : 'P3, P4 không gọi'}</dd></div>
        </dl>}
        {note && affected.length > 0 && <p className="tiny">{note} <span className="ai-tag">AI điều phối</span></p>}
        <ul className="create-checks">{checks.map(([ok, t]) => <li key={t} className={ok ? 'ok' : ''}>{ok ? <Check size={15}/> : <Circle size={15}/>}{t}</li>)}</ul>
        {error && <p className="error-text" role="alert">{error}</p>}
        <Button type="submit" variant="primary" disabled={!ready}>{pending ? <><LoaderCircle size={16} className="spin"/> Đang tạo…</> : 'Tạo sự cố và gửi duyệt'}</Button>
        <p className="muted tiny">Chưa gửi gì cho merchant. Người phụ trách thuộc đội vận hành duyệt nội dung rồi hệ thống mới gửi.</p>
      </div></Card></aside>
    </form>
  </>;
}

/** Ô tải file CSV: kéo thả hoặc chọn file, có file mẫu; đọc ngay trên trình duyệt và báo mã không có trong hệ thống. */
function CsvDrop({ known, value, onChange }: { known: string[]; value: Csv | null; onChange: (v: Csv | null) => void }) {
  const input = useRef<HTMLInputElement>(null), [drag, setDrag] = useState(false), [error, setError] = useState('');
  async function read(file?: File) {
    if (input.current) input.current.value = '';
    if (!file) return;
    setError('');
    if (!/\.(csv|txt)$/i.test(file.name)) { setError('Chỉ nhận file .csv (xuất từ Excel: Lưu thành CSV UTF-8).'); return; }
    if (file.size > 2_000_000) { setError('File lớn hơn 2 MB. Chỉ giữ cột mã merchant rồi tải lại.'); return; }
    try { onChange({ name: file.name, r: parseMerchantCsv(await file.text(), known) }); }
    catch (e) { setError(e instanceof Error ? e.message : 'Không đọc được file.'); }
  }
  function drop(e: DragEvent) { e.preventDefault(); setDrag(false); void read(e.dataTransfer.files[0]); }
  function sample() {
    const url = URL.createObjectURL(new Blob(['﻿' + sampleCsv(known)], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = 'mau-danh-sach-merchant.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const file = <input ref={input} type="file" accept=".csv,text/csv" hidden onChange={e => void read(e.target.files?.[0])}/>;
  if (value) {
    const { ids, missing, duplicates, rows } = value.r;
    return <div className="stack">{file}
      <div className="csv-file"><FileText size={20}/><span><strong>{value.name}</strong><small>{num(rows)} dòng · {num(ids.length)} merchant hợp lệ</small></span>
        <Button type="button" small onClick={() => input.current?.click()}>Đổi file</Button><IconButton type="button" label="Bỏ file" onClick={() => { onChange(null); setError(''); }}><X size={16}/></IconButton></div>
      {(missing.length > 0 || duplicates > 0) && <p className="notice warning">
        {missing.length > 0 && <>{num(missing.length)} mã không có trong hệ thống, sẽ bỏ qua: {missing.slice(0, 5).join(', ')}{missing.length > 5 ? '…' : ''}. </>}
        {duplicates > 0 && <>{num(duplicates)} dòng trùng mã đã gộp.</>}</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
    </div>;
  }
  return <div className="stack">{file}
    <div className={`csv-drop ${drag ? 'drag' : ''}`} role="button" tabIndex={0} onClick={() => input.current?.click()} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.current?.click(); } }}
      onDragOver={e => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={drop}>
      <Upload size={22}/><strong>Kéo thả file CSV vào đây hoặc <span className="link">chọn file</span></strong>
      <small>Một cột mã merchant (MID), mỗi dòng một merchant · tối đa {num(MAX_CSV_ROWS)} dòng</small>
    </div>
    <button type="button" className="link tiny csv-sample" onClick={sample}><Download size={13}/> Tải file mẫu</button>
    {error && <p className="error-text" role="alert">{error}</p>}
  </div>;
}

/** Xem nhanh merchant trong phạm vi: 6 merchant đầu, bấm mới xổ thêm (tối đa 60). */
function MerchantPreview({ list }: { list: ReturnType<typeof previewMerchants> }) {
  const [open, setOpen] = useState(false), shown = list.slice(0, open ? 60 : 6);
  if (!list.length) return null;
  return <div>
    <div className="scope-merchants">{shown.map(m => <span key={m.id} title={`${noShout(m.storeName)} · ${[m.area, m.province].filter(Boolean).join(', ')}`}><span>{noShout(m.storeName)}</span><small>{m.id} · {m.province}</small></span>)}</div>
    {list.length > 6 && <button type="button" className="branch-more" aria-expanded={open} onClick={() => setOpen(!open)}>
      {open ? <>Thu gọn <ChevronUp size={14}/></> : <>Xem thêm {num(Math.min(list.length, 60) - 6)} merchant{list.length > 60 ? ` (trong ${num(list.length)})` : ''} <ChevronDown size={14}/></>}</button>}
  </div>;
}
