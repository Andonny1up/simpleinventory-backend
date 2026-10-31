import { Router } from "express";
import { TenantController } from "../controllers/tenant.controller";
import { requirePlatformAuth } from "../middlewares/auth-middleware";

export function createTenantRouter(): Router {
  const router = Router();

  router.post("/platform/tenants", requirePlatformAuth, TenantController.createTenant);
  router.get("/platform/tenants", requirePlatformAuth, TenantController.listTenants);

  return router;
}
