import { Router } from "express";
import { UserController } from "../controllers/user.controller";
import { requireTenantAuth, requirePermission } from "../middlewares/auth-middleware";

export function createUserRouter(): Router {
  const router = Router();

  router.use(requireTenantAuth);

  router.get("/", requirePermission("read_users"), UserController.listUsers);
  router.post("/", requirePermission("create_users"), UserController.createUser);
  router.put("/:id", requirePermission("edit_users"), UserController.updateUser);
  router.put("/:id/status", requirePermission("edit_users"), UserController.updateUserStatus);
  router.delete("/:id", requirePermission("delete_users"), UserController.deleteUser);

  router.get(
    "/:id/direct-permissions",
    requirePermission("read_users", "edit_users", "edit_roles"),
    UserController.getDirectPermissions
  );
  router.put(
    "/:id/direct-permissions",
    requirePermission("edit_users", "edit_roles"),
    UserController.setDirectPermissions
  );

  return router;
}
