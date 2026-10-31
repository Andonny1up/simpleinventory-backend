import express from "express";
import cors from "cors";
import helmet from "helmet";
import { env } from "../../infrastructure/config/env";
import { createRouter } from "./routes/router";
import { errorHandler, notFoundHandler } from "./middlewares/http-middlewares";

export function createApp() {
  const app = express();

  app.use(helmet());
  app.use(cors({ origin: env.corsOrigins.includes("*") ? true : env.corsOrigins }));
  app.use(express.json({ limit: "250kb" }));

  app.use("/api", createRouter());

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
