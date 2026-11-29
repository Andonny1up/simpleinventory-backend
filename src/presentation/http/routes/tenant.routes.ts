import { Router } from "express";
import { TenantController } from "../controllers/tenant.controller";
import { requirePlatformAuth, AuthenticatedRequest } from "../middlewares/auth-middleware";
import { PlatformSettingsService } from "../../../services/platform-settings-service";

export function createTenantRouter(): Router {
  const router = Router();

  // Configuración global de plataforma (Modo Mantenimiento)
  router.get("/platform/settings", requirePlatformAuth, async (_req, res) => {
    try {
      const settings = await PlatformSettingsService.getSettings(true);
      res.json({ success: true, data: settings });
    } catch (err: any) {
      res.status(500).json({ success: false, error: { message: err?.message || "Error al leer configuración" } });
    }
  });

  router.put("/platform/settings", requirePlatformAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { maintenanceMode, maintenanceMessage } = req.body || {};
      if (typeof maintenanceMode !== "boolean") {
        return res.status(400).json({
          success: false,
          error: { message: "El campo maintenanceMode (booleano) es obligatorio" },
        });
      }
      const updated = await PlatformSettingsService.updateSettings({
        maintenanceMode,
        maintenanceMessage,
        updatedByEmail: req.platformAdmin?.email || null,
      });
      res.json({ success: true, data: updated });
    } catch (err: any) {
      res.status(500).json({ success: false, error: { message: err?.message || "Error al guardar configuración" } });
    }
  });

  router.post("/platform/tenants", requirePlatformAuth, TenantController.createTenant);
  router.get("/platform/tenants", requirePlatformAuth, TenantController.listTenants);
  router.put("/platform/tenants/:id/status", requirePlatformAuth, TenantController.updateTenantStatus);

  // Gestión de usuarios y contraseñas de un Tenant por parte del PlatformAdmin
  router.post(
    "/platform/tenants/:id/users",
    requirePlatformAuth,
    TenantController.createTenantUser
  );
  router.put(
    "/platform/tenants/:id/users/:userId/password",
    requirePlatformAuth,
    TenantController.resetTenantUserPassword
  );

  return router;
}
