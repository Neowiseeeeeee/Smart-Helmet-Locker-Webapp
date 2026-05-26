import type { Request, Response } from "express";
import * as cloudSyncService from "../../services/cloud-sync.service.js";

function readSyncSecret(request: Request) {
  const headerSecret = request.header("x-sync-secret");
  if (headerSecret) {
    return headerSecret;
  }

  const authorization = request.header("authorization") || "";
  return authorization.startsWith("Bearer ") ? authorization.slice("Bearer ".length).trim() : null;
}

export async function applyBatch(request: Request, response: Response) {
  response.json(await cloudSyncService.applySyncBatch(request.body || {}, readSyncSecret(request)));
}

