import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowRight, LoaderCircle, ShieldCheck, Smartphone } from 'lucide-react';
import { useUsers } from '../services/api';
import { get, HttpError, setCode } from '../services/http';
import { useRoleStore } from '../stores';
import { personName } from '../lib/format';
import { defaults } from '../lib/permissions';
import { Field } from '../components/ui';

/** Trang đăng nhập: chỉ còn Admin (vào Hub) và Merchant view (màn hình điện thoại của chủ quán). Tab chưa có mã truy cập (hoặc mã đã đổi) thì nhập mã ngay trên trang này.
 * Admin: đang ở "/" hay "/login" thì về trang mặc định; link sâu (vd hồ sơ merchant) thì mở đúng trang đó. */
export default function Login({ needsCode, onEntered }: { needsCode: boolean; onEntered: () => void }) {
  const signIn = useRoleStore(s => s.signIn), navigate = useNavigate(), { pathname } = useLocation(), qc = useQueryClient();
  const { data: users } = useUsers();
  const [code, setValue] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState<'admin' | 'merchant' | null>(null);

  async function enter(kind: 'admin' | 'merchant') {
    if (needsCode) {
      if (!code.trim()) { setError('Nhập mã truy cập trước khi đăng nhập.'); return; }
      setBusy(kind); setError(''); setCode(code.trim());
      try { await get('/api/v1/users'); qc.clear(); onEntered(); }
      catch (e) { setError(e instanceof HttpError ? e.message : 'Chưa kết nối được máy chủ'); setBusy(null); return; }
      setBusy(null);
    }
    if (kind === 'merchant') { navigate('/merchant-view'); return; }
    signIn('ADMIN');
    const path = pathname.replace(/\/$/, '');
    if (!path || path === '/login' || path === '/merchant-view') navigate(defaults.ADMIN, { replace: true });
  }
  const admin = users?.items.find(u => u.role === 'ADMIN' && u.active)?.name;

  return <main className="login-page">
    <div className="login-box">
      <header className="login-brand">
        <img src="/assets/argus-logo.png" alt="Argus"/>
        <h1>Argus</h1>
        <p className="login-tag">Merchant Core loop E2E</p>
        <p className="muted">Chủ động đồng hành từ đầu tới cuối</p>
      </header>
      {needsCode && <div className="login-code"><Field label="Mã truy cập">
        <input type="password" autoFocus value={code} aria-invalid={!!error} aria-describedby={error ? 'login-error' : undefined}
          onChange={e => { setValue(e.target.value); setError(''); }} placeholder="Nhập mã được cấp"/></Field></div>}
      {error && <p id="login-error" className="error-text login-error" role="alert">{error}</p>}
      <h2 className="login-step">Chọn cách đăng nhập</h2>
      <div className="login-roles login-two">
        <button type="button" className="login-role" disabled={!!busy} aria-busy={busy === 'admin'} onClick={() => void enter('admin')}>
          <span className="login-role-head"><span className="login-icon"><ShieldCheck size={20}/></span>
            <span className="login-role-name"><strong>Admin</strong>{admin && <small className="muted">{personName(admin)}</small>}</span></span>
          <span className="login-role-intro">Toàn quyền Hub: thống kê, điều phối chăm sóc, các kênh chăm sóc, sự cố và cấu hình.</span>
          <span className="login-go">{busy === 'admin' ? <><LoaderCircle className="spin" size={15}/>Đang vào…</> : <>Đăng nhập Admin <ArrowRight size={15}/></>}</span>
        </button>
        <button type="button" className="login-role login-merchant" disabled={!!busy} aria-busy={busy === 'merchant'} onClick={() => void enter('merchant')}>
          <span className="login-role-head"><span className="login-icon"><Smartphone size={20}/></span>
            <span className="login-role-name"><strong>Merchant view</strong><small className="muted">Góc nhìn chủ quán</small></span></span>
          <span className="login-role-intro">Mở màn hình điện thoại của chủ quán: nhận cuộc gọi AI của MoMo hoặc gọi tổng đài.</span>
          <span className="login-go">{busy === 'merchant' ? <><LoaderCircle className="spin" size={15}/>Đang vào…</> : <>Vào Merchant view <ArrowRight size={15}/></>}</span>
        </button>
      </div>
      <p className="muted tiny login-foot">Sau khi vào, quay lại trang này bằng nút Đăng xuất.</p>
    </div>
  </main>;
}
