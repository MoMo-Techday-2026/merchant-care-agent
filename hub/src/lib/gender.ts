import { fold } from './format';

export type Gender = 'male' | 'female' | 'unknown';

// Vietnamese given names that are, in practice, almost always one gender (folded: no accents, lower case)
const FEMALE = new Set(['linh', 'giang', 'ha', 'huong', 'hanh', 'lan', 'mai', 'hoa', 'trang', 'ngoc', 'thao', 'vy', 'nhung', 'yen', 'phuong', 'hang', 'thu', 'thuy', 'nga', 'hong', 'huyen', 'chau', 'duyen', 'tham', 'my', 'nhi', 'trinh', 'loan', 'oanh', 'uyen', 'xuan', 'diem', 'kieu', 'nguyet', 'cuc', 'dao', 'may', 'sau', 'ba']);
const MALE = new Set(['tuan', 'hung', 'long', 'nam', 'huy', 'quang', 'son', 'duc', 'binh', 'khoa', 'phuc', 'thang', 'cuong', 'hai', 'hieu', 'khang', 'kien', 'loc', 'phong', 'quan', 'tai', 'thinh', 'toan', 'trung', 'vinh', 'bao', 'dat', 'hoang', 'khanh', 'tu', 'tung', 'viet']);

/** The shop owner's gender as far as the data tells: the salutation (chị / anh) first, else the name (Thị / Văn, then the given name). */
export function genderOf(salutation?: string | null, ownerName?: string | null): Gender {
  const first = fold(salutation ?? '').trim().split(/\s+/)[0] ?? '';
  if (/^(chi|co|ba|em gai)$/.test(first)) return 'female';
  if (/^(anh|chu|ong|bac)$/.test(first)) return 'male';
  const words = fold(ownerName ?? '').trim().split(/\s+/).filter(Boolean);
  if (words.length < 2) return 'unknown';
  const middle = words.slice(1, -1), given = words.at(-1)!;
  if (middle.includes('thi')) return 'female';
  if (middle.includes('van')) return 'male';
  // "dung" is both Dung (nữ) and Dũng (nam) once accents are gone: check the accented form
  if (given === 'dung') return /dũng/i.test(ownerName ?? '') ? 'male' : 'female';
  return FEMALE.has(given) ? 'female' : MALE.has(given) ? 'male' : 'unknown';
}
