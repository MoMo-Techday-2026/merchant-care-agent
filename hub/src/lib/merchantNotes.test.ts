import { describe, expect, it } from 'vitest';
import { moodOf } from './merchantNotes';

const m = (text: string) => ({ role: 'merchant', text });
describe('moodOf', () => {
  it('đọc cảm xúc từ câu mới nhất của merchant', () => {
    expect(moodOf([])).toBe('neutral');
    expect(moodOf([m('Bực quá, loa lại không kêu')])).toBe('angry');
    expect(moodOf([m('Có chắc là MoMo thật không em?')])).toBe('doubt');
    expect(moodOf([m('Dạ được rồi, cảm ơn em nhé')])).toBe('happy');
    expect(moodOf([m('Bực quá'), m('À ok được rồi cảm ơn em')])).toBe('happy'); // câu mới nhất thắng
  });
  it('không bắt nhầm chữ thường gặp', () => {
    expect(moodOf([m('Em cứ tiếp tục đi, chị đang nghỉ trưa, có tin nhắn rồi')])).toBe('neutral');
  });
});
