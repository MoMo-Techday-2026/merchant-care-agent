import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { opusRate, sttEncoding, transcribe } from "./stt.js";

const ENDPOINT = "https://speech.googleapis.com/v1/speech:recognize";
/** Minimal Opus stream: the OpusHead identification header with the given input rate. */
const opus = (rate: number, channels = 1) => { const b = Buffer.alloc(19); b.write("OpusHead", 0); b[8] = 1; b[9] = channels; b.writeUInt32LE(rate, 12); return b; };
const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), opus(48000)]);

describe("transcribe", () => {
  const fetchStt = vi.fn<typeof fetch>();
  const recognized = (transcript: string, billed = "3s") => Response.json({ results: [{ alternatives: [{ transcript }] }], totalBilledTime: billed });

  beforeEach(() => {
    fetchStt.mockReset();
    vi.stubGlobal("fetch", fetchStt);
    vi.stubEnv("GOOGLE_API_KEY", "test-key");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("maps the recorder's content type to Google's encoding", () => {
    expect(sttEncoding("audio/webm;codecs=opus")).toBe("WEBM_OPUS");
    expect(sttEncoding("audio/ogg; codecs=opus")).toBe("OGG_OPUS");
    expect(sttEncoding("audio/wav")).toBe("LINEAR16");
    expect(sttEncoding("audio/mp4")).toBeUndefined();
  });

  it("reads the Opus rate from OpusHead (Google returns nothing on a mismatch)", () => {
    expect(opusRate(opus(24000))).toBe(24000);
    expect(opusRate(opus(44100))).toBe(48000); // not a rate Google accepts: Opus decodes at 48 kHz
    expect(opusRate(Buffer.from("no header"))).toBe(48000);
  });

  it("sends Vietnamese WebM Opus with the key in a header and returns the text and billed seconds", async () => {
    fetchStt.mockResolvedValueOnce(recognized("loa của tôi không kêu", "2.5s"));

    await expect(transcribe(WEBM, "audio/webm;codecs=opus")).resolves.toEqual({ text: "loa của tôi không kêu", seconds: 2.5 });

    const [url, request] = fetchStt.mock.calls[0]!;
    expect(url).toBe(ENDPOINT);
    expect(request).toMatchObject({ method: "POST", redirect: "error", signal: expect.any(AbortSignal) });
    expect(new Headers(request?.headers).get("x-goog-api-key")).toBe("test-key");
    expect(String(url)).not.toContain("test-key");
    expect(JSON.parse(request?.body as string)).toEqual({
      config: { languageCode: "vi-VN", encoding: "WEBM_OPUS", sampleRateHertz: 48000, enableAutomaticPunctuation: true, model: "latest_short", profanityFilter: true },
      audio: { content: WEBM.toString("base64") },
    });
  });

  it("a stereo mic (2-channel OpusHead) tells Google the channel count: without it Google answers 400 (seen in production: Firefox on a stereo laptop mic)", async () => {
    fetchStt.mockResolvedValueOnce(recognized("alo"));
    await transcribe(Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), opus(48000, 2)]), "audio/webm;codecs=opus");
    expect(JSON.parse(fetchStt.mock.calls[0]![1]?.body as string).config).toMatchObject({ encoding: "WEBM_OPUS", audioChannelCount: 2 });
  });

  it("asks Google to mask swear words (seen live: vi-VN latest_short turned \"địt mẹ\" into \"đ*****\")", async () => {
    fetchStt.mockResolvedValueOnce(recognized("cái loa đ***** không kêu"));
    await expect(transcribe(WEBM, "audio/webm")).resolves.toMatchObject({ text: "cái loa đ***** không kêu" });
    expect(JSON.parse(fetchStt.mock.calls[0]![1]?.body as string).config.profanityFilter).toBe(true);
  });

  it("lets Google read a WAV file's rate from its header", async () => {
    fetchStt.mockResolvedValueOnce(recognized("dạ"));
    await transcribe(Buffer.from("RIFF"), "audio/wav");
    expect(JSON.parse(fetchStt.mock.calls[0]![1]?.body as string).config).not.toHaveProperty("sampleRateHertz");
  });

  it("nothing recognized → empty text, billed as reported", async () => {
    fetchStt.mockResolvedValueOnce(Response.json({ totalBilledTime: "0s" }));
    await expect(transcribe(WEBM, "audio/webm")).resolves.toEqual({ text: "", seconds: 0 });
  });

  it("without GOOGLE_API_KEY or with an unsupported type makes no network call", async () => {
    await expect(transcribe(WEBM, "audio/mp4")).resolves.toBeNull();
    vi.stubEnv("GOOGLE_API_KEY", undefined);
    await expect(transcribe(WEBM, "audio/webm")).resolves.toBeNull();
    vi.stubEnv("GOOGLE_API_KEY", "  ");
    await expect(transcribe(WEBM, "audio/webm")).resolves.toBeNull();
    expect(fetchStt).not.toHaveBeenCalled();
  });

  it("a Google error → null, logs only the status", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    fetchStt.mockResolvedValueOnce(Response.json({ error: { message: "test-key" } }, { status: 403 }));

    await expect(transcribe(WEBM, "audio/webm")).resolves.toBeNull();
    expect(log).toHaveBeenCalledWith("stt_failed", 403);
  });

  it("stops the Google request when the browser goes away, without logging a failure", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const client = new AbortController();
    fetchStt.mockImplementationOnce((_url, request) => new Promise((_resolve, reject) => {
      request!.signal!.addEventListener("abort", () => reject(request!.signal!.reason));
    }));

    const text = transcribe(WEBM, "audio/webm", client.signal);
    await vi.waitFor(() => expect(fetchStt).toHaveBeenCalledOnce());
    client.abort();

    await expect(text).resolves.toBeNull();
    expect(log).not.toHaveBeenCalled();
  });
});
