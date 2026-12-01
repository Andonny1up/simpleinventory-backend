import { Router } from "express";
import { ReportController } from "../controllers/report.controller";
import { requireTenantAuth, requirePermission } from "../middlewares/auth-middleware";

export function createReportRouter(): Router {
  const router = Router();

  router.use(requireTenantAuth);

  // Reportes Ejecutivos, Valorización FIFO, Consolidados y Desglose Mensual (100% SQL agregado)
  router.get(
    "/overview",
    requirePermission("read_reports", "read_inventory"),
    ReportController.getOverview
  );

  // Reporte dedicado por Evento (estrictamente restringido a usuarios con permiso de Eventos)
  router.get(
    "/events/:eventId",
    requirePermission("read_events", "nav_events"),
    ReportController.getEventReport
  );

  return router;
}

