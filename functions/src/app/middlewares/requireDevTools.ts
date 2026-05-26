import type { NextFunction, Request, Response } from "express";

function isDevToolsEnabled() {
  return (
    process.env.ENABLE_DEV_TOOLS === "true" ||
    process.env.FUNCTIONS_EMULATOR === "true" ||
    process.env.NODE_ENV !== "production"
  );
}

export function requireDevTools(_request: Request, response: Response, next: NextFunction) {
  if (!isDevToolsEnabled()) {
    response.status(404).json({ message: "Not found" });
    return;
  }

  next();
}
