import { Request, Response, NextFunction } from "express";
import { PlatformSettingsService } from "../../../services/platform-settings-service";

/**
 * Middleware global para bloquear operaciones y accesos de Tenants cuando el SuperAdmin
 * activa el Modo Mantenimiento desde /platform (dejando libres /health, /system/status y /platform/*).
 */
export async function rejectDuringMaintenance(req: Request, res: Response, next: NextFunction) {
  const path = req.path || "";
  if (
    path === "/health" ||
    path === "/system/status" ||
    path === "/platform" ||
    path.startsWith("/platform/")
  ) {
    return next();
  }

  try {
    const settings = await PlatformSettingsService.getSettings();
    if (settings.maintenanceMode) {
      const customNote = settings.maintenanceMessage
        ? ` ${settings.maintenanceMessage}`
        : "";
      return res.status(503).json({
        success: false,
        error: {
          code: "MAINTENANCE_MODE",
          message: `Sistema en mantenimiento, disculpe las molestias.${customNote}`,
          maintenanceMessage: settings.maintenanceMessage,
        },
      });
    }
    return next();
  } catch {
    // En caso de error transitorio leyendo settings, no derribar el tráfico normal
    return next();
  }
}

