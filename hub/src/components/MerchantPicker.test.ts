import { describe, expect, it } from 'vitest';
import type { MerchantRow } from '@mca/shared';
import { pickerMatches } from './MerchantPicker';

const row = (id: string, storeName: string, phoneMasked: string, ai: boolean) =>
  ({ id, storeName, phoneMasked, touch: ai ? { channel: 'ai_call', reason: 'x' } : null } as unknown as MerchantRow);
const rows = [row('M-1', 'CƠM TẤM CÔ BA', '09xx xxx 803', false), row('M-2', 'Bánh mì Bình Minh', '09xx xxx 801', true), row('M-3', 'Trà Sữa Mây', '09xx xxx 802', true)];
const planned = (r: MerchantRow) => r.touch?.channel === 'ai_call';

describe('pickerMatches', () => {
  it('lists merchants with a planned AI call first when the query is empty', () => {
    expect(pickerMatches(rows, '', planned).map(r => r.id)).toEqual(['M-2', 'M-3', 'M-1']);
  });
  it('matches the store name without diacritics or case', () => {
    expect(pickerMatches(rows, 'binh minh', planned).map(r => r.id)).toEqual(['M-2']);
    expect(pickerMatches(rows, 'com tam', planned).map(r => r.id)).toEqual(['M-1']);
  });
  it('matches the id and the last digits of the masked phone', () => {
    expect(pickerMatches(rows, 'm-3', planned).map(r => r.id)).toEqual(['M-3']);
    expect(pickerMatches(rows, '802', planned).map(r => r.id)).toEqual(['M-3']);
  });
  it('returns nothing for a query that matches no merchant', () => {
    expect(pickerMatches(rows, 'không có', planned)).toEqual([]);
  });
});
