import express from "express";
import { asyncRoute } from "../../app/middlewares/asyncRoute.js";
import * as kioskController from "./kiosk.controller.js";

export function createKioskRoutes() {
  const router = express.Router();
  router.post("/kiosk/device-unlock", asyncRoute(kioskController.unlockKioskDevice));
  router.post("/kiosk/:service/:locker/checkout", asyncRoute(kioskController.startCheckout));
  router.post("/kiosk/:service/:locker/payment", asyncRoute(kioskController.applyPayment));
  router.post("/kiosk/:service/:locker/payment/close", asyncRoute(kioskController.closePayment));
  router.post("/kiosk/:service/:locker/confirm", asyncRoute(kioskController.confirmCheckout));
  router.post("/kiosk/:service/:locker/start", asyncRoute(kioskController.startService));
  router.post("/kiosk/:service/:locker/unlock", asyncRoute(kioskController.unlockLocker));
  router.post("/kiosk/:service/:locker/recover-pin", asyncRoute(kioskController.recoverPin));
  router.post("/kiosk/:service/:locker/recover-pin/verify", asyncRoute(kioskController.verifyRecoveryCode));
  router.post("/kiosk/:service/:locker/recover-pin/unlock", asyncRoute(kioskController.unlockWithRecoveryCode));
  router.post("/kiosk/:service/:locker/recover-pin/change-pin", asyncRoute(kioskController.changePinWithRecoveryCode));
  return router;
}
