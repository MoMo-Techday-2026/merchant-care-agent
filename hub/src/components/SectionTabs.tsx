import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Tabs } from './ui';
import { useRoleStore } from '../stores';
import { canNav } from '../lib/nav';
import { TERMS } from '../lib/terms';

const STATS_PATHS = { dashboard: '/dashboard', orchestrator: '/orchestrator', insights: '/insights' } as const;
/** Thống kê: tab Điều phối chăm sóc (/orchestrator, tab đầu, mở ra khi vào web), Thống kê chung (/dashboard) và Insight khách hàng (/insights). */
export function StatsTabs({ value }: { value: keyof typeof STATS_PATHS }) {
  const nav = useNavigate(), role = useRoleStore(s => s.role);
  const items = ([['orchestrator', TERMS.orchestrator], ['dashboard', 'Thống kê chung'], ['insights', 'Insight khách hàng']] as const).filter(([m]) => canNav(role, m));
  return <Tabs items={items.map(i => [...i])} value={value} onChange={k => k !== value && nav(STATS_PATHS[k as keyof typeof STATS_PATHS])}/>;
}

/** Cấu hình chung: các tab cấu hình (?tab= trên /settings). Điều phối chăm sóc là tab con của Thống kê. */
export function SettingsTabs({ value }: { value: string }) {
  const nav = useNavigate(), { pathname } = useLocation(), [params, setParams] = useSearchParams();
  const items = [['rules', 'Luật chăm sóc'], ['noti', 'Tin nhắn chăm sóc'], ['users', 'Người dùng']];
  const go = (k: string) => {
    if (k === value) return;
    if (pathname !== '/settings') return nav(`/settings?tab=${k}`);
    const p = new URLSearchParams(params); p.set('tab', k); p.delete('trang'); setParams(p, { replace: true });
  };
  return <Tabs items={items} value={value} onChange={go}/>;
}
