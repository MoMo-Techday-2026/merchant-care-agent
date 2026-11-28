import { spokenText } from "@mca/shared";
const ENDPOINT = "https://texttospeech.googleapis.com/v1/text:synthesize";
const DEFAULT_VOICE = "vi-VN-Chirp3-HD-Aoede";
const FALLBACK_VOICE = "vi-VN-Wavenet-A";
const TTS_TIMEOUT_MS = 8_000;
const CACHE_MAX = 64; // short MP3 sentences: a few MB per warm instance; a cold start empties it

/** F8: audio by (voice, rate, text), most recently used last; a fixed line (the AI disclosure, the wait lines) is synthesized once per warm instance. FAST_OPENING=off turns it off. */
export const ttsCache = new Map<string, Promise<Buffer | null>>();
const cacheOn = () => process.env.FAST_OPENING !== "off";
const keyOf = (text: string, rate: number) => `${process.env.TTS_VOICE?.trim() || DEFAULT_VOICE}|${rate}|${text}`;
const ready = () => process.env.TTS_DISABLED !== "1" && !!process.env.GOOGLE_API_KEY?.trim();
function remember(key: string, audio: Promise<Buffer | null>) {
  ttsCache.delete(key); ttsCache.set(key, audio);
  if (ttsCache.size > CACHE_MAX) ttsCache.delete(ttsCache.keys().next().value!);
}

/** Google TTS with the server's API key only (never ambient gcloud credentials). `client` aborts when the browser goes away; `rate` follows the merchant's label (voice card). */
export async function synthesize(text: string, client?: AbortSignal, rate = 1.05): Promise<Buffer | null> {
  if (!ready()) return null;
  if (!cacheOn()) return google(text, client, rate);
  const key = keyOf(text, rate), hit = ttsCache.get(key);
  if (hit) { remember(key, hit); return hit; }
  const audio = await google(text, client, rate);
  if (audio) remember(key, Promise.resolve(audio));
  return audio;
}

/** F8: starts a fixed line's synthesis before the browser asks for it; the browser's request then joins it. Shared, so no client signal (only the timeout). */
export function warmTts(text: string, rate = 1.05): void {
  if (!ready() || !cacheOn() || ttsCache.has(keyOf(text, rate))) return;
  const key = keyOf(text, rate), audio = google(text, undefined, rate);
  remember(key, audio);
  void audio.then(a => { if (!a && ttsCache.get(key) === audio) ttsCache.delete(key); }); // a failed warm-up is not kept
}

async function google(text: string, client: AbortSignal | undefined, rate: number): Promise<Buffer | null> {
  const apiKey = process.env.GOOGLE_API_KEY!.trim();
  const timeout = AbortSignal.timeout(TTS_TIMEOUT_MS);
  const signal = client ? AbortSignal.any([timeout, client]) : timeout;
  try {
    const requestVoice = (name: string) => fetch(ENDPOINT, {
      method: "POST",
      redirect: "error",
      headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({
        input: { text: spokenText(text) }, // quyết định 2: abbreviations are read as words
        voice: { languageCode: "vi-VN", name },
        audioConfig: { audioEncoding: "MP3", speakingRate: rate },
      }),
    });

    const voice = process.env.TTS_VOICE?.trim() || DEFAULT_VOICE;
    let response = await requestVoice(voice);
    if (response.status === 400 && voice !== FALLBACK_VOICE) {
      await response.body?.cancel();
      response = await requestVoice(FALLBACK_VOICE);
    }
    if (!response.ok) {
      console.error("tts_failed", response.status);
      await response.body?.cancel();
      return null;
    }

    const body = await response.json() as { audioContent?: unknown } | null;
    if (typeof body?.audioContent !== "string") return null;
    const audio = Buffer.from(body.audioContent, "base64");
    return audio.length > 0 ? audio : null;
  } catch {
    if (!client?.aborted) console.error("tts_failed", timeout.aborted ? "timeout" : "request_failed");
    return null;
  }
}
