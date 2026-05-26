import type { Request, Response } from "express";
import * as edgeSyncService from "../../services/edge-sync.service.js";

export async function getStatus(_request: Request, response: Response) {
  response.json(await edgeSyncService.getEdgeStatus());
}

