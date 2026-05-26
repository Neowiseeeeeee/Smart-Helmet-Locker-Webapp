import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import { getClientErrorStatus } from "../../domain/errors.js";

export function errorHandler(error: unknown, _request: Request, response: Response, _next: NextFunction) {
  if (error instanceof z.ZodError) {
    const issue = error.issues[0];
    const path = issue?.path?.length ? `${issue.path.join(".")}: ` : "";
    response.status(400).json({ message: `${path}${issue?.message || "Invalid request"}` });
    return;
  }

  if (error instanceof Error) {
    const clientStatus = getClientErrorStatus(error);
    if (clientStatus) {
      response.status(clientStatus).json({ message: error.message });
      return;
    }

    console.error("[api] unexpected error", error);
  } else {
    console.error("[api] unexpected non-error", error);
  }

  response.status(500).json({ message: "Request failed. Please try again." });
}
