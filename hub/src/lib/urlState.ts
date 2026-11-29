import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';

/** Như useState nhưng lưu trên URL (thay thế, không thêm lịch sử): mở merchant rồi bấm "←" thì bộ lọc, ngăn đang mở, trang… vẫn còn nguyên.
 * Giá trị bằng `fallback` thì bỏ khỏi URL cho gọn. */
export function useUrlState(key: string, fallback = ''): [string, (v: string) => void] {
  const [params, setParams] = useSearchParams();
  const value = params.get(key) ?? fallback;
  const set = useCallback((v: string) => setParams(prev => {
    const next = new URLSearchParams(prev);
    if (v && v !== fallback) next.set(key, v); else next.delete(key);
    return next;
  }, { replace: true }), [key, fallback, setParams]);
  return [value, set];
}
