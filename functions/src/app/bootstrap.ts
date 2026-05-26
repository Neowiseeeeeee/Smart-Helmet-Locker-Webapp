import type { NextFunction, Request, Response } from "express";
import { ensureDefaultAdmin, ensureSeedData, shouldAutoCreateDefaultAdmin } from "../lib/seed.js";
import { syncProjections } from "../services/projection.service.js";

let bootstrapPromise: Promise<void> | null = null;

export async function ensureBootstrap() {
  if (!bootstrapPromise) {
    bootstrapPromise = (async () => {
      await ensureSeedData();
      if (shouldAutoCreateDefaultAdmin()) {
        await ensureDefaultAdmin();
      }
      await syncProjections();
    })();
  }

  await bootstrapPromise;
}

export async function bootstrapMiddleware(_request: Request, _response: Response, next: NextFunction) {
  await ensureBootstrap();
  next();
}
