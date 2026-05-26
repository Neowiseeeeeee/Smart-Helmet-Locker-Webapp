import express from "express";
import { asyncRoute } from "../../app/middlewares/asyncRoute.js";
import * as publicController from "./public.controller.js";

export function createPublicRoutes() {
  const router = express.Router();
  router.get("/lockers", asyncRoute(publicController.listLockers));
  router.get("/lockers/:service/:locker", asyncRoute(publicController.getLockerDetail));
  router.get("/keypad/latest", asyncRoute(publicController.getLatestKeypadInput));
  router.post("/keypad", asyncRoute(publicController.pushKeypadInput));
  return router;
}
