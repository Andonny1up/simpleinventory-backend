import { Router } from "express";
import { prisma } from "../../../infrastructure/database/prisma-client";
import {
  requireTenantAuth,
  requirePlatformAuth,
  requirePermission,
  AuthenticatedRequest,
} from "../middlewares/auth-middleware";
import { AuthService } from "../../../services/auth-service";
import { TenantService } from "../../../services/tenant-service";
import { InventoryService } from "../../../services/inventory-service";

export function createRouter(): Router {
  const router = Router();

  // ─────────────────────────────────────────────────────────
  // HEALTH & ESTADO
  // ─────────────────────────────────────────────────────────
  router.get("/health", async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({
        success: true,
        data: {
          status: "healthy",
          system: "SimpleInventory SaaS API v2.0",
          database: "connected (MySQL)",
        },
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: { message: err?.message } });
    }
  });

  // ─────────────────────────────────────────────────────────
  // PLATAFORMA (SUPERADMIN GLOBAL)
  // ─────────────────────────────────────────────────────────
  router.post("/platform/auth/login", async (req, res) => {
    try {
      const { email, password } = req.body;
      if (!email || !password) {
        return res.status(400).json({ success: false, error: { message: "Email y password requeridos" } });
      }
      const result = await AuthService.loginPlatformAdmin(email, password);
      res.json({ success: true, data: result });
    } catch (err: any) {
      res.status(401).json({ success: false, error: { message: err.message } });
    }
  });

  router.post("/platform/tenants", requirePlatformAuth, async (req, res) => {
    try {
      const { name, slug, businessProfile, phone, address, ownerName, ownerUsername, ownerEmail, ownerPassword } = req.body;
      if (!name || !slug || !ownerUsername || !ownerPassword) {
        return res.status(400).json({
          success: false,
          error: { message: "name, slug, ownerUsername y ownerPassword son obligatorios" },
        });
      }
      const result = await TenantService.createTenantWithAdmin({
        name,
        slug,
        businessProfile,
        phone,
        address,
        ownerName: ownerName || ownerUsername,
        ownerUsername,
        ownerEmail: ownerEmail || `${ownerUsername}@${slug}.local`,
        ownerPassword,
      });
      res.status(201).json({ success: true, data: result });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  });

  router.get("/platform/tenants", requirePlatformAuth, async (_req, res) => {
    try {
      const tenants = await prisma.tenant.findMany({
        orderBy: { createdAt: "desc" },
        include: {
          _count: {
            select: { users: true, products: true, suppliers: true },
          },
        },
      });
      res.json({ success: true, data: tenants });
    } catch (err: any) {
      res.status(500).json({ success: false, error: { message: err.message } });
    }
  });

  // ─────────────────────────────────────────────────────────
  // TENANT AUTHENTICATION
  // ─────────────────────────────────────────────────────────
  router.post("/auth/login", async (req, res) => {
    try {
      const { tenantSlug, username, password } = req.body;
      if (!tenantSlug || !username || !password) {
        return res.status(400).json({
          success: false,
          error: { message: "tenantSlug, username y password son requeridos" },
        });
      }
      const result = await AuthService.loginTenantUser(tenantSlug, username, password);
      res.json({ success: true, data: result });
    } catch (err: any) {
      res.status(401).json({ success: false, error: { message: err.message } });
    }
  });

  router.get("/auth/me", requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const user = await prisma.user.findUnique({
        where: { id: req.user!.userId },
        select: {
          id: true,
          username: true,
          name: true,
          email: true,
          isTenantOwner: true,
          role: { select: { id: true, name: true } },
          tenant: { select: { id: true, slug: true, name: true, businessProfile: true } },
        },
      });
      res.json({
        success: true,
        data: {
          ...user,
          permissions: req.user!.permissions,
        },
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: { message: err.message } });
    }
  });

  // ─────────────────────────────────────────────────────────
  // PROVEEDORES (Primer módulo del menú)
  // ─────────────────────────────────────────────────────────
  router.get("/suppliers", requireTenantAuth, requirePermission("read_suppliers"), async (req: AuthenticatedRequest, res) => {
    try {
      const { status } = req.query;
      const suppliers = await prisma.supplier.findMany({
        where: {
          tenantId: req.tenantId!,
          isActive: true,
          ...(status ? { status: status as any } : {}),
        },
        orderBy: { name: "asc" },
        include: {
          _count: { select: { products: true } },
        },
      });
      res.json({ success: true, data: suppliers });
    } catch (err: any) {
      res.status(500).json({ success: false, error: { message: err.message } });
    }
  });

  router.post("/suppliers", requireTenantAuth, requirePermission("create_suppliers"), async (req: AuthenticatedRequest, res) => {
    try {
      const { name, contactName, phone, email, address, restockType, restockDay, restockDate, notes, status } = req.body;
      if (!name) {
        return res.status(400).json({ success: false, error: { message: "El nombre es obligatorio" } });
      }
      const supplier = await prisma.supplier.create({
        data: {
          tenantId: req.tenantId!,
          name: name.trim(),
          contactName,
          phone,
          email,
          address,
          restockType: restockType || "monthly_day",
          restockDay: restockDay ? Number(restockDay) : null,
          restockDate: restockDate ? new Date(restockDate) : null,
          notes,
          status: status || "ACTIVE",
        },
      });
      res.status(201).json({ success: true, data: supplier });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  });

  router.get("/suppliers/:id", requireTenantAuth, requirePermission("read_suppliers"), async (req: AuthenticatedRequest, res) => {
    try {
      const supplier = await prisma.supplier.findFirst({
        where: { id: String(req.params.id), tenantId: req.tenantId! },
        include: {
          products: {
            include: {
              product: {
                select: {
                  id: true,
                  name: true,
                  systemCode: true,
                  baseUnit: true,
                  currentStock: true,
                  costPrice: true,
                },
              },
            },
          },
        },
      });
      if (!supplier) {
        return res.status(404).json({ success: false, error: { message: "Proveedor no encontrado" } });
      }
      res.json({ success: true, data: supplier });
    } catch (err: any) {
      res.status(500).json({ success: false, error: { message: err.message } });
    }
  });

  // ─────────────────────────────────────────────────────────
  // PRODUCTOS (Flujo de la experta: Producto rápido + entrada inicial)
  // ─────────────────────────────────────────────────────────
  router.get("/products", requireTenantAuth, requirePermission("read_inventory"), async (req: AuthenticatedRequest, res) => {
    try {
      const { search } = req.query;
      const products = await prisma.product.findMany({
        where: {
          tenantId: req.tenantId!,
          isActive: true,
          ...(search
            ? {
                OR: [
                  { name: { contains: String(search) } },
                  { systemCode: { contains: String(search) } },
                ],
              }
            : {}),
        },
        orderBy: { name: "asc" },
        include: {
          category: { select: { id: true, name: true } },
          packages: true,
          suppliers: {
            include: {
              supplier: { select: { id: true, name: true, phone: true } },
            },
          },
        },
      });
      res.json({ success: true, data: products });
    } catch (err: any) {
      res.status(500).json({ success: false, error: { message: err.message } });
    }
  });

  router.post("/products/quick-with-purchase", requireTenantAuth, requirePermission("create_inventory"), async (req: AuthenticatedRequest, res) => {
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
  });

  router.patch("/products/:id/primary-supplier", requireTenantAuth, requirePermission("edit_inventory"), async (req: AuthenticatedRequest, res) => {
    try {
      const { supplierId } = req.body;
      if (!supplierId) {
        return res.status(400).json({ success: false, error: { message: "supplierId es requerido" } });
      }
      const updated = await InventoryService.changePrimarySupplier(req.tenantId!, String(req.params.id), supplierId);
      res.json({ success: true, data: updated });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  });

  // ─────────────────────────────────────────────────────────
  // MOVIMIENTOS & KARDEX (COMPRA, CONSUMO, VENTA, MERMA, AJUSTE)
  // ─────────────────────────────────────────────────────────
  router.get("/movements", requireTenantAuth, requirePermission("read_inventory"), async (req: AuthenticatedRequest, res) => {
    try {
      const { productId, movementType, limit } = req.query;
      const movements = await prisma.inventoryMovement.findMany({
        where: {
          tenantId: req.tenantId!,
          ...(productId ? { productId: String(productId) } : {}),
          ...(movementType ? { movementType: movementType as any } : {}),
        },
        orderBy: { createdAt: "desc" },
        take: limit ? Number(limit) : 50,
        include: {
          product: { select: { id: true, name: true, systemCode: true, baseUnit: true } },
          supplier: { select: { id: true, name: true } },
        },
      });
      res.json({ success: true, data: movements });
    } catch (err: any) {
      res.status(500).json({ success: false, error: { message: err.message } });
    }
  });

  router.post("/movements/purchase", requireTenantAuth, requirePermission("create_inventory"), async (req: AuthenticatedRequest, res) => {
    try {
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
  });

  router.post("/movements/consumption", requireTenantAuth, requirePermission("adjust_stock_inventory"), async (req: AuthenticatedRequest, res) => {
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
  });

  // ─────────────────────────────────────────────────────────
  // COMPARADOR DE PRECIOS EN CAMPO (Módulo estrella)
  // ─────────────────────────────────────────────────────────
  router.get("/price-surveys", requireTenantAuth, requirePermission("read_price_survey"), async (req: AuthenticatedRequest, res) => {
    try {
      const { product } = req.query;
      const cleanKey = product ? String(product).toLowerCase().trim() : undefined;

      const surveys = await prisma.priceSurvey.findMany({
        where: {
          tenantId: req.tenantId!,
          ...(cleanKey ? { productKey: { contains: cleanKey } } : {}),
        },
        orderBy: { normalizedUnitPrice: "asc" }, // Los más económicos primero
        include: {
          supplier: { select: { id: true, name: true, phone: true, status: true } },
        },
      });
      res.json({ success: true, data: surveys });
    } catch (err: any) {
      res.status(500).json({ success: false, error: { message: err.message } });
    }
  });

  router.post("/price-surveys", requireTenantAuth, requirePermission("create_price_survey"), async (req: AuthenticatedRequest, res) => {
    try {
      const { supplierId, placeName, productName, presentation, sampledQuantity, priceReported, observations } = req.body;
      if (!productName || !presentation || !priceReported) {
        return res.status(400).json({
          success: false,
          error: { message: "productName, presentation y priceReported son obligatorios" },
        });
      }

      let activeSupplierId = supplierId;
      // Si no viene supplierId pero viene placeName, crear o buscar el lugar como PROSPECT
      if (!activeSupplierId && placeName) {
        let place = await prisma.supplier.findFirst({
          where: { tenantId: req.tenantId!, name: placeName.trim() },
        });
        if (!place) {
          place = await prisma.supplier.create({
            data: {
              tenantId: req.tenantId!,
              name: placeName.trim(),
              status: "PROSPECT",
            },
          });
        }
        activeSupplierId = place.id;
      }

      if (!activeSupplierId) {
        return res.status(400).json({
          success: false,
          error: { message: "Debes seleccionar un proveedor existente o ingresar el nombre del lugar" },
        });
      }

      const qty = Number(sampledQuantity) || 1;
      const price = Number(priceReported);
      const normalizedUnitPrice = qty > 0 ? price / qty : price;

      const cleanKey = productName.toLowerCase().trim();

      const survey = await prisma.priceSurvey.create({
        data: {
          tenantId: req.tenantId!,
          supplierId: activeSupplierId,
          userId: req.user!.userId,
          productNameRaw: productName.trim(),
          productKey: cleanKey,
          presentation,
          sampledQuantity: new (prisma as any).Prisma.Decimal(qty),
          priceReported: new (prisma as any).Prisma.Decimal(price),
          normalizedUnitPrice: new (prisma as any).Prisma.Decimal(normalizedUnitPrice),
          observations,
        },
        include: {
          supplier: { select: { id: true, name: true } },
        },
      });

      res.status(201).json({ success: true, data: survey });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  });

  router.post("/price-surveys/places/:id/promote", requireTenantAuth, requirePermission("create_suppliers"), async (req: AuthenticatedRequest, res) => {
    try {
      const supplier = await prisma.supplier.update({
        where: { id: String(req.params.id), tenantId: req.tenantId! },
        data: { status: "ACTIVE" },
      });
      res.json({ success: true, data: supplier });
    } catch (err: any) {
      res.status(400).json({ success: false, error: { message: err.message } });
    }
  });

  return router;
}
