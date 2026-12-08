import { afterEach, describe, expect, it, vi } from "vitest";
import { bargeInRun, createSpeechQueue, inEchoGuard, isEcho, listenOnce, pausePlayback, primeAudio, primedContext, releaseMic, soundsUnfinished, vadDecision } from "./voice.js";
import { post } from "./http.js";

vi.mock("./http.js", () => ({ post: vi.fn(), onPhone: () => false }));

afterEach(() => {
  releaseMic(); // never carry one test's mic stream into the next
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const mp3 = () => Promise.resolve(new Response(new Blob(["audio"], { type: "audio/mpeg" })));

describe("the sentence queue", () => {
  it("stops active playback, aborts the queued sentence's TTS fetch and discards late sentences", async () => {
    const pause = vi.fn();
    const play = vi.fn(async () => {});
    const audio = { play, pause, onended: null, onerror: null };
    vi.stubGlobal("Audio", vi.fn(function () { return audio; }));
    const revoke = vi.spyOn(URL, "revokeObjectURL");
    vi.mocked(post).mockClear().mockImplementation(mp3);
    const queue = createSpeechQueue(vi.fn());

    queue.enqueue("first");
    queue.enqueue("second");
    await vi.waitFor(() => expect(play).toHaveBeenCalledOnce());

    queue.cancel();
    queue.enqueue("late");
    await queue.drain();

    expect(pause).toHaveBeenCalledOnce();
    expect(revoke).toHaveBeenCalledOnce();
    expect(vi.mocked(post).mock.calls.map(([, body, signal]) => [(body as { text: string }).text, signal?.aborted])).toEqual([["first", true], ["second", true]]);
    expect(play).toHaveBeenCalledOnce();
    expect(audio.onended).toBeNull();
  });

  it("pre-fetches the next sentence while one plays and stays 'playing' between sentences", async () => {
    const audios: { play: () => Promise<void>; pause: () => void; onended: (() => void) | null }[] = [];
    vi.stubGlobal("Audio", vi.fn(function () { const a = { play: async () => {}, pause: vi.fn(), onended: null }; audios.push(a); return a; }));
    vi.mocked(post).mockClear().mockImplementation(mp3);
    const onPlaying = vi.fn();
    const queue = createSpeechQueue(onPlaying);

    queue.enqueue("first");
    queue.enqueue("second");
    await vi.waitFor(() => expect(onPlaying).toHaveBeenCalledWith(true));
    expect(post).toHaveBeenCalledTimes(2); // second fetched while first plays
    audios[0]!.onended!();
    await vi.waitFor(() => expect(audios).toHaveLength(2));
    await vi.waitFor(() => expect(onPlaying).toHaveBeenCalledTimes(2));
    audios[1]!.onended!();
    await queue.drain();

    expect(onPlaying.mock.calls.map(([playing]) => playing)).toEqual([true, true, false]); // no false between sentences
  });

  it("sends the call's speaking rate with each TTS request, omits it when unknown", async () => {
    vi.stubGlobal("Audio", vi.fn(function () { return { play: async () => {}, pause: vi.fn(), onended: null, onerror: null }; }));
    vi.mocked(post).mockClear().mockImplementation(mp3);
    let rate: number | undefined;
    const queue = createSpeechQueue(vi.fn(), () => rate);
    queue.enqueue("first");
    rate = 0.95;
    queue.enqueue("second");
    expect(vi.mocked(post).mock.calls.map(([, body]) => body)).toEqual([{ text: "first" }, { text: "second", rate: 0.95 }]);
    queue.cancel();
    await queue.drain();
  });

  it("never plays a late TTS response after cancellation", async () => {
    let respond!: (response: Response) => void;
    vi.mocked(post).mockClear().mockImplementationOnce(() => new Promise(resolve => { respond = resolve; }));
    const Audio = vi.fn();
    vi.stubGlobal("Audio", Audio);
    const queue = createSpeechQueue(vi.fn());

    queue.enqueue("first");
    await Promise.resolve();
    queue.cancel();
    await queue.drain();
    respond(new Response(new Blob(["audio"], { type: "audio/mpeg" })));
    await new Promise(resolve => setTimeout(resolve, 20)); // let the late response reach playback if a guard is missing

    expect(Audio).not.toHaveBeenCalled();
  });
});

describe("microphone recognition", () => {
  it("uses Vietnamese and aborts a silent recognition at its deadline", async () => {
    vi.useFakeTimers();
    let recognition!: Recognition;
    class Recognition {
      start = vi.fn();
      abort = vi.fn();
      lang = "";
      constructor() { recognition = this; }
    }
    vi.stubGlobal("window", { webkitSpeechRecognition: Recognition });
    const result = expect(listenOnce(new AbortController().signal)).rejects.toMatchObject({ code: "silence" });

    expect(recognition.lang).toBe("vi-VN");
    await vi.runAllTimersAsync();
    await result;
    expect(recognition.abort).toHaveBeenCalledOnce();
  });

  it("reports denied permission without waiting for the deadline", async () => {
    class Recognition {
      onerror?: (event: { error: string }) => void;
      start() { this.onerror?.({ error: "not-allowed" }); }
      abort() {}
    }
    vi.stubGlobal("window", { webkitSpeechRecognition: Recognition });

    await expect(listenOnce(new AbortController().signal)).rejects.toMatchObject({ code: "permission" });
  });
});

describe("end of speech (50 ms RMS frames)", () => {
  const frames = (n: number, level: number) => Array<number>(n).fill(level);

  it("stops 0.8 s after the speaker goes quiet, not during a shorter pause", () => {
    const spoke = [...frames(10, 0.002), ...frames(20, 0.1)];
    expect(vadDecision([...spoke, ...frames(10, 0.002), ...frames(10, 0.1)])).toBe("listen"); // 0.5 s pause between words
    expect(vadDecision([...spoke, ...frames(15, 0.002)])).toBe("listen");
    expect(vadDecision([...spoke, ...frames(16, 0.002)])).toBe("done");
  });

  it("speech = 4 loud frames in a row; scattered loud frames (noise) never add up to speech", () => {
    const quiet = frames(10, 0.002), end = frames(16, 0.002);
    expect(vadDecision([...quiet, ...frames(4, 0.1), ...end])).toBe("done");
    expect(vadDecision([...quiet, ...frames(3, 0.1), ...end])).toBe("listen");
    expect(vadDecision([...quiet, ...frames(3, 0.1), 0.002, ...frames(3, 0.1), ...end])).toBe("listen"); // 6 loud, never 4 in a row
    const crackle = Array.from({ length: 120 }, (_, i) => i % 3 ? 0.002 : 0.1);
    expect(vadDecision(crackle)).toBe("silence"); // counted in total this was "speech", then a long recording
  });

  it("nobody speaks (or only a click) for 6 s → silence", () => {
    expect(vadDecision(frames(119, 0.002))).toBe("listen");
    expect(vadDecision(frames(120, 0.002))).toBe("silence");
    expect(vadDecision([...frames(60, 0.002), ...frames(3, 0.2), ...frames(57, 0.002)])).toBe("silence");
  });

  it("still ends in a noisy hall, where a fixed quiet-room threshold would never see silence", () => {
    expect(vadDecision([...frames(10, 0.03), ...frames(20, 0.2), ...frames(16, 0.03)])).toBe("done");
  });

  it("non-stop speech is cut at 15 s", () => {
    expect(vadDecision([...frames(5, 0.002), ...frames(294, 0.1)])).toBe("listen");
    expect(vadDecision([...frames(5, 0.002), ...frames(295, 0.1)])).toBe("done");
  });
});

describe("does the utterance trail off (semantic end of turn on the final transcript)", () => {
  it("a filler, a 'let me check' or a joining word at the end → listen on", () => {
    for (const t of ["Ờ để chị xem.", "loa nhà chị bị ờ", "để em coi lại đã", "Chờ chút nha", "chị muốn hỏi là", "tiền về thì,", "loa này của", "loa nó ờm", "cái loa nó là…", "Đợi xíu"])
      expect(soundsUnfinished(t), t).toBe(true);
  });
  it("a complete sentence, a bare yes, a question particle or a 'please' → the turn goes now", () => {
    for (const t of ["", "ờ", "Ờ.", "dạ vâng", "ừ ừ", "loa nhà chị không kêu", "vậy à?", "giúp chị với", "xong rồi", "đã nói rồi mà", "mua một cái", "Không cần đâu em."])
      expect(soundsUnfinished(t), t).toBe(false);
  });
});

describe("end of speech: a shorter no-speech bar (the hold's extra listen)", () => {
  it("noSpeechFrames ends a silent take sooner; speech then still ends 0.8 s after it stops", () => {
    expect(vadDecision(Array(60).fill(0.001), 60)).toBe("silence");
    expect(vadDecision(Array(59).fill(0.001), 60)).toBe("listen");
    expect(vadDecision([...Array(10).fill(0.001), ...Array(8).fill(0.1), ...Array(16).fill(0.001)], 60)).toBe("done");
  });
});

describe("barge-in over the AI's voice (50 ms RMS frames)", () => {
  const frames = (n: number, level: number) => Array.from({ length: n }, () => ({ level, guard: false }));
  const guard = (n: number, level: number) => Array.from({ length: n }, () => ({ level, guard: true })); // an AI sentence's first 400 ms
  const echo = frames(20, 0.002);

  it("needs 5 loud frames in a row (250 ms); a dip starts again", () => {
    expect(bargeInRun([...echo, ...frames(4, 0.1)])).toBe(4);
    expect(bargeInRun([...echo, ...frames(5, 0.1)])).toBe(5);
    expect(bargeInRun([...echo, ...frames(3, 0.1), ...frames(1, 0.002), ...frames(3, 0.1)])).toBe(3);
    expect(bargeInRun([...echo, ...frames(5, 0.1), ...frames(1, 0.002)])).toBe(0);
  });

  it("echo guard: the first 400 ms of each AI sentence never count toward the run, but count as echo history", () => {
    expect(inEchoGuard(1399, 1000)).toBe(true);
    expect(inEchoGuard(1400, 1000)).toBe(false);
    expect(inEchoGuard(1000, -Infinity)).toBe(false); // nothing played yet
    expect(bargeInRun([...echo, ...frames(3, 0.1), ...guard(1, 0.1), ...frames(4, 0.1)])).toBe(4); // a new sentence started: the run restarts after it
    expect(bargeInRun([...guard(8, 0.002), ...frames(5, 0.1)])).toBe(5); // the merchant starts right after a quiet guard: barge-in at 650 ms
    expect(bargeInRun([...guard(8, 0.1), ...frames(5, 0.1)])).toBe(0); // what leaked at the sentence's onset raises the bar to 3 × 0.1
  });

  it("each turn's first sentence: no echo history yet → bar 0.08; a leaky speaker never barges in, the merchant above it does", () => {
    expect(bargeInRun([...guard(8, 0.002), ...frames(5, 0.0799)])).toBe(0); // with a bare 0.04 bar the AI cut itself off here
    expect(bargeInRun([...guard(8, 0.002), ...frames(5, 0.08)])).toBe(5);
    const leaky = [...guard(8, 0.07), ...frames(40, 0.07)]; // the speakers leak 0.07 from the first word
    for (let n = 1; n <= leaky.length; n++) expect(bargeInRun(leaky.slice(0, n))).toBeLessThan(5);
    expect(bargeInRun([...leaky, ...frames(5, 0.3)])).toBe(5); // the merchant, well above 3× the leak
  });

  it("threshold = max(0.05, 3 × median level heard while the AI talks), inclusive; never below the VAD's speech threshold", () => {
    expect(bargeInRun([...echo, ...frames(5, 0.05)])).toBe(5);
    expect(bargeInRun([...echo, ...frames(5, 0.0499)])).toBe(0); // 0.05 is the highest VAD speech threshold
    const loudEcho = frames(10, 0.02); // speakers leak: 3 × 0.02 = 0.06
    expect(bargeInRun([...loudEcho, ...frames(5, 0.06)])).toBe(5);
    expect(bargeInRun([...loudEcho, ...frames(5, 0.0599)])).toBe(0);
    expect(bargeInRun([...frames(4, 0.002), ...frames(6, 0.03), ...frames(5, 0.0899)])).toBe(0); // the median (0.03), not the quiet floor, sets the bar: 0.09
  });

  it("Loa ngoài is stricter: 8 frames (400 ms), bar max(0.05, 4 × median), cold bar 0.12, guard 800 ms; Tai nghe keeps the values above", () => {
    expect(bargeInRun([...echo, ...frames(7, 0.1)], "speaker")).toBe(7);
    expect(bargeInRun([...echo, ...frames(8, 0.1)], "speaker")).toBe(8); // 8 = interrupt check
    const loudEcho = frames(12, 0.02); // 4 × 0.02 = 0.08 (Tai nghe: 0.06)
    expect(bargeInRun([...loudEcho, ...frames(8, 0.08)], "speaker")).toBe(8);
    expect(bargeInRun([...loudEcho, ...frames(8, 0.0799)], "speaker")).toBe(0);
    expect(bargeInRun([...loudEcho, ...frames(8, 0.0799)], "headset")).toBe(8);
    expect(bargeInRun([...guard(8, 0.002), ...frames(8, 0.1199)], "speaker")).toBe(0); // no history yet: 0.12
    expect(bargeInRun([...guard(8, 0.002), ...frames(8, 0.12)], "speaker")).toBe(8);
    expect(inEchoGuard(1799, 1000, "speaker")).toBe(true);
    expect(inEchoGuard(1800, 1000, "speaker")).toBe(false);
    expect(inEchoGuard(1400, 1000, "headset")).toBe(false);
  });
});

describe("self-echo check: what the mic heard over the AI vs what the AI is saying", () => {
  const ai = "Dạ loa đang mất kết nối do nhà mạng, chị chờ em kiểm tra nhé.";

  it("the AI's own words coming back from the speaker are echo, whatever the case or punctuation; one misheard word or a number is still echo", () => {
    expect(isEcho("loa đang mất kết nối", ai)).toBe(true);
    expect(isEcho("Loa đang mắc kết nối, do nhà", ai)).toBe(true); // STT misheard one word
    expect(isEcho("LOA ĐANG MẤT KẾT NỐI", ai)).toBe(true);
    expect(isEcho("Lúc 10 giờ của chị đã thành công.", "Dạ giao dịch lúc mười giờ của chị đã thành công ạ.")).toBe(true); // STT writes digits
  });

  it("the merchant's own words interrupt, even when they share a pronoun or a particle with the AI", () => {
    expect(isEcho("chị không nghe rõ", ai)).toBe(false); // only "chị" in common
    expect(isEcho("khoan đã em ơi", ai)).toBe(false); // "đã"→"da" and "em": 2 of 4
    expect(isEcho("cho chị hỏi số dư", ai)).toBe(false);
  });

  it("empty transcripts and backchannels are echo; two words the AI is not saying, or one stop word, are the merchant", () => {
    for (const heard of ["", " ", "...", "dạ", "Dạ vâng.", "ừ"]) expect(isEcho(heard, ai)).toBe(true);
    for (const heard of ["Alo.", "Khoan!", "Dừng", "Thôi", "Sai rồi", "Ê"]) expect(isEcho(heard, ai)).toBe(false);
    expect(isEcho("Không", "Chị còn cần em hỗ trợ gì nữa không ạ?")).toBe(true); // the AI is saying that word: its echo
    expect(isEcho("loa đang mất mấy hôm", ai)).toBe(false); // "mấy hôm" is not the AI's
    expect(isEcho("loa đang mất kết nối", "")).toBe(false); // nothing played yet: never echo
  });

  it("barge-in: the snippet starts with the AI (pre-roll), and Vietnamese words differ by tone — real interruptions are not echo", () => {
    // transcripts Google STT returned for the AI's voice + a merchant over it (mixed-audio test)
    expect(isEcho("Thấy giao dịch lúc Khoan đã.", "Dạ em kiểm tra thì thấy giao dịch lúc mười giờ của chị đã thành công.")).toBe(false);
    expect(isEcho("Hàng đang chậm nên dở quá.", "Dạ do hệ thống ngân hàng đang chậm nên thông báo qua loa bị trễ, chị đợi giúp em nha.")).toBe(false);
    // the old rule dropped tones: "đợi"≈"đổi", "dở"≈"do", "quá"≈"qua" made these 60 %+ "the AI's own words"
    expect(isEcho("Alo đợi đợi", "Dạ em đã đổi lịch hẹn kỹ thuật cho chị rồi ạ.")).toBe(false);
    expect(isEcho("Ê dở quá dở quá", "Dạ do hệ thống chuyển qua ngân hàng nên tiền về chậm quá ạ.")).toBe(false);
  });
});

describe("server speech-to-text capture", () => {
  it("records with one mic stream per call, stops at end of speech and returns the server's transcript", async () => {
    vi.useFakeTimers();
    let level = 0.002;
    const stop = vi.fn();
    const stream = { getAudioTracks: () => [{ readyState: "live" }], getTracks: () => [{ stop }] };
    const getUserMedia = vi.fn(async () => stream);
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
    vi.stubGlobal("AudioContext", class {
      resume = async () => {}; close = vi.fn(async () => {});
      createMediaStreamSource() { return { connect() {} }; }
      createAnalyser() { return { fftSize: 4, getFloatTimeDomainData: (f: Float32Array) => f.fill(level) }; }
    });
    const recorders: { mimeType: string; stopped: boolean }[] = [];
    vi.stubGlobal("MediaRecorder", class {
      static isTypeSupported = (type: string) => type === "audio/webm;codecs=opus";
      state = "inactive"; stopped = false;
      ondataavailable: ((e: { data: Blob }) => void) | null = null; onstop: (() => void) | null = null; onerror = null;
      constructor(_s: unknown, readonly options: { mimeType: string }) { recorders.push(this as never); }
      get mimeType() { return this.options.mimeType; }
      start() { this.state = "recording"; }
      stop() { this.state = "inactive"; this.stopped = true; this.ondataavailable?.({ data: new Blob(["opus"]) }); this.onstop?.(); }
    });
    vi.mocked(post).mockReset().mockImplementation(async () => Response.json({ text: " loa không kêu " }));
    const onRecognizing = vi.fn();

    const heard = listenOnce(new AbortController().signal, onRecognizing);
    await vi.advanceTimersByTimeAsync(500);
    level = 0.1; await vi.advanceTimersByTimeAsync(1000);
    level = 0.002; await vi.advanceTimersByTimeAsync(750);
    expect(recorders[0]!.stopped).toBe(false); // still inside the 0.8 s pause
    await vi.advanceTimersByTimeAsync(100);

    await expect(heard).resolves.toBe("loa không kêu");
    expect(onRecognizing).toHaveBeenCalledOnce();
    const [path, body] = vi.mocked(post).mock.calls[0]!;
    expect(path).toBe("/api/ai/stt");
    expect((body as Blob).type).toBe("audio/webm;codecs=opus");

    const silent = expect(listenOnce(new AbortController().signal)).rejects.toMatchObject({ code: "silence" });
    await vi.advanceTimersByTimeAsync(6100);
    await silent;
    expect(post).toHaveBeenCalledOnce(); // nothing sent when nobody spoke
    expect(getUserMedia).toHaveBeenCalledOnce(); // same stream for the whole call
    expect(getUserMedia).toHaveBeenCalledWith({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); // mono: Google STT reads one channel

    const quick = expect(listenOnce(new AbortController().signal, undefined, undefined, 3000)).rejects.toMatchObject({ code: "silence" }); // the hold's extra listen
    await vi.advanceTimersByTimeAsync(3100);
    await quick;

    const digits = listenOnce(new AbortController().signal, undefined, undefined, undefined, () => true); // the AI just asked for the 4 digits of the ID
    await vi.advanceTimersByTimeAsync(500);
    level = 0.1; await vi.advanceTimersByTimeAsync(1000);
    level = 0.002; await vi.advanceTimersByTimeAsync(900);
    await expect(digits).resolves.toBe("loa không kêu");
    expect(vi.mocked(post).mock.calls.at(-1)![0]).toBe("/api/ai/stt?digits=1");

    releaseMic();
    await vi.advanceTimersByTimeAsync(0);
    expect(stop).toHaveBeenCalledOnce();
  });

  /** Fake mic for listens over the AI's voice: `level()` is what the analyser hears at each 50 ms frame. */
  function overAiMic(level: () => number) {
    const events: string[] = [], recorders: { at: number; stopped: boolean }[] = [], closeContext = vi.fn(async () => {});
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: async () => ({ getAudioTracks: () => [{ readyState: "live" }], getTracks: () => [] }) } });
    vi.stubGlobal("AudioContext", class {
      resume = async () => {}; close = closeContext;
      createMediaStreamSource() { return { connect() {} }; }
      createAnalyser() { return { fftSize: 4, getFloatTimeDomainData: (f: Float32Array) => f.fill(level()) }; }
    });
    vi.stubGlobal("MediaRecorder", class {
      static isTypeSupported = (type: string) => type === "audio/webm;codecs=opus";
      state = "inactive"; stopped = false; at = 0;
      ondataavailable: ((e: { data: Blob }) => void) | null = null; onstop: (() => void) | null = null; onerror = null;
      constructor() { recorders.push(this as never); }
      start() { this.state = "recording"; this.at = Date.now(); events.push("tape"); }
      stop() { this.state = "inactive"; this.stopped = true; this.ondataavailable?.({ data: new Blob([`tape@${this.at}`]) }); this.onstop?.(); }
    });
    const alive = () => recorders.filter(r => !r.stopped);
    const overAi = (output: "speaker" | "headset" = "headset") => ({
      output, onCheck: (checking: boolean) => { events.push(checking ? "held" : "echo"); }, onBargeIn: () => { events.push("barge-in"); },
    });
    const checks = () => events.filter(event => event !== "tape");
    return { events, checks, recorders, alive, closeContext, overAi };
  }

  /** The AI starts to say `text`: the sentence its echo is compared with; its echo guard starts now. */
  async function aiSays(text: string) {
    vi.stubGlobal("Audio", vi.fn(function () { return { play: async () => {}, pause() {}, onended: null, onerror: null }; }));
    createSpeechQueue(vi.fn()).enqueue(text);
    await vi.advanceTimersByTimeAsync(0);
  }
  /** TTS answers audio; STT answers one queued reply each, when the test says so. */
  function stt() {
    const replies: ((text: string) => void)[] = [];
    vi.mocked(post).mockReset().mockImplementation(async path => path === "/api/ai/stt"
      ? new Promise<Response>(resolve => { replies.push(text => resolve(Response.json({ text }))); })
      : new Response(new Blob(["audio"], { type: "audio/mpeg" })));
    const sent = async () => Promise.all(vi.mocked(post).mock.calls.filter(([path]) => path === "/api/ai/stt").map(([, audio]) => (audio as Blob).text()));
    return { reply: async (text: string) => { replies.shift()!(text); await vi.advanceTimersByTimeAsync(0); }, sent };
  }

  it("Tai nghe, over the AI's voice: rolling tapes, a cough is no barge-in, 250 ms of speech interrupts at once (no echo check); the tape kept starts ≥ 300 ms before the onset", async () => {
    vi.useFakeTimers({ now: Date.now() + 60_000 }); // well past the echo guard of the sentences the queue tests played
    const start = Date.now();
    let level = 0.005;
    const { checks, recorders, alive, closeContext, overAi } = overAiMic(() => level);
    vi.mocked(post).mockReset().mockImplementation(async () => Response.json({ text: "em ơi cho chị hỏi" }));

    const heard = listenOnce(new AbortController().signal, undefined, overAi("headset"));
    await vi.advanceTimersByTimeAsync(1000); // the AI talks; the mic only hears its faint echo
    expect(recorders.map(r => r.at - start)).toEqual([50, 550]); // a new tape every 500 ms, never more than two
    level = 0.1; await vi.advanceTimersByTimeAsync(150); // 3 loud frames: a cough
    level = 0.005; await vi.advanceTimersByTimeAsync(100);
    expect(checks()).toEqual([]);
    expect(alive().map(r => r.at - start)).toEqual([550, 1200]); // tapes roll again after the cough
    level = 0.1; await vi.advanceTimersByTimeAsync(200); // the merchant starts at 1300 ms
    expect(checks()).toEqual([]);
    await vi.advanceTimersByTimeAsync(50);
    expect(checks()).toEqual(["barge-in"]); // 5 loud frames in a row: the AI stops now, before any STT
    expect(post).not.toHaveBeenCalled();
    expect(alive().map(r => r.at - start)).toEqual([550]); // began ≥ 300 ms before the onset: the first words are on it
    await vi.advanceTimersByTimeAsync(2000); // the merchant keeps talking past 1.5 s: no cap without the check
    level = 0.002; await vi.advanceTimersByTimeAsync(750);
    expect(alive()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(50);

    await expect(heard).resolves.toBe("em ơi cho chị hỏi");
    const [, audio] = vi.mocked(post).mock.calls[0]!;
    expect(await (audio as Blob).text()).toBe(`tape@${start + 550}`); // only the kept tape is sent
    expect(post).toHaveBeenCalledOnce();
    expect(closeContext).toHaveBeenCalledOnce(); // the AudioContext is released
  });

  it("Loa ngoài, over the AI's voice: 400 ms of speech is checked; the AI keeps talking until STT says it is not its echo, and that transcript is the turn", async () => {
    vi.useFakeTimers({ now: Date.now() + 75_000 });
    const start = Date.now();
    let level = 0.005;
    const { checks, alive, closeContext, overAi } = overAiMic(() => level);
    const { reply, sent } = stt();
    await aiSays("Dạ loa đang mất kết nối do nhà mạng.");

    const heard = listenOnce(new AbortController().signal, undefined, overAi("speaker"));
    await vi.advanceTimersByTimeAsync(1000);
    level = 0.1; await vi.advanceTimersByTimeAsync(350); // the merchant starts at 1050 ms
    expect(checks()).toEqual([]);
    await vi.advanceTimersByTimeAsync(50);
    expect(checks()).toEqual(["held"]); // 8 loud frames in a row: checked, the AI keeps talking
    expect(alive().map(r => r.at - start)).toEqual([550]);
    await vi.advanceTimersByTimeAsync(200); // a short sentence
    level = 0.002; await vi.advanceTimersByTimeAsync(800); // end of speech, before the 1.5 s cap
    expect(alive()).toHaveLength(0);
    expect(await sent()).toEqual([`tape@${start + 550}`]);
    expect(checks()).toEqual(["held"]); // still talking while STT works

    await reply("chị không nghe rõ");
    expect(checks()).toEqual(["held", "barge-in"]);
    await expect(heard).resolves.toBe("chị không nghe rõ"); // no second STT
    expect(await sent()).toHaveLength(1);
    expect(closeContext).toHaveBeenCalledOnce();
  });

  it("Loa ngoài, over the AI's voice: its own echo is discarded and never interrupts it; the rest of that sentence is not checked again, the next one is", async () => {
    vi.useFakeTimers({ now: Date.now() + 90_000 });
    let level = 0.005;
    const { checks, alive, overAi } = overAiMic(() => level);
    const { reply, sent } = stt();
    await aiSays("Dạ loa đang mất kết nối do nhà mạng, chị chờ em kiểm tra nhé.");

    const heard = listenOnce(new AbortController().signal, undefined, overAi("speaker"));
    await vi.advanceTimersByTimeAsync(1000);
    level = 0.2; await vi.advanceTimersByTimeAsync(400); // the speaker leaks the AI's voice: loud, and it never stops
    expect(checks()).toEqual(["held"]);
    await vi.advanceTimersByTimeAsync(1150); // no end of speech under the AI's voice: the snippet ends 1.5 s after the onset (1050 ms)
    expect(await sent()).toHaveLength(1);
    expect(alive()).toHaveLength(1); // recording goes on while STT works, in case it is the merchant

    await reply("loa đang mất kết nối do nhà");
    expect(checks()).toEqual(["held", "echo"]);
    expect(alive()).toHaveLength(0); // that recording is thrown away
    await vi.advanceTimersByTimeAsync(3000); // the leak goes on through the same sentence
    expect(checks()).toEqual(["held", "echo"]);
    expect(await sent()).toHaveLength(1); // one STT check per sentence at most

    await aiSays("Mạng sẽ ổn định lại sau vài phút.");
    await vi.advanceTimersByTimeAsync(850); // the new sentence's guard
    level = 1; await vi.advanceTimersByTimeAsync(400); // the merchant, louder than 4 × the leak
    level = 0.002; await vi.advanceTimersByTimeAsync(800);
    expect(checks()).toEqual(["held", "echo", "held"]);
    await reply("khoan đã em ơi");
    expect(checks().at(-1)).toBe("barge-in");
    await expect(heard).resolves.toBe("khoan đã em ơi");
  });

  it("Loa ngoài, over the AI's voice: a long interruption is checked on its first 1.5 s, the rest is recorded on and transcribed once it ends; no audio is sent twice", async () => {
    vi.useFakeTimers({ now: Date.now() + 120_000 });
    const start = Date.now();
    let level = 0.005;
    const { checks, overAi } = overAiMic(() => level);
    const { reply, sent } = stt();
    await aiSays("Dạ loa đang mất kết nối do nhà mạng.");
    const recognizing = vi.fn();

    const heard = listenOnce(new AbortController().signal, recognizing, overAi("speaker"));
    await vi.advanceTimersByTimeAsync(1000);
    level = 0.1; await vi.advanceTimersByTimeAsync(350);
    expect(checks()).toEqual([]); // Loa ngoài: 400 ms in a row
    await vi.advanceTimersByTimeAsync(50);
    expect(checks()).toEqual(["held"]);
    await vi.advanceTimersByTimeAsync(1150); // 1.5 s after the onset (1050 ms)
    expect(await sent()).toHaveLength(1);
    await reply("chị không nghe rõ em nói");
    expect(checks()).toEqual(["held", "barge-in"]); // the AI stops; the merchant is still talking
    expect(recognizing).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    level = 0.002; await vi.advanceTimersByTimeAsync(800);
    expect(recognizing).toHaveBeenCalledOnce();
    const [first, second] = await sent();
    expect([first, second]).toEqual([`tape@${start + 550}`, expect.stringMatching(/^tape@/)]);
    expect(second).not.toBe(first);
    await reply("nói lại giúp chị");
    await expect(heard).resolves.toBe("chị không nghe rõ em nói nói lại giúp chị");
  });

  it("barge-in: Loa ngoài, the AI is paused for the check and the merchant talks on → barge-in at once, before STT answers; the transcript is the turn", async () => {
    vi.useFakeTimers({ now: Date.now() + 150_000 });
    let level = 0.005;
    const { checks, overAi } = overAiMic(() => level);
    const { reply, sent } = stt();
    await aiSays("Dạ loa đang mất kết nối do nhà mạng.");
    const over = overAi("speaker"), onCheck = over.onCheck, onBargeIn = over.onBargeIn;
    over.onCheck = checking => { pausePlayback(checking); onCheck(checking); }; // what useCall does
    over.onBargeIn = () => { pausePlayback(false); onBargeIn(); };

    const heard = listenOnce(new AbortController().signal, undefined, over);
    await vi.advanceTimersByTimeAsync(1000);
    level = 0.1; await vi.advanceTimersByTimeAsync(400); // "Alo đợi đợi." from 1050 ms
    expect(checks()).toEqual(["held"]); // the AI pauses now
    level = 0.002; await vi.advanceTimersByTimeAsync(700); // a breath
    expect(checks()).toEqual(["held"]);
    level = 0.1; await vi.advanceTimersByTimeAsync(100); // "Tôi trả lời…": 2 loud frames
    expect(checks()).toEqual(["held"]);
    await vi.advanceTimersByTimeAsync(50); // the 3rd: the merchant talks on while the AI is silent
    expect(checks()).toEqual(["held", "barge-in"]);
    expect(await sent()).toHaveLength(0); // no STT verdict needed
    await vi.advanceTimersByTimeAsync(300); // 1.5 s after the onset: the snippet goes to STT, recording goes on
    await reply("Dạ loa đang mất"); // STT kept only the AI's pre-roll: no matter, the merchant was heard talking on
    level = 0.002; await vi.advanceTimersByTimeAsync(850);
    await reply("tôi trả lời không có ngắt lời tôi");
    await expect(heard).resolves.toBe("Dạ loa đang mất tôi trả lời không có ngắt lời tôi");
    expect(checks()).toEqual(["held", "barge-in"]);
  });

  it("barge-in: Loa ngoài, the AI paused for the check and the mic goes quiet (it was the AI's echo) → no barge-in; STT says echo and the AI plays on", async () => {
    vi.useFakeTimers({ now: Date.now() + 180_000 });
    let level = 0.005;
    const { checks, overAi } = overAiMic(() => level);
    const { reply } = stt();
    await aiSays("Dạ loa đang mất kết nối do nhà mạng.");
    const over = overAi("speaker"), onCheck = over.onCheck;
    over.onCheck = checking => { pausePlayback(checking); onCheck(checking); };

    void listenOnce(new AbortController().signal, undefined, over).catch(() => {});
    await vi.advanceTimersByTimeAsync(1000);
    level = 0.2; await vi.advanceTimersByTimeAsync(400); // the speaker leaks the AI's voice
    level = 0.002; await vi.advanceTimersByTimeAsync(900); // paused: the leak stops with it
    expect(checks()).toEqual(["held"]);
    await reply("loa đang mất kết nối");
    expect(checks()).toEqual(["held", "echo"]);
  });

  it("over the AI's voice: the first 400 ms of each sentence the queue plays are ignored", async () => {
    vi.useFakeTimers({ now: Date.now() + 30_000 }); // this sentence's guard is long over by the other tests' clock (+60 s)
    stt();
    let level = 0.1; // the sentence's onset leaks past the echo canceller
    const { checks, overAi } = overAiMic(() => level);
    await aiSays("Dạ em chào chị.");

    void listenOnce(new AbortController().signal, undefined, overAi()).catch(() => {});
    await vi.advanceTimersByTimeAsync(350); // 7 loud frames, all inside the guard (unguarded they are checked at 250 ms)
    level = 0.002; await vi.advanceTimersByTimeAsync(650);
    expect(checks()).toEqual([]);
    level = 0.3; await vi.advanceTimersByTimeAsync(250); // the merchant
    expect(checks()).toEqual(["barge-in"]);
  });

  it("over the AI's voice: stopping the listen stops every tape and releases the AudioContext", async () => {
    vi.useFakeTimers({ now: Date.now() + 60_000 });
    const { events, recorders, alive, closeContext, overAi } = overAiMic(() => 0.005);
    const controller = new AbortController();
    const heard = expect(listenOnce(controller.signal, undefined, overAi())).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(700); // the AI finishes without being interrupted
    controller.abort();
    await heard;
    expect(events).toEqual(["tape", "tape"]);
    expect(recorders).toHaveLength(2);
    expect(alive()).toHaveLength(0);
    expect(closeContext).toHaveBeenCalledOnce();
  });

  /** One spoken utterance on a plain mic (no AI talking): 0.5 s quiet, 1 s of speech, then quiet until the listen ends. */
  function plainMic() {
    let level = 0.002;
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: async () => ({ getAudioTracks: () => [{ readyState: "live" }], getTracks: () => [] }) } });
    vi.stubGlobal("AudioContext", class {
      resume = async () => {}; close = async () => {};
      createMediaStreamSource() { return { connect() {} }; }
      createAnalyser() { return { fftSize: 4, getFloatTimeDomainData: (f: Float32Array) => f.fill(level) }; }
    });
    vi.stubGlobal("MediaRecorder", class {
      static isTypeSupported = () => true;
      state = "inactive"; ondataavailable: ((e: { data: Blob }) => void) | null = null; onstop: (() => void) | null = null; onerror = null;
      start() { this.state = "recording"; }
      stop() { this.ondataavailable?.({ data: new Blob(["opus"]) }); this.onstop?.(); }
    });
    return async () => { await vi.advanceTimersByTimeAsync(500); level = 0.1; await vi.advanceTimersByTimeAsync(1000); level = 0.002; await vi.advanceTimersByTimeAsync(900); };
  }

  it("the merchant spoke but STT failed (5xx, 403) or heard no words → 'unclear' (the call re-asks), never 'silence' (nobody spoke)", async () => {
    vi.useFakeTimers();
    const speak = plainMic();
    vi.mocked(post).mockReset().mockImplementationOnce(async () => Response.json({ error: "stt_unavailable" }, { status: 503 }))
      .mockImplementationOnce(async () => new Response("<html>", { status: 500 }))
      .mockImplementationOnce(async () => Response.json({ text: "  " }));
    for (let i = 0; i < 3; i++) {
      const heard = expect(listenOnce(new AbortController().signal)).rejects.toMatchObject({ code: "unclear" });
      await speak();
      await heard;
    }
  });

  it("an STT request that never answers does not hold the mic: 'unclear' after 15 s", async () => {
    vi.useFakeTimers();
    const speak = plainMic();
    vi.mocked(post).mockReset().mockImplementation((_path, _body, signal) => new Promise((_ok, fail) => signal!.addEventListener("abort", () => fail(signal!.reason))));
    let settled = false;
    const heard = listenOnce(new AbortController().signal).finally(() => { settled = true; });
    heard.catch(() => {});
    await speak();
    await vi.advanceTimersByTimeAsync(14_000);
    expect(settled).toBe(false); // the server's own Google timeout is 10 s
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(heard).rejects.toMatchObject({ code: "unclear" });
  });

  it("over the server's daily budget → a typing hint, not a silent retry", async () => {
    vi.useFakeTimers();
    let level = 0.1;
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia: async () => ({ getAudioTracks: () => [{ readyState: "live" }], getTracks: () => [] }) } });
    vi.stubGlobal("AudioContext", class {
      resume = async () => {}; close = async () => {};
      createMediaStreamSource() { return { connect() {} }; }
      createAnalyser() { return { fftSize: 4, getFloatTimeDomainData: (f: Float32Array) => f.fill(level) }; }
    });
    vi.stubGlobal("MediaRecorder", class {
      static isTypeSupported = () => true;
      state = "inactive"; ondataavailable: ((e: { data: Blob }) => void) | null = null; onstop: (() => void) | null = null; onerror = null;
      start() { this.state = "recording"; }
      stop() { this.ondataavailable?.({ data: new Blob(["opus"]) }); this.onstop?.(); }
    });
    vi.mocked(post).mockReset().mockImplementation(async () => Response.json({ error: "stt_budget" }, { status: 429 }));

    const heard = expect(listenOnce(new AbortController().signal)).rejects.toMatchObject({ code: "budget" });
    await vi.advanceTimersByTimeAsync(500);
    level = 0.002; await vi.advanceTimersByTimeAsync(1300);
    await heard;
  });
});

