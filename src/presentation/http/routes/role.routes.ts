import { Router } from "express";
import { RoleController } from "../controllers/role.controller";
import { requireTenantAuth, requirePermission } from "../middlewares/auth-middleware";

export function createRoleRouter(): Router {
  const router = Router();

  router.use(requireTenantAuth);

  // Catálogo maestro de permisos (para armar matriz de checkboxes en Roles y Permisos Especiales de Usuario)
  router.get(
    "/permissions",
    requirePermission("read_roles", "read_users", "edit_users"),
    RoleController.listPermissions
  );

  // CRUD de Roles
  router.get(
    "/",
    requirePermission("read_roles", "read_users", "create_users", "edit_users"),
    RoleController.listRoles
  );
  router.get(
    "/:id",
    requirePermission("read_roles", "read_users", "edit_users"),
    RoleController.getRole
  );
  router.post("/", requirePermission("create_roles"), RoleController.createRole);
  router.put("/:id", requirePermission("edit_roles"), RoleController.updateRole);
  router.delete("/:id", requirePermission("delete_roles"), RoleController.deleteRole);

  return router;
}
