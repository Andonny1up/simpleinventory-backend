import { Request, Response } from "express";
import { AuthService } from "../../../services/auth-service";
import { AuthenticatedRequest } from "../middlewares/auth-middleware";
import { prisma } from "../../../infrastructure/database/prisma-client";

export class AuthController {
  static async loginPlatformAdmin(req: Request, res: Response) {
    try {
      const { email, password } = req.body;
      if (!email || !password) {
        return res.status(400).json({
          success: false,
          error: { message: "Correo electrónico y contraseña requeridos" },
        });
      }
      const result = await AuthService.loginPlatformAdmin(email, password);
      res.json({ success: true, data: result });
    } catch (err: any) {
      res.status(401).json({ success: false, error: { message: err.message } });
    }
  }

  static async getPlatformMe(req: AuthenticatedRequest, res: Response) {
    try {
      const admin = await prisma.platformAdmin.findUnique({
        where: { id: req.platformAdmin!.adminId },
        select: { id: true, email: true, isActive: true, createdAt: true },
      });
      if (!admin || !admin.isActive) {
        return res.status(401).json({
          success: false,
          error: { message: "Sesión de SuperAdmin inválida o inactiva" },
        });
      }
      res.json({ success: true, data: admin });
    } catch (err: any) {
      res.status(500).json({ success: false, error: { message: err.message } });
    }
  }

  static async loginTenantUser(req: Request, res: Response) {
    try {
      const { email, password, tenantSlug, username } = req.body;
      if (!password || (!email && !username)) {
        return res.status(400).json({
          success: false,
          error: { message: "Correo electrónico y contraseña requeridos" },
        });
      }
      const result = await AuthService.loginTenantUser({
        email,
        password,
        tenantSlug,
        username,
      });
      res.json({ success: true, data: result });
    } catch (err: any) {
      res.status(401).json({ success: false, error: { message: err.message } });
    }
  }

  static async getMe(req: AuthenticatedRequest, res: Response) {
    try {
      const user = await prisma.user.findUnique({
        where: { id: req.user!.userId },
        include: {
          role: {
            include: {
              permissions: {
                include: { permission: true },
              },
            },
          },
          directPermissions: {
            include: { permission: true },
          },
          tenant: {
            select: {
              id: true,
              slug: true,
              name: true,
              businessProfile: true,
              isActive: true,
              suspendedAt: true,
            },
          },
        },
      });

      if (!user || !user.isActive) {
        return res.status(401).json({
          success: false,
          error: { message: "Usuario inactivo o no encontrado" },
        });
      }

      if (!user.tenant.isActive || user.tenant.suspendedAt) {
        return res.status(401).json({
          success: false,
          error: { message: "El negocio se encuentra en pausa o suspendido" },
        });
      }

      const rolePerms = user.role?.permissions.map((p: any) => p.permission.tag) || [];
      const directPerms = user.directPermissions.map((p: any) => p.permission.tag) || [];
      const effectivePermissions = Array.from(new Set([...rolePerms, ...directPerms]));

      res.json({
        success: true,
        data: {
          id: user.id,
          username: user.username,
          name: user.name,
          email: user.email,
          roleId: user.roleId,
          isActive: user.isActive,
          isTenantOwner: user.isTenantOwner,
          mustChangePassword: Boolean(user.mustChangePassword),
          role: user.role ? { id: user.role.id, name: user.role.name } : null,
          tenant: user.tenant,
          permissions: effectivePermissions,
        },
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: { message: err.message } });
    }
  }

  static async changeFirstPassword(req: AuthenticatedRequest, res: Response) {
    try {
      const { newPassword } = req.body;
      const result = await AuthService.changeFirstPassword(req.user!.userId, newPassword);
      res.json({ success: true, data: result });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }

  static async changeOwnPassword(req: AuthenticatedRequest, res: Response) {
    try {
      const { currentPassword, newPassword } = req.body;
      const result = await AuthService.changeOwnPassword(
        req.user!.userId,
        currentPassword,
        newPassword
      );
      res.json({ success: true, data: result });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }
}
