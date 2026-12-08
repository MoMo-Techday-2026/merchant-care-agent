import { describe, expect, it } from 'vitest';
import { URGENCY_CONFIG, type Group, type MerchantRow } from '@mca/shared';
import { URGENCY_BANDS } from '../lib/urgency';
import { groupTrend } from './GroupTrend';

const DAY = 86_400_000, today = Date.UTC(2026, 11, 8) - 7 * 3_600_000;
const groups: Group[] = ['A', 'B', 'C'];
// the capability label (`group`) is deliberately different from the urgency group: the chart must count urgency only
const items = Array.from({ length: 67 }, (_, i) => {
  const display = (i * 37) % 100, group: Group = display >= 60 ? 'A' : display >= 30 ? 'B' : 'C';
  return { id: `M-${i}`, group: groups[(i + 1) % 3], urgency: i === 5 ? null : { group, display, lead: null } } as unknown as MerchantRow;
});
const scored = items.filter(m => (m as { urgency?: unknown }).urgency);

describe('groupTrend: số merchant mỗi mức khẩn theo ngày là MECE', () => {
  const rows = groupTrend(items, today);
  it('ngày nào A + B + C cũng bằng số merchant đã có điểm khẩn', () => {
    expect(rows).toHaveLength(30);
    for (const r of rows) { expect(r.A + r.B + r.C).toBe(scored.length); expect(r.total).toBe(scored.length); }
  });
  it('hôm nay đúng bằng mức khẩn thật, không theo khả năng tự xử lý', () => {
    const last = rows.at(-1)!;
    for (const g of groups) expect(last[g]).toBe(scored.filter(m => (m as unknown as { urgency: { group: Group } }).urgency.group === g).length);
    expect(last.day).toBe('08/12');
  });
  it('ổn định giữa các lần tính; vùng điểm khớp ngưỡng của bộ chấm', () => {
    expect(groupTrend(items, today)).toEqual(rows);
    expect(groupTrend(items, today + DAY).at(-2)).not.toBeUndefined();
    expect(URGENCY_BANDS).toEqual(URGENCY_CONFIG.thresholds);
  });
});
