import express from "express";
import { guard, openAccess, type PhoneGuard } from "./guard.js";
import { internalAuth } from "./internal.js";

export { internalAuth, openAccess, type PhoneGuard };
export interface AppDeps {
  accessCode: string; dailyCap: number; perMinute: number; trustProxyHops?: number;
  /** requests without the access code pass (openAccess: OPEN_ACCESS=1 on a Vercel preview or production); rate limits still apply */
  open?: boolean;
  /** "/api/v1" (data) or "/api/ai" (ai) */
  mount: string; routes?: (r: express.Router) => void;
  /** daily-cap routes (Claude spend); omit for services that never call the LLM */
  llm?: RegExp;
  /** routes that cost money per request (Claude, Google voice): their own per-IP limit of `costPerMinute` POSTs a minute */
  costly?: RegExp; costPerMinute?: number;
  /** service-to-service API at /internal/v1: x-internal-token only, no access code, no per-minute limit */
  internal?: (r: express.Router) => void; internalToken?: string;
  /** the live phone's session access (guard.ts PhoneGuard); absent = the phone is off */
  phone?: PhoneGuard;
}

export function createApp(d: AppDeps) {
  const app = express();
  app.disable("x-powered-by"); // do not advertise the framework
  app.use((_q, s, next) => { s.set({ "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer" }); next(); });
  app.set("trust proxy", d.trustProxyHops ?? 1); // deployment sets the number of trusted proxy hops
  // exact paths only: guard matches req.path literally, so /api/x/ or /api/X must not reach a handler uncounted
  app.set("strict routing", true); app.set("case sensitive routing", true);
  app.use(express.json({ limit: "1mb" }));
  app.get("/healthz", (_q, s) => s.json({ ok: true }));
  if (d.internal) {
    const r = express.Router({ strict: true, caseSensitive: true });
    d.internal(r);
    app.use("/internal/v1", internalAuth(d.internalToken ?? ""), r);
  }
  const api = express.Router({ strict: true, caseSensitive: true });
  api.use(guard(d));
  d.routes?.(api);
  app.use(d.mount, api);
  app.use(d.mount, (_q, s) => s.status(404).json({ error: "not_found" }));
  return app;
}
