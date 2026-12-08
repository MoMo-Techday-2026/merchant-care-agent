import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { endOnLeave, useCall } from "./call.js";
import { leave, post, send } from "./http.js";
import { listenOnce, pausePlayback, releaseMic, VoiceInputError, type OverAi } from "./voice.js";

// No DOM renderer in this repo: a minimal hook host. State and refs persist across renders, effects run once on mount.
const host = vi.hoisted(() => ({ slots: [] as unknown[], cursor: 0, cleanups: [] as (() => void)[] }));
vi.mock("react", () => ({
  useRef: (current?: unknown) => { const i = host.cursor++; if (!(i in host.slots)) host.slots[i] = { current }; return host.slots[i]; },
  useState: (initial: unknown) => {
    const i = host.cursor++;
    if (!(i in host.slots)) host.slots[i] = { value: initial };
    const slot = host.slots[i] as { value: unknown };
    return [slot.value, (next: unknown) => { slot.value = typeof next === "function" ? (next as (v: unknown) => unknown)(slot.value) : next; }];
  },
  useEffect: (effect: () => (() => void) | void) => {
    const i = host.cursor++;
    if (!(i in host.slots)) { host.slots[i] = true; const cleanup = effect(); if (cleanup) host.cleanups.push(cleanup); }
  },
}));
vi.mock("./api", () => ({ useInvalidate: () => async () => {} }));
vi.mock("./http", async original => ({ ...await original<typeof import("./http.js")>(), post: vi.fn(), get: vi.fn(), send: vi.fn(), leave: vi.fn() }));
vi.mock("./voice", async original => ({ ...await original<typeof import("./voice.js")>(), listenOnce: vi.fn(), releaseMic: vi.fn(), sttSupported: () => true, bargeInSupported: () => true }));

const render = () => { host.cursor = 0; return useCall(); };
const frame = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
const sse = (...events: [string, unknown][]) => new Response(events.map(([e, d]) => frame(e, d)).join(""));
function openSse() {
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  const response = new Response(new ReadableStream<Uint8Array>({ start(c) { stream = c; } }));
  return { response, send: (e: string, d: unknown) => stream.enqueue(new TextEncoder().encode(frame(e, d))), close: () => stream.close() };
}
type FakeAudio = { play: ReturnType<typeof vi.fn>; pause: ReturnType<typeof vi.fn>; onended: (() => void) | null; onerror: (() => void) | null };

let turns: Response[], turnBodies: { utterance: string | null; seq: number }[], audios: FakeAudio[];
let tts: Map<string, AbortSignal>, ttsBodies: unknown[], ttsReply: (text: string, signal: AbortSignal) => Promise<Response>;
const mp3 = () => Promise.resolve(new Response(new Blob(["audio"], { type: "audio/mpeg" })));
const hang = (_text: string, signal: AbortSignal) => new Promise<Response>((_ok, fail) => signal.addEventListener("abort", () => fail(signal.reason)));
const silence = () => Promise.reject(new VoiceInputError("silence"));

beforeEach(() => {
  host.slots = []; host.cleanups = [];
  vi.stubGlobal("window", new EventTarget());
  vi.mocked(leave).mockReset().mockResolvedValue(new Response(null, { status: 200 }));
  turns = []; turnBodies = []; audios = []; tts = new Map(); ttsBodies = []; ttsReply = mp3;
  vi.stubGlobal("Audio", vi.fn(function () {
    const audio: FakeAudio = { play: vi.fn(async () => {}), pause: vi.fn(), onended: null, onerror: null };
    audios.push(audio);
    return audio;
  }));
  vi.mocked(post).mockReset().mockImplementation(async (path, body, signal) => {
    if (path === "/api/ai/calls/turn") { turnBodies.push(body as { utterance: string | null; seq: number }); return turns.shift()!; }
    const { text } = body as { text: string };
    ttsBodies.push(body);
    tts.set(text, signal!);
    return ttsReply(text, signal!);
  });
  vi.mocked(listenOnce).mockReset().mockImplementation(() => new Promise(() => {}));
});
afterEach(() => { host.cleanups.forEach(cleanup => cleanup()); vi.unstubAllGlobals(); });

/** Voice call to hero 1; resolves once the AI's first sentence is audibly playing. */
async function voiceCall() {
  const call = render();
  call.changeVoice(true);
  void call.start("M-H00001", "outbound");
  await vi.waitFor(() => expect(render().speaking).toBe(true));
}

