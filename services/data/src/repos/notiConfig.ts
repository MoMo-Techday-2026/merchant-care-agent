import type { DatabaseSync } from "node:sqlite";
import type { NotiWaveInput } from "@mca/shared";
import { row } from "./ctx.js";

/** Cấu hình › Tin nhắn chăm sóc, stored apart from the rules object (the rules form flattens nested objects): settings row key 'noti' = { waves: { <trigger>: NotiWaveInput } }.
 * Kept free of other repo imports: the send path (schedules) reads it, the Noti repo writes it. */
export const NOTI_SETTINGS_KEY = "noti";
export type NotiOverrides = Partial<Record<string, Omit<NotiWaveInput, "trigger">>>;
export interface StoredNoti { waves: NotiOverrides; updatedAt: string | null; updatedBy: string | null }

/** One statement. A missing or unreadable row = no overrides (every wave on, default text, global wait). */
export function readNoti(db: DatabaseSync): StoredNoti {
  const s = row<{ value: string; updatedAt: string; updatedBy: string }>(db, "SELECT value, updated_at AS updatedAt, updated_by AS updatedBy FROM settings WHERE key = ?", NOTI_SETTINGS_KEY);
  if (!s) return { waves: {}, updatedAt: null, updatedBy: null };
  try { return { waves: (JSON.parse(s.value) as { waves?: NotiOverrides }).waves ?? {}, updatedAt: s.updatedAt, updatedBy: s.updatedBy }; }
  catch { return { waves: {}, updatedAt: s.updatedAt, updatedBy: s.updatedBy }; }
}
