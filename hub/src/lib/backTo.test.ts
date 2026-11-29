import { describe, expect, it } from 'vitest';
import { remember, type BackStore } from './backTo';

const store = () => { const m = new Map<string, string>(); return { m, s: { get: k => m.get(k) ?? null, set: (k, v) => void m.set(k, v) } satisfies BackStore }; };
const back = (m: Map<string, string>, path: string) => JSON.parse(m.get('mca.back:' + path) ?? 'null');
const at = (pathname: string, search = '') => ({ pathname, search });

describe('nút "←" ở trang chi tiết', () => {
  it('Thống kê → duyệt sự cố: "←" về Thống kê; duyệt xong sang chi tiết, "←" vẫn về Thống kê', () => {
    const { m, s } = store();
    remember(s, at('/dashboard', '?range=7'), '/incidents/INC-1/approve');
    expect(back(m, '/incidents/INC-1/approve')).toEqual({ to: '/dashboard?range=7', label: 'Thống kê' });
    remember(s, at('/incidents/INC-1/approve'), '/incidents/INC-1');
    expect(back(m, '/incidents/INC-1')).toEqual({ to: '/dashboard?range=7', label: 'Thống kê' });
  });
  it('chi tiết → duyệt → chi tiết: chi tiết giữ nguồn cũ, không tự trỏ về chính nó', () => {
    const { m, s } = store();
    remember(s, at('/incidents', '?tab=open'), '/incidents/INC-1');
    remember(s, at('/incidents/INC-1'), '/incidents/INC-1/approve');
    expect(back(m, '/incidents/INC-1/approve')).toEqual({ to: '/incidents/INC-1', label: 'Chi tiết sự cố' });
    remember(s, at('/incidents/INC-1/approve'), '/incidents/INC-1');
    expect(back(m, '/incidents/INC-1')).toEqual({ to: '/incidents?tab=open', label: 'Sự cố' });
  });
  it('không ghi khi chỉ đổi tab trong cùng trang, hay khi vào trang không phải chi tiết', () => {
    const { m, s } = store();
    remember(s, at('/dashboard'), '/merchants/M-1');
    remember(s, at('/merchants/M-1'), '/merchants/M-1');
    remember(s, at('/merchants/M-1'), '/incidents/new');
    expect([...m.keys()]).toEqual(['mca.back:/merchants/M-1']);
    expect(back(m, '/merchants/M-1').label).toBe('Thống kê');
  });
});
