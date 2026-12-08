import { describe, expect, it } from 'vitest';
import type { Group, MerchantRow } from '@mca/shared';
import { groupTrend } from './GroupTrend';

const DAY = 86_400_000, today = Date.UTC(2026, 11, 8) - 7 * 3_600_000;
const groups: Group[] = ['A', 'B', 'C'];
const items = Array.from({ length: 67 }, (_, i) => {
  const group = groups[i % 3]!;
  return { id: `M-${i}`, group, lean: group === 'B' ? (i % 2 ? 'A' : 'C') : null, confidence: { level: 'Cao', pct: 55 + (i * 7) % 45 } } as unknown as MerchantRow;
});

describe('groupTrend: số merchant mỗi nhóm theo ngày là MECE', () => {
  const rows = groupTrend(items, today);
  it('ngày nào A + B + C cũng bằng tổng số merchant', () => {
    expect(rows).toHaveLength(30);
    for (const r of rows) { expect(r.A + r.B + r.C).toBe(items.length); expect(r.total).toBe(items.length); }
  });
  it('hôm nay đúng bằng nhóm thật của từng merchant', () => {
    const last = rows.at(-1)!;
    for (const g of groups) expect(last[g]).toBe(items.filter(m => m.group === g).length);
    expect(last.day).toBe('08/12');
  });
  it('ổn định giữa các lần tính', () => {
    expect(groupTrend(items, today)).toEqual(rows);
    expect(groupTrend(items, today + DAY).at(-2)).not.toBeUndefined();
  });
});
