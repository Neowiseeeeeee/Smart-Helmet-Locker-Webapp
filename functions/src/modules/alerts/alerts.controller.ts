import type { Request, Response } from "express";
import { getParamString } from "../../domain/schemas/common.schemas.js";
import * as alertService from "../../services/alert.service.js";
import { alertSchema } from "./alerts.schemas.js";

export async function createAlert(request: Request, response: Response) {
  const payload = alertSchema.parse(request.body);
  const id = await alertService.createUserAlert(payload);
  response.status(201).json({ id });
}

export async function listAlerts(_request: Request, response: Response) {
  response.json(await alertService.listUserAlerts());
}

export async function acknowledgeAlert(request: Request, response: Response) {
  await alertService.acknowledgeUserAlert(getParamString(request.params.id));
  response.json({ ok: true });
}
