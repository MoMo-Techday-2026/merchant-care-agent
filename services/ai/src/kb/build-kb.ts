import * as XLSX from "xlsx";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { KbEntry } from "./search.js";
import { KB_TIERS, sanitizeKb } from "./tiers.js";

// Source is an internal spreadsheet outside the repo; the output kb.json is gitignored.
const src = process.argv[2] ?? fileURLToPath(new URL("../../../../../Moni GTM — GT Review.xlsx", import.meta.url));
const wb = XLSX.read(readFileSync(src));
const kb: KbEntry[] = [];
for (const sheet of wb.SheetNames) {
  if (sheet === "Hướng dẫn") continue;
  const rows = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sheet], { header: 1, blankrows: false, defval: "" });
  const cell = (r: unknown[], i: number) => String(r[i] ?? "").trim();
  const intent = rows.map(r => r.join(" ")).join("\n").match(/slug: ([\w-]+)/)?.[1] ?? sheet;
  const tier = KB_TIERS[intent];
  if (tier === undefined) throw new Error(`sheet ${sheet}: slug ${intent} chưa có tier`);
  if (tier === "exclude") continue;
  const h = rows.findIndex(r => cell(r, 0) === "ID");
  if (h < 0) throw new Error(`sheet ${sheet}: không thấy dòng tiêu đề ID`);
  const head = rows[h].map(c => String(c).trim());
  const col = (n: string) => { const i = head.indexOf(n); if (i < 0) throw new Error(`sheet ${sheet}: thiếu cột ${n}`); return i; };
  const [cK, cQ, cA] = [col("Kịch bản"), col("Câu hỏi mẫu"), col("Câu trả lời")];
  const cL = head.indexOf("Loại");
  // Chỉ lấy §4 (kịch bản + câu hỏi mẫu + câu trả lời); bỏ taxonomy §1–§2, versioning §5 (tên người, commit), cột prod config/nguồn/ảnh.
  for (const r of rows.slice(h + 1)) {
    const id = cell(r, 0); if (!/^[A-Z]+-\d+$/.test(id)) continue;
    // Analysis rows need analytics tools we lack. Inline sheets keep theirs: today's prompt bytes (cache, R31) and get_recent_transactions covers them.
    if (tier === "search" && cL >= 0 && cell(r, cL) === "Analysis") continue;
    kb.push({ intent, sheet, text: sanitizeKb(`${id} · ${cell(r, cK)}\nHỏi mẫu: ${cell(r, cQ)}\nTrả lời: ${cell(r, cA)}`), tier });
  }
}
const out = new URL("./kb.json", import.meta.url);
writeFileSync(out, JSON.stringify(kb, null, 2));
const chars = (t: string) => kb.filter(e => e.tier === t).reduce((n, e) => n + e.text.length, 0);
for (const t of ["inline", "search"]) console.log(`KB ${t}: ${kb.filter(e => e.tier === t).length} kịch bản, ${new Set(kb.filter(e => e.tier === t).map(e => e.intent)).size} intents, ${chars(t)} chars`);
console.log("→", fileURLToPath(out));
