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
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes("node_modules")) return undefined;
            if (id.includes("@rjsf") || id.includes("ajv")) return "vendor-rjsf";
            if (id.includes("cronstrue")) return "vendor-cron";
            if (id.includes("markdown-it")) return "vendor-markdown";
            if (id.includes("@dnd-kit")) return "vendor-dnd";
            if (id.includes("cmdk")) return "vendor-cmdk";
            if (id.includes("@tanstack")) return "vendor-query";
            if (
              id.includes("react-hook-form") ||
              id.includes("@hookform") ||
              id.includes("/zod/") ||
              id.includes("\\zod\\")
            ) {
              return "vendor-forms";
            }
            if (id.includes("i18next")) return "vendor-i18n";
            if (id.includes("lucide-react")) return "vendor-icons";
            if (
              id.includes("node_modules/react-router") ||
              id.includes("node_modules\\react-router") ||
              id.includes("node_modules/react-dom") ||
              id.includes("node_modules\\react-dom") ||
              id.includes("node_modules/react/") ||
              id.includes("node_modules\\react\\")
            ) {
              return "vendor-react";
            }
            return undefined;
          },
        },
      },
    },
    server: {
      port: 3000,
      proxy: {
        "/api": { target: backendUrl, changeOrigin: true },
        "/host": { target: backendUrl, changeOrigin: true },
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
