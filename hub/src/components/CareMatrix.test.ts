import { describe, expect, it } from 'vitest';
import type { HandoffRow, MerchantRow } from '@mca/shared';
import { careMatrix, countsOf } from './CareMatrix';

const m = (id: string, x: Partial<MerchantRow> = {}) => ({ id, touch: null, needsReview: false, orchestration: null, onboardedAt: null, openIncidentId: null, ...x }) as unknown as MerchantRow;
const h = (merchantId: string, to: string, x: Partial<HandoffRow> = {}) => ({ merchantId, to, doneAt: null, slaDueAt: '2026-12-09T00:00:00Z', createdAt: '2026-12-08T00:00:00Z', ...x }) as unknown as HandoffRow;

describe('careMatrix (Điều phối chăm sóc và popup sau khi duyệt sự cố dùng chung)', () => {
  it('mỗi bước tách ca sự cố (merchant đang bị sự cố mở) / nuôi dưỡng; CS, Sale/FO đếm theo merchant có ca chưa xong', () => {
    const merchants = [
      m('A', { touch: { channel: 'in_app' } as MerchantRow['touch'] }),
      m('B', { touch: { channel: 'ai_call' } as MerchantRow['touch'], openIncidentId: 'INC-1' }),
      m('C', { touch: { channel: 'ai_call' } as MerchantRow['touch'] }),
      m('D', { openIncidentId: 'INC-1' }),
      m('E'),
    ];
    const handoffs = [h('D', 'TELESALE'), h('D', 'RISK'), h('E', 'FO'), h('C', 'FO', { doneAt: '2026-12-08T01:00:00Z' })];
    const { steps } = careMatrix(merchants, handoffs, 1440);
    expect(countsOf(steps)).toEqual({
      in_app: { incident: 0, care: 1 }, ai_call: { incident: 1, care: 1 }, cs: { incident: 1, care: 0 }, fo: { incident: 0, care: 1 },
    });
    expect(steps[0]!.hint).toBe('Chưa làm sau 24 giờ thì AI gọi nhắc');
  });
  it('duyệt sự cố: merchant bị ảnh hưởng chuyển từ hàng nuôi dưỡng lên hàng ca sự cố ở đúng bước của nó', () => {
    const before = countsOf(careMatrix([m('C', { touch: { channel: 'ai_call' } as MerchantRow['touch'] })], []).steps);
    const after = countsOf(careMatrix([m('C', { touch: { channel: 'ai_call' } as MerchantRow['touch'], openIncidentId: 'INC-2' })], []).steps);
    expect([before.ai_call, after.ai_call]).toEqual([{ incident: 0, care: 1 }, { incident: 1, care: 0 }]);
  });
});
