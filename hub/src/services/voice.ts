import { spokenText } from "../lib/spoken";
import { onPhone, post } from "./http";

/** Voice quick wins, on by default. Off: build with VITE_VOICE_HOLD=0 / VITE_VOICE_PAUSE=0 / VITE_VOICE_NUDGE=0,
 * or in one browser without a redeploy: localStorage.setItem("mca.voice.hold", "0") (same for "pause", "nudge"), then reload. */
export function voiceFlag(name: "hold" | "pause" | "nudge"): boolean {
  try { const saved = localStorage.getItem(`mca.voice.${name}`); if (saved !== null) return saved !== "0"; } catch { /* no storage: build value */ }
  return (import.meta.env as Record<string, string | undefined>)[`VITE_VOICE_${name.toUpperCase()}`] !== "0";
}

if (typeof speechSynthesis !== "undefined") speechSynthesis.getVoices();

let nowPlaying: HTMLAudioElement | undefined, paused = false, startLater: (() => void) | undefined;
/** Loa ngoài: while the mic checks whether someone talks over the AI, the AI stops at once (a sentence due meanwhile waits), so the merchant
 * is not talked over and is heard without the AI's echo; echo → it plays on from where it stopped, the merchant → the queue is cancelled as before. */
export function pausePlayback(on: boolean) {
  if (paused === on) return;
  paused = on;
  if (on) nowPlaying?.pause();
  else if (startLater) startLater();
  else void nowPlaying?.play().catch(() => {}); // shortcut: a failed resume leaves the sentence to its queue timeout; not seen in Chrome
}

/** Nhịp giọng AI cho quả cầu ở màn Gọi trực tiếp. Giọng máy chủ (thẻ audio): đo âm lượng thật qua captureStream, không đổi đường phát
 * (âm thanh vẫn ra loa như cũ; trình duyệt không có captureStream thì bỏ qua). Giọng trình duyệt: không đọc được âm thanh, chỉ biết lúc đọc tới từng từ (boundary). */
let levelCtx: AudioContext | undefined, analyser: AnalyserNode | undefined, tapped: MediaStreamAudioSourceNode | undefined, samples: Uint8Array<ArrayBuffer> | undefined, wordAt = -Infinity;
function tapLevel(audio: HTMLAudioElement) {
  try {
    // chỉ captureStream chuẩn (Chrome, Edge): mozCaptureStream của Firefox tắt tiếng thẻ audio
    const stream = (audio as HTMLAudioElement & { captureStream?: () => MediaStream }).captureStream?.();
    if (!stream?.getAudioTracks().length || typeof AudioContext === "undefined") return;
    levelCtx ??= new AudioContext();
    void levelCtx.resume().catch(() => {});
    untapLevel();
    analyser = levelCtx.createAnalyser();
    analyser.fftSize = 512;
    samples = new Uint8Array(analyser.fftSize);
    tapped = levelCtx.createMediaStreamSource(stream);
    tapped.connect(analyser); // only to the analyser, never to the speakers: the audio element still plays it
  } catch { untapLevel(); }
}
function untapLevel() { try { tapped?.disconnect(); } catch { /* already gone */ } tapped = analyser = undefined; }
/** Âm lượng giọng AI lúc này, 0..1; null khi không đo được (giọng trình duyệt, hoặc đang im). */
export function aiVoiceLevel(): number | null {
  if (!analyser || !samples) return null;
  analyser.getByteTimeDomainData(samples);
  let sum = 0;
  for (const v of samples) sum += ((v - 128) / 128) ** 2;
  return Math.sqrt(sum / samples.length);
}
/** Lúc (performance.now) giọng trình duyệt đọc tới từ gần nhất; -Infinity khi chưa có. */
export const aiWordAt = () => wordAt;

/** iOS: sound and the mic start only from a tap, per element and per AudioContext. The live phone calls this in its answer / call tap (and its passcode keys,
 * `mic: false`): one AudioContext for listening and ring tones, one audio element for the AI's voice, both unlocked by that tap; then the mic is asked for. */
let primed: AudioContext | undefined, player: HTMLAudioElement | undefined;
const SILENT_WAV = "data:audio/wav;base64,UklGRsQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YaAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
export function primeAudio(o: { mic?: boolean } = {}) {
  const call = o.mic !== false; // the answer / call tap: a new call
  try {
    if (typeof AudioContext !== "undefined") {
      // each call listens through a context made in its own tap: the one kept from the last call read the next call's mic as silence on iPhone (a reload fixed it)
      if (call && primed) { const old = primed; primed = undefined; void old.close().catch(() => {}); }
      primed ??= new AudioContext(); void primed.resume().catch(() => {});
    }
    if (typeof Audio !== "undefined") { player ??= new Audio(); player.src = SILENT_WAV; void player.play().catch(() => {}); }
  } catch { /* no audio in this browser: the call falls back to text */ }
  if (call) { calls++; releaseMic(); void openMic().catch(() => {}); phoneDiag("start"); } // a mic left from an earlier call never carries over
}
export const primedContext = () => primed;

