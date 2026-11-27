import { createDataApp } from "./app.js";
import { demoClock } from "@mca/shared";
import { openDb } from "./db.js";

process.on("unhandledRejection", e => console.error("unhandledRejection", e)); // a stray async throw must not exit the only instance
const accessCode = process.env.ACCESS_CODE, internalToken = process.env.INTERNAL_TOKEN;
if (!accessCode) throw new Error("ACCESS_CODE is required");
if (!internalToken) throw new Error("INTERNAL_TOKEN is required");
const app = createDataApp({ db: openDb(undefined, demoClock()), accessCode, internalToken, adminCode: process.env.ADMIN_CODE, dailyCap: Number(process.env.DAILY_CAP ?? 1500), perMinute: Number(process.env.PER_MINUTE ?? 120), trustProxyHops: process.env.TRUST_PROXY_HOPS === "2" ? 2 : 1 });
const port = Number(process.env.PORT ?? 8081);
app.listen(port, () => console.log("data listening", port));
