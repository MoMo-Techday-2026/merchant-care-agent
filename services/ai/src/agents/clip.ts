// Cut s to <= max chars at the last sentence end, else the last space; never mid-word.
export function clip(s: string, max: number): string {
  const t = s.trim();
  if (t.length <= max) return t;
  const head = t.slice(0, max + 1); // +1 so a boundary exactly at max counts
  const sent = Math.max(...[".", "!", "?", "…"].map(c => head.lastIndexOf(c, max - 1))); // end must sit within the first max chars
  if (sent > 0 && (sent === head.length - 1 || /\s/.test(head[sent + 1]))) return head.slice(0, sent + 1).trim();
  const sp = head.lastIndexOf(" ");
  const cut = (sp > 0 ? head.slice(0, sp) : t.slice(0, max)).trim();
  return cut.replace(/[\s,;:\-–—(]+$/, "");
}

// Same, budgeted in words (spec: speakerText ≤ 40 từ), then also clipped to max chars.
export function clipWords(s: string, words: number, max: number): string {
  const w = s.trim().split(/\s+/);
  return clip(w.length > words ? clip(w.slice(0, words).join(" "), max) : s, max);
}
