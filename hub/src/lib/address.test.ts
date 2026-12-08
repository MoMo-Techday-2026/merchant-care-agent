import { describe, expect, it } from 'vitest';
import { splitAddress } from './address';

describe('Sale/FO · cột Địa chỉ: số nhà + đường ở dòng trên, phường / quận / tỉnh ở dòng dưới', () => {
  it('tách ở phần hành chính đầu tiên', () => {
    expect(splitAddress('21, Lê Duẩn, Phường Hải Châu I, Quận Hải Châu, Đà Nẵng')).toEqual(['21, Lê Duẩn', 'Phường Hải Châu I, Quận Hải Châu, Đà Nẵng']);
    expect(splitAddress('10 Hoàng Văn Thái, Phường Tân Phú, Quận 7')).toEqual(['10 Hoàng Văn Thái', 'Phường Tân Phú, Quận 7']);
    expect(splitAddress('32 Đường số 1, Q.3, TP.HCM')).toEqual(['32 Đường số 1', 'Q.3, TP.HCM']);
  });
  it('không nhận ra phần hành chính: 2 phần cuối xuống dòng dưới; một phần thì giữ nguyên', () => {
    expect(splitAddress('Chợ Bến Thành, Lô 12, Sài Gòn')).toEqual(['Chợ Bến Thành', 'Lô 12, Sài Gòn']);
    expect(splitAddress('Thủ Đức, TP.HCM')).toEqual(['Thủ Đức', 'TP.HCM']);
    expect(splitAddress('Ki-ốt số 5')).toEqual(['Ki-ốt số 5', '']);
  });
});
