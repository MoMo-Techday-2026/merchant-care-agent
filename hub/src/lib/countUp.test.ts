import { describe, expect, it } from 'vitest';
import { countAt, startFrom } from './countUp';

describe('countAt', () => {
  it('climbs in whole steps over the duration', () => {
    expect(countAt(2, 5, 0, 10_000)).toBe(2);
    expect(countAt(2, 5, 3_400, 10_000)).toBe(3);
    expect(countAt(2, 5, 6_700, 10_000)).toBe(4);
    expect(countAt(2, 5, 10_000, 10_000)).toBe(5);
    expect(countAt(2, 5, 60_000, 10_000)).toBe(5);
  });
  it('drops straight down', () => expect(countAt(9, 4, 0, 10_000)).toBe(4));
});

describe('startFrom', () => {
  it('starts from the last number seen when it was lower', () => expect(startFrom('3', 7)).toBe(3));
  it('shows the value straight away the first time or when it went down', () => {
    expect(startFrom(null, 7)).toBe(7);
    expect(startFrom('9', 7)).toBe(7);
    expect(startFrom('x', 7)).toBe(7);
  });
});
