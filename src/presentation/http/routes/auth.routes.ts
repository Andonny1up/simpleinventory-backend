import { Router } from "express";
import { AuthController } from "../controllers/auth.controller";
import { requireTenantAuth } from "../middlewares/auth-middleware";

export function createAuthRouter(): Router {
  const router = Router();

  router.post("/platform/auth/login", AuthController.loginPlatformAdmin);
  router.post("/auth/login", AuthController.loginTenantUser);
  router.get("/auth/me", requireTenantAuth, AuthController.getMe);

  return router;
}
