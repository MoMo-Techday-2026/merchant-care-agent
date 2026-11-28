import { readFileSync } from "node:fs";
import type { CallQuality } from "@mca/shared";

/** Chất lượng 29/11: AI scores for the seeded calls (loc29 CALL-…) and the replay library (T-…), generated once by services/ai/eval/seed-quality.ts with the real Enrich prompt.
 * Reset and replay read this file: they never call the LLM. */
export const SEED_QUALITY: Readonly<Record<string, CallQuality>> = JSON.parse(readFileSync(new URL("./quality.json", import.meta.url), "utf8"));
