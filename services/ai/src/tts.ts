import { TextToSpeechClient } from "@google-cloud/text-to-speech";

let client: TextToSpeechClient | null = null;
export async function synthesize(text: string): Promise<Buffer | null> {
  if (process.env.TTS_DISABLED === "1") return null;
  try {
    client ??= new TextToSpeechClient();
    const [res] = await client.synthesizeSpeech({
      input: { text }, voice: { languageCode: "vi-VN", name: process.env.TTS_VOICE ?? "vi-VN-Wavenet-A" },
      audioConfig: { audioEncoding: "MP3", speakingRate: 1.05 },
    });
    return res.audioContent ? Buffer.from(res.audioContent as Uint8Array) : null;
  } catch (e) {
    console.error("tts_failed", (e as Error).message);
    return null; // client tự đọc bằng speechSynthesis
  }
}
