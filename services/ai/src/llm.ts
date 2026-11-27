import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";

export const MODEL = process.env.CLAUDE_MODEL ?? "claude-opus-5-5"; // R30: iterate on claude-haiku-5-5, demo + final eval on Opus
type HaikuDrop = "effort" | "fallback";
// R30: list ONLY params a real Haiku call rejected (smoke); Opus requests are never touched.
export const HAIKU_DROPS: ReadonlySet<HaikuDrop> = new Set<HaikuDrop>([]);
export function forModel<T extends object>(body: T, model = MODEL, drops = HAIKU_DROPS): T {
  if (!model.startsWith("claude-haiku") || drops.size === 0) return body;
  const b = { ...body } as Record<string, unknown>; // P7: cast at call sites, the SDK overloads reject widened literals
  if (drops.has("fallback")) { delete b.betas; delete b.fallbacks; }
  if (drops.has("effort") && b.output_config) {
    const { effort: _, ...rest } = b.output_config as Record<string, unknown>;
    if (Object.keys(rest).length) b.output_config = rest; else delete b.output_config;
  }
  return b as T;
}
export type TurnMsg = { role: "user" | "assistant"; content: unknown };
export interface TurnResult { stopReason: string; content: unknown[]; toolUses: { id: string; name: string; input: unknown }[] }
type Effort = "low" | "medium";
export interface Llm {
  streamTurn(p: { system: unknown[]; tools: unknown[]; messages: TurnMsg[]; effort: Effort; signal?: AbortSignal }, onText: (t: string) => void): Promise<TurnResult>;
  parse<T>(p: { system: string; user: string; schema: z.ZodType<T>; effort: Effort }): Promise<T>;
  text(p: { system: string; user: string; effort: Effort; maxTokens?: number }): Promise<string>;
}

type Block = { type: string; id?: string; name?: string; input?: unknown };

export function createLlm(client = new Anthropic({ timeout: 60_000, maxRetries: 1 })): Llm {
  return {
    async streamTurn(p, onText) {
      const stream = client.beta.messages.stream(forModel({
        model: MODEL, max_tokens: 4000, // thinking counts toward max_tokens
        betas: ["server-side-fallback-2026-07-01"], fallbacks: "default",
        output_config: { effort: p.effort },
        system: p.system as Anthropic.Beta.BetaTextBlockParam[], tools: p.tools as Anthropic.Beta.BetaToolUnion[],
        messages: p.messages as Anthropic.Beta.BetaMessageParam[],
      } as Anthropic.Beta.MessageCreateParams), { signal: p.signal });
      stream.on("text", onText);
      const msg = await stream.finalMessage();
      const content = msg.content as unknown as Block[];
      // after a server-side fallback, drop thinking/tool_use from the declined attempt (before the last fallback block)
      const cut = content.map(b => b.type).lastIndexOf("fallback");
      const kept = cut < 0 ? content : content.filter((b, i) => i > cut || !["thinking", "redacted_thinking", "tool_use"].includes(b.type));
      return {
        stopReason: msg.stop_reason ?? "unknown", content: kept,
        toolUses: kept.filter(b => b.type === "tool_use").map(b => ({ id: b.id!, name: b.name!, input: b.input })),
      };
    },
    async parse<T>(p: { system: string; user: string; schema: z.ZodType<T>; effort: Effort }): Promise<T> {
      const r = await client.messages.parse(forModel({
        model: MODEL, max_tokens: 4000, system: p.system,
        messages: [{ role: "user", content: p.user }],
        output_config: { format: zodOutputFormat(p.schema), effort: p.effort },
      } as Anthropic.MessageCreateParamsNonStreaming));
      if (r.stop_reason === "refusal") throw new Error("refusal");
      if (r.parsed_output == null) throw new Error("parse_failed");
      return r.parsed_output as T;
    },
    async text(p) {
      const r = await client.messages.create(forModel({
        model: MODEL, max_tokens: p.maxTokens ?? 2000, system: p.system,
        messages: [{ role: "user", content: p.user }], output_config: { effort: p.effort },
      } as Anthropic.MessageCreateParamsNonStreaming));
      if (r.stop_reason === "refusal") throw new Error("refusal");
      const out = r.content.flatMap(b => b.type === "text" ? [b.text] : []).join("").trim();
      if (!out) throw new Error(`empty_text:${r.stop_reason}`);
      return out;
    },
  };
}
