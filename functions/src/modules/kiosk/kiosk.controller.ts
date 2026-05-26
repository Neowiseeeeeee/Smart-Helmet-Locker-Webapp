import type { Request, Response } from "express";
import { getNumericPayload, parseService } from "../../domain/schemas/common.schemas.js";
import type { ServiceMode } from "../../domain/layout.js";
import * as kioskService from "../../services/kiosk.service.js";
import {
  checkoutSchema,
  closePaymentSchema,
  confirmSchema,
  kioskUnlockSchema,
  recoveryChangePinSchema,
  recoverySchema,
  recoveryVerifySchema,
  unlockSchema
} from "./kiosk.schemas.js";

export async function unlockKioskDevice(request: Request, response: Response) {
  const payload = kioskUnlockSchema.parse(request.body || {});
  const result = await kioskService.authorizeKioskDevice(payload.username, payload.password);
  response.json({
    ok: true,
    username: result.username
  });
}

export async function startCheckout(request: Request, response: Response) {
  const payload = checkoutSchema.parse(request.body || {});
  response.json(
    await kioskService.createCheckout(parseService(request.params.service), Number(request.params.locker), {
      helmetType: payload.helmetType,
      serviceMode: payload.serviceMode as ServiceMode | null
    })
  );
}

export async function applyPayment(request: Request, response: Response) {
  response.json(
    await kioskService.recordPayment(
      parseService(request.params.service),
      Number(request.params.locker),
      getNumericPayload(request.body)
    )
  );
}

export async function closePayment(request: Request, response: Response) {
  const payload = closePaymentSchema.parse(request.body || {});
  const result = await kioskService.closePaymentTransaction(
    parseService(request.params.service),
    Number(request.params.locker),
    payload.sessionId
  );
  response.json({
    ok: true,
    ...result
  });
}

export async function confirmCheckout(request: Request, response: Response) {
  const payload = confirmSchema.parse(request.body);
  await kioskService.confirmKioskCheckout(
    parseService(request.params.service),
    Number(request.params.locker),
    payload.sessionId,
    payload.phone,
    payload.pin
  );
  response.json({ ok: true });
}

export async function startService(request: Request, response: Response) {
  await kioskService.beginService(parseService(request.params.service), Number(request.params.locker));
  response.json({ ok: true });
}

export async function unlockLocker(request: Request, response: Response) {
  const payload = unlockSchema.parse(request.body);
  await kioskService.unlockKioskLocker(
    parseService(request.params.service),
    Number(request.params.locker),
    payload.pin,
    payload.phone,
    payload.sessionId
  );
  response.json({ ok: true });
}

export async function recoverPin(request: Request, response: Response) {
  const payload = recoverySchema.parse(request.body || {});
  const service = payload.service || parseService(request.params.service);
  const locker = payload.locker || Number(request.params.locker);
  await kioskService.sendPinRecovery({
    phone: payload.phone,
    service,
    locker
  });
  response.json({ ok: true });
}

export async function verifyRecoveryCode(request: Request, response: Response) {
  const payload = recoveryVerifySchema.parse(request.body || {});
  await kioskService.verifyRecoveryCode(
    parseService(request.params.service),
    Number(request.params.locker),
    payload.phone,
    payload.otp
  );
  response.json({ ok: true });
}

export async function unlockWithRecoveryCode(request: Request, response: Response) {
  const payload = recoveryVerifySchema.parse(request.body || {});
  await kioskService.unlockKioskLockerWithRecoveryCode(
    parseService(request.params.service),
    Number(request.params.locker),
    payload.phone,
    payload.otp
  );
  response.json({ ok: true });
}

export async function changePinWithRecoveryCode(request: Request, response: Response) {
  const payload = recoveryChangePinSchema.parse(request.body || {});
  await kioskService.changeKioskLockerPinWithRecoveryCode(
    parseService(request.params.service),
    Number(request.params.locker),
    payload.phone,
    payload.otp,
    payload.pin
  );
  response.json({ ok: true });
}
