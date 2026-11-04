import { Response } from "express";
import { AuthenticatedRequest } from "../middlewares/auth-middleware";
import { InventoryService } from "../../../services/inventory-service";

export class ProductController {
  static async listProducts(req: AuthenticatedRequest, res: Response) {
    try {
      const { search } = req.query;
      const products = await InventoryService.listProducts(
        req.tenantId!,
        search ? String(search) : undefined
      );
      res.json({ success: true, data: products });
    } catch (err: any) {
      res.status(500).json({ success: false, error: { message: err.message } });
    }
  }

  static async getProductById(req: AuthenticatedRequest, res: Response) {
    try {
      const product = await InventoryService.getProductById(req.tenantId!, String(req.params.id));
      res.json({ success: true, data: product });
    } catch (err: any) {
      res.status(404).json({ success: false, error: { message: err.message } });
    }
  }

  /**
   * Flujo estrella: Creación rápida de producto + compra inicial de cajas/unidades + proveedor principal
   */
  static async createQuickWithPurchase(req: AuthenticatedRequest, res: Response) {
    try {
      const result = await InventoryService.createProductWithInitialPurchase({
        ...req.body,
        tenantId: req.tenantId!,
        userId: req.user!.userId,
        username: req.user!.username,
      });
      res.status(201).json({ success: true, data: result });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }

  static async updateProduct(req: AuthenticatedRequest, res: Response) {
    try {
      const updated = await InventoryService.updateProduct(
        req.tenantId!,
        String(req.params.id),
        {
          ...req.body,
          userId: req.user!.userId,
          username: req.user!.username,
        }
      );
      res.json({ success: true, data: updated });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }

  static async deleteProduct(req: AuthenticatedRequest, res: Response) {
    try {
      await InventoryService.deleteProduct(req.tenantId!, String(req.params.id), {
        userId: req.user!.userId,
        username: req.user!.username,
      });
      res.json({ success: true, data: { message: "Producto dado de baja correctamente" } });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }

  static async changePrimarySupplier(req: AuthenticatedRequest, res: Response) {
    try {
      const { supplierId } = req.body;
      if (!supplierId) {
        return res.status(400).json({
          success: false,
          error: { message: "supplierId es requerido" },
        });
      }
      const updated = await InventoryService.changePrimarySupplier(
        req.tenantId!,
        String(req.params.id),
        supplierId
      );
      res.json({ success: true, data: updated });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }

  static async linkSupplier(req: AuthenticatedRequest, res: Response) {
    try {
      const {
        supplierId,
        setAsPrimary,
        lastUnitCost,
        packageDescription,
        supplierProductCode,
        notes,
      } = req.body;
      if (!supplierId) {
        return res.status(400).json({
          success: false,
          error: { message: "supplierId es obligatorio" },
        });
      }
      const link = await InventoryService.linkSupplier(req.tenantId!, String(req.params.id), {
        supplierId,
        setAsPrimary: Boolean(setAsPrimary),
        lastUnitCost: lastUnitCost !== undefined ? Number(lastUnitCost) : undefined,
        packageDescription,
        supplierProductCode,
        notes,
      });
      res.status(201).json({ success: true, data: link });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }

  static async unlinkSupplier(req: AuthenticatedRequest, res: Response) {
    try {
      await InventoryService.unlinkSupplier(
        req.tenantId!,
        String(req.params.id),
        String(req.params.supplierId)
      );
      res.json({ success: true, data: { message: "Proveedor desvinculado del producto" } });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }

  static async listCategories(req: AuthenticatedRequest, res: Response) {
    try {
      const categories = await InventoryService.listCategories(req.tenantId!);
      res.json({ success: true, data: categories });
    } catch (err: any) {
      res.status(500).json({ success: false, error: { message: err.message } });
    }
  }

  static async createCategory(req: AuthenticatedRequest, res: Response) {
    try {
      const created = await InventoryService.createCategory(req.tenantId!, {
        name: req.body?.name,
        businessCode: req.body?.businessCode,
        userId: req.user!.userId,
        username: req.user!.username,
      });
      res.status(201).json({ success: true, data: created });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }

  static async updateCategory(req: AuthenticatedRequest, res: Response) {
    try {
      const updated = await InventoryService.updateCategory(
        req.tenantId!,
        String(req.params.categoryId),
        {
          name: req.body?.name,
          userId: req.user!.userId,
          username: req.user!.username,
        }
      );
      res.json({ success: true, data: updated });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }

  static async deleteCategory(req: AuthenticatedRequest, res: Response) {
    try {
      const result = await InventoryService.deleteCategory(
        req.tenantId!,
        String(req.params.categoryId)
      );
      res.json({ success: true, data: result });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }
}