describe("hands-free voice call (useCall)", () => {
  it("useCall(true) opens with the voice on: the first sentence is spoken without changeVoice", async () => {
    turns.push(sse(["say", { text: "Dạ em chào chị." }], ["end", { seq: 1, ended: false }]));
    const renderVoice = () => { host.cursor = 0; return useCall(true); };
    expect(renderVoice().voice).toBe(true);
    void renderVoice().start("M-H00001", "outbound");
    await vi.waitFor(() => expect(renderVoice().speaking).toBe(true));
    expect(ttsBodies).toHaveLength(1);
  });

  it("useCall() keeps the voice off until changeVoice: the answer is shown, not spoken", async () => {
    turns.push(sse(["say", { text: "Dạ em chào chị." }], ["end", { seq: 1, ended: false }]));
    expect(render().voice).toBe(false);
    await render().start("M-H00001", "outbound");
    await vi.waitFor(() => expect(render().lines.some(l => l.text === "Dạ em chào chị.")).toBe(true));
    expect(ttsBodies).toHaveLength(0);
    expect(render().speaking).toBe(false);
  });

  it("voice barge-in OFF: the mic opens only after the AI audio has ended (the old behaviour)", async () => {
    turns.push(sse(["say", { text: "Dạ em chào chị." }], ["end", { seq: 1, ended: false }]));
    render().changeBargeIn(false);
    await voiceCall();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(listenOnce).not.toHaveBeenCalled(); // never transcribe the AI's own voice

    audios[0]!.onended!();
    await vi.waitFor(() => expect(listenOnce).toHaveBeenCalledOnce());
    expect(vi.mocked(listenOnce).mock.calls[0]![2]).toBeUndefined();
    expect(render()).toMatchObject({ speaking: false, listening: true, status: "Đang nghe…" });
  });

  it("the AI asks for the 4 digits of the ID → the answer is transcribed for digits; the next AI turn without that question → normal again", async () => {
    turns.push(sse(["say", { text: "Dạ em chào chị. Chị đọc giúp em 4 số cuối căn cước công dân nhé." }], ["end", { seq: 1, ended: false }]));
    turns.push(sse(["say", { text: "Dạ em cảm ơn chị." }], ["end", { seq: 2, ended: false }]));
    render().changeBargeIn(false);
    let answer!: (text: string) => void;
    vi.mocked(listenOnce).mockImplementationOnce(() => new Promise(resolve => { answer = resolve; }));
    await voiceCall();
    audios[0]!.onended!();
    await vi.waitFor(() => expect(listenOnce).toHaveBeenCalledOnce());
    const digits = vi.mocked(listenOnce).mock.calls[0]![4]!;
    expect(digits()).toBe(true); // what the merchant says next is the 4 digits
    answer("3001");
    await vi.waitFor(() => expect(turnBodies.at(-1)).toMatchObject({ utterance: "3001" }));
    await vi.waitFor(() => expect(digits()).toBe(false)); // asked when each recording is transcribed: the new turn did not ask
  });

  it("voice barge-in ON: listens over the AI; if nobody talks over it, that listen ends with the audio and the normal one starts", async () => {
    turns.push(sse(["say", { text: "Dạ em chào chị." }], ["end", { seq: 1, ended: false }]));
    await voiceCall();
    expect(listenOnce).toHaveBeenCalledOnce();
    const [overAi, , watch] = vi.mocked(listenOnce).mock.calls[0]!;
    expect(watch).toMatchObject({ output: "speaker" }); // Loa ngoài by default
    expect(render()).toMatchObject({ listening: false, status: "AI đang nói…" });

    audios[0]!.onended!();
    await vi.waitFor(() => expect(listenOnce).toHaveBeenCalledTimes(2));
    expect(overAi.aborted).toBe(true);
    expect(vi.mocked(listenOnce).mock.calls[1]![2]).toBeUndefined();
    expect(render()).toMatchObject({ speaking: false, listening: true, status: "Đang nghe…" });
  });

  it("Ngắt lời stops the audio, drops queued sentences, aborts their TTS fetch, then listens", async () => {
    ttsReply = (text, signal) => text === "Câu một." ? mp3() : hang(text, signal);
    turns.push(sse(["say", { text: "Câu một." }], ["say", { text: "Câu hai." }], ["say", { text: "Câu ba." }], ["end", { seq: 1, ended: false }]));
    await voiceCall();
    expect([...tts.keys()]).toEqual(["Câu một.", "Câu hai.", "Câu ba."]); // pre-fetched while the first plays

    render().interrupt();

    expect(audios[0]!.pause).toHaveBeenCalled();
    expect([tts.get("Câu hai.")!.aborted, tts.get("Câu ba.")!.aborted]).toEqual([true, true]);
    expect(render().speaking).toBe(false);
    await vi.waitFor(() => expect(listenOnce).toHaveBeenCalledTimes(2));
    expect(vi.mocked(listenOnce).mock.calls[0]![0].aborted).toBe(true); // the listen over the AI gives way to a normal one
    expect(audios).toHaveLength(1); // the queued sentences never play
  });

  it("voice barge-in while the turn still streams: audio stops, queue and TTS dropped, the same capture keeps the words, sent after the turn", async () => {
    let bargeIn!: () => void, hear!: (text: string) => void;
    vi.mocked(listenOnce).mockImplementationOnce((_signal, _recognizing, overAi) => new Promise(resolve => { bargeIn = () => { overAi!.onCheck(true); overAi!.onBargeIn(); }; hear = resolve; }));
    ttsReply = (text, signal) => text === "Câu một." ? mp3() : hang(text, signal);
    const live = openSse();
    turns.push(live.response, sse(["end", { seq: 2, ended: false }]));
    const call = render();
    call.changeVoice(true);
    void call.start("M-H00001", "outbound");
    live.send("say", { text: "Câu một." });
    live.send("say", { text: "Câu hai." });
    await vi.waitFor(() => expect([render().speaking, tts.has("Câu hai.")]).toEqual([true, true]));
    expect(listenOnce).toHaveBeenCalledOnce();

    bargeIn(); // the merchant talks over the AI
    expect(audios[0]!.pause).toHaveBeenCalled();
    expect(tts.get("Câu hai.")!.aborted).toBe(true);
    expect(render()).toMatchObject({ speaking: false, listening: true, status: "Chị/anh cứ nói, em đang nghe…" });
    live.send("say", { text: "Câu ba." }); // the agent is still streaming: shown, never spoken
    hear("Cho em hỏi khoản 200 nghìn");
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(turnBodies).toHaveLength(1); // held: never two turns at once
    expect(listenOnce).toHaveBeenCalledOnce(); // no second listen: the barge-in capture kept the words
    expect(tts.has("Câu ba.")).toBe(false);

    live.send("end", { seq: 1, ended: false });
    live.close();
    await vi.waitFor(() => expect(turnBodies).toHaveLength(2));
    expect(turnBodies[1]).toMatchObject({ utterance: "Cho em hỏi khoản 200 nghìn", seq: 1 });
    expect(audios).toHaveLength(1);
  });

  it("Loa ngoài / Tai nghe: Loa ngoài by default, the choice is remembered by this browser and the listen over the AI restarts with it", async () => {
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); } });
    turns.push(sse(["say", { text: "Câu một." }], ["say", { text: "Câu hai." }], ["end", { seq: 1, ended: false }]));
    expect(render().audioOutput).toBe("speaker");
    await voiceCall();
    const [first, , watch] = vi.mocked(listenOnce).mock.calls[0]!;
    expect(watch!.output).toBe("speaker");

    render().changeAudioOutput("headset");
    expect(stored.get("mca.audioOutput")).toBe("headset");
    expect(first.aborted).toBe(true); // the current listen ends; the next sentence listens with the new bar
    audios[0]!.onended!();
    await vi.waitFor(() => expect(listenOnce).toHaveBeenCalledTimes(2));
    expect(vi.mocked(listenOnce).mock.calls[1]![2]!.output).toBe("headset");

    host.slots = []; // a new page
    expect(render().audioOutput).toBe("headset");
  });

  it("a snippet under the echo check outlives the AI's audio: echo → a normal listen starts, the merchant → their words become the next turn", async () => {
    const watches: OverAi[] = [], hear: ((text: string) => void)[] = [];
    vi.mocked(listenOnce).mockImplementation((_signal, _recognizing, overAi) => new Promise(resolve => { if (overAi) { watches.push(overAi); hear.push(resolve); } }));
    turns.push(sse(["say", { text: "Dạ em chào chị." }], ["end", { seq: 1, ended: false }]), sse(["end", { seq: 2, ended: false }]));
    await voiceCall();
    const watching = vi.mocked(listenOnce).mock.calls[0]![0];
    watches[0]!.onCheck(true); // something loud over the AI: STT is checking it
    audios[0]!.onended!(); // the AI finishes meanwhile
    await vi.waitFor(() => expect(render().status).toBe("Đến lượt merchant"));
    expect(watching.aborted).toBe(false);
    expect(listenOnce).toHaveBeenCalledOnce(); // no second capture while this one may hold the merchant's words

    watches[0]!.onCheck(false); // it was the AI's echo
    expect(watching.aborted).toBe(true);
    await vi.waitFor(() => expect(listenOnce).toHaveBeenCalledTimes(2));
    expect(vi.mocked(listenOnce).mock.calls[1]![2]).toBeUndefined(); // a normal listen
    expect(render()).toMatchObject({ listening: true, status: "Đang nghe…" });
  });

  it("the merchant confirmed after the AI finished: the checked words are the next turn", async () => {
    let watch!: OverAi, hear!: (text: string) => void;
    vi.mocked(listenOnce).mockImplementationOnce((_signal, _recognizing, overAi) => new Promise(resolve => { watch = overAi!; hear = resolve; }));
    turns.push(sse(["say", { text: "Dạ em chào chị." }], ["end", { seq: 1, ended: false }]), sse(["end", { seq: 2, ended: false }]));
    await voiceCall();
    watch.onCheck(true);
    audios[0]!.onended!();
    await vi.waitFor(() => expect(render().status).toBe("Đến lượt merchant"));
    watch.onBargeIn();
    hear("chị không nghe rõ");
    await vi.waitFor(() => expect(turnBodies).toHaveLength(2));
    expect(turnBodies[1]).toMatchObject({ utterance: "chị không nghe rõ", seq: 1 });
  });

  it("hold: a trailing-off utterance gets one more listen with a 3 s no-speech bar; both parts are one turn", async () => {
    turns.push(sse(["say", { text: "Dạ em chào chị." }], ["end", { seq: 1, ended: false }]), sse(["end", { seq: 2, ended: false }]));
    render().changeBargeIn(false);
    await voiceCall();
    vi.mocked(listenOnce).mockResolvedValueOnce("Ờ để chị xem.").mockResolvedValueOnce("loa không kêu từ sáng");
    audios[0]!.onended!();
    await vi.waitFor(() => expect(turnBodies).toHaveLength(2));
    expect(turnBodies[1]).toMatchObject({ utterance: "Ờ để chị xem. loa không kêu từ sáng", seq: 1 });
    expect(vi.mocked(listenOnce).mock.calls[1]![3]).toBe(3000);
    expect(vi.mocked(listenOnce).mock.calls[1]![0]).toBe(vi.mocked(listenOnce).mock.calls[0]![0]); // same capture: Dừng nghe still stops it
  });

  it("hold: nobody speaks in the extra listen → the words heard go as they are; a finished sentence never waits", async () => {
    turns.push(sse(["say", { text: "Dạ em chào chị." }], ["end", { seq: 1, ended: false }]), sse(["end", { seq: 2, ended: false }]));
    render().changeBargeIn(false);
    await voiceCall();
    vi.mocked(listenOnce).mockResolvedValueOnce("chị muốn hỏi là").mockImplementationOnce(silence);
    audios[0]!.onended!();
    await vi.waitFor(() => expect(turnBodies).toHaveLength(2));
    expect(turnBodies[1]).toMatchObject({ utterance: "chị muốn hỏi là" });
  });

  it("hold: off in this browser with localStorage mca.voice.hold = 0", async () => {
    vi.stubGlobal("localStorage", { getItem: (key: string) => key === "mca.voice.hold" ? "0" : null, setItem: () => {} });
    turns.push(sse(["say", { text: "Dạ em chào chị." }], ["end", { seq: 1, ended: false }]), sse(["end", { seq: 2, ended: false }]));
    render().changeBargeIn(false);
    await voiceCall();
    vi.mocked(listenOnce).mockResolvedValueOnce("Ờ để chị xem.");
    audios[0]!.onended!();
    await vi.waitFor(() => expect(turnBodies).toHaveLength(2));
    expect(turnBodies[1]).toMatchObject({ utterance: "Ờ để chị xem." });
    expect(vi.mocked(listenOnce).mock.calls.some(call => call[3] === 3000)).toBe(false); // no extra listen
  });

  it("pause: Loa ngoài, while STT checks a possible talk-over the AI is paused; echo → it plays on where it stopped, barge-in → stopped and reset", async () => {
    let watch!: OverAi;
    vi.mocked(listenOnce).mockImplementationOnce((_signal, _recognizing, overAi) => new Promise(() => { watch = overAi!; }));
    turns.push(sse(["say", { text: "Câu một." }], ["say", { text: "Câu hai." }], ["end", { seq: 1, ended: false }]));
    await voiceCall();
    const first = audios[0]!;
    watch.onCheck(true);
    expect(first.pause).toHaveBeenCalledOnce(); // silent at once, not 25 %
    watch.onCheck(false);
    expect(first.play).toHaveBeenCalledTimes(2); // started, then resumed (an HTMLAudioElement resumes where it paused)
    watch.onCheck(true);
    first.onended!();
    await vi.waitFor(() => expect(audios).toHaveLength(2));
    expect(audios[1]!.play).not.toHaveBeenCalled(); // the next sentence waits while the check runs
    watch.onCheck(false);
    expect(audios[1]!.play).toHaveBeenCalledOnce();
    watch.onCheck(true);
    watch.onBargeIn();
    expect(audios[1]!.pause).toHaveBeenCalledTimes(2); // paused for the check, then cut by the barge-in
    expect(render()).toMatchObject({ speaking: false });
  });

  it("pause: the AI never stays paused — listening stopped, the STT failing or a late check after the listen ended let it play on", async () => {
    let watch!: OverAi, fail!: (error: unknown) => void;
    vi.mocked(listenOnce).mockImplementationOnce((_signal, _recognizing, overAi) => new Promise((_ok, reject) => { watch = overAi!; fail = reject; }));
    turns.push(sse(["say", { text: "Câu một." }], ["end", { seq: 1, ended: false }]));
    await voiceCall();
    const first = audios[0]!;
    watch.onCheck(true);
    expect(first.pause).toHaveBeenCalledOnce();
    render().stopListening();
    expect(first.play).toHaveBeenCalledTimes(2);
    watch.onCheck(true); // aborted: no pause any more
    expect(first.pause).toHaveBeenCalledOnce();

    pausePlayback(true);
    watch.onCheck(false); // the check outlived its listen
    expect(first.play).toHaveBeenCalledTimes(3);

    pausePlayback(true);
    fail(new VoiceInputError("silence"));
    await vi.waitFor(() => expect(first.play).toHaveBeenCalledTimes(4));
  });

  it("pause: off in this browser with localStorage mca.voice.pause = 0 — the AI talks on during the check", async () => {
    vi.stubGlobal("localStorage", { getItem: (key: string) => key === "mca.voice.pause" ? "0" : null, setItem: () => {} });
    let watch!: OverAi;
    vi.mocked(listenOnce).mockImplementationOnce((_signal, _recognizing, overAi) => new Promise(() => { watch = overAi!; }));
    turns.push(sse(["say", { text: "Câu một." }], ["end", { seq: 1, ended: false }]));
    await voiceCall();
    watch.onCheck(true);
    expect(audios[0]!.pause).not.toHaveBeenCalled();
  });

  it("shows Đang nhận dạng… while the server transcribes, and releases the mic when the call is reset", async () => {
    vi.mocked(listenOnce).mockImplementation((_signal, onRecognizing, overAi) => { if (!overAi) onRecognizing?.(); return new Promise(() => {}); });
    turns.push(sse(["say", { text: "Dạ em chào chị." }], ["end", { seq: 1, ended: false }]));
    await voiceCall();
    audios[0]!.onended!();
    await vi.waitFor(() => expect(render()).toMatchObject({ listening: true, status: "Đang nhận dạng…" }));

    vi.mocked(releaseMic).mockClear();
    render().reset();
    expect(releaseMic).toHaveBeenCalled();
  });

  it("the server's voice rate rides on every TTS request of the call", async () => {
    turns.push(sse(["voice", { type: "voice", rate: 0.85 }], ["say", { text: "Dạ con chào cô." }], ["say", { text: "Phần này con lo." }], ["end", { seq: 1, ended: false }]));
    await voiceCall();
    await vi.waitFor(() => expect(ttsBodies).toHaveLength(2));
    expect(ttsBodies).toEqual([{ text: "Dạ con chào cô.", rate: 0.85 }, { text: "Phần này con lo.", rate: 0.85 }]);
  });

  it.each([
    ["em gọi bên Cơm Tấm Cô Ba nha.", "Dạ em là Mai, trợ lý tổng đài tự động của MoMo, em gọi bên Cơm Tấm Cô Ba nha."],
    ["Em gọi hỗ trợ chị gắn loa vào cửa hàng ạ.", "Dạ em là Mai, trợ lý tổng đài tự động của MoMo. Em gọi hỗ trợ chị gắn loa vào cửa hàng ạ."],
  ])("the opening and the clip that continues it (%s) show as the server's one line, still spoken as two clips", async (rest, line) => {
    const opening = "Dạ em là Mai, trợ lý tổng đài tự động của MoMo,";
    turns.push(sse(["say", { text: opening }], ["tool", { name: "get_device_status", isError: false, result: "{}" }], ["say", { text: rest, line }], ["end", { seq: 1, ended: false }]));
    await voiceCall();
    await vi.waitFor(() => expect(ttsBodies).toHaveLength(2));
    expect(ttsBodies.map(b => (b as { text: string }).text)).toEqual([opening, rest]);
    expect(render().lines.filter(l => l.role === "agent")).toEqual([{ role: "agent", text: line, at: expect.any(String) }]); // each line shows when it was said
  });

  it("nudge off (localStorage mca.voice.nudge = 0) — silence: re-listens twice, then stops with a message", async () => {
    vi.stubGlobal("localStorage", { getItem: (key: string) => key === "mca.voice.nudge" ? "0" : null, setItem: () => {} });
    vi.mocked(listenOnce).mockImplementation(silence);
    turns.push(sse(["end", { seq: 1, ended: false }]));
    const call = render();
    call.changeVoice(true);
    void call.start("M-H00001", "outbound");

    await vi.waitFor(() => expect(render().voiceError).toBe(new VoiceInputError("silence").message), { timeout: 3000 });
    await new Promise(resolve => setTimeout(resolve, 400));
    expect(listenOnce).toHaveBeenCalledTimes(3);
    expect(render().listening).toBe(false);
    expect(ttsBodies).toEqual([]); // nothing spoken
  });

  describe("nudge: the AI speaks when the merchant stays silent", () => {
    beforeEach(() => { vi.useFakeTimers(); vi.mocked(send).mockReset(); });
    afterEach(() => { vi.useRealTimers(); });
    const lastTts = () => (ttsBodies.at(-1) as { text: string }).text;

    it("3 silences in a row: ~5 s then 6 s, a fixed line each (as the AI's line, no server turn, no message); the third says goodbye and ends the call", async () => {
      vi.mocked(listenOnce).mockImplementation((_signal, _recognizing, overAi) => overAi ? new Promise(() => {}) : silence());
      turns.push(sse(["say", { text: "Dạ em chào chị." }], ["say", { text: "Dạ em hiểu. Loa của chị còn báo tiền không ạ?" }], ["end", { seq: 1, ended: false }]));
      const call = render();
      call.changeVoice(true);
      void call.start("M-H00001", "outbound", "chị Ba");
      await vi.waitFor(() => expect(audios).toHaveLength(1));
      audios[0]!.onended!();
      await vi.waitFor(() => expect(audios).toHaveLength(2));
      audios[1]!.onended!();

      await vi.waitFor(() => expect(audios).toHaveLength(3));
      const first = "Dạ, chị Ba còn nghe em không ạ? Loa của chị còn báo tiền không ạ?";
      expect(lastTts()).toBe(first);
      expect(render().lines.at(-1)).toEqual({ role: "agent", text: first, at: expect.any(String) });
      expect(render()).toMatchObject({ voiceError: "", speaking: true });
      expect(vi.mocked(listenOnce).mock.calls.filter(c => !c[2]).map(c => c[3])).toEqual([5000]);
      audios[2]!.onended!();

      await vi.waitFor(() => expect(audios).toHaveLength(4));
      expect(lastTts()).toBe("Dạ, chị Ba còn nghe máy không ạ?");
      expect(vi.mocked(listenOnce).mock.calls.filter(c => !c[2]).map(c => c[3])).toEqual([5000, undefined]); // 6 s
      audios[3]!.onended!();

      await vi.waitFor(() => expect(audios).toHaveLength(5));
      expect(lastTts()).toBe("Dạ em xin phép kết thúc cuộc gọi, khi cần chị Ba gọi lại MoMo nha.");
      expect(send).not.toHaveBeenCalled(); // the goodbye is heard before the call ends
      audios[4]!.onended!();
      await vi.waitFor(() => expect(send).toHaveBeenCalledWith("POST", `/api/ai/calls/${render().call!.id}/end`, {}));
      expect(turnBodies).toHaveLength(1); // only the opening turn: the nudges never reach the agent
      expect(render().voiceError).toBe("");
    });

    it("the AI's last sentence was not a question: 'cần em hỗ trợ tiếp phần nào'; anh/chị without a salutation; talking over the nudge sends the words as a turn", async () => {
      const watches: OverAi[] = [], hear: ((text: string) => void)[] = [];
      vi.mocked(listenOnce).mockImplementation((_signal, _recognizing, overAi) => overAi ? new Promise(resolve => { watches.push(overAi); hear.push(resolve); }) : silence());
      turns.push(sse(["say", { text: "Dạ em đã gửi tin nhắn hướng dẫn cho mình rồi ạ." }], ["end", { seq: 1, ended: false }]), sse(["end", { seq: 2, ended: false }]));
      const call = render();
      call.changeVoice(true);
      void call.start("M-H00001", "outbound");
      await vi.waitFor(() => expect(audios).toHaveLength(1));
      audios[0]!.onended!();
      await vi.waitFor(() => expect(audios).toHaveLength(2));
      expect(lastTts()).toBe("Dạ, anh/chị cần em hỗ trợ tiếp phần nào ạ?");

      watches.at(-1)!.onCheck(true); watches.at(-1)!.onBargeIn(); // the merchant talks over the nudge
      expect(audios[1]!.pause).toHaveBeenCalled();
      hear.at(-1)!("à chị nghe nè");
      await vi.waitFor(() => expect(turnBodies).toHaveLength(2));
      expect(turnBodies[1]).toMatchObject({ utterance: "à chị nghe nè", seq: 1 });
    });

    it("the merchant spoke but STT failed or heard no words ('unclear'): the AI re-asks, the mic listens again; 3 in a row → goodbye and end", async () => {
      vi.mocked(listenOnce).mockImplementation((_signal, _recognizing, overAi) => overAi ? new Promise(() => {}) : Promise.reject(new VoiceInputError("unclear")));
      turns.push(sse(["say", { text: "Dạ MoMo xin nghe, anh cần em hỗ trợ gì ạ?" }], ["end", { seq: 1, ended: false }]));
      const call = render();
      call.changeVoice(true);
      void call.start("M-H00005", "inbound", "anh Tân");
      await vi.waitFor(() => expect(audios).toHaveLength(1));
      audios[0]!.onended!();

      await vi.waitFor(() => expect(audios).toHaveLength(2));
      expect(lastTts()).toBe("Dạ em chưa nghe rõ, anh Tân nói lại giúp em nha.");
      expect(render()).toMatchObject({ voiceError: "", speaking: true });
      audios[1]!.onended!();
      await vi.waitFor(() => expect(audios).toHaveLength(3));
      expect(lastTts()).toBe("Dạ em chưa nghe rõ, anh Tân nói lại giúp em nha.");
      expect(vi.mocked(listenOnce).mock.calls.filter(c => !c[2])).toHaveLength(2); // listening again after each re-ask
      audios[2]!.onended!();
      await vi.waitFor(() => expect(audios).toHaveLength(4));
      expect(lastTts()).toBe("Dạ em xin phép kết thúc cuộc gọi, khi cần anh Tân gọi lại MoMo nha.");
      expect(turnBodies).toHaveLength(1);
    });

    it("the merchant talked over the AI but their words were lost (STT failed): after the turn the AI re-asks and listens again", async () => {
      let watch!: OverAi, fail!: (error: unknown) => void;
      vi.mocked(listenOnce).mockImplementation((_signal, _recognizing, overAi) => overAi ? new Promise((_ok, reject) => { watch = overAi; fail = reject; }) : new Promise(() => {}));
      const stream = openSse();
      turns.push(stream.response);
      const call = render();
      call.changeVoice(true);
      void call.start("M-H00005", "inbound", "anh Tân");
      stream.send("say", { text: "Dạ MoMo xin nghe." });
      await vi.waitFor(() => expect(render().speaking).toBe(true));
      watch.onCheck(true); watch.onBargeIn(); // the AI stops for the merchant
      fail(new VoiceInputError("unclear"));
      await vi.advanceTimersByTimeAsync(0);
      stream.send("end", { seq: 1, ended: false }); stream.close();

      await vi.waitFor(() => expect(audios).toHaveLength(2));
      expect(lastTts()).toBe("Dạ em chưa nghe rõ, anh Tân nói lại giúp em nha.");
      audios[1]!.onended!();
      await vi.waitFor(() => expect(vi.mocked(listenOnce).mock.calls.filter(c => !c[2])).toHaveLength(1));
    });

    it("chế độ gõ: no mic, no nudge", async () => {
      turns.push(sse(["say", { text: "Chị cần em hỗ trợ gì ạ?" }], ["end", { seq: 1, ended: false }]));
      await render().start("M-H00001", "outbound", "chị Ba");
      await vi.advanceTimersByTimeAsync(30_000);
      expect(listenOnce).not.toHaveBeenCalled();
      expect(ttsBodies).toEqual([]);
      expect(render().lines).toEqual([{ role: "agent", text: "Chị cần em hỗ trợ gì ạ?", at: expect.any(String) }]);
    });
  });
});

