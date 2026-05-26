import cors from "cors";
import express from "express";
import { isAllowedOrigin } from "../config/cors.js";
import { bootstrapMiddleware } from "./bootstrap.js";
import { asyncRoute } from "./middlewares/asyncRoute.js";
import { errorHandler } from "./middlewares/errorHandler.js";
import { rawBodyParser } from "./middlewares/rawBodyParser.js";
import { securityHeaders } from "./middlewares/securityHeaders.js";
import { createApiRouter } from "./router.js";

export function createApp() {
  const app = express();
  const apiRouter = createApiRouter();

  app.disable("x-powered-by");
  app.use(
    cors({
      origin(origin, callback) {
        callback(null, isAllowedOrigin(origin));
      }
    })
  );
  app.use(rawBodyParser);
  app.use(securityHeaders);
  app.use(asyncRoute(bootstrapMiddleware));

  app.use(apiRouter);
  app.use("/api", apiRouter);
  app.use(errorHandler);

  return app;
}