/** Timings of one turn on the phone's clock (ms since epoch): the merchant's end of speech (VAD), the STT answer, the reply's first sentence, its first sound. */
export const marks: { speechEnd?: number; stt?: number; reply?: number; audio?: number } = {};
let calls = 0, micTrack: MediaStreamTrack | undefined, vadSeen = { peak: 0, frames: 0 };
const gap = (a?: number, b?: number) => (a && b ? b - a : undefined);
/** /phone only: one line of audio state for the server log (phone_diag): no audio, no words. peak/frames: the levels the VAD saw in the last listen. */
export function phoneDiag(event: string, extra: Record<string, unknown> = {}) {
  if (!onPhone()) return;
  void post("/api/v1/phone/diag", { event, call: calls, ctx: primed?.state ?? "none", rate: primed?.sampleRate, track: micTrack?.readyState ?? "none", muted: micTrack?.muted, enabled: micTrack?.enabled,
    peak: Math.round(vadSeen.peak * 1000) / 1000, frames: vadSeen.frames, vadEndMs: END_FRAMES * VAD_FRAME_MS, ...extra }).catch(() => {});
}
/** The turn's timings, sent once its reply has played; then cleared for the next. */
export function diagTurn() {
  phoneDiag("turn", { sttMs: gap(marks.speechEnd, marks.stt), replyMs: gap(marks.stt, marks.reply), audioMs: gap(marks.reply, marks.audio) });
  marks.speechEnd = marks.stt = marks.reply = marks.audio = undefined;
}
/** The phone's mute key: the mic keeps running (the call goes on) but sends silence. */
export function muteMic(on: boolean) { void mic?.then(stream => stream.getAudioTracks().forEach(track => { track.enabled = !on; }), () => {}); }

function playAudio(blob: Blob, signal: AbortSignal, onPlaying: (playing: boolean) => void) {
  const url = URL.createObjectURL(blob);
  const audio = player ?? new Audio(url); // the primed element on the phone (iOS plays it without a new tap)
  if (player) audio.src = url;
  nowPlaying = audio;
  return new Promise<boolean>(resolve => {
    let finished = false;
    function finish(played: boolean) {
      if (finished) return;
      finished = true;
      signal.removeEventListener("abort", abort);
      audio.onended = audio.onerror = null;
      audio.pause();
      untapLevel();
      if (nowPlaying === audio) nowPlaying = startLater = undefined;
      URL.revokeObjectURL(url);
      onPlaying(false);
      resolve(played);
    }
    const abort = () => finish(false);
    signal.addEventListener("abort", abort, { once: true });
    audio.onended = () => finish(true);
    audio.onerror = () => finish(false);
    function start() {
      startLater = undefined;
      try {
        void audio.play().then(() => { if (!finished) { tapLevel(audio); onPlaying(true); } }, abort);
      } catch {
        abort();
      }
    }
    if (paused) startLater = start; // an echo check is running: pausePlayback(false) starts it
    else start();
  });
}

async function browserVoice(text: string, signal: AbortSignal, onPlaying: (playing: boolean) => void) {
  if (typeof speechSynthesis === "undefined" || signal.aborted) return;
  const synth = speechSynthesis;
  if (synth.getVoices().length === 0) {
    await new Promise<void>(resolve => {
      function finish() {
        clearTimeout(timeout);
        synth.removeEventListener("voiceschanged", finish);
        signal.removeEventListener("abort", finish);
        resolve();
      }
      const timeout = setTimeout(finish, 1000);
      synth.addEventListener("voiceschanged", finish, { once: true });
      signal.addEventListener("abort", finish, { once: true });
    });
  }
  const voice = synth.getVoices().find(v => v.lang.toLowerCase().startsWith("vi"));
  if (!voice || signal.aborted) return;

  const utterance = new SpeechSynthesisUtterance(spokenText(text)); // the browser voice reads abbreviations as words too (the server TTS does the same)
  utterance.voice = voice;
  utterance.lang = voice.lang;
  await new Promise<void>(resolve => {
    function finish() {
      signal.removeEventListener("abort", abort);
      utterance.onstart = utterance.onend = utterance.onerror = utterance.onboundary = null;
      onPlaying(false);
      resolve();
    }
    function abort() {
      finish();
      synth.cancel();
    }
    signal.addEventListener("abort", abort, { once: true });
    utterance.onstart = () => onPlaying(true);
    utterance.onboundary = () => { wordAt = performance.now(); };
    utterance.onend = utterance.onerror = finish;
    try { synth.speak(utterance); }
    catch { finish(); }
  });
}

