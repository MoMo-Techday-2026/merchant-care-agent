import type { RequestHandler } from "express";

// shortcut: per-minute windows live in instance memory (each instance counts its own); the daily spend caps that must hold across instances are in the data DB (spend table).
export function guard(o: { accessCode: string; perMinute: number; dailyCap: number; llm?: RegExp; costly?: RegExp; costPerMinute?: number }): RequestHandler {
  const minute = new Map<string, { n: number; at: number }>(), cost = new Map<string, { n: number; at: number }>();
  let day = { n: 0, date: new Date().toDateString() };
  /** +1 in the IP's 60 s window; true = over `max`. */
  const over = (m: Map<string, { n: number; at: number }>, ip: string, now: number, max: number) => {
    const w = m.get(ip), cur = w && now - w.at < 60_000 ? w : { n: 0, at: now };
    m.set(ip, cur);
    return ++cur.n > max;
  };
  return (req, res, next) => {
    if (req.header("x-access-code") !== o.accessCode) return res.status(401).json({ error: "access_code" });
    const now = Date.now(); const ip = req.ip ?? "unknown";
    const limited = req.path !== "/tts" && req.method !== "GET"; // per-minute: not /tts (R26: one request per spoken sentence), not GET (portal polling, P9)
    const llm = !!o.llm && req.method === "POST" && o.llm.test(req.path);     // daily cap = Claude spend only
    if (limited && over(minute, ip, now, o.perMinute)) return res.status(429).json({ error: "rate_limit" });
    // routes that spend money (call start and turns, voice out, voice in, one-shot AI text) share their own per-IP window, /tts included
    if (o.costly && req.method === "POST" && o.costly.test(req.path) && over(cost, ip, now, o.costPerMinute ?? Infinity)) return res.status(429).json({ error: "rate_limit" });
    if (day.date !== new Date().toDateString()) day = { n: 0, date: new Date().toDateString() };
    if (llm && ++day.n > o.dailyCap) return res.status(429).json({ error: "daily_cap" });
    next();
  };
}
