import { Router } from "express";
import { ScoutController } from "../controllers/scout.controller";
import { requireTenantAuth, requirePermission } from "../middlewares/auth-middleware";

export function createScoutRouter(): Router {
  const router = Router();

  router.use(requireTenantAuth);

  // Proveedores / Lugares de relevamiento en calle (con alias 'suppliers' y 'places')
  router.get("/suppliers", requirePermission("read_price_survey"), ScoutController.listPlaces);
  router.get("/suppliers/:id", requirePermission("read_price_survey"), ScoutController.getPlaceById);
  router.post("/suppliers", requirePermission("create_price_survey"), ScoutController.createPlace);
  router.put("/suppliers/:id", requirePermission("edit_price_survey"), ScoutController.updatePlace);
  router.delete("/suppliers/:id", requirePermission("delete_price_survey"), ScoutController.deletePlace);

  router.get("/places", requirePermission("read_price_survey"), ScoutController.listPlaces);
  router.get("/places/:id", requirePermission("read_price_survey"), ScoutController.getPlaceById);
  router.post("/places", requirePermission("create_price_survey"), ScoutController.createPlace);
  router.put("/places/:id", requirePermission("edit_price_survey"), ScoutController.updatePlace);
  router.delete("/places/:id", requirePermission("delete_price_survey"), ScoutController.deletePlace);

  // Catálogo de productos ya relevados (para sugerencia / autocompletado en el móvil)
  router.get("/products", requirePermission("read_price_survey"), ScoutController.listSurveyedProducts);

  // Notas rápidas de precios tomadas con el celular
  router.post("/notes", requirePermission("create_price_survey"), ScoutController.createNote);
  router.put("/notes/:id", requirePermission("edit_price_survey"), ScoutController.updateNote);
  router.delete("/notes/:id", requirePermission("delete_price_survey"), ScoutController.deleteNote);

  // Comparativa estrella por producto
  router.get("/compare", requirePermission("read_price_survey"), ScoutController.getComparison);

  return router;
}