async function fetchAudio(text: string, signal: AbortSignal, rate?: number): Promise<Blob | null> {
  try {
    const response = await post("/api/ai/tts", rate === undefined ? { text } : { text, rate }, signal);
    return response.status === 200 ? await response.blob() : null;
  } catch { return null; } // Browser TTS can still read the sentence.
}

async function speak(text: string, audio: Promise<Blob | null>, signal: AbortSignal, onPlaying: (playing: boolean) => void) {
  const blob = await audio;
  if (signal.aborted) return;
  if (blob && await playAudio(blob, signal, onPlaying)) return;
  await browserVoice(text, signal, onPlaying);
}

let sentenceStart = -Infinity; // when the AI's latest sentence began to play (the barge-in echo guard)
let aiSaid: string[] = []; // the AI's previous and current sentence: all its echo can say
/** The AI's sentence that last began to play. */
export const lastSpoken = () => aiSaid.at(-1);

/** `rate`: the call's speaking rate as last sent by the server (voice event); read per sentence, no rate logic here. */
export function createSpeechQueue(onPlaying: (playing: boolean) => void, rate?: () => number | undefined) {
  const controller = new AbortController();
  let tail = Promise.resolve(), waiting = 0;
  // A queued next sentence keeps "playing" on, so the Ngắt lời button and the status line don't flicker between sentences.
  const report = (playing: boolean) => {
    if (playing) { sentenceStart = Date.now(); marks.audio ??= sentenceStart; }
    if (playing || waiting === 0 || controller.signal.aborted) onPlaying(playing);
  };
  return {
    signal: controller.signal,
    enqueue(text: string) {
      if (controller.signal.aborted) return;
      const sentence = new AbortController();
      const signal = AbortSignal.any([controller.signal, sentence.signal]);
      const audio = fetchAudio(text, signal, rate?.()); // pre-fetch while the previous sentence plays
      waiting++;
      tail = tail.then(() => new Promise<void>(resolve => {
        waiting--;
        if (signal.aborted) return resolve();
        function finish() {
          clearTimeout(timeout);
          signal.removeEventListener("abort", finish);
          sentence.abort();
          resolve();
        }
        const timeout = setTimeout(finish, 8000 + text.length * 80);
        signal.addEventListener("abort", finish, { once: true });
        void speak(text, audio, signal, playing => {
          if (playing) aiSaid = [...aiSaid.slice(-1), text];
          report(playing);
        }).then(finish, finish);
      }));
    },
    drain: () => tail,
    cancel: () => controller.abort(),
  };
}

type RecognitionResult = { isFinal: boolean; 0: { transcript: string } };
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  abort(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<RecognitionResult> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};

const ctor = () => {
  if (typeof window === "undefined") return undefined;
  const api = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return api.SpeechRecognition ?? api.webkitSpeechRecognition;
};
const RECORDER_TYPES = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus"]; // what Google STT v1 reads (Chrome, Firefox)
const WAV = "audio/wav";
// iOS Safari's MediaRecorder writes only mp4/AAC, which Google STT v1 cannot read: there the mic is recorded as 16 kHz LINEAR16 WAV through Web Audio (WavRecorder)
const recorderType = () => typeof AudioContext === "undefined" || !navigator.mediaDevices?.getUserMedia ? undefined
  : (typeof MediaRecorder !== "undefined" ? RECORDER_TYPES.find(type => MediaRecorder.isTypeSupported(type)) : undefined) ?? WAV;
export const sttSupported = () => !!recorderType() || !!ctor();
export const bargeInSupported = () => !!recorderType();

const voiceErrors = {
  silence: "Chưa nghe thấy gì. Bấm Nói bằng micro hoặc nhập câu trả lời.",
  permission: "Hãy cho phép dùng micro trong trình duyệt hoặc nhập câu trả lời.",
  unavailable: "Chưa dùng được micro. Bấm Nói bằng micro hoặc nhập câu trả lời.",
  unclear: "Chưa nghe rõ. Bấm Nói bằng micro hoặc nhập câu trả lời.", // speech was recorded, but STT failed, timed out or found no words
  budget: "Đã hết lượt nhận giọng nói hôm nay. Hãy nhập câu trả lời.",
};
export class VoiceInputError extends Error {
  constructor(readonly code: keyof typeof voiceErrors) { super(voiceErrors[code]); }
}

