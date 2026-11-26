import type { RequestHandler } from "express";

export const internalAuth = (token: string): RequestHandler => (req, res, next) =>
  token && req.header("x-internal-token") === token ? next() : res.status(401).json({ error: "internal_token" });
