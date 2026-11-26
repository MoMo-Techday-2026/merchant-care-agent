import { defineConfig } from "vitest/config";
export default defineConfig({ test: { env: { DB_PATH: ":memory:" }, include: ["shared/src/**/*.test.ts", "services/*/src/**/*.test.ts", "seed/**/*.test.ts", "web/src/**/*.test.ts", "hub/src/**/*.test.ts"], exclude: ["**/node_modules/**", "hub/src/lib/**", "hub/src/mocks/**", "hub/src/services/**"] } });
