import { Router } from "express";
import { AuditController } from "../controllers/audit.controller";
import { requireTenantAuth, requirePermission } from "../middlewares/auth-middleware";

export function createAuditRouter(): Router {
  const router = Router();

  router.use(requireTenantAuth);

  // Consulta de logs de auditoría (para dueños y administradores)
  router.get("/", requirePermission("read_audit_logs"), AuditController.listLogs);

  return router;
}
