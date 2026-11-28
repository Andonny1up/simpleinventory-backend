import { Router } from "express";
import { EventController } from "../controllers/event.controller";
import { requireTenantAuth, requirePermission } from "../middlewares/auth-middleware";

export function createEventRouter(): Router {
  const router = Router();

  router.use(requireTenantAuth);

  // Listar eventos (también accesible a quienes operan entradas/Kardex para poder seleccionar evento en un lote)
  router.get(
    "/",
    requirePermission("read_events", "nav_events", "read_inventory", "create_inventory"),
    EventController.listEvents
  );

  router.post("/", requirePermission("create_events"), EventController.createEvent);
  router.put("/:id", requirePermission("edit_events"), EventController.updateEvent);
  router.delete("/:id", requirePermission("delete_events"), EventController.deleteEvent);

  return router;
}

