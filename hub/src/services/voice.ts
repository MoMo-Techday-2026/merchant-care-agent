import { post } from "./http";

// Chrome fills getVoices() asynchronously; calling it early primes the list.
if (typeof speechSynthesis !== "undefined") speechSynthesis.getVoices();
const viVoice = () => speechSynthesis.getVoices().find(v => v.lang.toLowerCase().startsWith("vi"));

/** Never blocks a call: resolves after a deadline even if TTS or speechSynthesis hangs. */
export const withDeadline = (p: Promise<void>, ms: number) => Promise.race([p, new Promise<void>(r => setTimeout(r, ms))]);
export const speak = (text: string) => withDeadline(speakNow(text), 8000 + text.length * 80);

async function speakNow(text: string): Promise<void> {
  try {
    const res = await post("/api/ai/tts", { text });
    if (res.status === 200) {
      const url = URL.createObjectURL(await res.blob()); const a = new Audio(url);
      await new Promise<void>(r => { a.onended = () => r(); a.onerror = () => r(); a.play().catch(() => r()); });
      URL.revokeObjectURL(url); return;
    }
  } catch { /* rơi xuống TTS trình duyệt */ }
  if (typeof speechSynthesis === "undefined") return;
  if (speechSynthesis.getVoices().length === 0) await new Promise<void>(r => { const t = setTimeout(r, 1000); speechSynthesis.addEventListener("voiceschanged", () => { clearTimeout(t); r(); }, { once: true }); });
  const vi = viVoice();
  if (!vi) return; // không có giọng tiếng Việt: chỉ hiện chữ, không đọc bằng giọng sai ngôn ngữ
  await new Promise<void>(r => { const u = new SpeechSynthesisUtterance(text); u.voice = vi; u.lang = vi.lang; u.onend = () => r(); u.onerror = () => r(); speechSynthesis.speak(u); });
}

type SR = { lang: string; interimResults: boolean; maxAlternatives: number; start(): void; stop(): void; onresult: ((e: { results: { 0: { transcript: string } }[] }) => void) | null; onerror: (() => void) | null; onend: (() => void) | null };
export const sttSupported = () => "webkitSpeechRecognition" in window || "SpeechRecognition" in window;
export function listenOnce(): Promise<string> {
  const Ctor = ((window as unknown as Record<string, unknown>).SpeechRecognition ?? (window as unknown as Record<string, unknown>).webkitSpeechRecognition) as new () => SR;
  return new Promise((resolve, reject) => {
    const rec = new Ctor(); rec.lang = "vi-VN"; rec.interimResults = false; rec.maxAlternatives = 1; let got = "";
    rec.onresult = e => { got = e.results[0][0].transcript; };
    rec.onerror = () => reject(new Error("Không nghe được, thử lại hoặc gõ phím"));
    rec.onend = () => (got ? resolve(got) : reject(new Error("Không nghe thấy gì")));
    rec.start();
  });
}
