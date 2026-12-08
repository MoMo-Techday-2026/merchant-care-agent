import type { Merchant360 } from '@mca/shared';
import { label } from './labels';
import { fold } from './format';

export type NoteTone = 'warn' | 'bad' | 'ok' | 'info';
export interface MerchantNote { key: string; title: string; value: string; tone: NoteTone }

const DAY = 86_400_000;

/** What the agent should keep in mind before calling: the merchant's data that needs attention first, then context. */
export function merchantNotes(m: Merchant360, now = Date.now()): MerchantNote[] {
  const d = m.merchant.device, out: MerchantNote[] = [];
  if (m.merchant.openIncident) out.push({ key: 'incident', title: 'Sự cố đang mở', value: m.merchant.openIncident.title, tone: 'bad' });
  out.push(d.soundboxOnline
    ? { key: 'speaker', title: 'Loa', value: 'Đang kết nối', tone: 'ok' }
    : { key: 'speaker', title: 'Loa', value: `Mất kết nối ${d.offlineSinceDays} ngày`, tone: 'bad' });
  out.push({ key: 'sim', title: 'SIM loa', value: d.simExpiresInDays < 0 ? `Đã hết hạn ${-d.simExpiresInDays} ngày` : `Hết hạn sau ${d.simExpiresInDays} ngày`,
    tone: d.simExpiresInDays <= 7 ? 'bad' : d.simExpiresInDays <= 15 ? 'warn' : 'ok' });
  out.push({ key: 'battery', title: 'Pin loa', value: `${d.batteryPct}%`, tone: d.batteryPct <= 20 ? 'bad' : d.batteryPct <= 40 ? 'warn' : 'ok' });
  const week = m.txnDaily.filter(t => now - Date.parse(t.date) <= 7 * DAY).reduce((n, t) => n + t.count, 0);
  const prev = m.txnDaily.filter(t => { const a = now - Date.parse(t.date); return a > 7 * DAY && a <= 14 * DAY; }).reduce((n, t) => n + t.count, 0);
  out.push({ key: 'txn', title: 'Giao dịch 7 ngày', value: prev && week < prev * 0.6 ? `${week} GD · giảm so với tuần trước (${prev})` : `${week} giao dịch`,
    tone: !week ? 'warn' : prev && week < prev * 0.6 ? 'warn' : 'info' });
  const failed = m.merchant.transactions.filter(t => t.status !== 'success' && now - Date.parse(t.at) <= 7 * DAY).length;
  if (failed) out.push({ key: 'failed', title: 'Giao dịch lỗi 7 ngày', value: `${failed} giao dịch`, tone: 'warn' });
  const s = m.merchant.selfServe;
  out.push({ key: 'self', title: 'Tự xử lý 180 ngày', value: `${s.success180} thành công · ${s.fail180} thất bại${s.foVisits180 ? ` · ${s.foVisits180} lần FO` : ''}`,
    tone: s.fail180 > s.success180 || s.foVisits180 >= 2 ? 'warn' : 'info' });
  if (m.merchant.sentimentHistory === 'negative') out.push({ key: 'mood', title: 'Cảm xúc gần đây', value: 'Tiêu cực, nên nói chậm và xin lỗi trước', tone: 'warn' });
  for (const f of m.row.flags.filter(f => f === 'CHURN_INTENT' || f === 'OPEN_COMPLAINT' || f === 'HIGH_VALUE' || f === 'DO_NOT_CALL'))
    out.push({ key: f, title: 'Lưu ý', value: label(f), tone: f === 'HIGH_VALUE' ? 'info' : 'bad' });
  const last = m.calls.find(c => c.insight || c.summary);
  if (last) out.push({ key: 'last', title: 'Insight cuộc gọi trước', value: (last.insight || last.summary)!, tone: 'info' });
  return out;
}

export type Level3 = 'Chậm' | 'Trung bình' | 'Cao';
export type Guide3 = 'Ít' | 'Vừa' | 'Cao';
/** How the AI should talk to this merchant: speaking speed and how much step-by-step guidance (group A/B/C, nudged by age and past self-service). */
export function characteristic(m: Merchant360, now = new Date()): { speed: Level3; guidance: Guide3 } {
  const g = m.row.group, age = m.merchant.ownerBirthYear ? now.getFullYear() - m.merchant.ownerBirthYear : undefined;
  let step = g === 'A' ? 2 : g === 'B' ? 1 : 0; // 2 = nhanh, ít hướng dẫn
  if (age !== undefined && age >= 55) step--;
  if (m.merchant.selfServe.fail180 > m.merchant.selfServe.success180) step--;
  step = Math.max(0, Math.min(2, step));
  return { speed: (['Chậm', 'Trung bình', 'Cao'] as const)[step], guidance: (['Cao', 'Vừa', 'Ít'] as const)[step] };
}

export type Mood = 'happy' | 'angry' | 'neutral' | 'doubt';
export const MOODS: { key: Mood; label: string; emoji: string }[] = [
  { key: 'happy', label: 'Vui vẻ', emoji: '😊' }, { key: 'angry', label: 'Tức giận', emoji: '😠' },
  { key: 'neutral', label: 'Trung tính', emoji: '😐' }, { key: 'doubt', label: 'Hoài nghi', emoji: '🤨' },
];
const ANGRY = ['buc', 'buc minh', 'tuc qua', 'tuc minh', 'chan qua', 'te qua', 'qua te', 'lam an kieu', 'sao lau', 'lau qua', 'khong chiu', 'phien', 'met qua', 'troi oi', 'huy dich vu', 'huy loa', 'khieu nai', 'dung goi', 'that vong', 'lan thu', 'mat tien'];
const DOUBT = ['that khong', 'that ha', 'thiet ha', 'co chac', 'chac khong', 'lua dao', 'lua gat', 'sao biet', 'ai vay', 'ai day', 'khong tin', 'nghi ngo', 'sao tin', 'gia mao', 'momo that', 'sao em biet', 'that hong'];
const HAPPY = ['cam on', 'ok', 'oke', 'duoc roi', 'tot qua', 'hay qua', 'vui qua', 'vui ve', 'tuyet', 'de thuong', 'nhanh qua', 'on roi', 'xong roi', 'da duoc', 'nhe em', 'thanks'];
const has = (t: string, words: string[]) => words.some(w => new RegExp(`(^|[^a-z])${w}([^a-z]|$)`).test(t));
/** The merchant's mood right now, from their latest lines (newest weighs most). Nothing said yet = Trung tính. */
export function moodOf(lines: { role: string; text: string }[]): Mood {
  const said = lines.filter(l => l.role === 'merchant').slice(-2).reverse();
  for (const l of said) {
    const t = fold(l.text).toLowerCase();
    if (has(t, ANGRY) || /!{2,}/.test(l.text)) return 'angry';
    if (has(t, DOUBT)) return 'doubt';
    if (has(t, HAPPY)) return 'happy';
  }
  return 'neutral';
}
