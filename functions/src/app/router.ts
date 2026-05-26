import express from "express";
import { createAdminRoutes } from "../modules/admin/admin.routes.js";
import { createAlertRoutes } from "../modules/alerts/alerts.routes.js";
import { createDevRoutes } from "../modules/dev/dev.routes.js";
import { createDeviceRoutes } from "../modules/device/device.routes.js";
import { createEdgeRoutes } from "../modules/edge/edge.routes.js";
import { createKioskRoutes } from "../modules/kiosk/kiosk.routes.js";
import { createPublicRoutes } from "../modules/public/public.routes.js";
import { createRealtimeRoutes } from "../modules/realtime/realtime.routes.js";
import { createSyncRoutes } from "../modules/sync/sync.routes.js";
import { createSystemRoutes } from "../modules/system/system.routes.js";

export function createApiRouter() {
  const router = express.Router();
  router.use(createSystemRoutes());
  router.use(createDevRoutes());
  router.use(createPublicRoutes());
  router.use(createKioskRoutes());
  router.use(createDeviceRoutes());
  router.use(createAlertRoutes());
  router.use(createAdminRoutes());
  router.use(createRealtimeRoutes());
  router.use(createEdgeRoutes());
  router.use(createSyncRoutes());
  return router;
}
