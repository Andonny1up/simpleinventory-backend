import { Response } from "express";
import { AuthenticatedRequest } from "../middlewares/auth-middleware";
import { ReportService } from "../../../services/report-service";

export class ReportController {
  static async getOverview(req: AuthenticatedRequest, res: Response) {
    try {
      const {
        startDate,
        endDate,
        year,
        tzOffsetMinutes,
        movProductId,
        movDirection,
        movType,
        movSupplierName,
        movSearch,
      } = req.query;

      const data = await ReportService.getReportsOverview(req.tenantId!, {
        startDate: startDate ? String(startDate) : undefined,
        endDate: endDate ? String(endDate) : undefined,
        year: year ? Number(year) : undefined,
        tzOffsetMinutes: tzOffsetMinutes !== undefined ? Number(tzOffsetMinutes) : undefined,
        movProductId: movProductId ? String(movProductId) : undefined,
        movDirection:
          movDirection === "in" || movDirection === "out" ? movDirection : "all",
        movType: movType ? String(movType) : undefined,
        movSupplierName: movSupplierName ? String(movSupplierName) : undefined,
        movSearch: movSearch ? String(movSearch) : undefined,
      });

      res.json({ success: true, data });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: { message: err?.message || "No se pudo calcular el reporte en el servidor." },
      });
    }
  }

  static async getEventReport(req: AuthenticatedRequest, res: Response) {
    try {
      const eventId = String(req.params.eventId || "");
      const rawDir = String(req.query.direction || "all").toLowerCase();
      const direction = rawDir === "in" || rawDir === "out" ? rawDir : "all";

      const data = await ReportService.getEventReport(req.tenantId!, eventId, { direction });
      res.json({ success: true, data });
    } catch (err: any) {
      const status = err?.message?.includes("no encontrado") ? 404 : 400;
      res.status(status).json({
        success: false,
        error: { message: err?.message || "No se pudo generar el reporte del evento." },
      });
    }
  }
}

