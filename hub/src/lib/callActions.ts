import type { ToolAction } from '@mca/shared';
import { labels, teams } from './labels';
import { careLabels } from './careLabels';
import type { CareType } from '../types/domain';

/** "Bot đã làm": one card per successful agent action, read from the call's stored tool results (failed tools carry plain error text, not JSON). */
export type ActionCard = { icon: string; text: string; to?: string };
const QUEUE: Record<string, string> = { TELESALE: '/queues/telesale', FO: '/queues/field' };
const parse = (r: unknown): Record<string, unknown> | null => {
  if (typeof r !== 'string') return null;
  try { const o = JSON.parse(r); return o && typeof o === 'object' ? o : null; } catch { return null; }
};

export function actionCards(actions: ToolAction[]): ActionCard[] {
  return actions.flatMap(a => {
    const r = parse(a.result);
    if (!r) return [];
    if (a.tool === 'renew_sim' && r.renewed) return [{ icon: '✅', text: `Gia hạn SIM ${r.months} tháng → hết hạn ${r.newExpiry} · trừ ví MoMo` }];
    if (a.tool === 'remote_reset_device' && r.ok) return [{ icon: '🔄', text: 'Khởi động lại loa từ xa · loa đã kết nối lại' }];
    if (a.tool === 'send_self_service_link' && r.sent) return [{ icon: '📩', text: `Đã gửi link ${r.title ?? r.screen} (trong ứng dụng)` }];
    if ((a.tool === 'create_ticket' || a.tool === 'schedule_fo') && typeof r.team === 'string')
      return [{ icon: '🎫', text: `Ticket ${teams[r.team] ?? r.team}${r.ticketId ? ' #' + r.ticketId : ''}${r.existing ? ' (đã mở trước)' : ''} · SLA ${r.contactWithin}`, to: QUEUE[r.team] ?? '/ai-calls?tab=handoffs' }];
    return [];
  });
}

/** "Kịch bản" chip: capability label in words · why the call happens · how the bot addresses the merchant (all from server data). */
export const scriptChip = (o: { group?: string | null; reason?: string; salutation?: string }) =>
  [o.group && (careLabels[o.group as CareType] ?? o.group), o.reason, o.salutation && 'Xưng ' + o.salutation].filter(Boolean).join(' · ');

/** One line per tool the AI used in a live call: business name + real outcome (verify_caller shows whether the CCCD matched). */
export function toolLine(name: string, isError: boolean, result: unknown): string {
  const title = toolName(name);
  if (isError) return `${title}: chưa thực hiện được`;
  if (name === 'verify_caller') { const r = parse(result); return `${title}: ${r?.verified === true ? 'đã xác minh đúng' : 'chưa xác minh được'}`; }
  return `${title}: đã thực hiện`;
}

/** Every tool the AI can run (services/ai/src/tools.ts) has a label; anything new shows a generic business name, never the raw id. */
export const toolName = (name: string) => (labels[name] ? labels[name] : 'AI thao tác hệ thống');
