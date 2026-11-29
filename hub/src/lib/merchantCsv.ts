/** Danh sách merchant của sự cố: người tạo tải file CSV thay vì tick từng merchant.
 * File: một cột mã merchant (MID). Có dòng tiêu đề thì lấy cột tên "merchant_id" / "mid" / "mã merchant"; không có thì lấy cột đầu.
 * Dấu phân cách "," ";" hoặc tab; ô bọc ngoặc kép được chứa dấu phân cách (Excel xuất); bỏ dòng trống, BOM; mã trùng chỉ tính một lần. */
export const MAX_CSV_ROWS = 5000;
export interface MerchantCsv { ids: string[]; missing: string[]; duplicates: number; rows: number }

const HEADER = /^(merchant[ _-]?id|mid|m[aã][ _-]?merchant|ma_merchant|merchant)$/i;
/** Tách một dòng thành ô đã cắt khoảng trắng: "..." giữ nguyên dấu phân cách bên trong, "" là một dấu ngoặc kép. Ô có xuống dòng chưa hỗ trợ. */
function cells(line: string, sep: string): string[] {
  const out: string[] = [];
  let cell = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (line[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && !cell.trim()) quoted = true;
    else if (c === sep) { out.push(cell.trim()); cell = ''; }
    else cell += c;
  }
  return [...out, cell.trim()];
}

export function parseMerchantCsv(text: string, known: Iterable<string>): MerchantCsv {
  const byKey = new Map([...known].map(id => [id.toUpperCase(), id]));
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim());
  if (!lines.length) throw new Error('File trống. Thêm mã merchant, mỗi dòng một mã.');
  const sep = [',', ';', '\t'].map(s => [s, cells(lines[0]!, s).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const head = cells(lines[0]!, sep);
  let col = head.findIndex(h => HEADER.test(h));
  const hasHeader = col >= 0 || !byKey.has(head[0]!.toUpperCase()) && /[a-zà-ỹ]{3,}/i.test(head[0]!) && !/\d/.test(head[0]!);
  if (col < 0) col = 0;
  const body = hasHeader ? lines.slice(1) : lines;
  if (body.length > MAX_CSV_ROWS) throw new Error(`File có ${body.length.toLocaleString('vi-VN')} dòng, tối đa ${MAX_CSV_ROWS.toLocaleString('vi-VN')} dòng mỗi lần.`);
  const ids: string[] = [], missing: string[] = [], seen = new Set<string>();
  let duplicates = 0;
  for (const line of body) {
    const raw = cells(line, sep)[col] ?? '';
    if (!raw) continue;
    const key = raw.toUpperCase();
    if (seen.has(key)) { duplicates++; continue; }
    seen.add(key);
    const id = byKey.get(key);
    if (id) ids.push(id); else missing.push(raw);
  }
  if (!ids.length && !missing.length) throw new Error('Không đọc được mã merchant nào. Kiểm tra cột mã merchant (MID).');
  return { ids, missing, duplicates, rows: body.length };
}

/** File mẫu cho nút "Tải file mẫu": tiêu đề + vài mã có thật để thử ngay. */
export const sampleCsv = (ids: string[]) => ['merchant_id', ...ids.slice(0, 3)].join('\n') + '\n';
