import type { RequestHandler } from "express";

// shortcut: bộ đếm in-memory, đúng với 1 instance Cloud Run (max-instances=1); nhiều instance thì chuyển sang Redis/Firestore.
export function guard(o: { accessCode: string; perMinute: number; dailyCap: number; llm?: RegExp }): RequestHandler {
  const minute = new Map<string, { n: number; at: number }>();
  let day = { n: 0, date: new Date().toDateString() };
  return (req, res, next) => {
    if (req.header("x-access-code") !== o.accessCode) return res.status(401).json({ error: "access_code" });
    const now = Date.now(); const ip = req.ip ?? "unknown";
    const limited = req.path !== "/tts" && req.method !== "GET"; // per-minute: not /tts (R26), not GET (portal polling, P9)
    const llm = !!o.llm && req.method === "POST" && o.llm.test(req.path);     // daily cap = Claude spend only
    const w = minute.get(ip); const cur = w && now - w.at < 60_000 ? w : { n: 0, at: now };
    if (limited && ++cur.n > o.perMinute) return res.status(429).json({ error: "rate_limit" });
    minute.set(ip, cur);
    if (day.date !== new Date().toDateString()) day = { n: 0, date: new Date().toDateString() };
    if (llm && ++day.n > o.dailyCap) return res.status(429).json({ error: "daily_cap" });
    next();
  };
}
