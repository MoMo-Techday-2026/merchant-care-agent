import { describe, expect, it } from 'vitest';
import { closedNote, deviceNote } from './deviceConfirm';

describe('deviceNote / closedNote', () => {
  it('shows the ready-made source text and the mismatch flag', () => {
    const dc = { value: 'still_works', at: '2026-11-28T05:00:00Z', source: 'Merchant xác nhận 28/11: loa vẫn báo tiền', mismatch: true } as const;
    expect(deviceNote({ deviceConfirmation: dc })).toEqual({ text: dc.source, mismatch: true });
  });
  it('is quiet when the data has no confirmation', () => {
    expect(deviceNote({})).toEqual({ text: undefined, mismatch: false });
    expect(deviceNote({ deviceConfirmation: null }).mismatch).toBe(false);
  });
  it('shop closed names the reopen day (VN calendar)', () => {
    expect(closedNote({ shopClosed: { reason: 'Về quê', until: '2026-12-01T17:00:00Z' } })).toEqual({ text: 'Quán tạm nghỉ đến 02/12', reason: 'Về quê' });
    expect(closedNote({ shopClosed: null })).toBeUndefined();
  });
});
