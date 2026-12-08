import { describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { scoreUrgency, URGENCY_CONFIG, type Merchant360, type UrgencySignal } from '@mca/shared';
import { CAPABILITY_K, ML_SPEC, mlThresholds, modelSeries, PredictionTrend, URGENCY_THRESHOLDS, UrgencyFormula, UrgencyTrend } from './Urgency';

describe('Mức khẩn: biểu đồ điểm dự đoán 30 ngày', () => {
  it('hằng số chép từ bộ tính điểm không lệch (ngưỡng, w, k)', () => {
    expect(URGENCY_THRESHOLDS).toEqual(URGENCY_CONFIG.thresholds);
    expect(CAPABILITY_K).toEqual(URGENCY_CONFIG.k);
    expect(ML_SPEC).toEqual({ churn: { w: URGENCY_CONFIG.signals.M1.w, k: URGENCY_CONFIG.signals.M1.k }, battery: { w: URGENCY_CONFIG.signals.M2.w, k: URGENCY_CONFIG.signals.M2.k } });
  });
  it('nét đứt B, A = ngưỡng / (w × k); pin của quán tự làm được không bao giờ tự lên A', () => {
    expect(mlThresholds('churn', 'C')).toEqual({ B: 0.375, A: 0.75 }); // rời bỏ không nhân k
    expect(mlThresholds('battery', 'B')).toEqual({ B: 30 / 70, A: 60 / 70 });
    expect(mlThresholds('battery', 'C')).toEqual({ B: 30 / 87.5, A: 60 / 87.5 });
    expect(mlThresholds('battery', 'A')).toEqual({ B: 30 / 56 });
  });
  it('điểm hằng ngày và điểm Chấm lại ngay tách theo model, đánh dấu khác nhau', () => {
    const hist = [{ model: 'churn', p: 0.12, scoredAt: '2026-12-08T19:00:00.000Z', now: false }, { model: 'battery', p: 0.1, scoredAt: '2026-12-08T19:00:00.000Z', now: false },
      { model: 'churn', p: 0.85, scoredAt: '2026-12-09T03:00:00.000Z', now: true }] as const;
    expect(modelSeries([...hist], 'churn')).toEqual([{ t: Date.parse('2026-12-08T19:00:00.000Z'), pct: 12, now: false }, { t: Date.parse('2026-12-09T03:00:00.000Z'), pct: 85, now: true }]);
    expect(modelSeries([...hist], 'battery').map(x => x.pct)).toEqual([10]);
  });
  it('quán chưa được chấm: một dòng hẹn lần chấm 02:00 tới', () => {
    const html = renderToStaticMarkup(h(PredictionTrend, { v: { predictionHistory: [], segment: { group: 'B' } } as unknown as Merchant360 }));
    expect(html).toContain('điểm đầu tiên có ở lần chấm 02:00 tới, hoặc khi bấm Chấm lại ngay');
  });
  it('mức khẩn 30 ngày: tiêu đề có điểm hiện tại (điểm cuối) và nhóm; không có lịch sử thì không vẽ', () => {
    const urgencyHistory = [{ at: '2026-12-08T19:00:00.000Z', display: 11, group: 'C', kind: 'day' }, { at: '2026-12-09T05:01:00.000Z', display: 70, group: 'A', kind: 'rescore', before: 11 },
      { at: '2026-12-09T05:01:00.000Z', display: 70, group: 'A', kind: 'now' }];
    const html = renderToStaticMarkup(h(UrgencyTrend, { v: { urgencyHistory } as unknown as Merchant360 }));
    expect(html).toContain('Mức khẩn 30 ngày');
    expect(html).toMatch(/Hiện tại <b class="tabular">70<\/b><span class="group-pill u-red">A<\/span>Khẩn/);
    expect(renderToStaticMarkup(h(UrgencyTrend, { v: {} as Merchant360 }))).toBe('');
  });
  it('thẻ Mức khẩn: tín hiệu cùng nhóm thua tín hiệu nặng hơn thì mờ và ghi lý do (cộng tay khớp điểm); k ≠ 1 hiện "× k"', () => {
    const sig = (code: UrgencySignal['code'], p: number, text: string): UrgencySignal => ({ code, p, muted: false, text });
    const signals = [sig('M2', 0.77, 'Pin cạn trong 48 giờ'), sig('L3', 1, 'Pin loa còn 12%'), sig('M1', 0.26, 'Rời bỏ trong 30 ngày')];
    const terms = (label: 'B' | 'C') => { const r = scoreUrgency(signals, label); return renderToStaticMarkup(h(UrgencyFormula, { parts: r.parts, score: r.score })).split('<div class="urgency-term'); };
    const b = terms('B'), term = (xs: string[], text: string) => xs.find(x => x.includes(text))!;
    expect(term(b, 'Pin loa còn 12%')).toMatch(/^ off">.*Pin loa còn 12%<small>cùng nhóm Thiết bị, chỉ tính tín hiệu nặng nhất<\/small>.*1 × 45 = 45/);
    expect(term(b, 'Pin cạn trong 48 giờ')).toMatch(/^ ">.*0,77 × 70 = 53,9<\/code>/); // counted: not dimmed, no note
    expect(term(b, 'Rời bỏ')).not.toContain('cùng nhóm');
    expect(term(b, 'Điểm khẩn')).toContain('53,9 + 0,25 × 20,8 = 59'); // 53,9 + 5,2: the dimmed 45 is not in the sum
    expect(term(terms('C'), 'Pin cạn trong 48 giờ')).toContain('0,77 × 70 × 1,25 = 67,38'); // label C: k = 1,25
  });
});

describe('Thẻ Mức khẩn: mặc định chỉ hiện điểm', () => {
  it('ẩn công thức và điểm dự đoán sau nút "Xem chi tiết cách tính"', async () => {
    const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
    const { UrgencyCard } = await import('./Urgency');
    const r = scoreUrgency([{ code: 'M2', p: 0.77, muted: false, text: 'Pin cạn trong 48 giờ' }, { code: 'L3', p: 1, muted: false, text: 'Pin loa còn 12%' }], 'B');
    const v = { row: { id: 'M-1' }, merchant: { urgency: { ...r, group: r.group, display: Math.round(r.score), lead: 'M2' } }, urgencyHistory: [],
      predictions: [{ model: 'battery', p: 0.77, reasons: ['Pin thấp'], version: 'minh họa 1.1', scoredAt: '2026-12-08T19:00:00.000Z' }], predictionHistory: [], segment: { group: 'B' } } as unknown as Merchant360;
    const html = renderToStaticMarkup(h(QueryClientProvider, { client: new QueryClient() }, h(UrgencyCard, { v })));
    expect(html).toContain(`>${Math.round(r.score)}<`);
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('Xem chi tiết cách tính');
    expect(html).not.toContain('urgency-formula');
    expect(html).not.toContain('Điểm dự đoán');
  });
});
