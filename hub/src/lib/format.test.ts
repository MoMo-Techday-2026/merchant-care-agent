import { describe, expect, it } from 'vitest';
import { plain, time } from './format';

describe('time', () => {
  it('a call line: Vietnam clock HH:mm:ss, 24 h', () => {
    expect(time('2026-11-29T03:04:05Z')).toBe('10:04:05');
    expect(time('2026-11-29T17:00:09.500Z')).toBe('00:00:09');
  });
});

describe('plain', () => {
  it('removes internal names from stored text', () => {
    expect(plain('Loa offline, Agent Voice reset từ xa 2 lần')).toBe('Loa mất kết nối, AI gọi khởi động lại từ xa 2 lần');
    expect(plain('Agent xác minh và chuyển Sale/FO')).toBe('AI xác minh và chuyển Sale/FO');
    expect(plain('Agent: thôi đừng gọi')).toBe('Qua cuộc gọi AI: thôi đừng gọi');
    expect(plain('Dữ liệu seed: merchant đã yêu cầu trước đây')).toBe('Merchant đã yêu cầu trước đây');
    expect(plain('Ops (seed)')).toBe('Ops');
    expect(plain(undefined)).toBe('');
  });
});

describe('plain spelling and audit values', () => {
  it('one spelling, one money form, no English channel names', () => {
    expect(plain('Xuất hoá đơn 28.000 đồng, báo Trưởng nhóm Risk qua in-app')).toBe('Xuất hóa đơn 28.000đ, báo Trưởng nhóm Rủi ro qua trong ứng dụng');
  });
  it('incident timeline wording from seed data', () => {
    expect(plain('Monitoring phát hiện sự cố')).toBe('Hệ thống giám sát phát hiện sự cố');
    expect(plain('Chờ PIC duyệt nội dung call-out')).toBe('Chờ người phụ trách duyệt nội dung cuộc gọi thông báo');
    expect(plain('system')).toBe('Hệ thống giám sát');
    expect(plain('Xác minh chủ cửa hàng bằng 4 số CCCD')).toBe('Xác minh chủ cửa hàng bằng 4 số căn cước');
  });
  it('fold: search ignores accents, đ and case; signed: score with sign and comma', async () => {
    const { fold, signed } = await import('./format');
    expect(fold('Cơm Tấm Cô Ba')).toBe('com tam co ba');
    expect(fold('Đông Hải Yến').includes(fold('dong hai yen'))).toBe(true);
    expect(fold('Cửa Hàng').includes(fold('cua hang'))).toBe(true);
    expect([signed(0.12), signed(-0.6), signed(0)]).toEqual(['+0,12', '-0,60', '0,00']);
  });
  it('audit: no raw true/false, cut note gets an ellipsis', async () => {
    const { auditValue } = await import('./format');
    expect(auditValue('dnc_on', 'true')).toBe('Không gọi');
    expect(auditValue('settings_update', 'false')).toBe('Tắt');
    expect(auditValue('x', 'Nếu merchant chưa mở app trong vòng một tuần qua thì AI sẽ gọi nhắc lại nếu merchant chưa')).toMatch(/…$/);
  });
});

it("personName: tên in hoa thành viết hoa chữ đầu, giữ dấu tiếng Việt", async () => {
  const { personName } = await import("./format");
  expect(personName("LÂM GIA HÂN")).toBe("Lâm Gia Hân");
  expect(personName("ĐINH QUỐC BẢO")).toBe("Đinh Quốc Bảo");
  expect(personName("vũ thanh hà")).toBe("Vũ Thanh Hà");
});

it("noShout: bỏ cụm in hoa toàn bộ, giữ chữ viết tắt", async () => {
  const { noShout, plain } = await import("./format");
  expect(noShout("BÀ BA BÁN BÁNH")).toBe("Bà Ba Bán Bánh");
  expect(noShout("VŨ THANH HÀ")).toBe("Vũ Thanh Hà");
  expect(noShout("Ca chuyển CS, AI gọi lại")).toBe("Ca chuyển CS, AI gọi lại");
  expect(noShout("GIA HẠN SIM cho NHÓM A")).toBe("Gia Hạn SIM cho Nhóm A");
  expect(noShout("M4B-000001 · Q.3, TP.HCM")).toBe("M4B-000001 · Q.3, TP.HCM");
  expect(noShout("AI CS")).toBe("AI CS");
  expect(plain("tạo bởi ĐINH QUỐC BẢO")).toBe("Tạo bởi Đinh Quốc Bảo");
});
