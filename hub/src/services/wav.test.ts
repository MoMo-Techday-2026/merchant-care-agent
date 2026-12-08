import { expect, it } from "vitest";
import { encodeWav } from "./voice.js";

it("WAV cho iPhone: 48 kHz → 16 kHz mono 16-bit, đầu file đúng để Google đọc LINEAR16, mẫu được làm tròn và giữ trong khoảng", async () => {
  const half = new Float32Array(12_000).fill(0.5), loud = new Float32Array(12_000).fill(2); // 0,5 s at 48 kHz, the second quarter clipped
  const blob = encodeWav([half, loud], 48_000);
  expect(blob.type).toBe("audio/wav");
  const v = new DataView(await blob.arrayBuffer()), str = (o: number) => String.fromCharCode(...new Uint8Array(v.buffer, o, 4));
  expect([str(0), str(8), str(12), str(36)]).toEqual(["RIFF", "WAVE", "fmt ", "data"]);
  expect([v.getUint16(20, true), v.getUint16(22, true), v.getUint32(24, true), v.getUint16(34, true), v.getUint32(40, true)]).toEqual([1, 1, 16_000, 16, 8_000 * 2]);
  expect(v.byteLength).toBe(44 + 8_000 * 2);
  expect([v.getInt16(44, true), v.getInt16(44 + 7_999 * 2, true)]).toEqual([16_383, 32_767]);
});
