import { Router } from "express";
import { ProductController } from "../controllers/product.controller";
import { requireTenantAuth, requirePermission } from "../middlewares/auth-middleware";

export function createProductRouter(): Router {
  const router = Router();

  router.use(requireTenantAuth);

  // Listar y detalle
  router.get("/", requirePermission("read_inventory"), ProductController.listProducts);
  router.get("/:id", requirePermission("read_inventory"), ProductController.getProductById);

  // Creación de producto (con o sin compra inicial, desde Proveedor o desde Catálogo)
  router.post(
    "/",
    requirePermission("create_inventory"),
    ProductController.createQuickWithPurchase
  );
  router.post(
    "/quick-with-purchase",
    requirePermission("create_inventory"),
    ProductController.createQuickWithPurchase
  );
  // Alias compatible con TAREAS_BACKEND.md
  router.post(
    "/with-initial-purchase",
    requirePermission("create_inventory"),
    ProductController.createQuickWithPurchase
  );

  // Edición y baja
  router.put("/:id", requirePermission("edit_inventory"), ProductController.updateProduct);
  router.delete("/:id", requirePermission("delete_inventory"), ProductController.deleteProduct);

  // Gestión de Proveedor Principal y Secundarios
  router.put(
    "/:id/primary-supplier",
    requirePermission("edit_inventory"),
    ProductController.changePrimarySupplier
  );
  router.patch(
    "/:id/primary-supplier",
    requirePermission("edit_inventory"),
    ProductController.changePrimarySupplier
  );
  router.post(
    "/:id/suppliers",
    requirePermission("edit_inventory"),
    ProductController.linkSupplier
  );
  router.delete(
    "/:id/suppliers/:supplierId",
    requirePermission("edit_inventory"),
    ProductController.unlinkSupplier
  );

  return router;
}
