import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: "dist",
    target: "es2022",
    chunkSizeWarningLimit: 900,
  },
  server: {
    port: 5199,
    strictPort: true,
    proxy: { "/api": "http://127.0.0.1:8788" },
  },
});
