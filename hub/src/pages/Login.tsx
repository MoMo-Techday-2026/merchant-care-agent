import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Headphones, LoaderCircle, MapPin, Settings, Workflow } from 'lucide-react';
import type { Role } from '../types/domain';
import { useUsers } from '../services/api';
import { get, HttpError, setCode } from '../services/http';
import { useRoleStore } from '../stores';
import { loginRoles, roleIntro, roles } from '../lib/labels';
import { personName } from '../lib/format';
import { pagesFor } from '../lib/nav';
import { defaults } from '../lib/permissions';
import { Field } from '../components/ui';

/** Biểu tượng của trang chính mỗi vai trò (cùng biểu tượng trên menu). */
const ICON: Record<Role, React.ElementType> = { TELESALE: Headphones, OPS_TEAM: Workflow, FIELD_SALE: MapPin, ADMIN: Settings };

/** Trang đăng nhập: chọn vai trò, không xác thực từng người. Tab chưa có mã truy cập (hoặc mã đã đổi) thì nhập mã ngay trên trang này.
 * Chọn xong: đang ở "/" hay "/login" thì về trang mặc định của vai trò; link sâu (vd hồ sơ merchant) thì mở đúng trang đó. */
export default function Login({ needsCode, onEntered }: { needsCode: boolean; onEntered: () => void }) {
  const signIn = useRoleStore(s => s.signIn), navigate = useNavigate(), { pathname } = useLocation(), qc = useQueryClient();
  const { data: users } = useUsers();
  const [code, setValue] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState<Role | null>(null);

  async function pick(role: Role) {
    if (needsCode) {
      if (!code.trim()) { setError('Nhập mã truy cập trước khi chọn vai trò.'); return; }
      setBusy(role); setError(''); setCode(code.trim());
      try { await get('/api/v1/users'); qc.clear(); onEntered(); }
      catch (e) { setError(e instanceof HttpError ? e.message : 'Chưa kết nối được máy chủ'); setBusy(null); return; }
      setBusy(null);
    }
    signIn(role);
    const path = pathname.replace(/\/$/, '');
    if (!path || path === '/login') navigate(defaults[role], { replace: true });
  }

  return <main className="login-page">
    <div className="login-box">
      <header className="login-brand">
        <img src="/assets/argus-logo.png" alt="Argus"/>
        <h1>Argus - Merchant Care Loop E2E</h1>
        <p className="muted">Hệ thống chăm sóc merchant MoMo</p>
      </header>
      {needsCode && <div className="login-code"><Field label="Mã truy cập">
        <input type="password" autoFocus value={code} aria-invalid={!!error} aria-describedby={error ? 'login-error' : undefined}
          onChange={e => { setValue(e.target.value); setError(''); }} placeholder="Nhập mã được cấp"/></Field></div>}
      {error && <p id="login-error" className="error-text login-error" role="alert">{error}</p>}
      <h2 className="login-step">{needsCode ? 'Rồi chọn vai trò để vào' : 'Chọn vai trò để vào'}</h2>
      <div className="login-roles">
        {loginRoles.map(role => {
          const p = pagesFor(role), name = users?.items.find(u => u.role === role && u.active)?.name, Icon = ICON[role];
          return <button key={role} type="button" className="login-role" disabled={!!busy} aria-busy={busy === role} onClick={() => void pick(role)}>
            <span className="login-role-head"><span className="login-icon"><Icon size={20}/></span>
              <span className="login-role-name"><strong>{roles[role]}</strong>{name && <small className="muted">{personName(name)}</small>}</span></span>
            <span className="login-role-intro">{roleIntro[role]}</span>
            <span className="login-perm"><b>Xem và thao tác</b><span className="login-chips">{p.edit.map(t => <i key={t} className="chip-edit">{t}</i>)}</span></span>
            {!!p.view.length && <span className="login-perm"><b>Chỉ xem</b><span className="login-chips">{p.view.map(t => <i key={t}>{t}</i>)}</span></span>}
            <span className="login-go">{busy === role ? <><LoaderCircle className="spin" size={15}/>Đang vào…</> : <>Vào với vai trò {roles[role]} <ArrowRight size={15}/></>}</span>
          </button>;
        })}
      </div>
      <p className="muted tiny login-foot">Sau khi vào, đổi vai trò bằng nút Đăng xuất ở góc trên bên phải.</p>
    </div>
  </main>;
}
