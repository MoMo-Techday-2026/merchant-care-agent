import { Button } from './ui';

/** Thanh lưu dính đáy màn hình (Phong 29/11): chỉ hiện khi đã đổi gì đó, ghi lý do và lưu ngay — không phải cuộn xuống cuối trang dài. */
export default function SaveBar({ count, reason, onReason, onReset, pending, disabled, error, label = 'Lưu cấu hình' }: {
  count: number; reason: string; onReason: (v: string) => void; onReset: () => void; pending: boolean; disabled?: boolean; error?: string; label?: string;
}) {
  if (!count) return null;
  return <div className="save-bar" role="region" aria-label="Lưu thay đổi">
    <div className="save-bar-text"><strong>Đã đổi {count} mục</strong>{error ? <small className="error-text">{error}</small> : <small className="muted">Ghi lý do để lưu, hệ thống ghi vào nhật ký.</small>}</div>
    <input aria-label="Lý do thay đổi" placeholder="Lý do thay đổi" value={reason} maxLength={300} onChange={e => onReason(e.target.value)}/>
    <Button type="button" onClick={onReset} disabled={pending}>Hoàn tác</Button>
    <Button type="submit" variant="primary" disabled={disabled || pending || reason.trim().length < 3}>{pending ? 'Đang lưu…' : label}</Button>
  </div>;
}
