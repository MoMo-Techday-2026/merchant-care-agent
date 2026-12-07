import { useEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { navs } from './nav';

/** Nút "←" ở trang chi tiết (hồ sơ merchant, chi tiết sự cố, duyệt sự cố) quay về đúng nơi đã mở trang đó — CS, Sale/FO, Điều phối, Insight, Thống kê…
 * — và giữ nguyên bộ lọc / ngăn đang mở. App ghi lại trang nguồn mỗi khi vào một trang chi tiết; đổi tab trong trang chi tiết,
 * quay lại bằng nút "←" (state.returning) hay bằng nút Back của trình duyệt (POP) thì không ghi đè. Lưu theo phiên: tải lại trang vẫn nhớ. */
export interface Back { to: string; label: string }
const KEY = 'mca.back:';
const PROFILE = /^\/merchants\/[^/]+$/, INCIDENT = /^\/incidents\/(?!new$)[^/]+$/, APPROVE = /^\/incidents\/[^/]+\/approve$/;
const LABEL: Record<string, string> = { '/merchants': 'Danh sách merchant', '/master-data': 'Dữ liệu merchant', '/incidents/new': 'Tạo sự cố' };
const labelOf = (path: string) => PROFILE.test(path) ? 'Hồ sơ merchant' : APPROVE.test(path) ? 'Duyệt sự cố' : INCIDENT.test(path) ? 'Chi tiết sự cố'
  : LABEL[path] ?? navs.find(n => path === n.path || path.startsWith(n.path + '/'))?.title ?? 'Trang trước';
const isDetail = (path: string) => PROFILE.test(path) || INCIDENT.test(path) || APPROVE.test(path);

export interface BackStore { get(key: string): string | null; set(key: string, value: string): void }
const read = (store: BackStore, path: string) => { try { const b = JSON.parse(store.get(KEY + path) ?? 'null') as Back | null; return b?.to ? b : null; } catch { return null; } };
const session: BackStore = { get: k => sessionStorage.getItem(k), set: (k, v) => sessionStorage.setItem(k, v) };

/** Đi từ trang `from` sang trang `to` (không phải "←" hay Back của trình duyệt): ghi trang nguồn nếu `to` là trang chi tiết.
 * Trang duyệt sự cố → chi tiết của chính sự cố đó (duyệt xong, hoặc bấm "Chi tiết sự cố"): chi tiết dùng lại nguồn của trang duyệt,
 * nên mở duyệt từ Thống kê thì "←" ở chi tiết vẫn về Thống kê. Trang duyệt mở từ chính chi tiết đó thì chi tiết giữ nguồn cũ (không tự trỏ về mình). */
export function remember(store: BackStore, from: { pathname: string; search: string }, to: string) {
  if (from.pathname === to || !isDetail(to)) return;
  if (from.pathname === to + '/approve') {
    const b = read(store, from.pathname);
    if (b && b.to.split('?')[0] !== to) store.set(KEY + to, JSON.stringify(b));
    return;
  }
  store.set(KEY + to, JSON.stringify({ to: from.pathname + from.search, label: labelOf(from.pathname) } satisfies Back));
}

export function useRememberPage() {
  const loc = useLocation(), type = useNavigationType();
  const prev = useRef<{ pathname: string; search: string } | null>(null);
  useEffect(() => {
    const p = prev.current;
    prev.current = { pathname: loc.pathname, search: loc.search };
    if (!p || type === 'POP' || (loc.state as { returning?: boolean } | null)?.returning) return; // lần tải đầu, Back của trình duyệt, hoặc nút "←"
    try { remember(session, p, loc.pathname); } catch { /* storage off */ }
  }, [loc, type]);
}

/** Trang nguồn của trang chi tiết `path`; chưa có thì về `fallback` (danh sách cùng loại). Dùng cùng state RETURNING trên Link. */
export function backTo(path: string, fallback: Back): Back {
  try { return read(session, path) ?? fallback; } catch { return fallback; }
}
export const RETURNING = { returning: true } as const;
