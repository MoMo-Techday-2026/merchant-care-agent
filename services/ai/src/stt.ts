const ENDPOINT = "https://speech.googleapis.com/v1/speech:recognize";
const STT_TIMEOUT_MS = 10_000;
const HELPER_TIMEOUT_MS = 4_000; // digits: the second model's answer is waited for this long at most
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

/** Google hears the English word "ticket" as Vietnamese words ("tạo tích cực giúp tôi"). Only right after a verb that makes one (tạo, mở, lập, làm, gửi),
 * so "thái độ tích cực" stays. */
const TICKET_HEARD = /(?<=^|\s)(tạo|mở|lập|làm|gửi)((?:\s+(?:giúp|hộ|cho))?(?:\s+(?:tôi|anh|em|mình|chị|quán))?(?:\s+(?:một|1|cái))?)\s+(?:tích cực|tích kê|tít kê|tích két|tít két|tích kết|ti kê)(?=$|[\s.,!?])/giu;
export const fixTerms = (text: string) => text.replace(TICKET_HEARD, "$1$2 ticket");
/** Vietnamese digit words, for a reading Google leaves in words ("ba không không một"). */
const DIGIT_WORDS: Readonly<Record<string, string>> = { không: "0", một: "1", mốt: "1", hai: "2", ba: "3", bốn: "4", tư: "4", năm: "5", lăm: "5", sáu: "6", bảy: "7", tám: "8", chín: "9" };

/** A reading of the 4 digits with its one run of digits and digit words that makes exactly 4 written as those 4 digits
 * ("Gia 300 một em." → "Gia 3001 em.", "3 0 0 1." → "3001."); null when no run, or more than one, makes 4 ("Dạ 30001 em."). */
export function fourDigits(text: string): string | null {
  const parts = text.normalize("NFC").split(/([\s,.;:!?…]+)/); // words at even indexes, separators at odd
  const runs: { from: number; to: number; digits: string }[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    const word = parts[i]!, digit = /^\d+$/.test(word) ? word : DIGIT_WORDS[word.toLowerCase()];
    if (!digit) continue;
    const last = runs.at(-1);
    if (last?.to === i - 2) { last.to = i; last.digits += digit; } else runs.push({ from: i, to: i, digits: digit });
  }
  const four = runs.filter(run => run.digits.length === 4);
  if (four.length !== 1) return null;
  const { from, to, digits } = four[0]!;
  return [...parts.slice(0, from), digits, ...parts.slice(to + 1)].join("");
}

type Heard = { readings: string[]; seconds: number };

/** quiet: aborted on purpose (the answer is no longer needed), not a failure to log. */
async function recognize(apiKey: string, audio: Buffer, encoding: string, model: string, alternatives: number, signal: AbortSignal, client?: AbortSignal, quiet?: AbortSignal): Promise<Heard | null> {
  try {
    const response = await fetch(ENDPOINT, {
      method: "POST",
      redirect: "error",
      headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
      signal,
      body: JSON.stringify({
        config: { languageCode: "vi-VN", encoding, ...(encoding === "LINEAR16" ? {} : { sampleRateHertz: opusRate(audio), ...(opusChannels(audio) > 1 && { audioChannelCount: opusChannels(audio) }) }), // WAV carries its rate and channels in the header
          enableAutomaticPunctuation: true, model, profanityFilter: true, ...(alternatives > 1 && { maxAlternatives: alternatives }) }, // swear words arrive as "đ*****", so the AI never sees or repeats them
        audio: { content: audio.toString("base64") },
      }),
    });
    if (!response.ok) {
      console.error("stt_failed", response.status);
      await response.body?.cancel();
      return null;
    }
    const body = await response.json() as { results?: { alternatives?: { transcript?: string }[] }[]; totalBilledTime?: string } | null;
    const results = body?.results ?? [], clean = (t?: string) => (t ?? "").replace(/\s+/g, " ").trim();
    const top = clean(results.map(r => r.alternatives?.[0]?.transcript ?? "").join(" "));
    const billed = parseFloat(body?.totalBilledTime ?? "");
    // one result: each alternative is a whole reading; several (the speaker paused): only the joined best ones are
    return { readings: results.length === 1 ? (results[0]!.alternatives ?? []).map(a => clean(a.transcript)) : [top], seconds: Number.isFinite(billed) ? billed : 15 }; // no billed time reported: charge the Hub's 15 s cap
  } catch {
    if (!client?.aborted && !quiet?.aborted) console.error("stt_failed", signal.aborted ? "timeout" : "request_failed");
    return null;
  }
}

/** Google Speech-to-Text with the server's API key only. `seconds` is what Google billed; null = no key, unsupported type or Google failed.
 * latest_long: on synthesized vi-VN speech (6 voices) it halved latest_short's word errors and got the merchant's name right 35/36 times (27/36).
 * digits: the merchant is reading the 4 digits of their ID. Google's number formatting garbles them ("ba không không một" → "30001",
 * "một một một một" → "111") while one of its alternatives usually has them, and command_and_search often has them when latest_long
 * does not: both ask for 3 alternatives and the first reading with exactly 4 digits wins, latest_long's first (58/60 clips, latest_short 25/60).
 * The helper only counts when latest_long has no 4 digits, so it never holds the answer back otherwise, and at most HELPER_TIMEOUT_MS then. */
export async function transcribe(audio: Buffer, contentType: string, client?: AbortSignal, digits = false): Promise<{ text: string; seconds: number } | null> {
  const apiKey = process.env.GOOGLE_API_KEY?.trim();
  const encoding = sttEncoding(contentType);
  if (!apiKey || !encoding) return null;
  const timeout = AbortSignal.timeout(STT_TIMEOUT_MS), signal = client ? AbortSignal.any([timeout, client]) : timeout;
  const settled = new AbortController(); // latest_long already has the 4 digits: the helper's answer is not needed
  const helper = digits ? recognize(apiKey, audio, encoding, "command_and_search", 3, AbortSignal.any([signal, settled.signal, AbortSignal.timeout(HELPER_TIMEOUT_MS)]), client, settled.signal) : null;
  const long = await recognize(apiKey, audio, encoding, "latest_long", digits ? 3 : 1, signal, client);
  const fromLong = digits ? long?.readings.map(fourDigits).find(t => t !== null) : undefined;
  if (fromLong) settled.abort();
  const cmd = fromLong ? null : await helper;
  const heard = [long, cmd].filter(h => h != null);
  if (!heard.length) return null;
  const text = fromLong ?? (digits ? cmd?.readings.map(fourDigits).find(t => t !== null) : undefined) ?? heard[0]!.readings[0] ?? "";
  return { text: fixTerms(text), seconds: heard.reduce((sum, h) => sum + h.seconds, 0) };
}
