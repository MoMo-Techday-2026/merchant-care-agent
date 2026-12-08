import { describe, expect, it } from 'vitest';
import { logHit } from './Noti';

const row = { storeName: 'Quán Chè Anh Tân', merchantId: 'M-H00005' };
describe('Nhật ký đã gửi: ô tìm merchant', () => {
  it('tìm theo tên không dấu, khác hoa thường, thừa khoảng trắng', () => {
    for (const q of ['che anh tan', 'CHÈ ANH TÂN', '  Chè anh  ', 'tân']) expect(logHit(row, q), q).toBe(true);
  });
  it('tìm theo mã merchant; bỏ trống thì hiện hết; từ khác thì không khớp', () => {
    expect(logHit(row, 'm-h00005')).toBe(true);
    expect(logHit(row, '')).toBe(true);
    expect(logHit(row, 'bun bo')).toBe(false);
  });
});
