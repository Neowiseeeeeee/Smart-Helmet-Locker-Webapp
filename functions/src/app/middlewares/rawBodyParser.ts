import express from "express";
import type { NextFunction, Request, Response } from "express";

export const rawBodyParser = [
  express.text({ type: ["application/json", "application/*+json", "text/plain"], limit: "8kb" }),
  (request: Request, response: Response, next: NextFunction) => {
    if (typeof request.body !== "string") {
      next();
      return;
    }

    const rawBody = request.body.trim();
    (request as Request & { rawTextBody?: string }).rawTextBody = rawBody;
    if (!rawBody) {
      request.body = {};
      next();
      return;
    }

    const contentType = typeof request.headers["content-type"] === "string" ? request.headers["content-type"] : "";
    if (contentType.startsWith("text/plain")) {
      const numericValue = Number(rawBody);
      request.body = Number.isNaN(numericValue) ? rawBody : numericValue;
      next();
      return;
    }

    try {
      request.body = JSON.parse(rawBody);
      next();
    } catch (_error) {
      response.status(400).json({ message: "Invalid JSON" });
    }
  }
];
