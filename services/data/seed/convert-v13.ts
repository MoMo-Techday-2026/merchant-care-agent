// One-time, offline: turns the team's v13 master CSV (read as data only) into m4b30.json, the 30 merchants the A/B/C golden test scores.
// Run from the repo root: npx tsx services/data/seed/convert-v13.ts ../merchant-master-data-30-v13.csv
import { readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { MASTER_FIELDS, type MasterData, type MasterValue, type MasterValues } from "@mca/shared";

const OUT = new URL("./m4b30.json", import.meta.url);
const BLANK = /^(|chưa có dữ liệu|không áp dụng.*|chưa có ghi chú)$/i;
const STORE = /(?:^| · )(CH-[\w-]+): /g; // store-code boundary; values may themselves contain " · "
const Meta = z.object({ id: z.string().regex(/^M4B-[\w-]+$/), source: z.enum(["Minh họa", "Đăng ký từ form"]), createdAt: z.string().datetime() });

/** RFC 4180: quoted fields, "" escapes, LF or CRLF. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(c => c.trim()));
}

/** "CH-1: x · CH-2: y" → {CH-1: x, CH-2: y}; undefined for a plain value. */
function perStore(v: string): Map<string, string> | undefined {
  const m = [...v.matchAll(STORE)];
  if (m[0]?.index !== 0) return undefined;
  return new Map(m.map((x, i) => [x[1], v.slice(x.index + x[0].length, m[i + 1]?.index ?? v.length)]));
}

function num(v: string, header: string): number {
  const t = v.replace(/%$/, "");
  const n = Number(/^-?\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, "") : t.replace(",", "."));
  if (!Number.isFinite(n)) throw new Error(`${header}: not a number: ${v}`);
  return n;
}

function convert(csv: string): { id: string; source: MasterData["source"]; createdAt: string; master: MasterData }[] {
  const [head, ...body] = parseCsv(csv.replace(/^﻿/, ""));
  const fields = new Map(MASTER_FIELDS.map(f => [`Nhóm ${f.group} · ${f.label}${f.unit ? ` (${f.unit})` : ""}`, f]));
  for (const h of head) if (!fields.has(h) && !["MID", "Nguồn hồ sơ", "Thời điểm tạo"].includes(h)) throw new Error(`unmapped header: ${h}`);
  const col = (cells: string[], h: string) => (cells[head.indexOf(h)] ?? "").trim();
  return body.map((cells, i) => {
    const meta = Meta.parse({ id: col(cells, "MID"), source: col(cells, "Nguồn hồ sơ"), createdAt: col(cells, "Thời điểm tạo") });
    const stores = col(cells, "Nhóm 1 · Mã cửa hàng").split(" · ").filter(Boolean).map(code => ({ code, data: { storeCode: code } as MasterValues }));
    const profile: MasterValues = {};
    head.forEach((h, j) => {
      const f = fields.get(h);
      if (!f || f.key === "mid" || f.key === "storeCode") return;
      const value = (v: string): MasterValue | undefined => {
        const t = v.trim().replace(/^'/, "");
        return BLANK.test(t) ? undefined : f.unit || f.key === "storeCount" ? num(t, h) : t;
      };
      const raw = (cells[j] ?? "").trim(), split = perStore(raw);
      if (split) for (const code of split.keys()) if (!stores.some(s => s.code === code)) throw new Error(`${meta.id} ${h}: unknown store ${code}`);
      if (f.scope === "merchant") {
        if (split) throw new Error(`${meta.id} ${h}: merchant field split per store`);
        const v = value(raw);
        if (v !== undefined) profile[f.key] = v;
      } else for (const s of stores) {
        const v = value(split ? split.get(s.code) ?? "" : raw);
        if (v !== undefined) s.data[f.key] = v;
      }
    });
    if (profile.phone !== undefined) profile.phone = `0900002${String(i + 1).padStart(3, "0")}`; // privacy: never ship the source numbers
    return { ...meta, master: { source: meta.source, createdAt: meta.createdAt, profile, stores } };
  }).sort((a, b) => a.id.localeCompare(b.id));
}

const path = process.argv[2];
if (!path) throw new Error("usage: npx tsx services/data/seed/convert-v13.ts <v13.csv>");
const rows = convert(readFileSync(path, "utf8"));
writeFileSync(OUT, JSON.stringify(rows, null, 1) + "\n");
console.log(`wrote ${rows.length} merchants → ${OUT.pathname}`);
