import { describe, expect, it } from 'vitest';
import { scoreUrgency, URGENCY_CONFIG, type UrgencyChange, type UrgencySignal } from '@mca/shared';
import { formulaText, MUTE_HOURS, noteExpected, notePollMs, partText, URGENCY_OTHERS, URGENCY_SIGNAL, urgencyMix, withdrawnText } from './urgency';

// the plan's anh Tân rows (table "Ví dụ"), scored by the real function so the fixtures cannot drift from it
const churn = (p: number, muted = false): UrgencySignal => ({ code: 'M1', p, muted, text: 'Rời bỏ' });
const battery = (p: number): UrgencySignal => ({ code: 'M2', p, muted: false, text: 'Pin cạn' });
const ticket: UrgencySignal = { code: 'S2', p: 1, muted: false, text: 'Ticket đang mở' };

describe('urgency formula text', () => {
  it('prints the plan rows 11 → 70 → 35 → 87 → 35 the way the scorer added them', () => {
    const rows = [
      [scoreUrgency([churn(0.12), battery(0.1)], 'B'), '9,6 + 0,25 × 7 = 11'],
      [scoreUrgency([churn(0.85), battery(0.1)], 'B'), '68 + 0,25 × 7 = 70'],
      [scoreUrgency([churn(0.85, true), battery(0.1)], 'C'), 'max(Sàn 35; 8,75) = 35'],
      [scoreUrgency([churn(0.12, true), battery(0.1)], 'C'), '8,75 = 9'], // a weak withdrawn signal: no Sàn
      [scoreUrgency([churn(0.85, true), battery(0.1), ticket], 'C'), '85 + 0,25 × 8,75 = 87'],
    ] as const;
    for (const [r, text] of rows) expect(formulaText(r.parts, r.score)).toBe(text);
  });
  it('three types: the rest in brackets; past 100: min', () => {
    const sim: UrgencySignal = { code: 'L2', p: 1, muted: false, text: '' }, map: UrgencySignal = { code: 'L5', p: 1, muted: false, text: '' };
    const r = scoreUrgency([sim, map, ticket, churn(0.9)], 'C');
    expect(formulaText(r.parts, r.score)).toBe('min(100; 87,5 + 0,25 × (85 + 72 + 50)) = 100');
  });
  it('each term shows p × w, k when it is not 1, and × 0 when withdrawn', () => {
    const [m1, m2] = scoreUrgency([churn(0.85, true), battery(0.1)], 'C').parts.sort((a, b) => a.code.localeCompare(b.code));
    expect([partText(m1!), partText(m2!)]).toEqual(['0,85 × 80 × 0 = 0', '0,1 × 70 × 1,25 = 8,75']);
  });
});

describe('urgency wording', () => {
  it('names and constants match the scorer config', () => {
    for (const [code, spec] of Object.entries(URGENCY_CONFIG.signals)) expect(URGENCY_SIGNAL[code as keyof typeof URGENCY_SIGNAL]).toBe(spec.name);
    expect(URGENCY_OTHERS).toBe(URGENCY_CONFIG.others);
    expect(Object.values(URGENCY_CONFIG.muteHours).every(h => h === MUTE_HOURS)).toBe(true);
  });
  it('a withdrawn ML signal waits for the model; a data rule just leaves', () => {
    expect(withdrawnText('M1')).toBe('Rời bỏ tạm rút 24 giờ, chờ model chấm lại');
    expect(withdrawnText('S2')).toBe('Ticket tiền, khiếu nại hoặc chưa xong: đã rút khỏi phép tính');
  });
});

describe('Điều phối note polling', () => {
  const at = '2026-12-09T03:00:00Z', t = Date.parse(at), side = (group: 'A' | 'B' | 'C') => ({ score: 0, display: 0, group, lead: null });
  const change: UrgencyChange = { cause: 'call', merchantId: 'M', before: side('A'), after: side('B'), withdrawn: [], parts: [], at };
  it('polls every 2 s while the note is missing on a change that moved the group or withdrew a signal, for 90 s', () => {
    expect(notePollMs(change, t + 10_000)).toBe(2_000);
    expect(notePollMs(change, t + 91_000)).toBe(false);
    expect(notePollMs({ ...change, note: { text: 'x', by: 'agent', at } }, t)).toBe(false);
    expect(noteExpected({ ...change, after: side('A') }, t)).toBe(false); // nothing to explain: no note comes
    expect(noteExpected({ ...change, after: side('A'), withdrawn: ['M1'] }, t)).toBe(true);
    expect(notePollMs(null, t)).toBe(false);
  });
});

describe('urgency mix for Insight', () => {
  it('counts scored merchants per group and per heaviest signal, most common first', () => {
    const m = urgencyMix([{ group: 'A', lead: 'M1' }, { group: 'B', lead: 'S2' }, { group: 'A', lead: 'M1' }, { group: 'C', lead: null }, null, undefined]);
    expect(m).toEqual({ total: 4, groups: { A: 2, B: 1, C: 1 }, leads: [['M1', 2], ['S2', 1], [null, 1]] });
  });
});
