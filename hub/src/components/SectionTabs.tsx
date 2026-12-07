import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Tabs } from './ui';
import { useRoleStore } from '../stores';
import { canNav } from '../lib/nav';

/** Thống kê: tab Thống kê chung (/dashboard) và Insight khách hàng (/insights). */
export function StatsTabs({ value }: { value: 'dashboard' | 'insights' }) {
  const nav = useNavigate(), role = useRoleStore(s => s.role);
  const items = ([['dashboard', 'Thống kê chung'], ['insights', 'Insight khách hàng']] as const).filter(([m]) => canNav(role, m));
  return <Tabs items={items.map(i => [...i])} value={value} onChange={k => k !== value && nav(k === 'insights' ? '/insights' : '/dashboard')}/>;
}

/** Cấu hình chung: các tab cấu hình (?tab= trên /settings) và Điều phối chăm sóc (/orchestrator). */
export function SettingsTabs({ value }: { value: string }) {
  const nav = useNavigate(), role = useRoleStore(s => s.role), { pathname } = useLocation(), [params, setParams] = useSearchParams();
  const items = [['rules', 'Luật chăm sóc'], ['noti', 'Tin nhắn chăm sóc'], ...(canNav(role, 'orchestrator') ? [['orchestrator', 'Điều phối chăm sóc']] : []), ['users', 'Người dùng']];
  const go = (k: string) => {
    if (k === value) return;
    if (k === 'orchestrator') return nav('/orchestrator');
    if (pathname !== '/settings') return nav(`/settings?tab=${k}`);
    const p = new URLSearchParams(params); p.set('tab', k); p.delete('trang'); setParams(p, { replace: true });
  };
  return <Tabs items={items} value={value} onChange={go}/>;
}
