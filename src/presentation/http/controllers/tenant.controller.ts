import { Request, Response } from "express";
import { TenantService } from "../../../services/tenant-service";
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

      if (!name || !slug || !ownerUsername || !ownerPassword) {
        return res.status(400).json({
          success: false,
          error: { message: "name, slug, ownerUsername y ownerPassword son obligatorios" },
        });
      }

      const result = await TenantService.createTenantWithAdmin({
        name,
        slug,
        businessProfile,
        phone,
        address,
        ownerName: ownerName || ownerUsername,
        ownerUsername,
        ownerEmail: ownerEmail || `${ownerUsername}@${slug}.local`,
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
          _count: {
            select: { users: true, products: true, suppliers: true },
          },
        },
      });
      res.json({ success: true, data: tenants });
    } catch (err: any) {
      res.status(500).json({ success: false, error: { message: err.message } });
    }
  }
}
