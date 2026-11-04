import { Response } from "express";
import { AuthenticatedRequest } from "../middlewares/auth-middleware";
import { UserService } from "../../../services/user-service";

export class UserController {
  static async listUsers(req: AuthenticatedRequest, res: Response) {
    try {
      const users = await UserService.listTenantUsers(req.tenantId!);
      res.json({ success: true, data: users });
    } catch (err: any) {
      res.status(500).json({ success: false, error: { message: err.message } });
    }
  }

  static async createUser(req: AuthenticatedRequest, res: Response) {
    try {
      const { name, email, username, password, roleId, isActive } = req.body;
      if (!name || !email || !password) {
        return res.status(400).json({
          success: false,
          error: { message: "Nombre, correo electrónico y contraseña son obligatorios" },
        });
      }

      const created = await UserService.createTenantUser(
        {
          tenantId: req.tenantId!,
          name,
          email,
          username,
          password,
          roleId,
          isActive,
        },
        req.user ? { userId: req.user.userId, username: req.user.username } : undefined
      );

      res.status(201).json({ success: true, data: created });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }

  static async updateUser(req: AuthenticatedRequest, res: Response) {
    try {
      const updated = await UserService.updateTenantUser(
        req.tenantId!,
        String(req.params.id),
        req.body,
        req.user?.userId,
        req.user ? { userId: req.user.userId, username: req.user.username } : undefined
      );
      res.json({ success: true, data: updated });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }

  static async updateUserStatus(req: AuthenticatedRequest, res: Response) {
    try {
      const { isActive } = req.body;
      if (typeof isActive !== "boolean") {
        return res.status(400).json({
          success: false,
          error: { message: "isActive (boolean) es obligatorio" },
        });
      }

      const updated = await UserService.updateUserStatus(
        req.tenantId!,
        String(req.params.id),
        isActive,
        req.user?.userId,
        req.user ? { userId: req.user.userId, username: req.user.username } : undefined
      );
      res.json({ success: true, data: updated });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }

  static async deleteUser(req: AuthenticatedRequest, res: Response) {
    try {
      await UserService.deleteTenantUser(
        req.tenantId!,
        String(req.params.id),
        req.user!.userId,
        req.user ? { userId: req.user.userId, username: req.user.username } : undefined
      );
      res.json({ success: true, data: { message: "Usuario eliminado correctamente" } });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }

  static async getDirectPermissions(req: AuthenticatedRequest, res: Response) {
    try {
      const result = await UserService.getUserDirectPermissions(
        req.tenantId!,
        String(req.params.id)
      );
      res.json({ success: true, data: result });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }

  static async setDirectPermissions(req: AuthenticatedRequest, res: Response) {
    try {
      const { permissionIds } = req.body;
      if (!Array.isArray(permissionIds)) {
        return res.status(400).json({
          success: false,
          error: { message: "permissionIds (array) es obligatorio" },
        });
      }

      const result = await UserService.setUserDirectPermissions(
        req.tenantId!,
        String(req.params.id),
        permissionIds,
        req.user!.userId,
        Boolean(req.user!.isTenantOwner)
      );
      res.json({ success: true, data: result });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }
}
