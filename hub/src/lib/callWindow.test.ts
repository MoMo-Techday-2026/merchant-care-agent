import { expect, it } from 'vitest';
import { windowWarning } from './callWindow';

it('Hẹn giờ gọi: no warning 08–17; after 17 only incident/device calls; outside 08–21 the call waits for the window', () => {
  expect(windowWarning('2026-11-30T08:00')).toBeUndefined();
  expect(windowWarning('2026-11-30T16:59')).toBeUndefined();
  expect(windowWarning('2026-11-30T17:00')).toMatch(/^Sau 17:00 chỉ gọi báo sự cố/);
  expect(windowWarning('2026-11-30T20:59')).toMatch(/^Sau 17:00/);
  expect(windowWarning('2026-11-30T21:00')).toBe('Ngoài khung giờ gọi 08:00–21:00: lịch sẽ chờ đến 08:00 mới gọi.');
  expect(windowWarning('2026-11-30T06:30')).toMatch(/^Ngoài khung giờ gọi/);
  expect(windowWarning('2026-11-30T07:30', 7, 20)).toBeUndefined(); // Admin moved the window
  expect(windowWarning('2026-11-30T17:30', 8, 21, 18)).toBeUndefined(); // Admin moved the check-in end (callWindow.careEndHour)
  expect(windowWarning('')).toBeUndefined();
});
