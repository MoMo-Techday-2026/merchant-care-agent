import type { DeviceConfirmation, ShopClosed } from '@mca/shared';
import { shortDate } from './format';

export const MISMATCH_TEXT = 'Lệch dữ liệu – cần kiểm tra kỹ thuật'; // = DEVICE_MISMATCH_LABEL in shared
type WithConfirm = { deviceConfirmation?: DeviceConfirmation | null; shopClosed?: ShopClosed | null };

/** `source` arrives ready to read ("Merchant xác nhận 28/11: loa vẫn báo tiền"); an old server may not send the fields at all. */
export function deviceNote(v: WithConfirm): { text?: string; mismatch: boolean } {
  const dc = v.deviceConfirmation;
  return { text: dc?.source || undefined, mismatch: !!dc?.mismatch };
}

export function closedNote(v: WithConfirm): { text: string; reason?: string } | undefined {
  const c = v.shopClosed;
  return c?.until ? { text: `Quán tạm nghỉ đến ${shortDate(c.until).replace('-', '/')}`, reason: c.reason || undefined } : undefined;
}
