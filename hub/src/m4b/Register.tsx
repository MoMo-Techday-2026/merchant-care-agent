import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Check, ChevronDown, LoaderCircle, ShieldCheck, Store, Wallet } from 'lucide-react';
import type { ADDRESS_OPTIONS, NEW_MERCHANT_OPTIONS, NewMerchantBody } from '@mca/shared';
import { post } from '../services/http';
import './m4b.css';

// Hub imports only types from shared (arch.test); the type check keeps this copy equal to the API's enum lists.
const OPT: typeof NEW_MERCHANT_OPTIONS = {
  industry: ['Ăn uống', 'Tạp hóa', 'Bán lẻ', 'Nhà thuốc', 'Dịch vụ'], businessType: ['Hộ kinh doanh', 'Doanh nghiệp'], segment: ['MicroSME', 'SME', 'TopBrand'],
  addressType: ['Địa chỉ cố định', 'Địa chỉ không cố định'], operator: ['Chủ cửa hàng', 'Nhân viên', 'Người nhà'],
  purchaseChannel: ['Tự mua in-app', 'Qua Sale', 'Đại lý', 'Chưa mua loa'], registeredBy: ['Tự đăng ký', 'Sale đăng ký hộ', 'Người nhà đăng ký hộ'], model: ['MT', 'WL', 'Y6W', 'Y6G'],
};
const ADDRESS: typeof ADDRESS_OPTIONS = {
  'TP. Hồ Chí Minh': ['Quận 1', 'Quận 3', 'Quận 5', 'Quận 7', 'Quận 10', 'Quận Bình Thạnh', 'Quận Gò Vấp', 'Quận Phú Nhuận', 'Quận Tân Bình', 'TP. Thủ Đức'],
  'Hà Nội': ['Quận Ba Đình', 'Quận Cầu Giấy', 'Quận Đống Đa', 'Quận Hai Bà Trưng', 'Quận Hoàn Kiếm', 'Quận Long Biên', 'Quận Thanh Xuân'],
  'Đà Nẵng': ['Quận Hải Châu', 'Quận Liên Chiểu', 'Quận Ngũ Hành Sơn', 'Quận Sơn Trà', 'Quận Thanh Khê'],
  'Hải Phòng': ['Quận Hồng Bàng', 'Quận Lê Chân', 'Quận Ngô Quyền'],
  'Cần Thơ': ['Quận Bình Thủy', 'Quận Cái Răng', 'Quận Ninh Kiều'],
  'Huế': ['Quận Phú Xuân', 'Quận Thuận Hóa'],
  'Bình Dương': ['TP. Dĩ An', 'TP. Thủ Dầu Một', 'TP. Thuận An'],
  'Đồng Nai': ['TP. Biên Hòa', 'TP. Long Khánh'],
  'Khánh Hòa': ['TP. Cam Ranh', 'TP. Nha Trang'],
};
const STEP1: Key[] = ['storeName', 'industry', 'businessType', 'segment', 'province', 'district'], STEP2: Key[] = ['ownerName', 'phone', 'operator', 'registeredBy', 'purchaseChannel'];
type Key = Exclude<keyof NewMerchantBody, 'acceptedTerms' | 'by'>;
const empty = Object.fromEntries((['storeName', 'industry', 'businessType', 'segment', 'ownerName', 'phone', 'province', 'district', 'ward', 'street', 'houseNumber',
  'addressType', 'operator', 'purchaseChannel', 'registeredBy', 'serial', 'model', 'cccdLast4'] as Key[]).map(k => [k, k === 'addressType' ? OPT.addressType[0] : ''])) as Record<Key, string>;

