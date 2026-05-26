import type { Request, Response } from "express";
import { getNumericPayload, getParamString, parseHelmetType, parsePricingService, parseService } from "../../domain/schemas/common.schemas.js";
import type { AdminRequest } from "../../app/middlewares/requireAdmin.js";
import * as adminService from "../../services/admin.service.js";
import * as alertService from "../../services/alert.service.js";
import * as kioskService from "../../services/kiosk.service.js";
import {
  attachAdminSessionCookie,
  clearAdminSessionCookie,
  loginAdminWithPassword,
  revokeAdminSessionById,
  updateAdminUsernameWithUid,
  updateAdminPasswordWithUid
} from "./admin-auth.service.js";
import {
  accountProfileUpdateSchema,
  adminLoginSchema,
  adminPasswordSchema,
  adminTransactionLogsExportQuerySchema,
  adminTransactionLogsQuerySchema,
  feedbackFormSettingsSchema,
  helmetTypeConfigSchema,
  helmetTypeCreateSchema,
  overdueChargeCapSchema,
  overdueChargePerCycleSchema,
  retrievalGracePeriodSchema,
  storingDurationSchema,
  transactionLogRetentionSchema
} from "./admin.schemas.js";

export async function login(request: Request, response: Response) {
  const payload = adminLoginSchema.parse(request.body);
  const session = await loginAdminWithPassword(payload.username, payload.password);
  attachAdminSessionCookie(request, response, session.token, session.expiresAt);
  response.json(session);
}

export async function getSession(request: AdminRequest, response: Response) {
  response.json({
    username: request.adminUser!.username || "admin"
  });
}

export async function logout(request: AdminRequest, response: Response) {
  await revokeAdminSessionById(request.adminUser!.sessionId!);
  clearAdminSessionCookie(request, response);
  response.json({ ok: true });
}

export async function getDashboard(_request: Request, response: Response) {
  response.json(await adminService.getDashboard());
}

export async function getAnalytics(_request: Request, response: Response) {
  response.json(await adminService.getAnalytics());
}

export async function getOperations(_request: Request, response: Response) {
  response.json(await adminService.getOperations());
}

export async function getMaintenance(_request: Request, response: Response) {
  response.json(await adminService.getMaintenance());
}

export async function getUsers(_request: Request, response: Response) {
  response.json(await adminService.getUsers());
}

export async function getContacts(_request: Request, response: Response) {
  response.json(await adminService.getContacts());
}

export async function getReports(_request: Request, response: Response) {
  response.json(await adminService.getReports());
}

export async function getAccount(request: AdminRequest, response: Response) {
  response.json({
    ...(await adminService.getAccount()),
    username: request.adminUser?.username || "admin"
  });
}

export async function getTransactionLogs(request: Request, response: Response) {
  const query = adminTransactionLogsQuerySchema.parse(request.query || {});
  response.json(
    await adminService.getCompletedTransactionLogs({
      page: query.page,
      pageSize: query.pageSize,
      mode: query.mode,
      phone: query.phone || undefined,
      lockerId: query.lockerId,
      from: query.from,
      to: query.to
    })
  );
}

export async function getTransactionLogsExport(request: Request, response: Response) {
  const query = adminTransactionLogsExportQuerySchema.parse(request.query || {});
  response.json(
    await adminService.getCompletedTransactionLogsExport({
      mode: query.mode,
      phone: query.phone || undefined,
      lockerId: query.lockerId,
      from: query.from,
      to: query.to
    })
  );
}

export async function resetTransactionLogs(request: AdminRequest, response: Response) {
  response.json(await adminService.resetTransactionLogs(request.adminUser!.uid));
}

export async function logAccountAction(request: AdminRequest, response: Response) {
  const action = typeof request.body?.action === "string" ? request.body.action : "Action";
  const target = typeof request.body?.target === "string" ? request.body.target : "admin";
  await adminService.createAdminLog(request.adminUser!.uid, action, target);
  response.json({ ok: true });
}

