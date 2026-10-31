import { Response } from "express";
import { AuthenticatedRequest } from "../middlewares/auth-middleware";
import { AuditService } from "../../../services/audit-service";

export class AuditController {
  static async listLogs(req: AuthenticatedRequest, res: Response) {
    try {
      const { action, entity, userId, startDate, endDate, limit } = req.query;
      const logs = await AuditService.listLogs(req.tenantId!, {
        action: action ? String(action) : undefined,
        entity: entity ? String(entity) : undefined,
        userId: userId ? String(userId) : undefined,
        startDate: startDate ? String(startDate) : undefined,
        endDate: endDate ? String(endDate) : undefined,
        limit: limit ? Number(limit) : undefined,
      });
      res.json({ success: true, data: logs });
    } catch (err: any) {
      res.status(500).json({ success: false, error: { message: err.message } });
    }
  }
}
