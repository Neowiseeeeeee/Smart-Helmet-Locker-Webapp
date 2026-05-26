import express from "express";
import { asyncRoute } from "../../app/middlewares/asyncRoute.js";
import { requireDevTools } from "../../app/middlewares/requireDevTools.js";
import * as devController from "./dev.controller.js";

export function createDevRoutes() {
  const router = express.Router();

  router.use("/dev", requireDevTools);
  router.get("/dev", asyncRoute(devController.getDevTools));
  router.post("/dev/lockers/skip-interval", asyncRoute(devController.skipAllIntervals));
  router.post("/dev/lockers/:service/:locker/skip-interval", asyncRoute(devController.skipInterval));
  router.post("/dev/coins/mqtt", asyncRoute(devController.addCoinViaMqtt));
  router.post("/dev/data/clear", asyncRoute(devController.clearAllData));

  return router;
}
