/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { proxy: { "/api": "http://127.0.0.1:3917" } },
  build: { outDir: "dist" },
  // Node 25+ defines its own localStorage, undefined without a storage file, which hides jsdom's.
  test: {
    poolOptions: { forks: { execArgv: ["--no-experimental-webstorage"] } },
  },
});