// Listening thresholds, all in one place. A level is the RMS (0–1) of one 50 ms frame.
const VAD_FRAME_MS = 50;
const SPEECH_FRAMES = 4; // 200 ms in a row above the threshold counts as speech, not a click
const END_FRAMES = 800 / VAD_FRAME_MS, NO_SPEECH_FRAMES = 6000 / VAD_FRAME_MS, MAX_FRAMES = 15000 / VAD_FRAME_MS;
const VAD_MIN = 0.015, VAD_MAX = 0.05; // the speech threshold: 3× the room's quiet floor, kept between these
export type AudioOutput = "speaker" | "headset";
// Talking over the AI = `frames` in a row above max(VAD_MAX, k × median level heard while the AI talks): never below speech, always above the echo.
// Until 10 frames of that history exist (each listen's first sentence) the bar is `cold`; the history keeps the last 5 s.
// The first `guardMs` of each AI sentence never count: the echo canceller needs a moment to catch it.
// Tai nghe keeps the values tuned before and interrupts at once; Loa ngoài plays the AI into the mic, so it needs a longer run,
// a higher bar, a longer guard and the echo check (STT of what was heard vs what the AI says) before the AI stops.
const BARGE_IN: Record<AudioOutput, { frames: number; k: number; cold: number; guardMs: number; check: boolean }> = {
  headset: { frames: 5, k: 3, cold: 0.08, guardMs: 400, check: false }, // 250 ms
  speaker: { frames: 8, k: 4, cold: 0.12, guardMs: 800, check: true }, // 400 ms
};
const HISTORY_FRAMES = 10, WATCH_FRAMES = 100;
const TAPE_MS = 500, PREROLL_MS = 300; // while the AI talks a new tape starts every 500 ms; the kept one began ≥ 300 ms before the merchant's onset
// over the AI, the snippet for the echo check ends 1.5 s after the onset (sooner at end of speech); 2.5 s while the AI is paused for it,
// time for the merchant to talk on after a breath ("Alo đợi đợi. Tôi trả lời…")
const CHECK_MS = 1500, PAUSED_CHECK_MS = 2500;
// The AI paused for the check: 250 ms for its sound to leave the room, then any 8 frames with ≥ 3 as loud as the onset = the merchant talking on
const TALK_SKIP = 5, TALK_FRAMES = 8, TALK_MIN = 3;

// Tones kept: Vietnamese words that differ only by tone are different words ("đợi" is not "đổi", "dở" is not "do").
const words = (text: string) => text.normalize("NFC").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const STOP_WORDS = new Set(["alo", "khoan", "dừng", "thôi", "không", "sai", "đợi", "chờ", "ê"]); // one is enough to stop the AI
/** Self-echo check: is what the mic heard over the AI only the AI itself, leaking from the speakers? The snippet starts with a moment
 * of the AI (pre-roll), so only the words the AI is not saying count: two of them, or one stop word ("Khoan!", "Alo"), is the merchant.
 * Backchannels ("dạ", "vâng") and numbers never count (STT writes "10" for the AI's "mười"). */
export function isEcho(heard: string, aiText: string) {
  const said = new Set(words(aiText));
  const fresh = words(heard).filter(word => !said.has(word) && !YES.has(word) && /\p{L}/u.test(word));
  return fresh.length < 2 && !fresh.some(word => STOP_WORDS.has(word));
}

/** End-of-speech decision from the RMS level of each 50 ms frame heard so far. */
export function vadDecision(levels: readonly number[], noSpeechFrames = NO_SPEECH_FRAMES): "listen" | "done" | "silence" {
  // 3× the room's quiet floor (10th percentile), kept between a quiet room and normal speech so a noisy hall still ends
  const floor = [...levels].sort((a, b) => a - b)[Math.floor(levels.length / 10)] ?? 0;
  const threshold = Math.min(VAD_MAX, Math.max(VAD_MIN, floor * 3));
  let run = 0, heard = false, quiet = 0;
  for (const level of levels) if (level >= threshold) { quiet = 0; heard ||= ++run >= SPEECH_FRAMES; } else { run = 0; quiet++; }
  if (!heard) return levels.length >= noSpeechFrames ? "silence" : "listen";
  return quiet >= END_FRAMES || levels.length >= MAX_FRAMES ? "done" : "listen";
}

