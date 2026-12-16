import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Same path routing as the Caddy edge, so `VITE_USE_MOCKS=false pnpm dev` reaches the api and data-core that
// Backend/deploy/scripts/dev.sh runs on this machine, on one origin like production.
const apiTarget = process.env.DEV_API_URL ?? "http://127.0.0.1:3000";
const dataCoreTarget = process.env.DEV_DATA_CORE_URL ?? "http://127.0.0.1:8081";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": new URL("./src", import.meta.url).pathname } },
  server: {
    proxy: {
      "/api/export": dataCoreTarget,
      "/api/v1": apiTarget,
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    css: false,
  },
});
