import type { Request, Response } from "express";
import { DEFAULT_PROJECT_ID } from "../../domain/layout.js";
import { shouldAutoCreateDefaultAdmin } from "../../lib/seed.js";

export async function getHealth(_request: Request, response: Response) {
  response.json({
    ok: true,
    projectId: DEFAULT_PROJECT_ID,
    defaultAdminBootstrap: shouldAutoCreateDefaultAdmin()
  });
}
