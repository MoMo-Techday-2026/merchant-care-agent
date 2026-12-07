import { z } from "zod";
import { CONFIG, type RuleConfig, type SettingsView } from "@mca/shared";
import { row, run, type Ctx } from "./ctx.js";
import type { AuditRepo } from "./audit.js";

const int = (min: number, max: number) => z.number().int().min(min).max(max);
const sla = int(1, 10_080);
export const RuleConfigSchema = z.object({
  historyDays: int(30, 365),
  callWindow: z.object({ startHour: int(0, 23), endHour: int(0, 23), careEndHour: int(0, 23) })
    .refine(w => w.startHour < w.careEndHour && w.careEndHour <= w.endHour, "startHour < careEndHour <= endHour"),
  maxProactiveCalls30d: int(1, CONFIG.maxProactiveCalls30d),
  cadenceDays: z.object({ positive: int(1, 365), neutral: int(1, 365), negative: int(1, 365) }), negativeRetryDays: int(1, 365),
  sentiment: z.object({ windowDays: int(1, 365), latest: int(1, 10) }),
  amountHandoffThreshold: int(100_000, 50_000_000), maxCallMinutes: int(1, 30), lowConfidence: z.number().min(0).max(1), auditRatePct: int(0, 20),
  lifecycle: z.object({ mapReminderDays: int(0, 30), firstTxnCheckDays: int(0, 30), firstTxnFollowupDays: int(1, 30) }), recoveryPauseDays: int(0, 60), inAppFollowupMinutes: int(1, 10_080),
  recoveryWindowHours: z.object({ min: int(0, 720), max: int(0, 720) }).refine(w => w.min <= w.max, "min <= max"),
  anomaly: z.object({ simExpiringDays: int(0, 90), txnDropPct: int(1, 100), batteryLowPct: int(0, 100) }),
  slaMinutes: z.object({ CS_PAYMENT: sla, RISK: sla, CS: sla, RETENTION: sla, FO: sla, TELESALE: sla, INCIDENT_P1: sla }),
  urgentSlaMinutes: sla,
}) satisfies z.ZodType<RuleConfig>;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** Stored values win; keys added to CONFIG later fall back to its defaults. */
const merge = <T>(base: T, over: unknown): T => !isObj(base) || !isObj(over) ? ((over ?? base) as T)
  : Object.fromEntries(Object.entries(base).map(([k, v]) => [k, merge(v, over[k])])) as T;

export function settingsRepo({ db, now, tx }: Ctx, audit: AuditRepo) {
  const stored = () => row<{ value: string; updatedAt: string; updatedBy: string }>(db, "SELECT value, updated_at AS updatedAt, updated_by AS updatedBy FROM settings WHERE key = 'rules'");
  const get = (): RuleConfig => {
    const s = stored();
    if (!s) return CONFIG;
    const rules = merge(CONFIG, JSON.parse(s.value));
    return { ...rules, maxProactiveCalls30d: Math.min(rules.maxProactiveCalls30d, CONFIG.maxProactiveCalls30d) };
  };
  const view = (): SettingsView => { const s = stored(); return { rules: get(), updatedAt: s?.updatedAt ?? null, updatedBy: s?.updatedBy ?? null }; };
  return {
    get, view,
    /** Throws ZodError on invalid rules. Audit row carries the before/after JSON. */
    put(rules: unknown, by: string, reason: string): SettingsView {
      const next = RuleConfigSchema.parse(rules);
      tx(() => {
        const before = JSON.stringify(get());
        run(db, "INSERT INTO settings(key, value, updated_at, updated_by) VALUES('rules', ?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by",
          JSON.stringify(next), now().toISOString(), by);
        audit.add({ actor: by, entity: "settings", entityId: "rules", action: "settings_update", before, after: JSON.stringify(next), reason });
      });
      return view();
    },
  };
}
export type SettingsRepo = ReturnType<typeof settingsRepo>;
