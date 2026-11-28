import { Router } from "express";
import { EventController } from "../controllers/event.controller";
import { requireTenantAuth, requirePermission } from "../middlewares/auth-middleware";

export function createEventRouter(): Router {
  const router = Router();

  router.use(requireTenantAuth);

  // Listar eventos (estrictamente restringido a usuarios con permiso de Eventos)
  router.get("/", requirePermission("read_events", "nav_events"), EventController.listEvents);

  router.post("/", requirePermission("create_events"), EventController.createEvent);
  router.put("/:id", requirePermission("edit_events"), EventController.updateEvent);
  router.delete("/:id", requirePermission("delete_events"), EventController.deleteEvent);

  return router;
}

