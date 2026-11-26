import { CONFIG, type RuleConfig } from "./config.js";
import type { Sentiment } from "./types.js";

// checklist: 3 latest experiences in 180 days
export function sentimentFrom(t: { at: string; sentiment: Sentiment | null }[], now: Date, cfg: RuleConfig = CONFIG): { value: Sentiment; lastNegativeAt?: string } {
  const win = t.filter(x => x.sentiment && now.getTime() - new Date(x.at).getTime() <= cfg.sentiment.windowDays * 86400000).sort((a, b) => b.at.localeCompare(a.at));
  const last = win.slice(0, cfg.sentiment.latest);
  const value: Sentiment = last.some(x => x.sentiment === "negative") ? "negative" : last.length >= 2 && last.every(x => x.sentiment === "positive") ? "positive" : "neutral";
  return { value, lastNegativeAt: win.find(x => x.sentiment === "negative")?.at };
}
