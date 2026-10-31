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
          error: { message: "Email y password requeridos" },
        });
      }
      const result = await AuthService.loginPlatformAdmin(email, password);
      res.json({ success: true, data: result });
    } catch (err: any) {
      res.status(401).json({ success: false, error: { message: err.message } });
    }
  }

  static async loginTenantUser(req: Request, res: Response) {
    try {
      const { tenantSlug, username, password } = req.body;
      if (!tenantSlug || !username || !password) {
        return res.status(400).json({
          success: false,
          error: { message: "tenantSlug, username y password son requeridos" },
        });
      }
      const result = await AuthService.loginTenantUser(tenantSlug, username, password);
      res.json({ success: true, data: result });
    } catch (err: any) {
      res.status(401).json({ success: false, error: { message: err.message } });
    }
  }

  static async getMe(req: AuthenticatedRequest, res: Response) {
    try {
      const user = await prisma.user.findUnique({
        where: { id: req.user!.userId },
        select: {
          id: true,
          username: true,
          name: true,
          email: true,
          isTenantOwner: true,
          role: { select: { id: true, name: true } },
          tenant: { select: { id: true, slug: true, name: true, businessProfile: true } },
        },
      });
      res.json({
        success: true,
        data: {
          ...user,
          permissions: req.user!.permissions,
        },
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: { message: err.message } });
    }
  }
}
