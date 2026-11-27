// Vercel: one Node function serves both public APIs (/api/v1 → data app, /api/ai → ai app).
// The ai app reaches the data app's /internal/v1 API on an in-instance localhost port, never through the public URL.
// shortcut: SQLite in /tmp, locks and rate limits live per instance and reset on cold start; move to a shared DB/Redis if state must survive.
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createApp } from "@mca/http";
import { demoClock } from "@mca/shared";
import { createDataApp } from "../services/data/src/app.js";
import { openDb } from "../services/data/src/db.js";
import { LLM_ROUTES, registerRoutes } from "../services/ai/src/routes.js";
import { httpPort } from "../services/ai/src/dataPort.js";
import type { Llm } from "../services/ai/src/llm.js";

type Handler = (req: IncomingMessage, res: ServerResponse) => void;

export async function createHandler(o: { llm?: Llm; dbPath?: string } = {}): Promise<Handler> {
  process.on("unhandledRejection", e => console.error("unhandledRejection", e));
  const env = process.env, accessCode = env.ACCESS_CODE;
  if (!accessCode) throw new Error("ACCESS_CODE is required");
  const internalToken = env.INTERNAL_TOKEN || randomUUID(); // only this instance talks to its own /internal
  // trust proxy 1 (createApp default): Vercel overwrites x-forwarded-for with the client IP, so each judge gets their own rate-limit key.
  // Sized for ~10 judges: 60 writes/min per judge; 1000 Claude requests/day per instance (~10 judges × 10 calls × 10 requests).
  const limits = { accessCode, dailyCap: Number(env.DAILY_CAP ?? 1000), perMinute: Number(env.PER_MINUTE ?? 60) };
  const data = createDataApp({ db: openDb(o.dbPath ?? env.DB_PATH ?? "/tmp/mca.db", demoClock()), internalToken, adminCode: env.ADMIN_CODE || undefined, ...limits });
  const server = data.listen(0, "127.0.0.1");
  await once(server, "listening");
  server.unref();
  const port = httpPort(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, internalToken);
  const ai = createApp({ ...limits, mount: "/api/ai", llm: LLM_ROUTES, routes: r => registerRoutes(r, { llm: o.llm, port }) });
  return (req, res) => {
    const url = req.url ?? "";
    if (url.startsWith("/api/ai/")) return ai(req, res);
    if (url.startsWith("/api/v1/")) return data(req, res);
    res.writeHead(404, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "not_found" })); // /internal, /healthz: never public
  };
}

let ready: Promise<Handler> | undefined;
export default async function handler(req: IncomingMessage, res: ServerResponse) {
  (await (ready ??= createHandler()))(req, res);
}