// last in this file: primeAudio leaves a page-wide context behind that the capture tests above must not see
describe("the live phone: every call starts from a clean audio state (iPhone: call 2 on one page heard only silence until a reload)", () => {
  it("each answer / call tap makes a fresh AudioContext (the last call's is closed) and a fresh mic; a passcode tap keeps the context", async () => {
    const contexts: { close: ReturnType<typeof vi.fn>; resume: ReturnType<typeof vi.fn> }[] = [];
    vi.stubGlobal("AudioContext", class { close = vi.fn(async () => {}); resume = vi.fn(async () => {}); constructor() { contexts.push(this); } });
    vi.stubGlobal("Audio", class { src = ""; play = async () => {}; });
    const tracks: { stop: ReturnType<typeof vi.fn> }[] = [];
    const getUserMedia = vi.fn(async () => { const t = { stop: vi.fn() }; tracks.push(t); return { getAudioTracks: () => [t], getTracks: () => [t] }; });
    vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });

    primeAudio({ mic: false }); // passcode key
    primeAudio({ mic: false });
    expect(contexts).toHaveLength(1);
    primeAudio(); // call 1: answer tap
    expect(contexts).toHaveLength(2);
    expect(contexts[0]!.close).toHaveBeenCalledOnce();
    expect(contexts[1]!.resume).toHaveBeenCalled(); // in the tap
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    primeAudio(); // call 2 on the same page, call 1's mic never released
    expect(contexts).toHaveLength(3);
    expect(contexts[1]!.close).toHaveBeenCalledOnce();
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(tracks[0]!.stop).toHaveBeenCalled());
    expect(primedContext()).toBe(contexts[2]);
    releaseMic();
  });
});
