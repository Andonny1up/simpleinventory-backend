import { Router } from "express";
import { TenantController } from "../controllers/tenant.controller";
import { requirePlatformAuth } from "../middlewares/auth-middleware";

export function createTenantRouter(): Router {
  const router = Router();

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
