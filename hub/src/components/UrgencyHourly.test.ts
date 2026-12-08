import { describe, expect, it } from 'vitest';
import { urgencyScore } from './UrgencyHourly';

describe('urgencyScore: thang 0–100%, C 0–33,3 · B 33,3–66,6 · A 66,6–100', () => {
  it('điểm luôn nằm trong khoảng của nhóm hiện tại, kể cả khi mô hình nghiêng nhóm khác (nhóm người chốt / luật cứng thắng)', () => {
    expect(urgencyScore('A', { A: 0.9, B: 0.08, C: 0.02 })).toBeGreaterThanOrEqual(66.6);
    expect(urgencyScore('A', { A: 0.05, B: 0.15, C: 0.8 })).toBeGreaterThanOrEqual(66.6);
    expect(urgencyScore('C', { A: 0.8, B: 0.15, C: 0.05 })).toBeLessThanOrEqual(33.4);
    const b = urgencyScore('B', { A: 0.1, B: 0.8, C: 0.1 });
    expect(b).toBeGreaterThan(33.3); expect(b).toBeLessThan(66.7);
  });
  it('A càng chắc càng gần 100%, C càng chắc càng gần 0%', () => {
    expect(urgencyScore('A', { A: 1, B: 0, C: 0 })).toBe(100);
    expect(urgencyScore('C', { A: 0, B: 0, C: 1 })).toBe(0);
    expect(urgencyScore('A', { A: 0.95, B: 0.05, C: 0 })).toBeGreaterThan(urgencyScore('A', { A: 0.6, B: 0.3, C: 0.1 }));
  });
  it('B nghiêng A cao hơn B nghiêng C; B cân bằng ở giữa thang', () => {
    expect(urgencyScore('B', { A: 0.3, B: 0.65, C: 0.05 })).toBeGreaterThan(urgencyScore('B', { A: 0.05, B: 0.65, C: 0.3 }));
    expect(urgencyScore('B', { A: 0.1, B: 0.8, C: 0.1 })).toBe(50);
  });
});
