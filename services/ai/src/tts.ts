import { spokenText } from "@mca/shared";
const ENDPOINT = "https://texttospeech.googleapis.com/v1/text:synthesize";
const DEFAULT_VOICE = "vi-VN-Chirp3-HD-Aoede";
const FALLBACK_VOICE = "vi-VN-Wavenet-A";
const TTS_TIMEOUT_MS = 8_000;

/** Google TTS with the server's API key only (never ambient gcloud credentials). `client` aborts when the browser goes away; `rate` follows the merchant's label (voice card). */
export async function synthesize(text: string, client?: AbortSignal, rate = 1.05): Promise<Buffer | null> {
  const apiKey = process.env.GOOGLE_API_KEY?.trim();
  if (process.env.TTS_DISABLED === "1" || !apiKey) return null;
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
