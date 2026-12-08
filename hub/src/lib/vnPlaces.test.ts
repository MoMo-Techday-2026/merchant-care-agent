import { expect, it } from 'vitest';
import { ADDRESS_OPTIONS } from '@mca/shared';
import { placeOf } from './vnPlaces';

it('mọi quận/huyện trong form đăng ký và cách viết của dữ liệu mẫu đều có toạ độ', () => {
  for (const [province, districts] of Object.entries(ADDRESS_OPTIONS)) for (const d of districts)
    expect(placeOf('M-1', province === 'TP. Hồ Chí Minh' ? 'TP.HCM' : province, d)?.exact, `${province} · ${d}`).toBe(true);
  for (const [p, d] of [['TP.HCM', 'Q.3'], ['TP.HCM', 'Q.7'], ['TP.HCM', 'Bình Thạnh'], ['TP.HCM', 'Thủ Đức'], ['Hà Nội', 'Cầu Giấy'], ['Đà Nẵng', 'Hải Châu']])
    expect(placeOf('M-1', p, d)?.exact, `${p} · ${d}`).toBe(true);
});
it('cùng quận nhưng khác merchant thì ghim lệch nhau một chút, cùng merchant thì cố định; tỉnh lạ không ghim', () => {
  const a = placeOf('M-1', 'TP.HCM', 'Quận 3')!, b = placeOf('M-2', 'TP.HCM', 'Quận 3')!;
  expect(a).toEqual(placeOf('M-1', 'TP.HCM', 'Quận 3'));
  expect(a.lat !== b.lat || a.lng !== b.lng).toBe(true);
  expect(Math.abs(a.lat - 10.7843)).toBeLessThan(0.01);
  expect(placeOf('M-1', 'Hà Nội', 'Quận Mới')?.exact).toBe(false);
  expect(placeOf('M-1', 'Atlantis', 'X')).toBeNull();
});
