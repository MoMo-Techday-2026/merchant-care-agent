import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChatBubble, Speaker, TranscriptBox } from './Transcript';

afterEach(() => { vi.restoreAllMocks(); });

describe('TranscriptBox', () => {
  it('lời mới nhất ở trên cùng (kể cả dấu đang trả lời), mỗi câu giữ người nói + giờ HH:mm:ss; dữ liệu truyền vào vẫn theo thời gian', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {}); // React 18: "useLayoutEffect does nothing on the server"
    const lines = [{ role: 'agent' as const, text: 'Dạ em chào chị', at: '2026-11-29T03:00:00Z' }, { role: 'merchant' as const, text: 'alo em', at: '2026-11-29T03:00:07Z' },
      { role: 'agent' as const, text: 'Dạ em nghe' }];
    const html = renderToStaticMarkup(h(TranscriptBox, { live: true }, lines.map((l, i) => h('div', { key: i }, h(Speaker, { role: l.role, at: l.at }), h('p', null, l.text))),
      h('span', { key: 'typing' }, 'Merchant đang trả lời')));
    const at = (s: string) => html.indexOf(s);
    expect([at('Merchant đang trả lời'), at('Dạ em nghe'), at('alo em'), at('Dạ em chào chị')].every((n, i, a) => n >= 0 && (i === 0 || a[i - 1]! < n))).toBe(true);
    expect(html).toMatch(/Merchant<small class="muted tabular"> · <time datetime="2026-11-29T03:00:07Z">10:00:07<\/time><\/small>/i);
    expect(html).toContain('AI Call Center</strong><p>Dạ em nghe</p>'); // no stored time: no time shown
    expect(html).toMatch(/role="log"[^>]*aria-label="Nội dung cuộc gọi"|aria-label="Nội dung cuộc gọi"[^>]*role="log"/);
    expect(lines.map(l => l.text)).toEqual(['Dạ em chào chị', 'alo em', 'Dạ em nghe']); // display only: the stored order is untouched
  });

  it('chat (khung điện thoại Hội thoại realtime): như ứng dụng nhắn tin, câu cũ ở trên, câu mới nhất ở dưới cùng; merchant bên trái, AI bên phải, mỗi bong bóng giữ người nói + giờ', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const lines = [{ role: 'agent' as const, text: 'Dạ em chào chị', at: '2026-11-29T03:00:00Z' }, { role: 'merchant' as const, text: 'alo em', at: '2026-11-29T03:00:07Z' }];
    const html = renderToStaticMarkup(h(TranscriptBox, { live: true, chat: true }, lines.map((l, i) => h(ChatBubble, { key: i, ...l }))));
    expect(html.indexOf('Dạ em chào chị')).toBeLessThan(html.indexOf('alo em'));
    expect(html).toContain('class="chat-row agent bubble-in"');
    expect(html).toContain('class="chat-row merchant bubble-in"');
    expect(html).toMatch(/Merchant · <time class="tabular" datetime="2026-11-29T03:00:07Z">10:00:07<\/time>/i);
    expect(html).toMatch(/role="log"[^>]*aria-label="Nội dung cuộc gọi"|aria-label="Nội dung cuộc gọi"[^>]*role="log"/);
  });
});
