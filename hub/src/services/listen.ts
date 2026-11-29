// F7 "Lắng nghe": the server commits a whole turn at once, so the listener paces it here. Presentation timing only, no rules.
export type ListenLine = { role: 'agent' | 'merchant'; text: string; at?: string };

/** How long the merchant "types" before their line shows: 35 ms per character, between 0.8 s and 3 s. */
export const typingMs = (text: string) => Math.min(3000, Math.max(800, text.length * 35));
/** A muted agent line stays on its own for about the time it takes to read it. */
export const readMs = (text: string) => Math.min(8000, Math.max(1500, text.length * 60));
/** Joining mid-call: the history shows at once and pacing starts at the newest exchange (from its merchant line). */
export const catchUp = (lines: ListenLine[]) => Math.max(0, lines.map(l => l.role).lastIndexOf('merchant'));

/** Board cards newest call first, ties by id (the server's order); a card fading out keeps its place. */
export const newestFirst = <T extends { call: { startedAt: string; id: string } }>(cards: T[]) =>
  [...cards].sort((a, b) => b.call.startedAt.localeCompare(a.call.startedAt) || a.call.id.localeCompare(b.call.id));

/** F8 board: Cuộc gọi đến | Cuộc gọi ra columns in server order; `live` counts the calls still on the line (cards fading out are not counted). */
export function boardColumns<T extends { direction: 'inbound' | 'outbound' }>(cards: { call: T; leaving: boolean }[]) {
  return (['inbound', 'outbound'] as const).map(direction => {
    const list = cards.filter(c => c.call.direction === direction);
    return { direction, cards: list, live: list.filter(c => !c.leaving).length };
  });
}

/** Nothing more will arrive: Enrich landed, or the server closed the call without one (`closed`). Polling stops here. */
export const callOver = (c?: { finished?: unknown; closed?: boolean }) => !!(c?.finished || c?.closed);

type Status = { text: string; done: boolean };
/** The panel's status line. `done` once the call is over and every line has been played. */
export function listenStatus(s: { call?: { ended: boolean; closed: boolean; finished?: unknown; transcript: unknown[] }; notFound: boolean; typing: boolean; busy: boolean; shown: number }): Status {
  const c = s.call;
  if (!c) return { text: s.notFound ? 'Đang đồng bộ cuộc gọi…' : 'Đang kết nối…', done: false };
  if (s.typing) return { text: 'Merchant đang trả lời…', done: false };
  if (s.busy) return { text: 'AI đang nói…', done: false };
  if (callOver(c) && s.shown >= c.transcript.length) return { text: 'Cuộc gọi đã kết thúc', done: true };
  return { text: c.ended ? 'Đang ghi kết quả…' : 'Đang xử lý…', done: false };
}

export interface ListenIo {
  speak(text: string): Promise<void>; // resolves when the audio ends (or is cut by mute/stop)
  wait(ms: number, signal: AbortSignal): Promise<void>;
  muted(): boolean;
  onLine(line: ListenLine): void;
  onTyping(on: boolean): void;
  onBusy(busy: boolean): void;
}

/** Plays lines strictly in order however fast they arrive: an agent line shows and is spoken until its audio ends (muted: reading time); a merchant line shows typing dots first and is never spoken. */
export function createListenPlayer(io: ListenIo) {
  const queue: ListenLine[] = [], stop = new AbortController();
  let running = false;
  async function pump() {
    if (running) return;
    running = true;
    io.onBusy(true);
    while (queue.length && !stop.signal.aborted) {
      const line = queue.shift()!;
      if (line.role === 'merchant') {
        io.onTyping(true);
        await io.wait(typingMs(line.text), stop.signal);
        io.onTyping(false);
        if (!stop.signal.aborted) io.onLine(line);
      } else {
        io.onLine(line);
        await (io.muted() ? io.wait(readMs(line.text), stop.signal) : io.speak(line.text));
      }
    }
    running = false;
    if (!stop.signal.aborted) io.onBusy(false);
  }
  return { push(lines: ListenLine[]) { queue.push(...lines); void pump(); }, stop: () => stop.abort() };
}
