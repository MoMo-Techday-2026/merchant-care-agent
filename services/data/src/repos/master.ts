import { MASTER_FIELDS, normalizeVi } from "@mca/shared";
import type { MasterKey, MasterRow, MasterValue, MerchantProfile } from "@mca/shared";
import { rows, type Ctx } from "./ctx.js";
import { phoneQuery } from "../pii.js";

const NONE = "Chưa có dữ liệu";
const fmt = (v: MasterValue | undefined): string =>
  v == null || v === "" ? NONE : typeof v === "number" ? v.toLocaleString("vi-VN") : typeof v === "boolean" ? (v ? "Có" : "Không") : v;

export function masterRepo(ctx: Ctx, list: () => MerchantProfile[]) {
  const masked = () => new Map(rows<{ id: string; m: string | null }>(ctx.db, "SELECT id, phone_masked AS m FROM merchants").map(r => [r.id, r.m ?? ""]));

  function toRow(p: MerchantProfile, phoneMasked: string): MasterRow {
    const md = p.master, seg = p.segment;
    const base = { id: p.id, storeName: p.storeName, source: md?.source ?? null, group: seg?.group ?? "C", band: seg?.band ?? null, provisional: seg?.provisional ?? false, phoneMasked } as const;
    const none = Object.fromEntries(MASTER_FIELDS.map(f => [f.key, NONE])) as Record<MasterKey, string>;
    if (!md) return { ...base, values: none, stores: [] };
    // Derived keys come from the merchant record, not the JSON; the live flag wins over master_data for doNotContact.
    const derived = (k: MasterKey): string | undefined =>
      k === "mid" ? p.id : k === "phone" ? phoneMasked : k === "doNotContact" ? fmt(p.flags.doNotCall)
      : k === "walletId" ? (typeof md.profile.walletId === "string" ? "••••" + md.profile.walletId.slice(-4) : NONE)
      : k === "ownerAge" ? (md.profile.ownerAge != null ? "Chưa dùng (chờ pháp chế)" : NONE)
      // the live device state (a reset or SIM renewal by the bot shows here as on Merchant 360); no speaker delivered yet keeps the stored "Chưa có loa"
      : k === "connectivity" && p.lifecycle.deliveredAt ? (p.device.soundboxOnline ? "Đang kết nối" : "Mất kết nối") : undefined;
    const cell = (k: MasterKey, scope: string, data?: Record<string, MasterValue | undefined>) => derived(k) ?? fmt(scope === "store" ? data?.[k] : md.profile[k]);
    const stores = md.stores.map(s => ({ code: s.code, values: Object.fromEntries(MASTER_FIELDS.map(f => [f.key, cell(f.key, f.scope, s.data)])) as Record<MasterKey, string> }));
    const values = Object.fromEntries(MASTER_FIELDS.map(f => [f.key, f.scope === "store" && stores.length > 1 && derived(f.key) === undefined
      ? stores.map(s => `${s.code}: ${s.values[f.key]}`).join(" · ") : stores[0]?.values[f.key] ?? cell(f.key, f.scope)])) as Record<MasterKey, string>;
    return { ...base, values, stores };
  }

  return {
    page(o: { q?: string; source?: string; group?: string; page: number; size: number }) {
      const ph = masked(), q = o.q ? normalizeVi(o.q) : "", byPhone = o.q ? phoneQuery(o.q) : undefined;
      const all = list().filter(p => (!o.source || p.master?.source === o.source) && (!o.group || p.segment?.group === o.group)
        && (!q || [p.id, p.storeName, p.ownerName, p.district].some(s => normalizeVi(s).includes(q)) || !!byPhone?.(p.phone)));
      return { items: all.slice((o.page - 1) * o.size, o.page * o.size).map(p => toRow(p, ph.get(p.id) ?? "")), total: all.length, page: o.page, size: o.size };
    },
  };
}
