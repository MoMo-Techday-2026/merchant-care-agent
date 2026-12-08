import { describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import PhoneCall, { SLIDE_STEPS, slideDone, slideKey } from './PhoneCall';

// "Trượt để trả lời" places a real outbound call: a click, a tap or one key press must never answer.
describe('trượt để trả lời', () => {
  it('kéo: chỉ trả lời khi thả tay quá 85% đường trượt; bấm tại chỗ thì không', () => {
    expect([slideDone(0, 200), slideDone(4, 200), slideDone(120, 200), slideDone(170, 200), slideDone(200, 200), slideDone(0, 0)]).toEqual([false, false, false, true, true, false]);
  });
  it('bàn phím: Enter / Space không làm gì; 4 lần bấm → riêng rẽ mới trả lời; giữ phím không tính; ← lùi, Esc về đầu', () => {
    expect([slideKey(0, 'Enter'), slideKey(0, ' '), slideKey(3, 'Enter'), slideKey(0, 'Tab')]).toEqual([undefined, undefined, undefined, undefined]);
    let step = 0;
    for (let i = 1; i < SLIDE_STEPS; i++) { const r = slideKey(step, 'ArrowRight')!; expect(r).toEqual({ step: i, answer: false }); step = r.step; }
    expect(slideKey(step, 'ArrowRight', true)).toEqual({ step, answer: false }); // auto-repeat of a held key
    expect(slideKey(step, 'ArrowLeft')).toEqual({ step: step - 1, answer: false });
    expect(slideKey(step, 'Escape')).toEqual({ step: 0, answer: false });
    expect(slideKey(step, 'ArrowRight')).toEqual({ step: 0, answer: true });
  });
  it('núm là thanh trượt (role slider), không phải nút bấm', () => {
    const html = renderToStaticMarkup(h(PhoneCall, { state: 'ringing', onAnswer: () => {}, onEnd: () => {}, canStart: true, muted: false }));
    expect(html).toMatch(/<div role="slider" tabindex="0"[^>]*aria-label="Trượt để trả lời"/);
    expect(html).not.toMatch(/<button[^>]*aria-label="Trượt để trả lời"/);
    const off = renderToStaticMarkup(h(PhoneCall, { state: 'ringing', onAnswer: () => {}, onEnd: () => {}, canStart: false, muted: false }));
    expect(off).toMatch(/<div role="slider" tabindex="-1" aria-disabled="true"/);
    expect(html).toContain('class="iphone-caller ringing"'); // the incoming-call screen buzzes like a vibrating phone (CSS phone-buzz)
    const live = renderToStaticMarkup(h(PhoneCall, { state: 'active', onAnswer: () => {}, onEnd: () => {}, canStart: false, muted: false }));
    expect(live).toContain('class="iphone-caller"'); // only while ringing
    const lock = renderToStaticMarkup(h(PhoneCall, { state: 'standby', onAnswer: () => {}, onEnd: () => {}, canStart: false, muted: false, battery: 72 }));
    expect(lock).not.toMatch(/role="slider"/); // no call yet: the lock screen has nothing to answer
    expect(lock).toMatch(/class="bat ">72</);
  });
});
