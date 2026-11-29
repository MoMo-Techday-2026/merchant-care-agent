const ENDPOINT = "https://speech.googleapis.com/v1/speech:recognize";
const STT_TIMEOUT_MS = 10_000;
const ENCODINGS: Record<string, string> = { "audio/webm": "WEBM_OPUS", "audio/ogg": "OGG_OPUS", "audio/wav": "LINEAR16", "audio/x-wav": "LINEAR16", "audio/wave": "LINEAR16" };
export const STT_TYPES = Object.keys(ENCODINGS);
export const sttEncoding = (contentType: string) => ENCODINGS[contentType.split(";")[0]!.trim().toLowerCase()];

/** Google answers an empty result when the Opus rate differs from the one in the stream's OpusHead (WebM CodecPrivate or Ogg page). */
export function opusRate(audio: Buffer) {
  const head = audio.indexOf("OpusHead");
  const rate = head >= 0 && head + 16 <= audio.length ? audio.readUInt32LE(head + 12) : 0;
  return [8000, 12000, 16000, 24000].includes(rate) ? rate : 48_000;
}
/** Google assumes mono and answers 400 on a stereo stream (a laptop mic array recorded by Firefox/Chrome) unless told the channel count. */
export function opusChannels(audio: Buffer) {
  const head = audio.indexOf("OpusHead");
  return head >= 0 && head + 10 <= audio.length ? audio[head + 9]! : 1;
}

/** Google Speech-to-Text with the server's API key only. `seconds` is what Google billed; null = no key, unsupported type or Google failed. */
export async function transcribe(audio: Buffer, contentType: string, client?: AbortSignal): Promise<{ text: string; seconds: number } | null> {
  const apiKey = process.env.GOOGLE_API_KEY?.trim();
  const encoding = sttEncoding(contentType);
  if (!apiKey || !encoding) return null;
  const timeout = AbortSignal.timeout(STT_TIMEOUT_MS);
  try {
    const response = await fetch(ENDPOINT, {
      method: "POST",
      redirect: "error",
      headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
      signal: client ? AbortSignal.any([timeout, client]) : timeout,
      body: JSON.stringify({
        config: { languageCode: "vi-VN", encoding, ...(encoding === "LINEAR16" ? {} : { sampleRateHertz: opusRate(audio), ...(opusChannels(audio) > 1 && { audioChannelCount: opusChannels(audio) }) }), // WAV carries its rate and channels in the header
          enableAutomaticPunctuation: true, model: "latest_short", profanityFilter: true }, // vi-VN latest_short supports it (v1 supported-languages table); swear words arrive as "đ*****", so the AI never sees or repeats them
        audio: { content: audio.toString("base64") },
      }),
    });
    if (!response.ok) {
      console.error("stt_failed", response.status);
      await response.body?.cancel();
      return null;
    }
    const body = await response.json() as { results?: { alternatives?: { transcript?: string }[] }[]; totalBilledTime?: string } | null;
    const text = (body?.results ?? []).map(r => r.alternatives?.[0]?.transcript ?? "").join(" ").replace(/\s+/g, " ").trim();
    const billed = parseFloat(body?.totalBilledTime ?? "");
    return { text, seconds: Number.isFinite(billed) ? billed : 15 }; // no billed time reported: charge the Hub's 15 s cap
  } catch {
    if (!client?.aborted) console.error("stt_failed", timeout.aborted ? "timeout" : "request_failed");
    return null;
  }
}
