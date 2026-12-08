import type { Request, RequestHandler } from "express";

// shortcut: per-minute windows live in instance memory (each instance counts its own); the daily spend caps that must hold across instances are in the data DB (spend table).
/** The live phone (/phone): no access code. `open` (the passcode screen) needs nothing; every other request carries x-phone-session, which `session` checks
 * (only the newest session is valid), and reaches only the routes `allow` lets through (403 elsewhere). Its own per-IP window: PHONE_PER_MINUTE requests. */
export interface PhoneGuard { session: (token: string) => "ok" | "replaced" | "expired"; allow: (req: Request) => boolean; open?: (req: Request) => boolean }
/** OPEN_ACCESS=1 lets requests in without the access code on a Vercel preview or production (never when VERCEL_ENV is unset, so local runs keep the code).
 * The phone session and the admin code (reset) are still checked. */
export const openAccess = (env: Record<string, string | undefined>) => env.OPEN_ACCESS === "1" && (env.VERCEL_ENV === "preview" || env.VERCEL_ENV === "production");
export const PHONE_PER_MINUTE = 150; // polling once a second (60) + a call's turns, voice in and voice out
export function guard(o: { accessCode: string; open?: boolean; perMinute: number; dailyCap: number; llm?: RegExp; costly?: RegExp; costPerMinute?: number; phone?: PhoneGuard }): RequestHandler {
  const minute = new Map<string, { n: number; at: number }>(), cost = new Map<string, { n: number; at: number }>(), phone = new Map<string, { n: number; at: number }>();
  let day = { n: 0, date: new Date().toDateString() };
  /** +1 in the IP's 60 s window; true = over `max`. */
  const over = (m: Map<string, { n: number; at: number }>, ip: string, now: number, max: number) => {
    const w = m.get(ip), cur = w && now - w.at < 60_000 ? w : { n: 0, at: now };
    m.set(ip, cur);
    return ++cur.n > max;
  };
  return (req, res, next) => {
    const now = Date.now(); const ip = req.ip ?? "unknown";
    if (req.header("x-access-code") !== o.accessCode && !(o.open && !req.header("x-phone-session"))) { // open: the phone still goes through its session check
      const p = o.phone, token = req.header("x-phone-session"), open = !!p?.open?.(req);
      if (!p || (!token && !open)) return res.status(401).json({ error: "access_code" });
      if (over(phone, ip, now, PHONE_PER_MINUTE)) return res.status(429).json({ error: "rate_limit" });
      if (!open) {
        const s = p.session(token!);
        if (s !== "ok") return res.status(401).json({ error: s === "replaced" ? "phone_replaced" : "phone_session" });
        if (!p.allow(req)) return res.status(403).json({ error: "phone_scope" });
        res.locals.phone = true;
      }
    }
    const limited = req.path !== "/tts" && req.method !== "GET"; // per-minute: not /tts (one request per spoken sentence), not GET (portal polling)
    const llm = !!o.llm && req.method === "POST" && o.llm.test(req.path);     // daily cap = Claude spend only
    if (limited && over(minute, ip, now, o.perMinute)) return res.status(429).json({ error: "rate_limit" });
    // routes that spend money (call start and turns, voice out, voice in, one-shot AI text) share their own per-IP window, /tts included
    if (o.costly && req.method === "POST" && o.costly.test(req.path) && over(cost, ip, now, o.costPerMinute ?? Infinity)) return res.status(429).json({ error: "rate_limit" });
    if (day.date !== new Date().toDateString()) day = { n: 0, date: new Date().toDateString() };
    if (llm && ++day.n > o.dailyCap) return res.status(429).json({ error: "daily_cap" });
    next();
  };
}