// Semantic end of turn on the final transcript (no partial transcripts here): the merchant stopped on a filler or a joining word.
// shortcut: word lists, not a model; upgrade to streaming STT + a turn model once latency is measured
const HESITATION = new Set(["ờ", "ơ", "ừm", "ưm", "ờm", "hừm", "ừ m"]), YES = new Set(["ờ", "ơ", "ừ", "ừm", "ưm", "ờm", "dạ", "vâng", "ạ", "à"]);
const HANGING = /(?:^|\s)(?:là|thì|của|và|nhưng|vì|nên|hoặc|hay là|với lại|là do|bởi|tại)$/u;
const THINKING = /(?:^|\s)(?:để (?:chị|em|anh|tôi|tui|cô|chú|bác|con|mình|tao) (?:xem|coi|nghĩ|tìm|nhớ|kiểm tra|check|hỏi)(?: (?:lại|thử|đã|chút|xíu|tí|cái))*|(?:chờ|đợi|khoan) (?:chút|xíu|tí|đã)(?: (?:nha|nhé|đã))?)$/u;
/** The utterance trails off ("ờ", "để chị xem", "… là"): listen a little longer before the agent answers. A bare "ờ" / "dạ" is an answer. */
export function soundsUnfinished(text: string): boolean {
  const t = text.normalize("NFC").toLowerCase().replace(/[\s.,!?…;:"'“”-]+$/u, "").replace(/[,.…]/g, " ").replace(/\s+/g, " ").trim();
  if (!t) return false;
  const tokens = t.split(" ");
  if (tokens.every(w => YES.has(w))) return false;
  return HESITATION.has(tokens.at(-1)!) || HESITATION.has(tokens.slice(-2).join(" ")) || HANGING.test(t) || THINKING.test(t);
}

export const inEchoGuard = (now: number, sentenceStartedAt: number, output: AudioOutput = "headset") => now - sentenceStartedAt < BARGE_IN[output].guardMs;

export type Frame = { level: number; guard: boolean }; // RMS of a 50 ms frame; guard = inside an AI sentence's first guardMs
/** Talking over the AI: how many of the latest frames in a row are loud enough to be the merchant, not the AI's echo.
 * Guard frames count as echo history but never toward the run. BARGE_IN[output].frames or more = someone talks over the AI. */
export function bargeInRun(frames: readonly Frame[], output: AudioOutput = "headset"): number {
  const { frames: need, k, cold } = BARGE_IN[output];
  const history = frames.slice(0, -need).map(frame => frame.level).sort((a, b) => a - b); // the latest frames may be the merchant
  const base = history.length < HISTORY_FRAMES ? cold : VAD_MAX;
  const threshold = Math.max(base, k * (history[history.length >> 1] ?? 0));
  let run = 0;
  for (let i = frames.length - 1; i >= 0 && !frames[i]!.guard && frames[i]!.level >= threshold; i--) run++;
  return run;
}

let mic: Promise<MediaStream> | undefined;
/** One microphone stream per call: opened by the first listen, released by the call when it ends. */
function openMic() {
  if (!mic) {
    const pending = navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    mic = pending;
    pending.then(stream => { micTrack = stream.getAudioTracks?.()[0]; }, () => { if (mic === pending) mic = undefined; }); // ask again next time
  }
  return mic;
}
export function releaseMic() {
  void mic?.then(stream => stream.getTracks().forEach(track => track.stop()), () => {});
  mic = undefined;
}

/** Mono float samples → 16-bit PCM WAV at `out` Hz (each output sample averages its input window). 15 s ≈ 480 kB, under the /stt 1 MB limit. */
export function encodeWav(parts: Float32Array[], rate: number, out = Math.min(16_000, rate)): Blob {
  const n = parts.reduce((sum, p) => sum + p.length, 0), step = rate / out, len = Math.floor(n / step), all = new Float32Array(n);
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.length; }
  const v = new DataView(new ArrayBuffer(44 + len * 2)), str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, "RIFF"); v.setUint32(4, 36 + len * 2, true); str(8, "WAVE"); str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, out, true); v.setUint32(28, out * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, "data"); v.setUint32(40, len * 2, true);
  for (let i = 0; i < len; i++) {
    const a = Math.floor(i * step), b = Math.max(a + 1, Math.floor((i + 1) * step));
    let sum = 0;
    for (let j = a; j < b; j++) sum += all[j] ?? 0;
    const x = Math.max(-1, Math.min(1, sum / (b - a)));
    v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true);
  }
  return new Blob([v], { type: WAV });
}
let wavContext: AudioContext | undefined;
/** The MediaRecorder calls record() uses, over Web Audio: start() taps the mic, stop() hands one WAV blob to ondataavailable, then onstop. */
class WavRecorder {
  state: "inactive" | "recording" = "inactive";
  ondataavailable: ((e: { data: Blob }) => void) | null = null; onstop: (() => void) | null = null; onerror: (() => void) | null = null;
  private parts: Float32Array[] = []; private nodes: AudioNode[] = []; private context?: AudioContext;
  constructor(private stream: MediaStream) {}
  start() {
    const context = this.context = primed ?? (wavContext ??= new AudioContext());
    void context.resume().catch(() => {});
    const source = context.createMediaStreamSource(this.stream), tap = context.createScriptProcessor(4096, 1, 1); // shortcut: ScriptProcessor is deprecated but the one tap iOS Safari runs without a module file
    tap.onaudioprocess = e => { if (this.state === "recording") this.parts.push(new Float32Array(e.inputBuffer.getChannelData(0))); };
    source.connect(tap); tap.connect(context.destination); // a tap only runs while connected; it outputs silence
    this.nodes = [source, tap];
    this.state = "recording";
  }
  stop() {
    if (this.state === "inactive") return;
    this.state = "inactive";
    this.nodes.forEach(node => node.disconnect());
    this.ondataavailable?.({ data: encodeWav(this.parts, this.context!.sampleRate) });
    this.onstop?.();
  }
}
type Tape = { recorder: MediaRecorder; chunks: Blob[]; at: number };
/** Listening over the AI. frames: the echo history, kept across echo checks; mute: the start of the AI sentence already found
 * to be echo (at most one check per sentence); onHeld: someone seems to talk over the AI. */
