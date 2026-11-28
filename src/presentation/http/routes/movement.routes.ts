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

  // Consulta de lote de entrada con stock en vivo para "Salida por Lote"
  router.get(
    "/batch/:batchCode",
    requirePermission("read_inventory", "adjust_stock_inventory", "create_inventory"),
    MovementController.getEntryBatchForExit
  );

  // Registro en Lote tipo Excel (Entradas y Salidas)
  router.post(
    "/batch-entry",
    requirePermission("create_inventory", "adjust_stock_inventory"),
    MovementController.recordBatchEntry
  );
  router.post(
    "/batch-exit",
    requirePermission("adjust_stock_inventory", "create_inventory"),
    MovementController.recordBatchExit
  );

  // Anulación de movimiento por Contra-Asiento con Candado de Stock
  router.post(
    "/:id/void",
    requirePermission("adjust_stock_inventory", "edit_inventory", "delete_inventory"),
    MovementController.voidMovement
  );

  return router;
}
