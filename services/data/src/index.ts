import { envNum } from "@mca/shared";
import { aiOrchestrator, aiThreshold, aiUrgency, createDataApp } from "./app.js";
import { openDb } from "./db.js";

process.on("unhandledRejection", e => console.error("unhandledRejection", e)); // a stray async throw must not exit the only instance
const accessCode = process.env.ACCESS_CODE, internalToken = process.env.INTERNAL_TOKEN;
if (!accessCode) throw new Error("ACCESS_CODE is required");
if (!internalToken) throw new Error("INTERNAL_TOKEN is required");
const app = createDataApp({ db: openDb(), accessCode, internalToken, adminCode: process.env.ADMIN_CODE, dailyCap: envNum(process.env.DAILY_CAP, 1500), perMinute: envNum(process.env.PER_MINUTE, 120), trustProxyHops: process.env.TRUST_PROXY_HOPS === "2" ? 2 : 1,
  orchestrate: process.env.AI_URL ? aiOrchestrator(process.env.AI_URL, internalToken) : undefined,
  urgency: process.env.AI_URL ? aiUrgency(process.env.AI_URL, internalToken) : undefined,
  // kill switches: THRESHOLD_TRIGGER=off stops new proposals, THRESHOLD_AGENT=off keeps template rationales
  threshold: { trigger: process.env.THRESHOLD_TRIGGER !== "off", agent: process.env.THRESHOLD_AGENT === "off" || !process.env.AI_URL ? undefined : aiThreshold(process.env.AI_URL, internalToken) } });
const port = Number(process.env.PORT ?? 8081);
app.listen(port, () => console.log("data listening", port));
