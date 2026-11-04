import { Router } from "express";
import { AuthController } from "../controllers/auth.controller";
import { requireTenantAuth, requirePlatformAuth } from "../middlewares/auth-middleware";

export function createAuthRouter(): Router {
  const router = Router();

  router.post("/platform/auth/login", AuthController.loginPlatformAdmin);
  router.get("/platform/auth/me", requirePlatformAuth, AuthController.getPlatformMe);

  router.post("/auth/login", AuthController.loginTenantUser);
  router.get("/auth/me", requireTenantAuth, AuthController.getMe);
  router.post("/auth/change-first-password", requireTenantAuth, AuthController.changeFirstPassword);
  router.post("/auth/change-password", requireTenantAuth, AuthController.changeOwnPassword);

  return router;
}
