import { describe, expect, it, vi } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';

const state = vi.hoisted(() => ({ call: { id: 'c1', merchantId: 'M-1', direction: 'outbound', seq: 2, ended: false } as Record<string, unknown> | undefined }));
vi.mock('../services/callContext', () => ({ useSharedCall: () => ({
  call: { call: state.call, speaking: false, lines: [{ role: 'agent', text: 'Dạ em chào chị' }], status: 'Đang nghe…', stop: () => undefined },
  muted: false, toggleMute: () => undefined, seen: { current: undefined } }) }));
vi.mock('../services/api', () => ({ useMerchant: () => ({ data: { row: { storeName: 'CƠM TẤM CÔ BA' } } }) }));
const { default: FloatingCall } = await import('./FloatingCall');
const at = (url: string) => renderToStaticMarkup(h(MemoryRouter, { initialEntries: [url] }, h(FloatingCall)));

describe('FloatingCall', () => {
  it('sang màn hình khác khi cuộc gọi chưa kết thúc: hiện popup mở điện thoại, có Ẩn và Tắt', () => {
    const html = at('/dashboard');
    expect(html).toContain('Cuộc gọi đang diễn ra');
    expect(html).toContain('Cơm Tấm Cô Ba');
    expect(html).toContain('Mở điện thoại');
    expect(html).toMatch(/aria-label="Ẩn"/);
    expect(html).toMatch(/aria-label="Tắt"/);
  });
  it('không hiện ở tab Gọi trực tiếp (điện thoại đã có trên trang) và khi không có cuộc gọi', () => {
    expect(at('/ai-calls')).toContain('Cuộc gọi đang diễn ra'); // mặc định là tab Đang diễn ra, chưa có điện thoại trên trang
    expect(at('/ai-calls?tab=live')).toBe('');
    expect(at('/ai-calls?merchantId=M-H00001')).toBe(''); // link mở sẵn merchant: vào thẳng Gọi trực tiếp
    expect(at('/ai-calls?tab=logs')).toContain('Cuộc gọi đang diễn ra');
    state.call = undefined;
    expect(at('/dashboard')).toBe('');
  });
});
