import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { synthesize } from "./tts.js";

const ENDPOINT = "https://texttospeech.googleapis.com/v1/text:synthesize";
const AUDIO = Buffer.from([0x49, 0x44, 0x33]);
const TEXT = "Dạ em chào chị.";

describe("synthesize", () => {
  const fetchTts = vi.fn<typeof fetch>();
  const audioResponse = () => Response.json({ audioContent: AUDIO.toString("base64") });

  beforeEach(() => {
    fetchTts.mockReset();
    vi.stubGlobal("fetch", fetchTts);
    vi.stubEnv("GOOGLE_API_KEY", "test-key");
    vi.stubEnv("TTS_VOICE", undefined);
    vi.stubEnv("TTS_DISABLED", undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("requests Vietnamese Chirp 3 HD MP3 with the API key in a header and decodes the audio", async () => {
    fetchTts.mockResolvedValueOnce(audioResponse());

    await expect(synthesize(TEXT)).resolves.toEqual(AUDIO);

    const [url, request] = fetchTts.mock.calls[0]!;
    expect(url).toBe(ENDPOINT);
    expect(request).toMatchObject({ method: "POST", redirect: "error", signal: expect.any(AbortSignal) });
    expect(new Headers(request?.headers).get("x-goog-api-key")).toBe("test-key");
    expect(JSON.parse(request?.body as string)).toEqual({
      input: { text: TEXT },
      voice: { languageCode: "vi-VN", name: "vi-VN-Chirp3-HD-Aoede" },
      audioConfig: { audioEncoding: "MP3", speakingRate: 1.05 },
    });
  });

  it("P4-A2: sends the label's speaking rate to Google", async () => {
    fetchTts.mockResolvedValueOnce(audioResponse());
    await expect(synthesize(TEXT, undefined, 0.85)).resolves.toEqual(AUDIO);
    expect(JSON.parse(fetchTts.mock.calls[0]![1]?.body as string).audioConfig).toEqual({ audioEncoding: "MP3", speakingRate: 0.85 });
  });

  it("tries the configured voice first and retries a rejected voice once with WaveNet", async () => {
    vi.stubEnv("TTS_VOICE", "vi-VN-Chirp3-HD-Charon");
    fetchTts.mockResolvedValueOnce(Response.json({ error: { status: "INVALID_ARGUMENT" } }, { status: 400 }));
    fetchTts.mockResolvedValueOnce(audioResponse());

    await expect(synthesize(TEXT)).resolves.toEqual(AUDIO);

    const requests = fetchTts.mock.calls.map(([, request]) => request);
    expect(requests.map(request => JSON.parse(request?.body as string).voice.name)).toEqual([
      "vi-VN-Chirp3-HD-Charon", "vi-VN-Wavenet-A",
    ]);
    expect(requests[0]?.signal).toBe(requests[1]?.signal);
  });

  it("without GOOGLE_API_KEY makes no network call (never falls back to gcloud credentials)", async () => {
    vi.stubEnv("GOOGLE_API_KEY", undefined);
    await expect(synthesize(TEXT)).resolves.toBeNull();
    vi.stubEnv("GOOGLE_API_KEY", "  ");
    await expect(synthesize(TEXT)).resolves.toBeNull();
    expect(fetchTts).not.toHaveBeenCalled();
  });

  it("stops the Google request when the browser goes away, without logging a failure", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const client = new AbortController();
    fetchTts.mockImplementationOnce((_url, request) => new Promise((_resolve, reject) => {
      request!.signal!.addEventListener("abort", () => reject(request!.signal!.reason));
    }));

    const audio = synthesize(TEXT, client.signal);
    await vi.waitFor(() => expect(fetchTts).toHaveBeenCalledOnce());
    client.abort();

    await expect(audio).resolves.toBeNull();
    expect(log).not.toHaveBeenCalled();
  });

  it("skips Google entirely when TTS is disabled", async () => {
    vi.stubEnv("TTS_DISABLED", "1");
    await expect(synthesize(TEXT)).resolves.toBeNull();
    expect(fetchTts).not.toHaveBeenCalled();
  });

  it("returns no audio for disallowed credentials and keeps the provider response out of logs", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    fetchTts.mockResolvedValueOnce(Response.json({ error: { message: "test-key" } }, { status: 403 }));

    await expect(synthesize(TEXT)).resolves.toBeNull();

    expect(fetchTts).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith("tts_failed", 403);
  });

  it("does not retry when the configured WaveNet voice is rejected", async () => {
    vi.stubEnv("TTS_VOICE", "vi-VN-Wavenet-A");
    vi.spyOn(console, "error").mockImplementation(() => {});
    fetchTts.mockResolvedValueOnce(Response.json({ error: { status: "INVALID_ARGUMENT" } }, { status: 400 }));

    await expect(synthesize(TEXT)).resolves.toBeNull();
    expect(fetchTts).toHaveBeenCalledTimes(1);
  });

  it("returns no audio when the synthesis request times out", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(AbortSignal, "timeout").mockReturnValue(AbortSignal.abort(new DOMException("test-key", "TimeoutError")));
    fetchTts.mockImplementationOnce(async (_url, request) => {
      request?.signal?.throwIfAborted();
      throw new Error("Expected an aborted request");
    });

    await expect(synthesize(TEXT)).resolves.toBeNull();

    expect(fetchTts).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith("tts_failed", "timeout");
  });
});
