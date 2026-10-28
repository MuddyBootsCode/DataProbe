import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { proxy: { "/api": "http://127.0.0.1:3917" } },
  build: { outDir: "dist" },
});
