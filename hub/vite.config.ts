import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// dev: same paths as the nginx gateway
export default defineConfig({ plugins: [react()], base: "/", server: { port: 5173, proxy: {
  "/api/ai": { target: "http://127.0.0.1:8082", changeOrigin: true },
  "/api/v1": { target: "http://127.0.0.1:8081", changeOrigin: true } } } });
