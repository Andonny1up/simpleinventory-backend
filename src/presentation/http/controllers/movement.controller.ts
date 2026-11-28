import { Response } from "express";
import { AuthenticatedRequest, userHasAnyPermission } from "../middlewares/auth-middleware";
import { InventoryService } from "../../../services/inventory-service";

const EVENT_READ_PERMS = ["read_events", "nav_events"];
const EVENT_USE_PERMS = ["read_events", "nav_events", "create_events", "edit_events"];

export class MovementController {
  static async getKardexMovements(req: AuthenticatedRequest, res: Response) {
    try {
      const canReadEvents = userHasAnyPermission(req.user, EVENT_READ_PERMS);
      const {
        productId,
        supplierId,
        supplierName,
        eventId,
        movementType,
        direction,
        search,
        startDate,
        endDate,
        onlyPositive,
        view,
        page,
        pageSize,
        limit,
        paginated,
      } = req.query;

      const wantsPaginated =
        page !== undefined || pageSize !== undefined || paginated === "true" || view === "batches";

      if (wantsPaginated) {
        const result = await InventoryService.getKardexMovementsPaginated(req.tenantId!, {
          productId: productId ? String(productId) : undefined,
          supplierId: supplierId ? String(supplierId) : undefined,
          supplierName: supplierName ? String(supplierName) : undefined,
          eventId: canReadEvents && eventId ? String(eventId) : undefined,
          includeEvents: canReadEvents,
          movementType: movementType ? String(movementType) : undefined,
          direction: direction === "in" || direction === "out" ? direction : undefined,
          search: search ? String(search) : undefined,
          startDate: startDate ? String(startDate) : undefined,
          endDate: endDate ? String(endDate) : undefined,
          onlyPositive: onlyPositive === "true" || onlyPositive === "1",
          view: view === "batches" ? "batches" : "detailed",
          page: page ? Number(page) : 1,
          pageSize: pageSize ? Number(pageSize) : 20,
        });

        return res.json({
          success: true,
          data: result.meta.view === "batches" ? result.batches : result.items,
          meta: result.meta,
        });
      }

      const [movements, total] = await Promise.all([
        InventoryService.getKardexMovements(req.tenantId!, {
          productId: productId ? String(productId) : undefined,
          supplierId: supplierId ? String(supplierId) : undefined,
          movementType: movementType as any,
          startDate: startDate ? String(startDate) : undefined,
          endDate: endDate ? String(endDate) : undefined,
          limit: limit ? Number(limit) : undefined,
          includeEvents: canReadEvents,
        }),
        InventoryService.countKardexMovements(req.tenantId!),
      ]);

      res.json({ success: true, data: movements, meta: { total } });
    } catch (err: any) {
      res.status(500).json({ success: false, error: { message: err.message } });
    }
  }

  static async recordPurchase(req: AuthenticatedRequest, res: Response) {
    try {
      const { productId, supplierId } = req.body;
      if (!productId || !supplierId) {
        return res.status(400).json({
          success: false,
          error: { message: "productId y supplierId son requeridos" },
        });
      }
      const movement = await InventoryService.recordPurchase({
        ...req.body,
        tenantId: req.tenantId!,
        userId: req.user!.userId,
        username: req.user!.username,
      });
      res.status(201).json({ success: true, data: movement });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }

  static async recordConsumption(req: AuthenticatedRequest, res: Response) {
    try {
      const { productId, quantity, notes, referenceId } = req.body;
      if (!productId || !quantity || Number(quantity) <= 0) {
        return res.status(400).json({
          success: false,
          error: { message: "productId y quantity (> 0) son obligatorios" },
        });
      }
      const movement = await InventoryService.recordConsumption({
        tenantId: req.tenantId!,
        userId: req.user!.userId,
        username: req.user!.username,
        productId,
        quantity: Number(quantity),
        notes,
        referenceId,
      });
      res.status(201).json({ success: true, data: movement });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }

  static async recordBatchEntry(req: AuthenticatedRequest, res: Response) {
    try {
      const canUseEvents = userHasAnyPermission(req.user, EVENT_USE_PERMS);
      if (req.body?.eventId && String(req.body.eventId).trim() && !canUseEvents) {
        return res.status(403).json({
          success: false,
          error: {
            code: "FORBIDDEN",
            message: "No tienes permiso para asociar eventos a los movimientos.",
          },
        });
      }

      const result = await InventoryService.recordBatchEntry({
        ...req.body,
        eventId: canUseEvents ? req.body?.eventId : undefined,
        tenantId: req.tenantId!,
        userId: req.user!.userId,
        username: req.user!.username,
      });
      res.status(201).json({ success: true, data: result });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }

  static async recordBatchExit(req: AuthenticatedRequest, res: Response) {
    try {
      const canUseEvents = userHasAnyPermission(req.user, EVENT_USE_PERMS);
      const canReadEvents = userHasAnyPermission(req.user, EVENT_READ_PERMS);
      if (req.body?.eventId && String(req.body.eventId).trim() && !canUseEvents) {
        return res.status(403).json({
          success: false,
          error: {
            code: "FORBIDDEN",
            message: "No tienes permiso para asociar eventos a las salidas.",
          },
        });
      }

      // Nota: Si no tiene permiso de eventos pero sí envía sourceBatchCode (Salida por Lote),
      // InventoryService.recordBatchExit hereda silenciosamente el eventId del lote origen en BD.
      const result = await InventoryService.recordBatchExit({
        ...req.body,
        eventId: canUseEvents ? req.body?.eventId : undefined,
        tenantId: req.tenantId!,
        userId: req.user!.userId,
        username: req.user!.username,
      });

      const sanitized = canReadEvents
        ? result
        : {
            ...result,
            movements: result.movements.map((m: any) => ({ ...m, eventId: null })),
          };

      res.status(201).json({ success: true, data: sanitized });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }

  static async getEntryBatchForExit(req: AuthenticatedRequest, res: Response) {
    try {
      const canReadEvents = userHasAnyPermission(req.user, EVENT_READ_PERMS);
      const result = await InventoryService.getEntryBatchForExit(
        req.tenantId!,
        String(req.params.batchCode || "")
      );
      const sanitized = canReadEvents
        ? result
        : {
            ...result,
            eventId: null,
            eventName: null,
          };
      res.json({ success: true, data: sanitized });
    } catch (err: any) {
      res.status(404).json({ success: false, error: { message: err.message } });
    }
  }

  static async voidMovement(req: AuthenticatedRequest, res: Response) {
    try {
      const result = await InventoryService.voidMovement(req.tenantId!, String(req.params.id), {
        reason: req.body?.reason,
        userId: req.user!.userId,
        username: req.user!.username,
      });
      res.json({ success: true, data: result });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }
}
