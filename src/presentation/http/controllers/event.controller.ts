import { Response } from "express";
import { AuthenticatedRequest } from "../middlewares/auth-middleware";
import { EventService } from "../../../services/event-service";

export class EventController {
  static async listEvents(req: AuthenticatedRequest, res: Response) {
    try {
      const statusRaw = String(req.query.status || "ALL").toUpperCase();
      const status =
        statusRaw === "ACTIVE" || statusRaw === "CLOSED" ? statusRaw : "ALL";
      const search = req.query.search ? String(req.query.search) : undefined;

      const events = await EventService.listEvents(req.tenantId!, { status, search });
      res.json({ success: true, data: events });
    } catch (err: any) {
      res.status(500).json({ success: false, error: { message: err.message } });
    }
  }

  static async createEvent(req: AuthenticatedRequest, res: Response) {
    try {
      const event = await EventService.createEvent(req.tenantId!, {
        name: req.body?.name,
        eventDate: req.body?.eventDate,
        description: req.body?.description,
        userId: req.user?.userId,
        username: req.user?.username,
      });
      res.status(201).json({ success: true, data: event });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }

  static async updateEvent(req: AuthenticatedRequest, res: Response) {
    try {
      const event = await EventService.updateEvent(req.tenantId!, String(req.params.id), {
        name: req.body?.name,
        eventDate: req.body?.eventDate,
        description: req.body?.description,
        status: req.body?.status,
        userId: req.user?.userId,
        username: req.user?.username,
      });
      res.json({ success: true, data: event });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }

  static async deleteEvent(req: AuthenticatedRequest, res: Response) {
    try {
      const result = await EventService.deleteEvent(req.tenantId!, String(req.params.id), {
        userId: req.user?.userId,
        username: req.user?.username,
      });
      res.json({ success: true, data: result });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  }
}