describe("leaving the page mid-call", () => {
  it("closing the tab ends the open call once (keepalive POST /end); the route change after it sends nothing more", async () => {
    turns.push(sse(["say", { text: "Dạ em chào chị." }], ["end", { seq: 1, ended: false }]));
    await render().start("M-H00001", "outbound");
    const id = render().call!.id;
    window.dispatchEvent(new Event("pagehide"));
    window.dispatchEvent(new Event("pagehide"));
    expect(vi.mocked(leave).mock.calls).toEqual([[`/api/ai/calls/${id}/end`]]);
    host.cleanups.forEach(cleanup => cleanup()); host.cleanups = [];
    expect(leave).toHaveBeenCalledOnce();
  });

  it("a call that never started sends nothing; a turn still holding the lock (409) is retried until /end goes through", async () => {
    render();
    host.cleanups.forEach(cleanup => cleanup()); host.cleanups = [];
    expect(leave).not.toHaveBeenCalled();
    vi.useFakeTimers();
    try {
      vi.mocked(leave).mockResolvedValueOnce(new Response(null, { status: 409 })).mockResolvedValue(new Response(null, { status: 200 }));
      endOnLeave("c1");
      await vi.advanceTimersByTimeAsync(3000);
      await vi.advanceTimersByTimeAsync(3000);
      expect(vi.mocked(leave).mock.calls).toEqual([["/api/ai/calls/c1/end"], ["/api/ai/calls/c1/end"]]);
    } finally { vi.useRealTimers(); }
  });
});

