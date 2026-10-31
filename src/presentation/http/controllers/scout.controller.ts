import { Response } from "express";
import { AuthenticatedRequest } from "../middlewares/auth-middleware";
import { ScoutService } from "../../../services/scout-service";

export class ScoutController {
  // ── LUGARES ──
  static async listPlaces(req: AuthenticatedRequest, res: Response) {
    try {
      const { search } = req.query;
      const places = await ScoutService.listPlaces(req.tenantId!, search ? String(search) : undefined);
      res.json({ success: true, data: places });
    } catch (err: any) {
      res.status(500).json({ success: false, error: { message: err.message } });
    }
  }

  static async getPlaceById(req: AuthenticatedRequest, res: Response) {
    try {
      const place = await ScoutService.getPlaceById(req.tenantId!, String(req.params.id));
      res.json({ success: true, data: place });
    } catch (err: any) {
      res.status(404).json({ success: false, error: { message: err.message } });
    }
  }

  static async createPlace(req: AuthenticatedRequest, res: Response) {
    try {
      const { name, address, notes } = req.body;
      if (!name) {
        return res.status(400).json({ success: false, error: { message: "El nombre del lugar es obligatorio" } });
      }
      const place = await ScoutService.createPlace({
        tenantId: req.tenantId!,
        name,
        address,
        notes,
      });
      res.status(201).json({ success: true, data: place });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }

  static async updatePlace(req: AuthenticatedRequest, res: Response) {
    try {
      const updated = await ScoutService.updatePlace(req.tenantId!, String(req.params.id), req.body);
      res.json({ success: true, data: updated });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }

  static async deletePlace(req: AuthenticatedRequest, res: Response) {
    try {
      await ScoutService.deletePlace(req.tenantId!, String(req.params.id));
      res.json({ success: true, data: { message: "Lugar eliminado correctamente" } });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }

  // ── PRODUCTOS RELEVADOS (AUTOSUGERENCIAS) ──
  static async listSurveyedProducts(req: AuthenticatedRequest, res: Response) {
    try {
      const { search } = req.query;
      const products = await ScoutService.listSurveyedProducts(
        req.tenantId!,
        search ? String(search) : undefined
      );
      res.json({ success: true, data: products });
    } catch (err: any) {
      res.status(500).json({ success: false, error: { message: err.message } });
    }
  }

  // ── NOTAS RÁPIDAS DE PRECIOS ──
  static async createNote(req: AuthenticatedRequest, res: Response) {
    try {
      const { placeId, supplierId, productName, price, presentation, quantity, observations } = req.body;
      const targetPlaceId = supplierId || placeId;

      if (!targetPlaceId || !productName || price === undefined || !presentation) {
        return res.status(400).json({
          success: false,
          error: { message: "supplierId (o placeId), productName, price y presentation son obligatorios" },
        });
      }

      const note = await ScoutService.createNote({
        tenantId: req.tenantId!,
        placeId: targetPlaceId,
        userId: req.user!.userId,
        productName,
        price: Number(price),
        presentation,
        quantity: quantity !== undefined ? Number(quantity) : 1,
        observations,
      });

      res.status(201).json({ success: true, data: note });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }

  static async updateNote(req: AuthenticatedRequest, res: Response) {
    try {
      const updated = await ScoutService.updateNote(req.tenantId!, String(req.params.id), req.body);
      res.json({ success: true, data: updated });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }

  static async deleteNote(req: AuthenticatedRequest, res: Response) {
    try {
      await ScoutService.deleteNote(req.tenantId!, String(req.params.id));
      res.json({ success: true, data: { message: "Nota de precio eliminada" } });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }

  // ── TABLA COMPARATIVA ESTRELLA ──
  static async getComparison(req: AuthenticatedRequest, res: Response) {
    try {
      const { product } = req.query;
      const comparison = await ScoutService.getComparison(
        req.tenantId!,
        product ? String(product) : undefined
      );
      res.json({ success: true, data: comparison });
    } catch (err: any) {
      res.status(500).json({ success: false, error: { message: err.message } });
    }
  }
}
