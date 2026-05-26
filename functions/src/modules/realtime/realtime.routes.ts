import express from "express";
import { asyncRoute } from "../../app/middlewares/asyncRoute.js";
import { requireAdmin } from "../../app/middlewares/requireAdmin.js";
import * as realtimeController from "./realtime.controller.js";

export function createRealtimeRoutes() {
  const router = express.Router();
  router.get("/events/public", asyncRoute(realtimeController.openPublicStream));
  router.get("/admin/events", requireAdmin, asyncRoute(realtimeController.openAdminStream));
  return router;
}
