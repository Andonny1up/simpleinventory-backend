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

  // Ruta raíz de bienvenida
  app.get("/", (_req, res) => {
    res.json({
      success: true,
      message: "🚀 SimpleInventory SaaS API está en línea",
      version: "2.0.0",
      health: "/api/health",
    });
  });

  // Alias para /health en la raíz
  app.get("/health", (_req, res) => {
    res.redirect("/api/health");
  });

  app.use("/api", createRouter());

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
