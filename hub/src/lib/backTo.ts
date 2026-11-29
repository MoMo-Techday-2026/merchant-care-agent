import { useEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { navs } from './nav';

/** Nút "←" ở trang chi tiết (hồ sơ merchant, chi tiết sự cố) quay về đúng nơi đã mở trang đó — CS, Sale/FO, Điều phối, Insight, Thống kê…
 * — và giữ nguyên bộ lọc / ngăn đang mở. App ghi lại trang nguồn mỗi khi vào một trang chi tiết; đổi tab trong trang chi tiết,
 * quay lại bằng nút "←" (state.returning) hay bằng nút Back của trình duyệt (POP) thì không ghi đè. Lưu theo phiên: tải lại trang vẫn nhớ. */
export interface Back { to: string; label: string }
const KEY = 'mca.back:';
const PROFILE = /^\/merchants\/[^/]+$/, INCIDENT = /^\/incidents\/(?!new$)[^/]+$/;
const LABEL: Record<string, string> = { '/merchants': 'Danh sách merchant', '/incidents/new': 'Tạo sự cố' };
const labelOf = (path: string) => PROFILE.test(path) ? 'Hồ sơ merchant' : /^\/incidents\/[^/]+\/approve$/.test(path) ? 'Duyệt sự cố' : /^\/incidents\/(?!new$)[^/]+/.test(path) ? 'Chi tiết sự cố'
  : LABEL[path] ?? navs.find(n => path === n.path || path.startsWith(n.path + '/'))?.title ?? 'Trang trước';

export function useRememberPage() {
  const loc = useLocation(), type = useNavigationType();
  const prev = useRef<{ pathname: string; search: string } | null>(null);
  useEffect(() => {
    const p = prev.current;
    prev.current = { pathname: loc.pathname, search: loc.search };
    if (!p || p.pathname === loc.pathname || type === 'POP') return; // lần tải đầu, chỉ đổi bộ lọc / tab, hoặc Back của trình duyệt
    if (!PROFILE.test(loc.pathname) && !INCIDENT.test(loc.pathname)) return;
    if ((loc.state as { returning?: boolean } | null)?.returning) return;
    if (p.pathname === loc.pathname + '/approve') return; // từ trang duyệt sự cố về chi tiết của chính nó
    try { sessionStorage.setItem(KEY + loc.pathname, JSON.stringify({ to: p.pathname + p.search, label: labelOf(p.pathname) } satisfies Back)); } catch { /* storage off */ }
  }, [loc, type]);
}

/** Trang nguồn của trang chi tiết `path`; chưa có thì về `fallback` (danh sách cùng loại). Dùng cùng state RETURNING trên Link. */
export function backTo(path: string, fallback: Back): Back {
  try { const b = JSON.parse(sessionStorage.getItem(KEY + path) ?? 'null') as Back | null; if (b?.to) return b; } catch { /* ignore */ }
  return fallback;
}
export const RETURNING = { returning: true } as const;
