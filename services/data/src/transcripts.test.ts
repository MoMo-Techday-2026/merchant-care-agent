import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

type T = { id: string; lines: { role: string; text: string }[] };
const items: T[] = JSON.parse(readFileSync(new URL("../seed/transcripts.json", import.meta.url), "utf8"));
const LINES = 724; // line count before the A5 patch: none added or dropped

describe("replay transcripts", () => {
  it("63 items, 724 lines in total", () => {
    expect(items).toHaveLength(63);
    expect(items.reduce((n, t) => n + t.lines.length, 0)).toBe(LINES);
  });
  it("every opening is an agent line that discloses the AI", () => {
    for (const t of items) {
      expect(t.lines[0]?.role, t.id).toBe("agent");
      expect(t.lines[0]!.text, t.id).toMatch(/^Dạ em là Mai, trợ lý tổng đài tự động của MoMo[.,]/); // QC: disclosure first, like live calls
    }
  });
  it("no leftover old wording or doubled words", () => {
    const all = items.flatMap(t => t.lines.map(l => l.text));
    for (const bad of ["Moni", "trợ lý MoMo", "trợ lý chăm sóc merchant", "MoMo MoMo", ", ,"]) {
      expect(all.filter(x => x.includes(bad)), bad).toEqual([]);
    }
  });
});