type Watch = { output: AudioOutput; frames: Frame[]; mute: number; onHeld: () => void; onTalk?: () => void };
type Take = { audio: Blob | null; levels: number[]; capped: boolean };
/** Records until the speaker stops; audio null = nobody spoke. With `watch` the AI is talking: rolling tapes keep the last moments
 * (MediaRecorder cannot pre-roll), and the one that holds the onset is kept when someone talks over the AI; that take ends
 * at end of speech or CHECK_MS after the onset (capped). `levels`: a capped take's frames, so this take's end of speech continues it. */
function record(stream: MediaStream, mimeType: string, signal: AbortSignal, watch?: Watch, levels: number[] = [], noSpeechFrames = NO_SPEECH_FRAMES) {
  return new Promise<Take>((resolve, reject) => {
    const context = primed ?? new AudioContext(); // the phone's primed context: a new one outside a tap stays silent on iOS
    let tapes: Tape[] = [], timer: ReturnType<typeof setInterval> | undefined;
    let heard = false, capped = false, watching = !!watch, onsetAt: number | undefined, heldAt = -1, bar = Infinity;
    function startTape() {
      const tape: Tape = { recorder: mimeType === WAV ? new WavRecorder(stream) as unknown as MediaRecorder : new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 32_000 }), chunks: [], at: Date.now() };
      tape.recorder.ondataavailable = event => { if (event.data.size) tape.chunks.push(event.data); };
      tape.recorder.onerror = fail;
      tapes.push(tape);
      tape.recorder.start();
    }
    function dropTape({ recorder }: Tape) {
      recorder.ondataavailable = recorder.onstop = recorder.onerror = null;
      if (recorder.state !== "inactive") recorder.stop();
    }
    function keep(tape: Tape) { // the merchant's recording; every other tape is thrown away
      tapes.filter(t => t !== tape).forEach(dropTape);
      tapes = [tape];
      tape.recorder.onstop = () => { cleanup(); resolve({ audio: heard && tape.chunks.length ? new Blob(tape.chunks, { type: mimeType }) : null, levels, capped }); };
    }
    function cleanup() {
      clearInterval(timer);
      signal.removeEventListener("abort", abort);
      for (const { recorder } of tapes) recorder.onstop = recorder.onerror = null;
      if (context !== primed) void context.close();
    }
    function stop(error: unknown) {
      cleanup();
      for (const { recorder } of tapes) if (recorder.state !== "inactive") recorder.stop();
      reject(error);
    }
    const abort = () => stop(signal.reason), fail = () => stop(new VoiceInputError("unavailable"));
    signal.addEventListener("abort", abort, { once: true });
    try {
      void context.resume(); // opened after the AI audio, not in a click: make sure the analyser gets samples
      const analyser = context.createAnalyser();
      context.createMediaStreamSource(stream).connect(analyser);
      const frame = new Float32Array(analyser.fftSize);
      if (!watching) { startTape(); keep(tapes[0]!); }
      // shortcut: one frame per timer tick, so a hidden (throttled) tab listens longer; fine while the tab is in the foreground
      timer = setInterval(() => {
        try {
          analyser.getFloatTimeDomainData(frame);
          const level = Math.sqrt(frame.reduce((sum, x) => sum + x * x, 0) / frame.length);
          vadSeen.peak = Math.max(vadSeen.peak, level); vadSeen.frames++;
          const now = Date.now();
          if (watch) { // every frame, also while the snippet is checked: an echo's frames raise the next bar
            watch.frames.push({ level, guard: inEchoGuard(now, sentenceStart, watch.output) || sentenceStart === watch.mute });
            if (watch.frames.length > WATCH_FRAMES) watch.frames.shift();
          }
          if (watch && watching) {
            const run = bargeInRun(watch.frames, watch.output);
            if (!run) onsetAt = undefined;
            else onsetAt ??= now - (run - 1) * VAD_FRAME_MS;
            if (onsetAt === undefined && now - (tapes.at(-1)?.at ?? -Infinity) >= TAPE_MS) { // roll, but never past a possible onset
              startTape();
              if (tapes.length > 2) dropTape(tapes.shift()!);
            }
            if (run < BARGE_IN[watch.output].frames) return;
            watching = false;
            keep(tapes.filter(t => t.at <= onsetAt! - PREROLL_MS).pop() ?? tapes[0]!);
            levels.push(...watch.frames.slice(-run).map(frame => frame.level)); // the end-of-speech VAD starts from the onset
            heldAt = levels.length;
            bar = Math.min(...levels.slice(-run));
            watch.onHeld();
          } else levels.push(level);
          if (watch?.onTalk && levels.length >= heldAt + TALK_SKIP + TALK_FRAMES && paused && !(typeof speechSynthesis !== "undefined" && speechSynthesis.speaking)
            && levels.slice(-TALK_FRAMES).filter(l => l >= bar).length >= TALK_MIN) { heldAt = Infinity; watch.onTalk(); } // no echo in the room now: loud = the merchant (once)
          const decision = vadDecision(levels, noSpeechFrames);
          capped = decision === "listen" && !!watch && BARGE_IN[watch.output].check && now - onsetAt! >= (paused ? PAUSED_CHECK_MS : CHECK_MS);
          if (decision === "listen" && !capped) return;
          heard = decision !== "silence";
          clearInterval(timer);
          tapes[0]!.recorder.stop();
        } catch { fail(); }
      }, VAD_FRAME_MS);
    } catch { fail(); }
  });
}