export async function updatePassword(request: AdminRequest, response: Response) {
  const payload = adminPasswordSchema.parse(request.body);
  await updateAdminPasswordWithUid(request.adminUser!.uid, payload.currentPassword, payload.newPassword);
  await adminService.createAdminLog(request.adminUser!.uid, "Password Change", "account");
  response.json({ ok: true });
}

export async function updateAccountProfile(request: AdminRequest, response: Response) {
  const payload = accountProfileUpdateSchema.parse(request.body);

  let username = request.adminUser!.username || "admin";
  if (typeof payload.username === "string") {
    username = await updateAdminUsernameWithUid(request.adminUser!.uid, payload.username);
  }

  if (typeof payload.contactName === "string" || typeof payload.contactPhone === "string") {
    await adminService.updateAdminContactProfile(
      {
        contactName: payload.contactName,
        contactPhone: payload.contactPhone
      },
      request.adminUser!.uid
    );
  }

  await adminService.createAdminLog(request.adminUser!.uid, "Update account profile", "account");
  response.json({ ok: true, username });
}

export async function setLockerEnabled(request: AdminRequest, response: Response) {
  await adminService.setAdminLockerEnabled(
    parseService(request.params.service),
    Number(request.params.locker),
    Boolean(getNumericPayload(request.body)),
    request.adminUser!.uid
  );
  response.json({ ok: true });
}

export async function openLocker(request: AdminRequest, response: Response) {
  await adminService.openAdminLocker(parseService(request.params.service), Number(request.params.locker), request.adminUser!.uid);
  response.json({ ok: true });
}

export async function endLockerSession(request: AdminRequest, response: Response) {
  response.json(
    await adminService.endAdminSession(parseService(request.params.service), Number(request.params.locker), request.adminUser!.uid)
  );
}

export async function extendLocker(request: AdminRequest, response: Response) {
  await kioskService.extendKioskLockerTime(
    parseService(request.params.service),
    Number(request.params.locker),
    getNumericPayload(request.body),
    request.adminUser!.uid
  );
  response.json({ ok: true });
}

export async function updateStoringDuration(request: AdminRequest, response: Response) {
  const payload = storingDurationSchema.parse(request.body);
  const minutes = typeof payload === "number" ? payload : payload.minutes;
  await adminService.updateAdminStoringDuration(minutes, request.adminUser!.uid);
  response.json({ ok: true });
}

export async function updateFeedbackFormSettings(request: AdminRequest, response: Response) {
  const payload = feedbackFormSettingsSchema.parse(request.body);
  await adminService.updateAdminFeedbackForm(payload.enabled, payload.feedbackFormUrl ?? payload.qrImageUrl, request.adminUser!.uid);
  response.json({ ok: true });
}

export async function updateOverdueChargeCap(request: AdminRequest, response: Response) {
  const payload = overdueChargeCapSchema.parse(request.body);
  const amount =
    typeof payload === "number"
      ? payload
      : "overdueChargeCapPhp" in payload
        ? payload.overdueChargeCapPhp
        : payload.amount;
  await adminService.updateAdminOverdueChargeCap(amount, request.adminUser!.uid);
  response.json({ ok: true });
}

export async function updateOverdueChargePerCycle(request: AdminRequest, response: Response) {
  const payload = overdueChargePerCycleSchema.parse(request.body);
  const amount =
    typeof payload === "number"
      ? payload
      : "overdueChargePerCyclePhp" in payload
        ? payload.overdueChargePerCyclePhp
        : payload.amount;
  await adminService.updateAdminOverdueChargePerCycle(amount, request.adminUser!.uid);
  response.json({ ok: true });
}

export async function updateRetrievalGracePeriod(request: AdminRequest, response: Response) {
  const payload = retrievalGracePeriodSchema.parse(request.body);
  let seconds: number;
  if (typeof payload === "number") {
    seconds = payload;
  } else if ("minutes" in payload) {
    seconds = Math.round(payload.minutes * 60);
  } else if ("retrievalGraceSeconds" in payload) {
    seconds = payload.retrievalGraceSeconds;
  } else {
    seconds = payload.seconds;
  }
  await adminService.updateAdminRetrievalGracePeriod(seconds, request.adminUser!.uid);
  response.json({ ok: true });
}

