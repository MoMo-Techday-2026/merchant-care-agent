import { createApp } from "@mca/http";
import type { Db } from "./db.js";
import { registerPublic } from "./routes/public.js";
import { registerInternal } from "./routes/internal.js";

export interface DataDeps { db: Db; accessCode: string; internalToken: string; dailyCap?: number; perMinute?: number; trustProxyHops?: number; adminCode?: string }

export function createDataApp(d: DataDeps) {
  return createApp({
    accessCode: d.accessCode, trustProxyHops: d.trustProxyHops, dailyCap: d.dailyCap ?? 1500, perMinute: d.perMinute ?? 120, mount: "/api/v1", // no `llm`: data never spends Claude budget
    routes: r => registerPublic(r, d.db, d.adminCode), internal: r => registerInternal(r, d.db), internalToken: d.internalToken,
  });
}
