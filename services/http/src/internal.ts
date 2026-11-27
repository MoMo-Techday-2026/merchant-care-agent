import { timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";

export function internalAuth(token: string): RequestHandler {
  const expected = Buffer.from(token);
  return (req, res, next) => {
    const provided = Buffer.from(req.header("x-internal-token") ?? "");
    if (expected.length && expected.length === provided.length && timingSafeEqual(expected, provided)) return next();
    return res.status(401).json({ error: "internal_token" });
  };
}
