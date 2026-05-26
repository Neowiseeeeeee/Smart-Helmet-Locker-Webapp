import type { Request, Response } from "express";
import { openRealtimeStream } from "../../infrastructure/realtime/sse.js";

export async function openPublicStream(request: Request, response: Response) {
  const cleanup = openRealtimeStream(response, "public");
  request.on("close", cleanup);
  response.on("close", cleanup);
}

export async function openAdminStream(request: Request, response: Response) {
  const cleanup = openRealtimeStream(response, "admin");
  request.on("close", cleanup);
  response.on("close", cleanup);
}
