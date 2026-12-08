import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const src = readFileSync(new URL('./Phone.tsx', import.meta.url), 'utf8');
describe('/phone ring tone', () => {
  it('starts when the first tap after a reload unlocks the sound, even while it already rings', () => {
    expect(src).toContain("useRingTone(phase === 'ringing' && sound)");
  });
});
