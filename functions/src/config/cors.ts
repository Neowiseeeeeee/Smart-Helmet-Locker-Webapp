import { getEnvAllowedOrigins } from "./env.js";

const allowedOrigins = getEnvAllowedOrigins();

export function isAllowedOrigin(origin: string | undefined) {
  if (!origin) {
    return true;
  }

  return allowedOrigins.has(origin);
}

export function getAllowedOrigins() {
  return new Set(allowedOrigins);
}