export async function updateTransactionLogRetention(request: AdminRequest, response: Response) {
  const payload = transactionLogRetentionSchema.parse(request.body);
  const days =
    typeof payload === "number"
      ? payload
      : "transactionLogRetentionDays" in payload
        ? payload.transactionLogRetentionDays
        : payload.days;
  response.json(await adminService.updateAdminTransactionLogRetentionDays(days, request.adminUser!.uid));
}

export async function updatePrice(request: AdminRequest, response: Response) {
  await adminService.updateAdminPrice(parsePricingService(request.params.service), getNumericPayload(request.body), request.adminUser!.uid);
  response.json({ ok: true });
}

export async function createHelmetType(request: AdminRequest, response: Response) {
  const payload = helmetTypeCreateSchema.parse(request.body);
  const dryingStage1Seconds =
    typeof payload.dryingStage1Minutes === "number" ? Math.max(60, Math.round(payload.dryingStage1Minutes * 60)) : undefined;
  const dryingStage2Seconds =
    typeof payload.dryingStage2Minutes === "number" ? Math.max(60, Math.round(payload.dryingStage2Minutes * 60)) : undefined;
  const dryingStage3Seconds =
    typeof payload.dryingStage3Minutes === "number" ? Math.max(60, Math.round(payload.dryingStage3Minutes * 60)) : undefined;

  response.json(
    await adminService.createAdminHelmetType(
      {
        id: payload.id,
        name: payload.name,
        dryingSeconds: Math.max(60, Math.round(payload.dryingMinutes * 60)),
        dryingStage1Seconds,
        dryingStage2Seconds,
        dryingStage3Seconds,
        cleaningSeconds: Math.max(60, Math.round(payload.cleaningMinutes * 60)),
        cleaningPrice: payload.cleaningPrice,
        enabled: payload.enabled
      },
      request.adminUser!.uid
    )
  );
}

export async function updateHelmetType(request: AdminRequest, response: Response) {
  const payload = helmetTypeConfigSchema.parse(request.body);
  const updates = {
    name: payload.name,
    dryingSeconds:
      typeof payload.dryingMinutes === "number" ? Math.max(60, Math.round(payload.dryingMinutes * 60)) : undefined,
    dryingStage1Seconds:
      typeof payload.dryingStage1Minutes === "number"
        ? Math.max(60, Math.round(payload.dryingStage1Minutes * 60))
        : undefined,
    dryingStage2Seconds:
      typeof payload.dryingStage2Minutes === "number"
        ? Math.max(60, Math.round(payload.dryingStage2Minutes * 60))
        : undefined,
    dryingStage3Seconds:
      typeof payload.dryingStage3Minutes === "number"
        ? Math.max(60, Math.round(payload.dryingStage3Minutes * 60))
        : undefined,
    cleaningSeconds:
      typeof payload.cleaningMinutes === "number" ? Math.max(60, Math.round(payload.cleaningMinutes * 60)) : undefined,
    cleaningPrice: payload.cleaningPrice,
    enabled: payload.enabled
  };
  await adminService.updateAdminHelmetDuration(
    parseHelmetType(request.params.helmetType),
    updates,
    request.adminUser!.uid
  );
  response.json({ ok: true });
}

export async function acknowledgeFault(request: Request, response: Response) {
  await alertService.acknowledgeSystemFault(getParamString(request.params.id));
  response.json({ ok: true });
}

export async function acknowledgeAlert(request: Request, response: Response) {
  await alertService.acknowledgeUserAlert(getParamString(request.params.id));
  response.json({ ok: true });
}

export async function openAllLockers(request: AdminRequest, response: Response) {
  await adminService.openEveryLocker(request.adminUser!.uid);
  response.json({ ok: true });
}

export async function clearAcknowledgedFaults(_request: Request, response: Response) {
  await alertService.clearAcknowledgedSystemFaults();
  response.json({ ok: true });
}
