import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { generateMerchants } from "./generate.js";

const out = new URL("./merchants.json", import.meta.url);
writeFileSync(out, JSON.stringify(generateMerchants(new Date("2026-11-27T05:00:00Z")), null, 2));
console.log("wrote", fileURLToPath(out));
