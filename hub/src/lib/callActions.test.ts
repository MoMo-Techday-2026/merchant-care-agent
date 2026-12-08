import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { actionCards, scriptChip } from './callActions';

const j = (o: object) => JSON.stringify(o);
describe('thẻ "Bot đã làm"', () => {
  it('gia hạn SIM, reset, gửi link, ticket (có mã + link hàng đợi); bỏ qua tool lỗi và tool chỉ đọc', () => {
    expect(actionCards([
      { tool: 'verify_caller', input: {}, result: j({ verified: true }) },
      { tool: 'renew_sim', input: {}, result: 'consent_required: đọc lại {"price":50000}' },
      { tool: 'renew_sim', input: {}, result: j({ renewed: true, months: 12, price: 50000, newExpiry: '03/12/2027', charge: 'trừ ví MoMo' }) },
      { tool: 'remote_reset_device', input: {}, result: j({ ok: true, soundboxOnline: true }) },
      { tool: 'send_self_service_link', input: {}, result: j({ sent: true, screen: 'wifi_setup', title: 'Cài Wi-Fi' }) },
      { tool: 'create_ticket', input: {}, result: j({ created: true, team: 'TELESALE', contactWithin: 'trong 4 giờ', ticketId: 42 }) },
      { tool: 'schedule_fo', input: {}, result: j({ scheduled: true, team: 'FO', contactWithin: 'trong 48 giờ' }) },
      { tool: 'create_ticket', input: {}, result: j({ created: true, team: 'RISK', contactWithin: 'trong 15 phút', ticketId: 7, existing: true }) },
    ])).toEqual([
      { icon: '✅', text: 'Gia hạn SIM 12 tháng → hết hạn 03/12/2027 · trừ ví MoMo' },
      { icon: '🔄', text: 'Khởi động lại loa từ xa · loa đã kết nối lại' },
      { icon: '📩', text: 'Đã gửi link Cài Wi-Fi (trong ứng dụng)' },
      { icon: '🎫', text: 'Ticket CS #42 · SLA trong 4 giờ', to: '/queues/telesale' },
      { icon: '🎫', text: 'Ticket Sale/FO · SLA trong 48 giờ', to: '/queues/field' },
      { icon: '🎫', text: 'Ticket Rủi ro #7 (đã mở trước) · SLA trong 15 phút', to: '/ai-calls?tab=handoffs' },
    ]);
  });
  it('chip kịch bản', () => {
    expect(scriptChip({ group: 'B', reason: 'Loa offline lúc đang bán', salutation: 'chị Ba' })).toBe('Cần hướng dẫn · Loa offline lúc đang bán · Xưng chị Ba');
    expect(scriptChip({ group: null, reason: 'Merchant gọi tổng đài' })).toBe('Merchant gọi tổng đài');
  });
});

describe('nhãn dữ liệu mẫu', () => {
  it('bỏ "Dữ liệu giả lập" ở topbar và Incident Console; giữ ghi chú biểu đồ với "bộ case mẫu"', () => {
    const src = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8');
    for (const f of ['../App.tsx', '../pages/IncidentCreate.tsx']) expect(src(f), f).not.toContain('Dữ liệu giả lập');
    const charts = src('../components/charts.tsx');
    expect(charts).toContain('bộ case mẫu'); expect(charts).not.toContain('bộ case demo');
  });
});

describe('toolLine', () => {
  it('shows the real verify_caller outcome in business words', async () => {
    const { toolLine } = await import('./callActions');
    expect(toolLine('verify_caller', false, '{"verified":true}')).toBe('Xác minh chủ cửa hàng: đã xác minh đúng');
    expect(toolLine('verify_caller', false, '{"verified":false}')).toBe('Xác minh chủ cửa hàng: chưa xác minh được');
    expect(toolLine('renew_sim', true, 'lỗi')).toBe('Gia hạn SIM: chưa thực hiện được');
  });
});

describe('toolName', () => {
  it('labels every AI tool and hides unknown ids', async () => {
    const { toolName } = await import('./callActions');
    for (const t of ['add_to_do_not_call','create_ticket','end_call','get_device_status','get_open_incident','get_recent_transactions','handoff_human','play_test_sound','remote_reset_device','renew_sim','schedule_fo','search_kb','send_self_service_link','verify_caller'])
      expect(toolName(t)).not.toBe(t);
    expect(toolName('play_test_sound')).toBe('Phát âm thanh thử ra loa');
    expect(toolName('brand_new_tool')).toBe('AI thao tác hệ thống');
  });
});
