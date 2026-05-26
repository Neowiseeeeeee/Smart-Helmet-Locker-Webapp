import express from "express";
import { asyncRoute } from "../../app/middlewares/asyncRoute.js";
import * as deviceController from "./device.controller.js";

export function createDeviceRoutes() {
  const router = express.Router();
  router.post("/device/payment", asyncRoute(deviceController.applyPayment));
  router.post("/device/telemetry", asyncRoute(deviceController.applyTelemetry));
  router.post("/device/doorclose", asyncRoute(deviceController.applyDoorClose));
  router.post("/device/done", asyncRoute(deviceController.applyDone));
  router.post("/device/retrieved", asyncRoute(deviceController.applyRetrieved));
  return router;
}