describe("the live phone: two calls in a row on one page", () => {
  it("start() keeps the mic the answer / call tap just opened (iOS: a mic opened outside a tap, while the AI talks, may stay silent)", async () => {
    turns.push(sse(["say", { text: "Dạ MoMo xin nghe." }], ["end", { seq: 1, ended: false }]));
    vi.mocked(releaseMic).mockClear();
    void (() => { host.cursor = 0; return useCall(true); })().start("M-H00005", "inbound", "anh Tân", undefined, "call-1");
    await vi.waitFor(() => expect(audios).toHaveLength(1));
    expect(releaseMic).not.toHaveBeenCalled();
  });

  it("after a call the AI ended itself (goodbye + end_call), the next call still listens after its greeting", async () => {
    const renderPhone = () => { host.cursor = 0; return useCall(true); };
    // call 1: greeting, the merchant answers, the AI says goodbye and ends the call (enriched in the same stream)
    turns.push(sse(["say", { text: "Dạ em chào anh." }], ["end", { seq: 1, ended: false }]));
    turns.push(sse(["say", { text: "Dạ em chào anh, chúc anh buôn bán đắt hàng." }], ["tool", { name: "end_call", input: {}, result: "{}" }], ["end", { seq: 2, ended: true }], ["enriched", { outcome: "resolved" }]));
    let answer!: (text: string) => void;
    vi.mocked(listenOnce).mockImplementation((signal, _r, overAi) => overAi ? new Promise((_ok, fail) => signal.addEventListener("abort", () => fail(signal.reason))) : new Promise(resolve => { answer = resolve; }));
    void renderPhone().start("M-H00005", "inbound", "anh Tân", undefined, "call-1");
    await vi.waitFor(() => expect(audios).toHaveLength(1));
    audios[0]!.onended!();
    await vi.waitFor(() => expect(vi.mocked(listenOnce).mock.calls.some(([, , overAi]) => !overAi)).toBe(true));
    answer("cảm ơn em");
    await vi.waitFor(() => expect(audios).toHaveLength(2));
    audios[1]!.onended!();
    await vi.waitFor(() => expect(renderPhone().call?.ended).toBe(true));
    renderPhone().reset(); // /phone: back home, the ended call is dropped

    // call 2 on the same page
    vi.mocked(listenOnce).mockClear();
    turns.push(sse(["say", { text: "Dạ MoMo xin nghe." }], ["end", { seq: 1, ended: false }]));
    void renderPhone().start("M-H00005", "inbound", "anh Tân", undefined, "call-2");
    await vi.waitFor(() => expect(audios).toHaveLength(3));
    await vi.waitFor(() => expect(renderPhone().speaking).toBe(true));
    expect(vi.mocked(listenOnce).mock.calls.filter(([, , overAi]) => overAi)).toHaveLength(1); // listens over the greeting
    audios[2]!.onended!();
    await vi.waitFor(() => expect(vi.mocked(listenOnce).mock.calls.filter(([, , overAi]) => !overAi)).toHaveLength(1)); // then listens for the merchant
    expect(renderPhone()).toMatchObject({ listening: true });
  });
});

