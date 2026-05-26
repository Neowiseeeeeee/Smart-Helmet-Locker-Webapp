import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";

function loadEnvFile(filePath: string) {
  if (!existsSync(filePath)) {
    return;
  }

  const content = readFileSync(filePath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }

    const separatorIndex = line.indexOf("=");
    if (separatorIndex <= 0) {
      continue;
    }

    const key = line.slice(0, separatorIndex).trim();
    if (!key || process.env[key] !== undefined) {
      continue;
    }

    let value = line.slice(separatorIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    process.env[key] = value;
  }
}

const sourceDir = path.dirname(fileURLToPath(import.meta.url));
const functionsRoot = path.resolve(sourceDir, "..");
const workspaceRoot = path.resolve(functionsRoot, "..");

loadEnvFile(path.join(functionsRoot, ".env"));
loadEnvFile(path.join(functionsRoot, ".env.edge"));
loadEnvFile(path.join(workspaceRoot, ".env.edge"));

process.env.HELMERRY_STORAGE_DRIVER ||= "json";
process.env.API_HOST ||= "0.0.0.0";
process.env.API_PORT ||= "8080";
process.env.MQTT_URL ||= "mqtt://127.0.0.1:1883";

const { createApp } = await import("./app/createApp.js");
const { startEdgeSyncWorker } = await import("./services/edge-sync.service.js");
const app = createApp();
const staticDir = path.join(workspaceRoot, "client", "dist", "public");
const indexPath = path.join(staticDir, "index.html");

if (existsSync(staticDir)) {
  app.use(express.static(staticDir));
  app.get("*", (request, response, next) => {
    if (request.path.startsWith("/api")) {
      next();
      return;
    }

    if (!existsSync(indexPath)) {
      next();
      return;
    }

    response.sendFile(indexPath);
  });
} else {
  console.warn(`[edge] frontend build not found at ${staticDir}`);
}

startEdgeSyncWorker();

const port = Number(process.env.API_PORT || 8080);
const host = process.env.API_HOST || "0.0.0.0";

app.listen(port, host, () => {
  console.log(`[edge] listening on http://${host}:${port}`);
  console.log(`[edge] storage=${process.env.HELMERRY_STORAGE_DRIVER} dataDir=${process.env.HELMERRY_DATA_DIR || "(default)"}`);
  console.log(`[edge] mqtt=${process.env.MQTT_URL || "(not configured)"}`);
});
