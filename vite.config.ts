import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";
import runtimeErrorOverlay from "@replit/vite-plugin-runtime-error-modal";

export default defineConfig(async ({ mode }) => {
  const envDir = path.resolve(import.meta.dirname, "..");
  const fileEnv = loadEnv(mode, envDir, "");
  const env = {
    ...fileEnv,
    ...Object.fromEntries(Object.entries(process.env).filter(([, value]) => typeof value === "string")),
  };
  const projectId = env.VITE_FIREBASE_PROJECT_ID || "helmerry-e57b1";
  const useEmulators = env.VITE_USE_FIREBASE_EMULATORS === "true";
  const liveHostingTarget = `https://${projectId}.web.app`;
  const emulatorFunctionsTarget = `http://127.0.0.1:5001/${projectId}/us-central1`;
  const proxyTarget =
    env.VITE_API_PROXY_TARGET ||
    (useEmulators
      ? emulatorFunctionsTarget
      : liveHostingTarget);

  return {
    envDir,
    plugins: [
      react(),
      runtimeErrorOverlay(),
      ...(process.env.NODE_ENV !== "production" &&
      process.env.REPL_ID !== undefined
        ? [
            await import("@replit/vite-plugin-cartographer").then((m) =>
              m.cartographer(),
            ),
            await import("@replit/vite-plugin-dev-banner").then((m) =>
              m.devBanner(),
            ),
          ]
        : []),
    ],
    resolve: {
      alias: {
        "@": path.resolve(import.meta.dirname, "client", "src"),
        "@shared": path.resolve(import.meta.dirname, "shared"),
        "@assets": path.resolve(import.meta.dirname, "attached_assets"),
      },
    },
    root: path.resolve(import.meta.dirname, "client"),
    build: {
      outDir: path.resolve(import.meta.dirname, "dist/public"),
      emptyOutDir: true,
    },
    server: {
      port: 5173,
      fs: {
        strict: true,
        deny: ["**/.*"],
      },
      proxy: {
        "/api": {
          target: proxyTarget,
          changeOrigin: true,
          timeout: 0,
          proxyTimeout: 0,
        },
      },
    },
  };
});
