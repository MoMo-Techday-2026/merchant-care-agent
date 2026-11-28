import { envNum } from "@mca/shared";
import express from "express";
import { createApp } from "@mca/http";
import { COSTLY_ROUTES, registerRoutes } from "./routes.js";
import { httpPort } from "./dataPort.js";

process.on("unhandledRejection", e => console.error("unhandledRejection", e)); // CR-A#1: a stray async throw must not exit the only instance
const accessCode = process.env.ACCESS_CODE, internalToken = process.env.INTERNAL_TOKEN;
if (!accessCode) throw new Error("ACCESS_CODE is required");
if (!internalToken) throw new Error("INTERNAL_TOKEN is required");
const port = httpPort(process.env.DATA_URL ?? "http://127.0.0.1:8081", internalToken);
const listenPort = Number(process.env.PORT ?? 8082);
const dailyCap = envNum(process.env.DAILY_CAP, 1500);
const internal = express.Router({ strict: true, caseSensitive: true }); // filled by registerRoutes (createApp mounts /internal/v1 before the public routes)
const app = createApp({ internalToken, internal: r => r.use(internal),
  accessCode, dailyCap, perMinute: envNum(process.env.PER_MINUTE, 120), costly: COSTLY_ROUTES, costPerMinute: envNum(process.env.COST_PER_MINUTE, 120), trustProxyHops: process.env.TRUST_PROXY_HOPS === "2" ? 2 : 1, mount: "/api/ai",
  routes: r => registerRoutes(r, { port, dailyCap, scheduleCap: envNum(process.env.SCHEDULE_DAILY_CAP, 300), ttsDailyChars: envNum(process.env.TTS_DAILY_CHARS, 200_000),
    sttDailySeconds: envNum(process.env.STT_DAILY_SECONDS, 3600), internal }),
});
app.listen(listenPort, () => console.log("ai listening", listenPort));