const STT_WAIT_MS = 15_000; // the server gives Google 10 s: a request still open after this must not hold the mic

async function transcribe(audio: Blob, signal: AbortSignal, digits = false) {
  const late = new AbortController(), timer = setTimeout(() => late.abort(), STT_WAIT_MS);
  try {
    const response = await post(digits ? "/api/ai/stt?digits=1" : "/api/ai/stt", audio, AbortSignal.any([signal, late.signal])).catch(() => null);
    const body = response ? await response.json().catch(() => null) as { text?: unknown; error?: unknown } | null : null;
    signal.throwIfAborted();
    if (!response?.ok) throw new VoiceInputError(body?.error === "stt_budget" ? "budget" : "unclear");
    return typeof body?.text === "string" ? body.text.trim() : "";
  } finally { clearTimeout(timer); }
}

/** Listening over the AI's voice. Loa ngoài: onCheck(true) when someone seems to talk over the AI (the caller pauses the AI; its words go to STT),
 * onCheck(false) when that was the AI's own echo (the watch goes on), onBargeIn when it was the merchant (STT says so, or they talk on while
 * the AI is paused): the listen then resolves with their words.
 * Tai nghe: onBargeIn as soon as someone talks over the AI. */
export type OverAi = { output: AudioOutput; onCheck: (checking: boolean) => void; onBargeIn: () => void };

