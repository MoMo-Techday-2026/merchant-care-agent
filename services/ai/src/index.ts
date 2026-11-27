import { createApp } from "@mca/http";
import { registerRoutes } from "./routes.js";
import { httpPort } from "./dataPort.js";

process.on("unhandledRejection", e => console.error("unhandledRejection", e)); // CR-A#1: a stray async throw must not exit the only instance
const accessCode = process.env.ACCESS_CODE, internalToken = process.env.INTERNAL_TOKEN;
if (!accessCode) throw new Error("ACCESS_CODE is required");
if (!internalToken) throw new Error("INTERNAL_TOKEN is required");
const port = httpPort(process.env.DATA_URL ?? "http://127.0.0.1:8081", internalToken);
const listenPort = Number(process.env.PORT ?? 8082);
const app = createApp({
  accessCode, dailyCap: Number(process.env.DAILY_CAP ?? 1500), perMinute: Number(process.env.PER_MINUTE ?? 120), trustProxyHops: process.env.TRUST_PROXY_HOPS === "2" ? 2 : 1, mount: "/api/ai",
  llm: /^\/(calls\/turn|merchant-sim|segment\/explain|incidents\/draft|calls\/[^/]+\/end)$/,
  routes: r => registerRoutes(r, { port }),
});
app.listen(listenPort, () => console.log("ai listening", listenPort));
