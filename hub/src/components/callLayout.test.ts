import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** Every call view shows the call's results (Cập nhật hồ sơ, AI thao tác hệ thống, Kiến thức về merchant) ABOVE its transcript,
 * so an admin reads the outcome without scrolling past the conversation (Tiến, 08/12/2026: asked twice, keep it that way). */
const src = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8');
const VIEWS = ['./ConversationPanel.tsx', './LiveBoard.tsx', './CallDrawer.tsx'];
const CARDS = ['<EnrichCard', '<ActionCards', '<KnowledgeCard'];

describe('call result cards sit above the transcript', () => {
  for (const f of VIEWS) it(f, () => {
    const s = src(f), transcript = s.indexOf('<TranscriptBox');
    expect(transcript).toBeGreaterThan(0);
    for (const card of CARDS) {
      const at = s.lastIndexOf(card);
      if (at >= 0) expect(at, `${card} is rendered after the transcript in ${f}`).toBeLessThan(transcript);
    }
  });
  it('the live-call panel lifts the results above the transcript during and after a call', () => {
    // the transcript row is reordered to the top while on a call (order:-1); the results must go above it
    expect(src('../style.css')).toContain('.call-side.on-call>.call-results{order:-2}');
  });
});

describe('Gọi trực tiếp tab', () => {
  it('the post-call popup reads the polled call view, so Điều phối\'s note shows up once written', () => {
    expect(src('./ConversationPanel.tsx')).toMatch(/finished=listen\?ring\?\.finished:view\?\.finished\?\?call\.finished/);
  });
  it('opens on the call, not on the demo guide (the "Hướng dẫn" button opens it)', () => {
    expect(src('./ConversationPanel.tsx')).toMatch(/const \[guide,setGuide\]=useState\(false\)/);
  });
});
