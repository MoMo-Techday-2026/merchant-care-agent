import { normalizeVi } from "@mca/shared";

export type KbEntry = { intent: string; sheet: string; text: string };

export function searchKb(kb: KbEntry[], query: string, limit = 3): KbEntry[] {
  const words = normalizeVi(query).split(" ").filter(w => w.length > 1);
  return kb
    .map(e => { const t = normalizeVi(`${e.intent} ${e.text}`); return { e, score: words.filter(w => t.includes(w)).length }; })
    .filter(x => x.score >= Math.min(2, words.length))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit).map(x => x.e);
}

export function kbAsPromptText(kb: KbEntry[]): string {
  return kb.map(e => `### ${e.intent}\n${e.text}`).join("\n\n");
}
