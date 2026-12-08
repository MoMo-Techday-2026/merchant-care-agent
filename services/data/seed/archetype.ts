import { readFileSync } from "node:fs";
import type { MasterData } from "@mca/shared";

export interface M4bRow { id: string; source: MasterData["source"]; createdAt: string; master: MasterData }

/** Source sample ids/notes carry sample markers ("DEMO-WL-4A", "WALLET-DEMO-0004", "Mẫu demo: …"), rewritten on seed to read like real records. No scored field changes:
 * ids are not signals, and the Sale-note keywords model v2 scores (P6: "tự sử dụng", "người nhà", …) survive the rewrite. */
const prodLike = (v: string) => v.replace(/^Mẫu demo:\s*(.)/u, (_, c: string) => c.toUpperCase()).replace(/DEMO/g, "MM26");
const clean = <T>(o: T): T => JSON.parse(JSON.stringify(o), (_, v) => (typeof v === "string" ? prodLike(v) : v));

/** The 30 v13 rows (v13 CSV, converted by convert-v13.ts), with the sample wording above rewritten. */
export const m4b30 = (): M4bRow[] => clean(JSON.parse(readFileSync(new URL("./m4b30.json", import.meta.url), "utf8")));
export const ARCHETYPE_ROW = { A: "M4B-000004", B: "M4B-000026", C: "M4B-000017" } as const;

/** Group of each of our 32 merchants under the pre-v13 rules (overrides ignored). Their master data is copied from the v13 archetype of that group so v13 keeps the group. */
export const ARCHETYPE_OF: Readonly<Record<string, "A" | "B" | "C">> = {
  "M-H00001": "B", "M-H00002": "A", "M-H00003": "C", "M-H00004": "B", "M-H00005": "B", "M-000001": "B", "M-000002": "A", "M-000003": "C", "M-000004": "B", "M-000005": "B", "M-000006": "C", "M-000007": "B",
  "M-000008": "B", "M-000009": "B", "M-000010": "B", "M-000011": "A", "M-000012": "B", "M-000013": "C", "M-000014": "A", "M-000015": "C", "M-000016": "A", "M-000017": "C",
  "M-000018": "C", "M-000019": "A", "M-000020": "A", "M-000021": "B", "M-000022": "A", "M-000023": "A", "M-000024": "B", "M-000025": "B", "M-000026": "A", "M-000027": "C",
  "M-000028": "A", "M-000029": "C" };

const INDUSTRY: Record<string, string> = { FNB: "Ăn uống", GROCERY: "Tạp hóa", RETAIL: "Bán lẻ", SERVICE: "Dịch vụ", BEAUTY: "Làm đẹp" };
const CHANNEL = { in_app: "Tự mua in-app", sale: "Qua Sale", marketplace: "Đại lý" } as const;
let rows: M4bRow[] | undefined; // read once per process: the seed calls masterFor 32 times per reset

const AGE_YEAR = 2026; // ages as of the v13 snapshot
/** Our 33 addresses are one string ("12 Võ Văn Tần, Q.3, TP.HCM") without a ward: the ward comes from the district. */
const WARD: Readonly<Record<string, string>> = { "Q.3": "Phường Võ Thị Sáu", "Q.7": "Phường Tân Phú", "Bình Thạnh": "Phường 25", "Phú Nhuận": "Phường 7", "Thủ Đức": "Phường Linh Chiểu", "Cầu Giấy": "Phường Dịch Vọng", "Hải Châu": "Phường Hải Châu I", "Q.10": "Phường 2" };
/** Archetype master data re-labelled with the merchant's own identity: name/phone/address, ids (wallet, store, serial, SIM), age and the DNC guardrail.
 * Only identity and unscored fields change, so the archetype's label holds. */
export function masterFor(group: "A" | "B" | "C", who: { id: string; storeName: string; ownerName: string; phone: string; province: string; district: string; address: string; industry: string;
  purchaseChannel: "in_app" | "sale" | "marketplace"; serial?: string; model?: string; connection?: "SIM" | "WIFI"; birthYear?: number; doNotCall: boolean }, patch: MasterData["stores"][number]["data"] = {}): MasterData {
  const { createdAt: _, ...m } = (rows ??= m4b30()).find(r => r.id === ARCHETYPE_ROW[group])!.master; // values are primitives: the spreads below copy them
  const { ward: _w, street: _s, houseNumber: _h, serial: _sn, model: _md, simId: _si, ...data } = m.stores[0].data, { ownerAge: _a, ...profile } = m.profile;
  const [, houseNumber, street] = /^(\S+)\s+([^,]+)/.exec(who.address) ?? [];
  Object.assign(data, { storeCode: `CH-${who.id}`, storeName: who.storeName, province: who.province, district: who.district, address: who.address,
    ...(WARD[who.district] && { ward: WARD[who.district] }), ...(street && { houseNumber, street }),
    ...(who.serial && { serial: who.serial, model: who.model }), ...(who.connection === "SIM" && { simId: `SIM-${who.id}` }), industry: INDUSTRY[who.industry] ?? who.industry, purchaseChannel: CHANNEL[who.purchaseChannel] }, patch);
  return { ...m, source: "Minh họa", profile: { ...profile, ownerName: who.ownerName, phone: who.phone, walletId: `WALLET-${who.id}`, storeCount: 1,
    ...(who.birthYear && { ownerAge: AGE_YEAR - who.birthYear }), doNotContact: who.doNotCall ? "Có" : "Không" },
    stores: [{ code: `CH-${who.id}`, data }] };
}
