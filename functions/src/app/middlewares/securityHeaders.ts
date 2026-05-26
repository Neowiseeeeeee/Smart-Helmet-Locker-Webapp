import type { NextFunction, Request, Response } from "express";

export function securityHeaders(request: Request, response: Response, next: NextFunction) {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Pragma", "no-cache");
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "same-origin");
  next();
}
