import { describe, expect, it } from 'vitest';
import { defaultApprover } from '../pages/Incidents';
import { incidentTitleStamp } from '../pages/IncidentCreate';

const actors = [{ name: 'ĐINH QUỐC BẢO' }, { name: 'TRẦN BẢO VY' }, { name: 'VŨ THANH HÀ' }];

describe('tạo sự cố: tên điền sẵn và người duyệt chọn sẵn', () => {
  it('tên sự cố = ngày giờ Việt Nam + "_incident_"', () => {
    expect(incidentTitleStamp(new Date('2026-12-09T07:05:00Z'))).toBe('09/12/2026 14:05_incident_');
    expect(incidentTitleStamp(new Date('2026-12-31T18:30:00Z'))).toBe('01/01/2027 01:30_incident_'); // qua ngày theo giờ Việt Nam
    expect(incidentTitleStamp(new Date()).length).toBeGreaterThanOrEqual(6); // đủ điều kiện tên từ 6 ký tự
  });
  it('chọn sẵn Trần Bảo Vy; chính Trần Bảo Vy tạo thì để trống (không tự duyệt)', () => {
    expect(defaultApprover(actors, 'Vũ Thanh Hà')).toBe('TRẦN BẢO VY');
    expect(defaultApprover(actors, 'TRẦN BẢO VY')).toBe('');
    expect(defaultApprover(actors, 'trần bảo vy')).toBe('');
    expect(defaultApprover([{ name: 'ĐINH QUỐC BẢO' }], 'Vũ Thanh Hà')).toBe('');
  });
});
