import { describe, expect, it } from 'vitest';
import { genderOf } from './gender';

describe('genderOf', () => {
  it('reads the salutation first', () => {
    expect(genderOf('chị Ba', 'Nguyễn Văn Ba')).toBe('female');
    expect(genderOf('anh Tuấn', 'Lê Thị Tuấn')).toBe('male');
    expect(genderOf('Cô Nga')).toBe('female');
    expect(genderOf('chú Tư')).toBe('male');
  });
  it('falls back to the name when the salutation is anh/chị', () => {
    expect(genderOf('anh/chị', 'Lê Thị Mây')).toBe('female');
    expect(genderOf('anh/chị', 'Trần Văn Hải')).toBe('male');
    expect(genderOf('anh/chị', 'Nguyễn Khánh Linh')).toBe('female');
    expect(genderOf('anh/chị', 'Trần Anh Phúc')).toBe('male');
    expect(genderOf('anh/chị', 'Phạm Tiến Dũng')).toBe('male');
    expect(genderOf('anh/chị', 'Phạm Thùy Dung')).toBe('female');
  });
  it('says unknown when nothing tells', () => {
    expect(genderOf('anh/chị', 'Lê Minh Tâm')).toBe('unknown');
    expect(genderOf(undefined, undefined)).toBe('unknown');
    expect(genderOf('', 'Tâm')).toBe('unknown');
  });
});
