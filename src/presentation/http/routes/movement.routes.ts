import { Router } from "express";
import { MovementController } from "../controllers/movement.controller";
import { requireTenantAuth, requirePermission } from "../middlewares/auth-middleware";

export function createMovementRouter(): Router {
  const router = Router();

  router.use(requireTenantAuth);

  // Kardex
  router.get("/", requirePermission("read_inventory"), MovementController.getKardexMovements);
  router.get("/kardex", requirePermission("read_inventory"), MovementController.getKardexMovements);

  // Compras a productos existentes (CPP)
  router.post("/purchase", requirePermission("create_inventory"), MovementController.recordPurchase);

  // Consumo interno en cocina/restaurante
  router.post(
    "/consumption",
    requirePermission("adjust_stock_inventory"),
    MovementController.recordConsumption
  );

  return router;
}
