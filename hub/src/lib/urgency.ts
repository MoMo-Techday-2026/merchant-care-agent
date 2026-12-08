import type { Group, MerchantRow, MerchantSummary, PredictionModel, UrgencyChange, UrgencyCode, UrgencyPart } from '@mca/shared';
import { now, num } from './format';

/** Mức khẩn (when to care), apart from the capability label (how to care, careLabels.ts). Wording only: the score arrives computed. */
export const URGENCY_GROUP: Record<Group, string> = { A: 'Khẩn', B: 'Cần theo dõi', C: 'Ổn định' };
/** Signal names as in the scorer's config (urgency.test.ts keeps them equal: the Hub imports types only). */
export const URGENCY_SIGNAL: Record<UrgencyCode, string> = {
  M1: 'Rời bỏ trong 30 ngày', M2: 'Pin cạn trong 48 giờ', L1: 'Loa offline mà vẫn có giao dịch trong 2 ngày', L2: 'SIM hết hạn trong 7 ngày',
  L3: 'Pin còn ≤ 20%', L5: 'Chưa map loa sau 2 ngày', L6: 'Đã map 3 ngày mà chưa có giao dịch đầu', L7: 'Ngừng giao dịch 14 ngày liền',
  S1: 'Sự cố hệ thống đang mở', S2: 'Ticket tiền, khiếu nại hoặc chưa xong', S3: 'Hỏi lại sau sự cố trong 72 giờ',
};
export const PREDICTION_MODEL: Record<PredictionModel, string> = { churn: URGENCY_SIGNAL.M1, battery: URGENCY_SIGNAL.M2 };
/** The inputs each illustrative score reads (the data service's illustrativeScores), one plain line on the prediction cards. */
export const PREDICTION_INPUTS: Record<PredictionModel, string> = {
  churn: 'giao dịch 7 và 28 ngày, số ngày có giao dịch, doanh thu tháng, số tháng làm merchant, số tính năng đã dùng, tự rút tiền, kết quả ticket, sentiment, tỷ lệ bắt máy, trạng thái kết nối',
  battery: 'mức pin và lịch sử pin, trạng thái kết nối, dòng loa, giờ cao điểm',
};
// shortcut: copies of URGENCY_CONFIG.others and .muteHours (the Hub may not import shared code; urgency.test.ts fails if they drift), send them on the change if they become tunable per merchant
export const URGENCY_OTHERS = 0.25, MUTE_HOURS = 24;
/** URGENCY_CONFIG.thresholds: A ≥ 60 · B 30–59 · C < 30 (GroupTrend.test.ts keeps them equal). */
export const URGENCY_BANDS = { A: 60, B: 30 } as const;

/** The list endpoint serves MerchantRow; the pill rides on it as on MerchantSummary (absent until the data service fills it). */
export const rowUrgency = (m: MerchantRow) => (m as MerchantRow & Pick<MerchantSummary, 'urgency'>).urgency;

/** One signal's term: "0,85 × 80 = 68", "0,1 × 70 × 1,25 = 8,75", "0,85 × 80 × 0 = 0" (withdrawn). */
export const partText = (p: UrgencyPart) => `${num(p.p)} × ${num(p.w)}${p.k !== 1 ? ` × ${num(p.k)}` : ''}${p.m === 0 ? ' × 0' : ''} = ${num(p.r)}`;

/** The sum the score came from, with its result: "68 + 0,25 × 7 = 70", "max(Sàn 35; 8,75) = 35" when the floor set it, "min(100; …)" past the cap.
 * Heaviest signal per type (F), then F max + 0.25 × the rest, as the scorer does; `score` (unrounded, from the server) decides which form applies. */
export function formulaText(parts: readonly UrgencyPart[], score: number): string {
  const byType = new Map<string, number>();
  for (const p of parts) byType.set(p.type, Math.max(byType.get(p.type) ?? 0, p.r));
  const [top = 0, ...rest] = [...byType.values()].filter(f => f > 0).sort((a, b) => b - a);
  const restText = rest.length > 1 ? `(${rest.map(num).join(' + ')})` : rest.map(num).join('');
  const sum = rest.length ? `${num(top)} + ${num(URGENCY_OTHERS)} × ${restText}` : num(top);
  const raw = top + URGENCY_OTHERS * rest.reduce((a, b) => a + b, 0);
  const text = score > Math.min(100, raw) + 1e-6 ? `max(Sàn ${num(score)}; ${sum})` : raw > 100 ? `min(100; ${sum})` : sum;
  return `${text} = ${Math.round(score)}`;
}

/** Signals in the list the sum leaves out: a heavier one of the same type counts instead (only the heaviest per type adds, as in formulaText). */
export function notCounted(parts: readonly UrgencyPart[]): Set<UrgencyPart> {
  const top = new Map<string, UrgencyPart>();
  for (const p of parts) if (p.m && p.r > (top.get(p.type)?.r ?? -1)) top.set(p.type, p);
  return new Set(parts.filter(p => p.m && top.get(p.type) !== p));
}

/** What an event took out of the sum, one line per signal: ML and low battery wait out their mute; the rest left because the data or the ticket says so. */
export const withdrawnText = (code: UrgencyCode) =>
  code === 'M1' || code === 'M2' ? `${code === 'M1' ? 'Rời bỏ' : 'Pin cạn'} tạm rút ${MUTE_HOURS} giờ, chờ model chấm lại`
    : code === 'L3' ? `Pin yếu tạm rút ${MUTE_HOURS} giờ, chờ dữ liệu thiết bị`
      : `${URGENCY_SIGNAL[code]}: đã rút khỏi phép tính`;

/** Điều phối writes its note a few seconds after a change that moved the group or withdrew a signal; wait for it at most this long. */
export const NOTE_POLL_MS = 2_000, NOTE_WAIT_MS = 90_000;
export const noteExpected = (c: UrgencyChange | null | undefined, nowMs = now().getTime()) =>
  !!c && !c.note && (c.before.group !== c.after.group || c.withdrawn.length > 0) && nowMs - Date.parse(c.at) < NOTE_WAIT_MS;
/** Re-read every 2 s while a note is expected (like the AI score after a call), else no extra polling. */
export const notePollMs = (c: UrgencyChange | null | undefined, nowMs?: number): number | false => noteExpected(c, nowMs) ? NOTE_POLL_MS : false;

/** Insight: merchants per urgency group and per heaviest signal (null = no signal), most common signal first. Counts only merchants that have a score. */
export function urgencyMix(pills: readonly (Pick<UrgencyChange['after'], 'group' | 'lead'> | null | undefined)[]) {
  const groups: Record<Group, number> = { A: 0, B: 0, C: 0 }, leads = new Map<UrgencyCode | null, number>();
  let total = 0;
  for (const u of pills) if (u) { total++; groups[u.group]++; leads.set(u.lead, (leads.get(u.lead) ?? 0) + 1); }
  return { total, groups, leads: [...leads].sort((a, b) => b[1] - a[1]) };
}
