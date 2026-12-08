const ADMIN = /^(phường|p\.|xã|thị trấn|quận|q\.|huyện|thị xã|tp\b|tp\.|thành phố|tỉnh)/i;
/** "21, Lê Duẩn, Phường Hải Châu I, Quận Hải Châu, Đà Nẵng" → ["21, Lê Duẩn", "Phường Hải Châu I, Quận Hải Châu, Đà Nẵng"]: tách ở phần hành chính đầu tiên
 * (phường / xã / quận / huyện / TP / tỉnh); không nhận ra thì 2 phần cuối xuống dòng dưới. */
export function splitAddress(a: string): [string, string] {
  const parts = a.split(/\s*,\s*/).filter(Boolean);
  let i = parts.findIndex((p, k) => k > 0 && ADMIN.test(p));
  if (i < 0) i = parts.length > 2 ? parts.length - 2 : parts.length > 1 ? 1 : parts.length;
  return [parts.slice(0, i).join(', '), parts.slice(i).join(', ')];
}