describe("the call's last turn", () => {
  it("a handoff ends the call: the merchant talking in the pause before the held closing line does not drop it — the closing is said, then the call ends, with no listening after", async () => {
    let watch!: OverAi;
    vi.mocked(listenOnce).mockImplementation((signal, _r, overAi) => new Promise((_ok, fail) => { if (overAi) watch = overAi; signal.addEventListener("abort", () => fail(signal.reason)); }));
    const closing = "Dạ em đã ghi nhận, bên hỗ trợ thanh toán sẽ liên hệ anh Tân trong 15 phút ạ. Em cảm ơn anh Tân, em chào anh Tân ạ.";
    const stream = openSse();
    turns.push(stream.response);
    const renderPhone = () => { host.cursor = 0; return useCall(true); };
    void renderPhone().start("M-H00005", "outbound", "anh Tân", undefined, "call-1");
    stream.send("say", { text: "Dạ tiền trong ví của anh vẫn an toàn." });
    stream.send("say", { text: "Dạ để em ghi lại yêu cầu này ạ." });
    await vi.waitFor(() => expect(audios).toHaveLength(1));
    audios[0]!.onended!();
    await vi.waitFor(() => expect(audios).toHaveLength(2));
    audios[1]!.onended!();
    await vi.waitFor(() => expect(renderPhone().speaking).toBe(false)); // the server commits the ticket: the AI is quiet
    watch.onCheck(true); watch.onBargeIn(); // the merchant talks in that pause
    stream.send("tool", { name: "create_ticket", input: {}, result: "{\"created\":true,\"callEnds\":true}" });
    stream.send("handoff", { handoff: { to: "CS_PAYMENT" } });
    stream.send("say", { text: closing }); // held by the server until the end is committed
    stream.send("end", { seq: 5, ended: true });
    stream.send("enriched", { outcome: "in_progress" });
    stream.close();

    await vi.waitFor(() => expect(audios).toHaveLength(3));
    expect(ttsBodies.at(-1)).toMatchObject({ text: closing });
    expect(renderPhone().call?.ended).toBe(false); // still on the line while the closing plays
    audios[2]!.onended!();
    await vi.waitFor(() => expect(renderPhone().call?.ended).toBe(true));
    expect(vi.mocked(listenOnce).mock.calls.filter(([, , overAi]) => !overAi)).toHaveLength(0); // no STT after the end
  });
});
