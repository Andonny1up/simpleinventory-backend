import { Response } from "express";
import { AuthenticatedRequest } from "../middlewares/auth-middleware";
import { SupplierService } from "../../../services/supplier-service";

export class SupplierController {
  static async listSuppliers(req: AuthenticatedRequest, res: Response) {
    try {
      const { search, status, restockDay } = req.query;
      const suppliers = await SupplierService.listSuppliers(req.tenantId!, {
        search: search ? String(search) : undefined,
        status: status as any,
        restockDay: restockDay !== undefined ? Number(restockDay) : undefined,
      });
      res.json({ success: true, data: suppliers });
    } catch (err: any) {
      res.status(500).json({ success: false, error: { message: err.message } });
    }
  }

  static async getSupplierById(req: AuthenticatedRequest, res: Response) {
    try {
      const supplier = await SupplierService.getSupplierById(req.tenantId!, String(req.params.id));
      res.json({ success: true, data: supplier });
    } catch (err: any) {
      res.status(404).json({ success: false, error: { message: err.message } });
    }
  }

  static async createSupplier(req: AuthenticatedRequest, res: Response) {
    try {
      const { name, contactName, phone, email, address, restockType, restockDay, restockDate, notes, status } = req.body;
      if (!name) {
        return res.status(400).json({ success: false, error: { message: "El nombre es obligatorio" } });
      }
      const supplier = await SupplierService.createSupplier(
        req.tenantId!,
        {
          name,
          contactName,
          phone,
          email,
          address,
          restockType,
          restockDay,
          restockDate,
          notes,
          status,
        },
        req.user ? { userId: req.user.userId, username: req.user.username } : undefined
      );
      res.status(201).json({ success: true, data: supplier });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }

  static async updateSupplier(req: AuthenticatedRequest, res: Response) {
    try {
      const updated = await SupplierService.updateSupplier(
        req.tenantId!,
        String(req.params.id),
        req.body,
        req.user ? { userId: req.user.userId, username: req.user.username } : undefined
      );
      res.json({ success: true, data: updated });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }

  static async deleteSupplier(req: AuthenticatedRequest, res: Response) {
    try {
      await SupplierService.deleteSupplier(
        req.tenantId!,
        String(req.params.id),
        req.user ? { userId: req.user.userId, username: req.user.username } : undefined
      );
      res.json({ success: true, data: { message: "Proveedor dado de baja correctamente" } });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }
}
