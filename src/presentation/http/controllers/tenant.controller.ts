import { Request, Response } from "express";
import { TenantService } from "../../../services/tenant-service";
import { UserService } from "../../../services/user-service";
import { prisma } from "../../../infrastructure/database/prisma-client";

export class TenantController {
  static async createTenant(req: Request, res: Response) {
    try {
      const {
        name,
        slug,
        businessProfile,
        phone,
        address,
        ownerName,
        ownerUsername,
        ownerEmail,
        ownerPassword,
      } = req.body;

      if (!name || !slug || !ownerEmail || !ownerPassword) {
        return res.status(400).json({
          success: false,
          error: {
            message: "Nombre del negocio, slug, correo del dueño y contraseña son obligatorios",
          },
        });
      }

      const result = await TenantService.createTenantWithAdmin({
        name,
        slug,
        businessProfile,
        phone,
        address,
        ownerName: ownerName || ownerEmail.split("@")[0],
        ownerUsername,
        ownerEmail,
        ownerPassword,
      });

      res.status(201).json({ success: true, data: result });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }

  static async listTenants(_req: Request, res: Response) {
    try {
      const tenants = await prisma.tenant.findMany({
        orderBy: { createdAt: "desc" },
        include: {
          users: {
            orderBy: [{ isTenantOwner: "desc" }, { createdAt: "asc" }],
            select: {
              id: true,
              name: true,
              email: true,
              username: true,
              isTenantOwner: true,
              isActive: true,
              role: { select: { id: true, name: true } },
            },
          },
          roles: {
            orderBy: { isSystemRole: "desc" },
            select: { id: true, name: true },
          },
          _count: {
            select: { users: true, products: true, suppliers: true, movements: true },
          },
        },
      });
      res.json({ success: true, data: tenants });
    } catch (err: any) {
      res.status(500).json({ success: false, error: { message: err.message } });
    }
  }

  static async updateTenantStatus(req: Request, res: Response) {
    try {
      const tenantId = String(req.params.id);
      const { isActive } = req.body;

      if (typeof isActive !== "boolean") {
        return res.status(400).json({
          success: false,
          error: { message: "El campo isActive (boolean) es obligatorio" },
        });
      }

      const updated = await TenantService.updateTenantStatus(tenantId, isActive);
      res.json({ success: true, data: updated });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }

  static async createTenantUser(req: Request, res: Response) {
    try {
      const tenantId = String(req.params.id);
      const { name, email, password, roleId } = req.body;

      if (!name || !email || !password) {
        return res.status(400).json({
          success: false,
          error: { message: "Nombre, correo electrónico y contraseña son obligatorios" },
        });
      }

      const created = await UserService.createTenantUser({
        tenantId,
        name,
        email,
        password,
        roleId,
      });

      res.status(201).json({ success: true, data: created });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }

  static async resetTenantUserPassword(req: Request, res: Response) {
    try {
      const tenantId = String(req.params.id);
      const userId = String(req.params.userId);
      const { newPassword } = req.body;

      if (!newPassword) {
        return res.status(400).json({
          success: false,
          error: { message: "El campo newPassword es obligatorio" },
        });
      }

      const updated = await TenantService.resetTenantUserPassword(tenantId, userId, newPassword);
      res.json({ success: true, data: updated });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }
}
