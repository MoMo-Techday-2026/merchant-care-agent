import { describe, expect, it } from 'vitest';
import { shouldPop } from './postCall';

describe('shouldPop', () => {
  it('pops once a call has a result, and only once per call', () => {
    expect(shouldPop(undefined, 'c1', {})).toBe(true);
    expect(shouldPop('c1', 'c1', {})).toBe(false); // the next poll: same call, new object
    expect(shouldPop('c1', 'c2', {})).toBe(true);  // the next call
  });
  it('waits for the result and for the call id', () => {
    expect(shouldPop(undefined, 'c1', undefined)).toBe(false);
    expect(shouldPop(undefined, undefined, {})).toBe(false);
  });
});
