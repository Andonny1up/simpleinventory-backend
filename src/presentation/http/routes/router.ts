import { Router } from "express";
import { prisma } from "../../../infrastructure/database/prisma-client";
import { createAuthRouter } from "./auth.routes";
import { createTenantRouter } from "./tenant.routes";
import { createSupplierRouter } from "./supplier.routes";
import { createProductRouter } from "./product.routes";
import { createMovementRouter } from "./movement.routes";
import { createEventRouter } from "./event.routes";
import { createReportRouter } from "./report.routes";
import { createScoutRouter } from "./scout.routes";
import { createAuditRouter } from "./audit.routes";
import { createRoleRouter } from "./role.routes";
import { createUserRouter } from "./user.routes";
import { ScoutController } from "../controllers/scout.controller";
import { requireTenantAuth, requirePermission } from "../middlewares/auth-middleware";
import { rejectDuringMaintenance } from "../middlewares/maintenance-middleware";
import { PlatformSettingsService } from "../../../services/platform-settings-service";

export function createRouter(): Router {
  const router = Router();

  // ─────────────────────────────────────────────────────────
  // HEALTH & ESTADO DE MANTENIMIENTO PÚBLICO
  // ─────────────────────────────────────────────────────────
  router.get("/health", async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({
        success: true,
        data: {
          status: "healthy",
          system: "SimpleInventory SaaS API v2.0",
          database: "connected (MySQL)",
        },
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: { message: err?.message } });
    }
  });

  router.get("/system/status", async (_req, res) => {
    try {
      const settings = await PlatformSettingsService.getSettings();
      res.json({
        success: true,
        data: {
          maintenanceMode: settings.maintenanceMode,
          maintenanceMessage: settings.maintenanceMessage,
          updatedAt: settings.updatedAt,
        },
      });
    } catch {
      res.json({
        success: true,
        data: { maintenanceMode: false, maintenanceMessage: null },
      });
    }
  });

  // Bloqueo global 503 para rutas de Tenant cuando el Modo Mantenimiento está activo
  // (deja pasar siempre /platform/*, /health y /system/status)
  router.use(rejectDuringMaintenance);

  // ─────────────────────────────────────────────────────────
  // MÓDULOS DE LA APLICACIÓN
  // ─────────────────────────────────────────────────────────
  // Autenticación (Platform Admin + Tenant Users)
  router.use("/", createAuthRouter());

  // Gestión de Tenants (SuperAdmin SaaS)
  router.use("/", createTenantRouter());

  // Roles y Permisos del Tenant
  router.use("/roles", createRoleRouter());

  // Usuarios del Tenant
  router.use("/users", createUserRouter());

  // Proveedores ("Proveedor Primero")
  router.use("/suppliers", createSupplierRouter());

  // Productos e Inventario
  router.use("/products", createProductRouter());

  // Movimientos & Kardex (Compras, Consumos, Kardex)
  router.use("/movements", createMovementRouter());

  // Eventos (1 a muchos con lotes/movimientos)
  router.use("/events", createEventRouter());

  // Reportes Ejecutivos y Analítica SQL en Servidor
  router.use("/reports", createReportRouter());

  // Módulo de Notas Rápidas y Comparador en Campo (Móvil)
  router.use("/scout", createScoutRouter());

  // Auditoría y Trazabilidad (Previene fraudes, registros de login, cambios y bajas)
  router.use("/audit-logs", createAuditRouter());

  // Alias retrocompatible para el comparador
  router.get(
    "/price-surveys",
    requireTenantAuth,
    requirePermission("read_price_survey"),
    ScoutController.getComparison
  );
  router.post(
    "/price-surveys",
    requireTenantAuth,
    requirePermission("create_price_survey"),
    ScoutController.createNote
  );

  return router;
}
