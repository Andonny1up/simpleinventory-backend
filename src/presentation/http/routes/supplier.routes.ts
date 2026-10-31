import { Router } from "express";
import { SupplierController } from "../controllers/supplier.controller";
import { requireTenantAuth, requirePermission } from "../middlewares/auth-middleware";

export function createSupplierRouter(): Router {
  const router = Router();

  router.use(requireTenantAuth);

  router.get("/", requirePermission("read_suppliers"), SupplierController.listSuppliers);
  router.get("/:id", requirePermission("read_suppliers"), SupplierController.getSupplierById);
  router.post("/", requirePermission("create_suppliers"), SupplierController.createSupplier);
  router.put("/:id", requirePermission("edit_suppliers"), SupplierController.updateSupplier);
  router.delete("/:id", requirePermission("delete_suppliers"), SupplierController.deleteSupplier);

  return router;
}
