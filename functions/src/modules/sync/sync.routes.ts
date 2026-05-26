import express from "express";
import { asyncRoute } from "../../app/middlewares/asyncRoute.js";
import * as syncController from "./sync.controller.js";

export function createSyncRoutes() {
  const router = express.Router();
  router.post("/sync/batch", asyncRoute(syncController.applyBatch));
  return router;
}