async function listenOnServer(type: string, signal: AbortSignal, onRecognizing?: () => void, overAi?: OverAi, noSpeechMs?: number, digits?: () => boolean) {
  signal.throwIfAborted();
  let stream: MediaStream;
  try {
    stream = await openMic();
    if (!stream.getAudioTracks().some(track => track.readyState === "live")) { releaseMic(); stream = await openMic(); } // unplugged since the last turn
  } catch (error) {
    throw new VoiceInputError(error instanceof DOMException && error.name === "NotAllowedError" ? "permission" : "unavailable");
  }
  signal.throwIfAborted();
  phoneDiag("listen", { overAi: !!overAi }); // peak/frames: the listen before this one
  vadSeen = { peak: 0, frames: 0 };
  if (!overAi || !BARGE_IN[overAi.output].check) { // a headset plays no echo into the mic: talking over the AI interrupts it at once
    const { audio } = await record(stream, type, signal, overAi && { output: overAi.output, frames: [], mute: -Infinity, onHeld: overAi.onBargeIn }, [], noSpeechMs ? noSpeechMs / VAD_FRAME_MS : NO_SPEECH_FRAMES);
    if (!audio) { if (!overAi) phoneDiag("silence"); throw new VoiceInputError("silence"); }
    if (!overAi) marks.speechEnd = Date.now();
    onRecognizing?.();
    const text = await transcribe(audio, signal, digits?.());
    if (!overAi) marks.stt = Date.now();
    if (!text) throw new VoiceInputError("unclear"); // someone spoke (the VAD heard it), STT found no words
    return text;
  }
  let talking = false; // the AI paused and the merchant talked on: no STT verdict needed
  const watch: Watch = { output: overAi.output, frames: [], mute: -Infinity, onHeld: () => overAi.onCheck(true), onTalk: () => { talking = true; overAi.onBargeIn(); } };
  for (;;) {
    talking = false;
    const snippet = await record(stream, type, signal, watch);
    const said = aiSaid.join(" ");
    const rest = new AbortController(); // a capped snippet: the merchant may still be talking, so recording goes on during the check
    const more = snippet.capped ? record(stream, type, AbortSignal.any([signal, rest.signal]), undefined, snippet.levels).then(take => take.audio, () => null) : null;
    let text = "";
    try { if (snippet.audio) text = await transcribe(snippet.audio, signal, digits?.()); }
    catch (error) { rest.abort(); throw error; }
    if (!talking && isEcho(text, said)) {
      rest.abort();
      watch.mute = sentenceStart;
      overAi.onCheck(false);
      signal.throwIfAborted();
      continue;
    }
    if (!talking) overAi.onBargeIn();
    const tail = await more;
    if (tail) {
      onRecognizing?.();
      text = `${text} ${await transcribe(tail, signal, digits?.()).catch(() => "")}`.trim(); // each piece of audio is transcribed once
    }
    if (!text) throw new VoiceInputError("unclear"); // stopped by the talk-on test, but STT heard nothing
    return text;
  }
}

/** One utterance: recorded and transcribed on the server (Google), or Web Speech where the browser cannot record Opus.
 * overAi: listen while the AI talks (server path only); see OverAi. noSpeechMs: give up sooner than 6 s when nobody speaks (server path).
 * digits: asked as each recording is transcribed; true = the merchant is reading the 4 digits of their ID (server path). */
export function listenOnce(signal: AbortSignal, onRecognizing?: () => void, overAi?: OverAi, noSpeechMs?: number, digits?: () => boolean): Promise<string> {
  const type = recorderType();
  if (overAi && !type) return Promise.reject(new VoiceInputError("unavailable")); // Web Speech would transcribe the AI's own voice
  return type ? listenOnServer(type, signal, onRecognizing, overAi, noSpeechMs, digits) : listenInBrowser(signal);
}

function listenInBrowser(signal: AbortSignal): Promise<string> {
  const SpeechRecognition = ctor();
  if (!SpeechRecognition) return Promise.reject(new VoiceInputError("unavailable"));
  if (signal.aborted) return Promise.reject(signal.reason);

  return new Promise((resolve, reject) => {
    const rec = new SpeechRecognition();
    rec.lang = "vi-VN";
    rec.continuous = false;
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    let final = "";

    function finish(error?: unknown, abort = false) {
      clearTimeout(timeout);
      signal.removeEventListener("abort", cancel);
      rec.onresult = rec.onerror = rec.onend = null;
      if (abort) rec.abort();
      if (error) reject(error);
      else if (final) resolve(final);
      else reject(new VoiceInputError("silence"));
    }
    const cancel = () => finish(signal.reason, true);
    const timeout = setTimeout(() => finish(undefined, true), 15000);
    signal.addEventListener("abort", cancel, { once: true });
    rec.onresult = event => {
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result.isFinal) final = result[0].transcript.trim();
      }
    };
    rec.onerror = ({ error }) => {
      const code = error === "no-speech" ? "silence"
        : error === "not-allowed" || error === "service-not-allowed" ? "permission"
        : "unavailable";
      finish(new VoiceInputError(code));
    };
    rec.onend = () => finish();
    try { rec.start(); }
    catch { finish(new VoiceInputError("unavailable")); }
  });
}
