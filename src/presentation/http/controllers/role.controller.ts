import { Response } from "express";
import { AuthenticatedRequest } from "../middlewares/auth-middleware";
import { RoleService } from "../../../services/role-service";

export class RoleController {
  static async listPermissions(_req: AuthenticatedRequest, res: Response) {
    try {
      const perms = await RoleService.listPermissions();
      res.json({ success: true, data: perms });
    } catch (err: any) {
      res.status(500).json({ success: false, error: { message: err.message } });
    }
  }

  static async listRoles(req: AuthenticatedRequest, res: Response) {
    try {
      const roles = await RoleService.listRoles(req.tenantId!);
      res.json({ success: true, data: roles });
    } catch (err: any) {
      res.status(500).json({ success: false, error: { message: err.message } });
    }
  }

  static async getRole(req: AuthenticatedRequest, res: Response) {
    try {
      const role = await RoleService.getRoleWithPermissions(
        req.tenantId!,
        String(req.params.id)
      );
      if (!role) {
        return res.status(404).json({ success: false, error: { message: "Rol no encontrado" } });
      }
      res.json({ success: true, data: role });
    } catch (err: any) {
      res.status(500).json({ success: false, error: { message: err.message } });
    }
  }

  static async createRole(req: AuthenticatedRequest, res: Response) {
    try {
      const { name, description, permissionTags, permissionIds } = req.body;
      if (!name) {
        return res.status(400).json({
          success: false,
          error: { message: "El nombre del rol es obligatorio" },
        });
      }
      const role = await RoleService.createRole(req.tenantId!, {
        name,
        description,
        permissionTags,
        permissionIds,
      });
      res.status(201).json({ success: true, data: role });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }

  static async updateRole(req: AuthenticatedRequest, res: Response) {
    try {
      const updated = await RoleService.updateRole(
        req.tenantId!,
        String(req.params.id),
        req.body
      );
      res.json({ success: true, data: updated });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }

  static async deleteRole(req: AuthenticatedRequest, res: Response) {
    try {
      await RoleService.deleteRole(req.tenantId!, String(req.params.id));
      res.json({ success: true, data: { message: "Rol eliminado correctamente" } });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }
}
