import { DEFAULT_PROJECT_ID } from "../domain/layout.js";

export const DEFAULT_ALLOWED_ORIGINS = [
  "http://127.0.0.1:5173",
  "http://localhost:5173",
  "http://127.0.0.1:5000",
  "http://localhost:5000"
];

export function getEnvAllowedOrigins() {
  const envOrigins = (process.env.CORS_ALLOWED_ORIGINS || "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);

  const projectOrigins = DEFAULT_PROJECT_ID
    ? [
        `https://${DEFAULT_PROJECT_ID}.web.app`,
        `https://${DEFAULT_PROJECT_ID}.firebaseapp.com`
      ]
    : [];

  return new Set([
    ...DEFAULT_ALLOWED_ORIGINS,
    ...projectOrigins,
    ...envOrigins
  ]);
}
