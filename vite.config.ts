/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import { configDefaults } from "vitest/config";
import react from "@vitejs/plugin-react";
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { proxy: { "/api": "http://127.0.0.1:3917" } },
  build: { outDir: "dist" },
  // Node 25+ defines its own localStorage, undefined without a storage file, which hides jsdom's.
  test: {
    // .runtime holds git-ignored scratch copies of the checkout, stale tests included.
    exclude: [...configDefaults.exclude, ".runtime/**"],
    poolOptions: { forks: { execArgv: ["--no-experimental-webstorage"] } },
  },
});
