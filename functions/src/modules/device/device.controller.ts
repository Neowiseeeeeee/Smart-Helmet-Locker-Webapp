import type { Request, Response } from "express";
import * as deviceService from "../../services/device.service.js";
import {
  deviceDoorCloseSchema,
  deviceDoneSchema,
  devicePaymentSchema,
  deviceRetrievedSchema,
  deviceTelemetrySchema
} from "./device.schemas.js";

export async function applyPayment(request: Request, response: Response) {
  const payload = devicePaymentSchema.parse(request.body || {});
  const result = await deviceService.recordDevicePayment(payload.amount);
  response.json({
    ok: true,
    ...result
  });
}

export async function applyTelemetry(request: Request, response: Response) {
  const payload = deviceTelemetrySchema.parse(request.body || {});
  const result = await deviceService.updateDeviceTelemetry(payload);
  response.json({
    ok: true,
    duplicate: result.duplicate
  });
}

export async function applyDone(request: Request, response: Response) {
  const payload = deviceDoneSchema.parse(request.body || {});
  const result = await deviceService.markDeviceDone(payload.slot);
  response.json({
    ok: true,
    duplicate: result.duplicate
  });
}

export async function applyDoorClose(request: Request, response: Response) {
  const payload = deviceDoorCloseSchema.parse(request.body || {});
  const result = await deviceService.markDoorClosed(payload);
  response.json({
    ok: true,
    duplicate: result.duplicate
  });
}

export async function applyRetrieved(request: Request, response: Response) {
  const payload = deviceRetrievedSchema.parse(request.body || {});
  const result = await deviceService.markDeviceRetrieved(payload.slot);
  response.json({
    ok: true,
    duplicate: result.duplicate
  });
}