export default function Register() {
  const [form, setForm] = useState(empty), [terms, setTerms] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({}), [error, setError] = useState<{ text: string; id?: string }>();
  const [busy, setBusy] = useState(false);
  const nav = useNavigate(), client = useQueryClient();
  // a new province empties the district: its list changes
  const set = (k: Key | 'acceptedTerms', v: string) => { if (k !== 'acceptedTerms') setForm(f => ({ ...f, [k]: v, ...(k === 'province' ? { district: '' } : {}) })); setErrors(({ [k]: _, ...rest }) => rest); setError(undefined); };
  const done = (keys: Key[]) => keys.every(k => form[k].trim());

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (form.cccdLast4 && !/^\d{4}$/.test(form.cccdLast4)) { setErrors({ cccdLast4: '4 số cuối căn cước gồm đúng 4 chữ số' }); setError({ text: 'Vui lòng kiểm tra lại thông tin.' }); return; }
    setBusy(true); setError(undefined); setErrors({});
    try {
      // blank optional device fields are left out so the API sees "no speaker" rather than an invalid serial
      const r = await post('/api/v1/merchants', { ...form, serial: form.serial || undefined, cccdLast4: form.cccdLast4 || undefined, model: form.model || undefined, acceptedTerms: terms });
      const body = await r.json().catch(() => null) as { id?: string; error?: string; fields?: Record<string, string> } | null;
      if (r.status === 201 && body?.id) {
        await client.invalidateQueries();
        toast.success('Đã đăng ký cửa hàng');
        nav('/merchants?q=' + encodeURIComponent(body.id));
      } else if (r.status === 409) setError({ text: 'Số điện thoại này đã đăng ký cửa hàng.', id: body?.id });
      else if (r.status === 400 && body?.fields) {
        setErrors(body.fields);
        setError({ text: 'Vui lòng kiểm tra lại thông tin.' });
      } else setError({ text: r.status === 400 ? 'Vui lòng kiểm tra lại thông tin.' : 'Chưa lưu được hồ sơ. Vui lòng thử lại.' });
    } catch {
      setError({ text: 'Chưa kết nối được máy chủ. Vui lòng thử lại.' });
    } finally { setBusy(false); }
  }

  const field = (k: Key, label: string, o: { options?: readonly string[]; required?: boolean; placeholder?: string; numeric?: boolean } = {}) => {
    const { options, required = true } = o, err = errors[k], id = 'reg-' + k;
    return <div className={'m4b-field' + (options ? ' select' : '') + (err ? ' invalid' : '')}>
      <label htmlFor={id}>{label}{required && <i aria-hidden="true">*</i>}</label>
      {options
        ? <><select id={id} value={form[k]} required={required} disabled={!options.length} aria-invalid={!!err} aria-describedby={err ? id + '-err' : undefined} onChange={e => set(k, e.target.value)}>
            <option value="" disabled={required}>{required ? o.placeholder ?? 'Chọn' : 'Chưa có'}</option>{options.map(v => <option key={v} value={v}>{v}</option>)}
          </select><ChevronDown size={17} aria-hidden="true"/></>
        : <input id={id} value={form[k]} required={required} placeholder={o.placeholder} inputMode={o.numeric ? 'numeric' : undefined} maxLength={k === 'cccdLast4' ? 4 : undefined} autoComplete="off"
            aria-invalid={!!err} aria-describedby={err ? id + '-err' : undefined} onChange={e => set(k, e.target.value)}/>}
      {err && <small id={id + '-err'} className="m4b-field-error">{err}</small>}
    </div>;
  };

  return <div className="m4b-page"><div className="m4b-registration">
    <aside className="m4b-registration-story">
      <img src="/assets/momo-business.png" alt="MoMo Business" className="m4b-reg-brand"/>
      <span className="m4b-tag pink">BẮT ĐẦU CÙNG MOMO BUSINESS</span>
      <h1>Tạo hồ sơ,<br/> mở cửa<br/> <em>kinh doanh.</em></h1>
      <p>Một vài thông tin để kết nối cửa hàng của bạn với những công cụ quản lý thiết thực.</p>
      <div className="m4b-steps">
        <div><span><Store size={20}/></span><div><strong>Thông tin cửa hàng</strong><p>Tên, lĩnh vực và địa chỉ</p></div>{done(STEP1) && <Check size={16} aria-label="Đã điền xong"/>}</div>
        <div><span><ShieldCheck size={20}/></span><div><strong>Hồ sơ chủ ví & thiết bị</strong><p>Liên kết chủ merchant với cửa hàng</p></div>{done(STEP2) && <Check size={16} aria-label="Đã điền xong"/>}</div>
        <div><span><Wallet size={20}/></span><div><strong>Bắt đầu kinh doanh</strong><p>MoMo đồng hành cùng cửa hàng từ ngày đầu</p></div></div>
      </div>
    </aside>
    <div className="m4b-phone-wrap"><div className="m4b-phone">
      <div className="m4b-phone-top"><div className="m4b-phone-nav"><strong>Đăng ký Đối tác MoMo</strong></div></div>
      <form onSubmit={submit} noValidate aria-label="Đăng ký cửa hàng">
        <div className="m4b-form-content">
          <section className="m4b-form-card" aria-labelledby="reg-store"><div className="m4b-card-title"><h3 id="reg-store">Thông tin cửa hàng</h3></div>
            {field('storeName', 'Tên cửa hàng / Tên thương hiệu', { placeholder: 'Tên trên bảng hiệu' })}
            {field('industry', 'Lĩnh vực kinh doanh', { options: OPT.industry })}
            {field('businessType', 'Loại hình kinh doanh', { options: OPT.businessType })}
            {field('segment', 'Phân khúc', { options: OPT.segment })}
          </section>
          <section className="m4b-form-card" aria-labelledby="reg-address"><div className="m4b-card-title"><h3 id="reg-address">Địa chỉ cửa hàng</h3></div>
            <fieldset className="m4b-radio-list"><legend className="sr-only">Loại địa chỉ</legend>
              {OPT.addressType.map(v => <label key={v}><input type="radio" name="addressType" checked={form.addressType === v} onChange={() => set('addressType', v)}/>{v}</label>)}
              {errors.addressType && <small className="m4b-field-error">{errors.addressType}</small>}
            </fieldset>
            {field('province', 'Tỉnh / Thành phố', { options: Object.keys(ADDRESS), placeholder: 'Chọn tỉnh / thành phố' })}
            {field('district', 'Quận / Huyện', { options: ADDRESS[form.province as keyof typeof ADDRESS] ?? [], placeholder: form.province ? 'Chọn quận / huyện' : 'Chọn tỉnh / thành phố trước' })}
            {field('ward', 'Phường / Xã', { required: false })}
            {field('street', 'Tên đường', { required: false })}
            {field('houseNumber', 'Số nhà', { required: false })}
          </section>
          <section className="m4b-form-card" aria-labelledby="reg-owner"><div className="m4b-card-title"><h3 id="reg-owner">Chủ ví & thông tin đăng ký</h3></div>
            {field('ownerName', 'Họ tên chủ merchant')}
            {field('phone', 'Số điện thoại liên hệ', { numeric: true, placeholder: '10 chữ số, bắt đầu bằng 0' })}
            {field('cccdLast4', '4 số cuối căn cước công dân (dùng khi xác thực cuộc gọi)', { numeric: true, required: false, placeholder: '4 chữ số' })}
            {field('operator', 'Người thao tác thường xuyên', { options: OPT.operator })}
            {field('registeredBy', 'Người đăng ký', { options: OPT.registeredBy })}
            {field('purchaseChannel', 'Kênh mua loa', { options: OPT.purchaseChannel })}
          </section>
          <section className="m4b-form-card" aria-labelledby="reg-device"><div className="m4b-card-title"><h3 id="reg-device">Thiết bị loa</h3><span className="m4b-tag">Tùy chọn</span></div>
            {field('model', 'Dòng loa', { options: OPT.model, required: false })}
            {field('serial', 'Serial loa', { required: false, placeholder: 'In dưới đáy loa' })}
            <p className="m4b-field-note">Để trống nếu cửa hàng chưa có loa.</p>
          </section>
        </div>
        <div className="m4b-form-footer">
          <label className="m4b-terms"><input type="checkbox" checked={terms} aria-invalid={!!errors.acceptedTerms} onChange={e => { setTerms(e.target.checked); set('acceptedTerms', ''); }}/><span>Tôi đồng ý với Điều khoản hợp tác</span></label>
          {errors.acceptedTerms && <p className="m4b-field-error">{errors.acceptedTerms}</p>}
          {error && <p className="m4b-error" role="alert">{error.text}{error.id && <> <Link to={'/merchants/' + encodeURIComponent(error.id)}>Xem cửa hàng</Link></>}</p>}
          <button type="submit" className="m4b-primary" disabled={busy}>{busy ? <><LoaderCircle size={18} className="m4b-spin"/>Đang lưu hồ sơ…</> : 'Hoàn tất'}</button>
          <div className="m4b-home-indicator"/>
        </div>
      </form>
    </div></div>
  </div></div>;
}
