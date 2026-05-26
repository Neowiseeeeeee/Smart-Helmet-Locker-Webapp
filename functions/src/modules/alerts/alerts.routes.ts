import express from "express";
import { asyncRoute } from "../../app/middlewares/asyncRoute.js";
import { requireAdmin } from "../../app/middlewares/requireAdmin.js";
import * as alertsController from "./alerts.controller.js";

export function createAlertRoutes() {
  const router = express.Router();
  router.post("/alerts", asyncRoute(alertsController.createAlert));
  router.get("/alerts", requireAdmin, asyncRoute(alertsController.listAlerts));
  router.patch("/alerts/:id/acknowledge", requireAdmin, asyncRoute(alertsController.acknowledgeAlert));
  return router;
}
