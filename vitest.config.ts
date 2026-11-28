import { defineConfig } from "vitest/config";
export default defineConfig({ test: { env: { DB_PATH: ":memory:", TURSO_DATABASE_URL: "", SIM_TRAFFIC: "off", SIM_PACE: "off", REPLAY_ACTIVE: "0", FAST_OPENING: "off" }, include: ["shared/src/**/*.test.ts", "services/*/src/**/*.test.ts", "seed/**/*.test.ts", "hub/src/**/*.test.ts"], exclude: ["**/node_modules/**"] } });
