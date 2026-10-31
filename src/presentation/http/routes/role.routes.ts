import { Router } from "express";
import { RoleController } from "../controllers/role.controller";
import { requireTenantAuth, requirePermission } from "../middlewares/auth-middleware";

export function createRoleRouter(): Router {
  const router = Router();

  router.use(requireTenantAuth);

  // Catálogo maestro de permisos (para armar checkboxes en frontend)
  router.get("/permissions", requirePermission("read_roles"), RoleController.listPermissions);

  // CRUD de Roles
  router.get("/", requirePermission("read_roles"), RoleController.listRoles);
  router.post("/", requirePermission("create_roles"), RoleController.createRole);
  router.put("/:id", requirePermission("edit_roles"), RoleController.updateRole);
  router.delete("/:id", requirePermission("delete_roles"), RoleController.deleteRole);

  return router;
}
