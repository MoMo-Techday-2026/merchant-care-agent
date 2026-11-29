import { describe, expect, it } from 'vitest';
import { MAX_CSV_ROWS, parseMerchantCsv, sampleCsv } from './merchantCsv';

const known = ['M-000001', 'M-000002', 'M-000003'];
describe('CSV danh sách merchant của sự cố', () => {
  it('có tiêu đề merchant_id: lấy đúng cột, bỏ trùng, báo mã không có', () => {
    const r = parseMerchantCsv('﻿ten,merchant_id\nA,M-000001\nB,"m-000002"\nC,M-000001\nD,M-999999\n\n', known);
    expect(r).toEqual({ ids: ['M-000001', 'M-000002'], missing: ['M-999999'], duplicates: 1, rows: 4 });
  });
  it('không có tiêu đề: lấy cột đầu, dấu ; hoặc tab', () => {
    expect(parseMerchantCsv('M-000003;x\nM-000001;y', known).ids).toEqual(['M-000003', 'M-000001']);
    expect(parseMerchantCsv('M-000002\tx', known).ids).toEqual(['M-000002']);
  });
  it('tiêu đề tiếng Việt "Mã merchant"', () => {
    expect(parseMerchantCsv('Mã merchant\r\nM-000001\r\n', known)).toMatchObject({ ids: ['M-000001'], rows: 1 });
  });
  it('file trống hoặc quá dài thì báo lỗi dễ hiểu', () => {
    expect(() => parseMerchantCsv(' \n', known)).toThrow('File trống');
    expect(() => parseMerchantCsv('merchant_id\n' + 'M-000001\n'.repeat(MAX_CSV_ROWS + 1), known)).toThrow('tối đa');
    expect(() => parseMerchantCsv('merchant_id\n\n', known)).toThrow('Không đọc được');
  });
  it('ô bọc ngoặc kép chứa dấu phân cách (Excel xuất) không làm lệch cột', () => {
    expect(parseMerchantCsv('ten,merchant_id\n"Cô Ba, Q1",M-000001\nB,M-000002', known).ids).toEqual(['M-000001', 'M-000002']);
    expect(parseMerchantCsv('"Tên, địa chỉ";merchant_id\n"A; Q1";M-000003', known).ids).toEqual(['M-000003']);
  });
  it('"" trong ô bọc ngoặc kép là một dấu ngoặc kép', () => {
    expect(parseMerchantCsv('ten,merchant_id\n"Quán ""Cô Ba"", Q1",M-000001\n"""B""",M-000002', known).ids).toEqual(['M-000001', 'M-000002']);
  });
  it('file mẫu đọc lại được', () => {
    expect(parseMerchantCsv(sampleCsv(known), known).ids).toEqual(known);
  });
});
