import type { Response, Router } from "express";
import { z } from "zod";
import type { Db } from "../db.js";
import { HttpErr, rows } from "../repos/ctx.js";
import { WAVES } from "../repos/noti.js";
import { SPEAKER_MESSAGES } from "../repos/speakerConfig.js";

const By = z.string().trim().min(1).max(60);
const Wave = z.object({
  trigger: z.string().trim().min(1).max(40), enabled: z.boolean(), waitMinutes: z.number().int().min(1).max(10_080).nullable(), // ≤ 7 days, like inAppFollowupMinutes
  text: z.string().trim().min(5).max(120), ask: z.string().trim().min(5).max(120), yes: z.string().trim().min(2).max(24), no: z.string().trim().min(2).max(24),
}).strict();
const ConfigBody = z.object({ waves: z.array(Wave).min(1).max(WAVES.filter(w => w.configurable).length), reason: z.string().trim().min(3).max(300), by: By }).strict()
  .refine(b => new Set(b.waves.map(w => w.trigger)).size === b.waves.length, "one entry per wave");
const SpeakerBody = z.object({
  messages: z.array(z.object({ key: z.string().trim().min(1).max(40), selected: z.number().int().min(0).max(20) }).strict()).length(SPEAKER_MESSAGES.length),
  reason: z.string().trim().min(3).max(300), by: By,
}).strict();

/** Kênh tiếp cận › Thông báo + Cấu hình › Tin nhắn chăm sóc, behind the portal access code like PUT /settings (the audit row keeps who and why).
 * No route answers a notice: merchants tap in the MoMo app; here the seed and repos/noti.ts simulate() write the taps, and the page only reads them. */
export function registerNoti(r: Router, db: Db) {
  const { noti, speaker } = db.repos;
  const bad = (res: Response) => res.status(400).json({ error: "bad_request" });
  const write = (res: Response, op: () => unknown) => {
    try { return res.json(op()); }
    catch (e) { if (e instanceof HttpErr) return res.status(e.status).json({ error: e.code }); throw e; }
  };
  r.get("/noti/log", (req, res) => { const q = z.object({ days: z.coerce.number().int().min(1).max(30).default(14) }).safeParse(req.query); return q.success ? write(res, () => noti.log(q.data.days)) : bad(res); });
  r.get("/noti/config", (_q, res) => res.json(noti.config()));
  const admin = (by: string) => (by === "ADMIN" ? "ADMIN" : rows<{ role: string }>(db.raw, "SELECT role FROM users WHERE name = ? AND active = 1", by)[0]?.role) === "ADMIN";
  r.put("/noti/config", (req, res) => {
    const b = ConfigBody.safeParse(req.body); if (!b.success) return bad(res);
    if (!admin(b.data.by)) return res.status(403).json({ error: "forbidden" }); // fail closed: only Admin edits what merchants receive
    return write(res, () => noti.putConfig(b.data.waves, b.data.by, b.data.reason));
  });
  // Loa thông báo: sentence per message + play order; same Admin-only rule (merchants hear these)
  r.get("/noti/speaker", (_q, res) => res.json(speaker.config()));
  r.put("/noti/speaker", (req, res) => {
    const b = SpeakerBody.safeParse(req.body); if (!b.success) return bad(res);
    if (!admin(b.data.by)) return res.status(403).json({ error: "forbidden" });
    return write(res, () => speaker.put(b.data.messages, b.data.by, b.data.reason));
  });
}
