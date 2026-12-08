import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fixTerms, fourDigits, opusRate, sttEncoding, transcribe } from "./stt.js";

const ENDPOINT = "https://speech.googleapis.com/v1/speech:recognize";
/** Minimal Opus stream: the OpusHead identification header with the given input rate. */
const opus = (rate: number, channels = 1) => { const b = Buffer.alloc(19); b.write("OpusHead", 0); b[8] = 1; b[9] = channels; b.writeUInt32LE(rate, 12); return b; };
const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), opus(48000)]);

describe("transcribe", () => {
  const fetchStt = vi.fn<typeof fetch>();
  const recognized = (transcript: string, billed = "3s") => Response.json({ results: [{ alternatives: [{ transcript }] }], totalBilledTime: billed });
  const readings = (billed: string, ...alternatives: string[]) => Response.json({ results: [{ alternatives: alternatives.map(transcript => ({ transcript })) }], totalBilledTime: billed });
  const byModel = (long: () => Response, cmd: () => Response) => async (_url: unknown, request?: RequestInit) => JSON.parse(request!.body as string).config.model === "latest_long" ? long() : cmd();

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
      config: { languageCode: "vi-VN", encoding: "WEBM_OPUS", sampleRateHertz: 48000, enableAutomaticPunctuation: true, model: "latest_long", profanityFilter: true },
      audio: { content: WEBM.toString("base64") },
    });
  });

  it("fixTerms: \"ticket\" heard as \"tích cực\" after tạo / mở / lập, other uses of \"tích cực\" stay", () => {
    expect(fixTerms("Tôi cần bạn tạo tích cực giúp tôi.")).toBe("Tôi cần bạn tạo ticket giúp tôi.");
    expect(fixTerms("Em tạo giúp anh một tích kê nha")).toBe("Em tạo giúp anh một ticket nha");
    expect(fixTerms("Mở cái tích cực cho quán")).toBe("Mở cái ticket cho quán");
    expect(fixTerms("Thái độ nhân viên rất tích cực.")).toBe("Thái độ nhân viên rất tích cực.");
    expect(fixTerms("Anh sống tích cực lắm")).toBe("Anh sống tích cực lắm");
  });
  it("fourDigits: the one run of digits and Vietnamese digit words that makes exactly 4, written as those 4 digits", () => {
    expect(["Gia 300 một em.", "3 0 0 1.", "Ba, không, không, một.", "Số cuối là 3002.", "Sáu bảy tám tư", "Dạ 30001 em.", "Chị không nhớ số.", "3001 hay 3002", "Tiền 200.000 về chưa"].map(fourDigits))
      .toEqual(["Gia 3001 em.", "3001.", "3001.", "Số cuối là 3002.", "6784", null, null, null, null]);
  });

  it("digits (the merchant reads the 4 digits of their ID): both models give 3 readings; latest_long's first with exactly 4 digits wins at once, the helper is stopped and not billed", async () => {
    let helper: AbortSignal | undefined;
    fetchStt.mockImplementation(async (_url, request) => {
      if (JSON.parse(request!.body as string).config.model === "latest_long") return readings("2s", "Dạ 30001 em.", "Gia 300 một em.");
      helper = request!.signal!;
      return new Promise((_ok, fail) => helper!.addEventListener("abort", () => fail(helper!.reason)));
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(transcribe(WEBM, "audio/webm", undefined, true)).resolves.toEqual({ text: "Gia 3001 em.", seconds: 2 }); // Google wrote "ba không không một" as 30001
    expect(fetchStt.mock.calls.map(([, request]) => JSON.parse(request!.body as string).config).map(c => [c.model, c.maxAlternatives])).toEqual([["command_and_search", 3], ["latest_long", 3]]);
    await vi.waitFor(() => expect(helper?.aborted).toBe(true));
    expect(log).not.toHaveBeenCalled(); // stopped on purpose, not a failure
  });

  it("digits: latest_long has no 4 digits → the helper's first reading with 4 wins; both billed", async () => {
    fetchStt.mockImplementation(byModel(() => readings("1s", "Dạ 30001 em."), () => readings("1s", "Giả 3001 em.")));
    await expect(transcribe(WEBM, "audio/webm", undefined, true)).resolves.toEqual({ text: "Giả 3001 em.", seconds: 2 });
  });

  it("digits: no reading makes 4 → latest_long's best reading unchanged; one model failing → the other's readings, billed alone", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    fetchStt.mockImplementation(byModel(() => readings("1s", "Dạ 30001 em."), () => readings("1s", "Dạ 300 em.")));
    await expect(transcribe(WEBM, "audio/webm", undefined, true)).resolves.toEqual({ text: "Dạ 30001 em.", seconds: 2 });
    fetchStt.mockImplementation(byModel(() => Response.json({}, { status: 500 }), () => readings("1s", "300.", "3001.")));
    await expect(transcribe(WEBM, "audio/webm", undefined, true)).resolves.toEqual({ text: "3001.", seconds: 1 });
    expect(log).toHaveBeenCalledWith("stt_failed", 500);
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
