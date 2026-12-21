/// <reference types="vitest/config" />
import { fileURLToPath, URL } from "node:url";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const basePath = env.VITE_BASE_PATH || "/";
  const outDir = env.VITE_BUILD_OUT_DIR || "dist";
  const backendUrl = env.VITE_BACKEND_URL || "http://localhost:8000";

  return {
    base: basePath,
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url)),
      },
    },
    build: {
      outDir,
      emptyOutDir: true,
      sourcemap: false,
    },
    server: {
      port: 3000,
      proxy: {
        "/api": { target: backendUrl, changeOrigin: true },
        // Use regex boundaries so /flows and /files SPA routes are never hijacked
        "^/f/": { target: backendUrl, changeOrigin: true },
        "^/plugins/[^/]+/ui(?:/|$)": { target: backendUrl, changeOrigin: true },
      },
    },
    preview: {
      proxy: {},
    },
    test: {
      environment: "jsdom",
      globals: true,
      setupFiles: ["./src/test/setup.ts"],
      css: false,
    },
  };
});
