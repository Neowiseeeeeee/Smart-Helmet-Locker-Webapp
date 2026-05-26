import express from "express";
import { asyncRoute } from "../../app/middlewares/asyncRoute.js";
import * as systemController from "./system.controller.js";

export function createSystemRoutes() {
  const router = express.Router();
  router.get("/health", asyncRoute(systemController.getHealth));
  return router;
}
