import type { Request, Response } from "express";
import * as publicLockerService from "../../services/public-locker.service.js";
import { keypadCharacterSchema, legacyKeypadInputSchema, lockerParamsSchema } from "./public.schemas.js";

export async function listLockers(_request: Request, response: Response) {
  response.json(await publicLockerService.listLockers());
}

export async function getLockerDetail(request: Request, response: Response) {
  const params = lockerParamsSchema.parse(request.params);
  const detail = await publicLockerService.getLocker(params.service, params.locker);
  if (!detail) {
    response.status(404).json({ message: "Locker not found" });
    return;
  }

  response.json(detail);
}

export async function pushKeypadInput(request: Request, response: Response) {
  const rawTextBody = (request as Request & { rawTextBody?: string }).rawTextBody;
  const payload = request.body;
  const isObjectPayload = typeof payload === "object" && payload !== null && !Array.isArray(payload);
  const legacyPayload = typeof payload === "string" ? payload : typeof rawTextBody === "string" ? rawTextBody : String(payload ?? "");

  const value =
    isObjectPayload && "character" in payload
      ? keypadCharacterSchema.parse(payload).character
      : legacyKeypadInputSchema.parse(legacyPayload);

  await publicLockerService.publishKeypadInput(value);
  response.json({ ok: true, character: value, value });
}

export async function getLatestKeypadInput(_request: Request, response: Response) {
  response.json(await publicLockerService.getLatestKeypadInput());
}
