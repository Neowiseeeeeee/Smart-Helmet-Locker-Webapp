import express from "express";
import { asyncRoute } from "../../app/middlewares/asyncRoute.js";
import * as edgeController from "./edge.controller.js";

export function createEdgeRoutes() {
  const router = express.Router();
  router.get("/edge/status", asyncRoute(edgeController.getStatus));
  return router;
}

