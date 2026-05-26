import type { IncomingHttpHeaders } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { DEFAULT_PROJECT_ID } from "./lib/layout.js";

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

loadEnvFile(path.join(functionsRoot, ".env"));
loadEnvFile(path.join(functionsRoot, ".env.local"));

const port = Number(process.env.API_PORT || 5001);
const host = process.env.API_HOST || "127.0.0.1";
const mode = (process.env.FUNCTIONS_LOCAL_MODE || "direct").toLowerCase();

function readProjectIdFromEnvFile(filePath: string) {
  if (!existsSync(filePath)) {
    return null;
  }

  const content = readFileSync(filePath, "utf8");
  const match = content.match(/^\s*VITE_FIREBASE_PROJECT_ID\s*=\s*["']?([^"'\r\n]+)["']?\s*$/m);
  return match?.[1]?.trim() || null;
}

function resolveProxyProjectId() {
  const envProjectId =
    process.env.VITE_FIREBASE_PROJECT_ID ||
    process.env.GOOGLE_CLOUD_PROJECT ||
    process.env.GCLOUD_PROJECT;

  if (envProjectId) {
    return envProjectId;
  }

  const workspaceRoot = path.resolve(sourceDir, "..", "..");
  const localEnvProjectId =
    readProjectIdFromEnvFile(path.join(workspaceRoot, ".env.local")) ||
    readProjectIdFromEnvFile(path.join(workspaceRoot, ".env.production")) ||
    readProjectIdFromEnvFile(path.join(workspaceRoot, ".env.example"));

  return localEnvProjectId || DEFAULT_PROJECT_ID;
}

const proxyProjectId = resolveProxyProjectId();
const proxyTargetBase = (process.env.FUNCTIONS_LOCAL_PROXY_TARGET || `https://us-central1-${proxyProjectId}.cloudfunctions.net`)
  .trim()
  .replace(/\/$/, "");

function buildForwardHeaders(headers: IncomingHttpHeaders) {
  const result = new Headers();

  for (const [key, value] of Object.entries(headers)) {
    if (!value) {
      continue;
    }

    const lower = key.toLowerCase();
    if (lower === "host" || lower === "content-length" || lower === "connection") {
      continue;
    }

    if (Array.isArray(value)) {
      for (const item of value) {
        result.append(key, item);
      }
      continue;
    }

    result.set(key, value);
  }

  return result;
}

function setResponseHeaders(response: express.Response, headers: Headers) {
  headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (lower === "transfer-encoding" || lower === "content-encoding" || lower === "connection") {
      return;
    }

    response.setHeader(key, value);
  });
}

async function startDirectMode() {
  const { app } = await import("./index.js");
  app.listen(port, host, () => {
    console.log(`[functions:local] mode=direct listening on http://${host}:${port}`);
  });
}

async function startProxyMode() {
  const app = express();
  app.use(express.raw({ type: "*/*", limit: "2mb" }));

  app.all("/api*", async (request, response) => {
    const targetUrl = `${proxyTargetBase}${request.originalUrl}`;

    try {
      const upstream = await fetch(targetUrl, {
        method: request.method,
        headers: buildForwardHeaders(request.headers),
        body:
          request.method === "GET" || request.method === "HEAD"
            ? undefined
            : Buffer.isBuffer(request.body)
              ? new Uint8Array(request.body)
              : new Uint8Array(0)
      });

      response.status(upstream.status);
      setResponseHeaders(response, upstream.headers);
      const payload = Buffer.from(await upstream.arrayBuffer());
      response.send(payload);
    } catch (error) {
      console.error("[functions:local proxy] upstream error", error);
      response.status(502).json({ message: "Upstream API unavailable" });
    }
  });

  app.listen(port, host, () => {
    console.log(`[functions:local] mode=proxy listening on http://${host}:${port}`);
    console.log(`[functions:local] projectId ${proxyProjectId}`);
    console.log(`[functions:local] proxy target ${proxyTargetBase}`);
  });
}

if (mode === "direct") {
  startDirectMode().catch((error) => {
    console.error("[functions:local] failed to start direct mode", error);
    process.exitCode = 1;
  });
} else {
  startProxyMode().catch((error) => {
    console.error("[functions:local] failed to start proxy mode", error);
    process.exitCode = 1;
  });
}
