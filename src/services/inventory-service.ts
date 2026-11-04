import { prisma } from "../infrastructure/database/prisma-client";
import { Prisma } from "@prisma/client";
import { AuditService } from "./audit-service";
import {
  calculatePurchaseValuation,
  calculateWeightedAverageCostDomain,
  calculateConsumptionValuationDomain,
} from "../domain/inventory-rules";

export interface PackageInput {
  packageName: string; // ej: "Caja x 12"
  unitsCount: number;  // 12
  packageCost: number; // 200
  packagesQty?: number; // 10 (opcional si solo se registra la plantilla de empaque sin compra inicial)
}

export interface QuickProductWithPurchaseDTO {
  tenantId: string;
  userId?: string;
  username?: string;
  supplierId?: string; // Proveedor principal seleccionado
  secondarySupplierIds?: string[]; // Proveedores secundarios opcionales
  name: string;       // ej: "Pollo Fresco Entero"
  categoryId?: string;
  baseUnit?: string;   // ej: "kg" o "unidad"
  barcode?: string;
  minStockAlert?: number;
  // Opcional: si es false, registra el producto, empaque y proveedores con stock 0 sin crear movimiento en Kardex
  recordInitialMovement?: boolean;
  // O compra por paquete o por unidades sueltas
  package?: PackageInput;
  directQuantity?: number;
  directUnitCost?: number;
  salePrice?: number;
  notes?: string;
}

export interface RecordConsumptionDTO {
  tenantId: string;
  userId?: string;
  username?: string;
  productId: string;
  quantity: number; // Cantidad en unidades base a consumir en cocina
  notes?: string;   // ej: "Preparación de 20 platos ejecutivos"
  referenceId?: string;
}

export class InventoryService {
  /**
   * Genera un código de sistema único no colisionante (ej: POL-0001 o GEN-0001)
   */
  private static async generateSystemCode(tx: Prisma.TransactionClient, tenantId: string, name: string): Promise<string> {
    const cleanPrefix = name.substring(0, 3).toUpperCase().replace(/[^A-Z]/g, "ITM") || "ITM";
    const lastProduct = await tx.product.findFirst({
      where: {
        tenantId,
        systemCode: { startsWith: `${cleanPrefix}-` },
      },
      orderBy: { createdAt: "desc" },
      select: { systemCode: true },
    });

    let nextNumber = 1;
    if (lastProduct) {
      const match = lastProduct.systemCode.match(/-(\d+)$/);
      if (match && match[1]) {
        nextNumber = parseInt(match[1], 10) + 1;
      }
    }
    return `${cleanPrefix}-${String(nextNumber).padStart(4, "0")}`;
  }

  /**
   * Flujo estrella de la experta:
   * En 1 sola transacción atómica crea el producto, su proveedor principal,
   * el empaque si aplica, y registra el primer movimiento de COMPRA.
   */
  static async createProductWithInitialPurchase(dto: QuickProductWithPurchaseDTO) {
    return await prisma.$transaction(async (tx) => {
      // 1. Obtener datos del proveedor principal (si se envió)
      let supplier: any = null;
      if (dto.supplierId) {
        supplier = await tx.supplier.findFirst({
          where: { id: dto.supplierId, tenantId: dto.tenantId },
        });
        if (!supplier) throw new Error("Proveedor principal no encontrado");
      }

      // 2. Determinar categoría (si no se envía, usar la categoría General)
      let categoryId = dto.categoryId;
      if (!categoryId) {
        let generalCat = await tx.category.findFirst({
          where: { tenantId: dto.tenantId, businessCode: "GEN" },
        });
        if (!generalCat) {
          generalCat = await tx.category.create({
            data: { tenantId: dto.tenantId, name: "General", businessCode: "GEN" },
          });
        }
        categoryId = generalCat.id;
      }

      // Determinar si se registrará el primer movimiento en el Kardex
      const shouldRecordMovement =
        dto.recordInitialMovement !== undefined
          ? Boolean(dto.recordInitialMovement)
          : Boolean(
              (dto.package && Number(dto.package.packagesQty) > 0) ||
                Number(dto.directQuantity) > 0
            );

      // 3. Cálculos de costo unitario y (si aplica) movimiento inicial
      let totalUnits = 0;
      let totalMoney = 0;
      let unitCost = 0;
      let packageInfoStr: string | null = null;

      if (shouldRecordMovement) {
        const calc = calculatePurchaseValuation({
          package:
            dto.package && Number(dto.package.packagesQty) > 0
              ? {
                  packageName: dto.package.packageName,
                  unitsCount: Number(dto.package.unitsCount) || 1,
                  packageCost: Number(dto.package.packageCost) || 0,
                  packagesQty: Number(dto.package.packagesQty) || 1,
                }
              : undefined,
          directQuantity: dto.directQuantity,
          directUnitCost: dto.directUnitCost,
        });
        totalUnits = calc.totalUnits;
        totalMoney = calc.totalMoney;
        unitCost = calc.unitCost;
        packageInfoStr = calc.packageInfoStr;
      } else {
        // Sin movimiento inicial: calcular el costo unitario referencial si definió empaque o costo directo
        if (dto.package && Number(dto.package.unitsCount) > 0 && Number(dto.package.packageCost) > 0) {
          unitCost = Number(dto.package.packageCost) / Number(dto.package.unitsCount);
        } else if (dto.directUnitCost !== undefined) {
          unitCost = Number(dto.directUnitCost) || 0;
        }
      }

      const systemCode = await this.generateSystemCode(tx, dto.tenantId, dto.name);
      const initialSalePrice = dto.salePrice !== undefined ? dto.salePrice : unitCost;

      // 4. Crear el Producto
      const product = await tx.product.create({
        data: {
          tenantId: dto.tenantId,
          categoryId,
          systemCode,
          name: dto.name.trim(),
          barcode: dto.barcode?.trim() || null,
          baseUnit: dto.baseUnit || "unidad",
          costPrice: new Prisma.Decimal(unitCost),
          lastPurchaseCost: new Prisma.Decimal(unitCost),
          salePrice: new Prisma.Decimal(initialSalePrice),
          salePriceFollowsCost: true,
          currentStock: new Prisma.Decimal(shouldRecordMovement ? totalUnits : 0),
          minStockAlert: new Prisma.Decimal(dto.minStockAlert || 0),
        },
      });

      // 5. Si definió un empaque habitual (con o sin compra inicial), guardar plantilla del empaque
      if (dto.package && dto.package.packageName && Number(dto.package.unitsCount) > 0) {
        await tx.productPackage.create({
          data: {
            productId: product.id,
            packageName: dto.package.packageName.trim(),
            unitsCount: new Prisma.Decimal(dto.package.unitsCount),
            packageCost: new Prisma.Decimal(dto.package.packageCost || 0),
            packageSalePrice: new Prisma.Decimal(dto.package.packageCost || 0),
          },
        });
      }

      // 6. Vincular como Proveedor Principal (isPrimary: true) si se seleccionó
      if (supplier) {
        await tx.productSupplier.create({
          data: {
            productId: product.id,
            supplierId: supplier.id,
            isPrimary: true,
            lastUnitCost: new Prisma.Decimal(unitCost),
            packageDescription: dto.package?.packageName || null,
          },
        });
      }

      // 6b. Vincular Proveedores Secundarios si se enviaron
      if (Array.isArray(dto.secondarySupplierIds) && dto.secondarySupplierIds.length > 0) {
        const uniqueSecondaries = Array.from(
          new Set(dto.secondarySupplierIds.filter((id) => id && id !== supplier?.id))
        );
        for (const secId of uniqueSecondaries) {
          await tx.productSupplier.create({
            data: {
              productId: product.id,
              supplierId: secId,
              isPrimary: false,
            },
          });
        }
      }

      // 7. Registrar el movimiento de COMPRA en el Kardex solo si shouldRecordMovement && totalUnits > 0
      let movement: any = null;
      if (shouldRecordMovement && totalUnits > 0) {
        movement = await tx.inventoryMovement.create({
          data: {
            tenantId: dto.tenantId,
            productId: product.id,
            movementType: "COMPRA",
            quantityChanged: new Prisma.Decimal(totalUnits),
            stockAfter: new Prisma.Decimal(totalUnits),
            unitCost: new Prisma.Decimal(unitCost),
            totalAmount: new Prisma.Decimal(totalMoney),
            packageInfo: packageInfoStr,
            packageName: dto.package?.packageName,
            unitsPerPackage: dto.package ? new Prisma.Decimal(dto.package.unitsCount) : null,
            packagesQty:
              dto.package && dto.package.packagesQty
                ? new Prisma.Decimal(dto.package.packagesQty)
                : null,
            packageCost: dto.package ? new Prisma.Decimal(dto.package.packageCost) : null,
            supplierId: supplier?.id || null,
            supplierNameSnapshot: supplier?.name || null,
            notes: dto.notes || "Entrada inicial con alta de producto",
            userId: dto.userId,
            username: dto.username || "sistema",
          },
        });
      }

      // Auditoría
      await AuditService.log(
        {
          tenantId: dto.tenantId,
          userId: dto.userId,
          username: dto.username || "sistema",
          action: "CREATE_PRODUCT",
          entity: "product",
          entityId: product.id,
          details: movement
            ? `Creación del producto "${product.name}" con compra inicial de ${totalUnits} ${product.baseUnit}(s)`
            : `Creación del producto "${product.name}" en catálogo sin movimiento inicial`,
          newValues: {
            systemCode: product.systemCode,
            name: product.name,
            currentStock: shouldRecordMovement ? totalUnits : 0,
            costPrice: unitCost,
          },
        },
        tx
      );

      return {
        product,
        supplier,
        movement,
      };
    });
  }

  /**
   * Registrar nueva compra de un producto existente:
   * Calcula el costo promedio ponderado exacto y actualiza lastPurchaseCost.
   */
  static async recordPurchase(dto: {
    tenantId: string;
    userId?: string;
    username?: string;
    productId: string;
    supplierId: string;
    package?: PackageInput;
    directQuantity?: number;
    directUnitCost?: number;
    notes?: string;
  }) {
    return await prisma.$transaction(async (tx) => {
      const product = await tx.product.findFirst({
        where: { id: dto.productId, tenantId: dto.tenantId },
      });
      if (!product) throw new Error("Producto no encontrado");

      const supplier = await tx.supplier.findFirst({
        where: { id: dto.supplierId, tenantId: dto.tenantId },
      });
      if (!supplier) throw new Error("Proveedor no encontrado");

      const {
        totalUnits: boughtUnits,
        totalMoney: totalCost,
        unitCost,
        packageInfoStr,
      } = calculatePurchaseValuation({
        package: dto.package,
        directQuantity: dto.directQuantity,
        directUnitCost: dto.directUnitCost,
      });

      const prevStock = Number(product.currentStock);
      const prevCost = Number(product.costPrice);

      // Costo Promedio Ponderado mediante regla pura de dominio
      const { newStock, newWeightedCost } = calculateWeightedAverageCostDomain({
        previousStock: prevStock,
        previousCostPrice: prevCost,
        boughtUnits,
        totalPurchaseCost: totalCost,
        purchaseUnitCost: unitCost,
      });

      // Actualizar producto
      const updateData: any = {
        currentStock: new Prisma.Decimal(newStock),
        costPrice: new Prisma.Decimal(newWeightedCost),
        lastPurchaseCost: new Prisma.Decimal(unitCost),
      };
      if (product.salePriceFollowsCost) {
        updateData.salePrice = new Prisma.Decimal(unitCost);
      }

      await tx.product.update({
        where: { id: product.id },
        data: updateData,
      });

      // Actualizar o crear vinculación con este proveedor (guarda su último precio)
      await tx.productSupplier.upsert({
        where: {
          productId_supplierId: { productId: product.id, supplierId: supplier.id },
        },
        update: {
          lastUnitCost: new Prisma.Decimal(unitCost),
        },
        create: {
          productId: product.id,
          supplierId: supplier.id,
          isPrimary: false,
          lastUnitCost: new Prisma.Decimal(unitCost),
        },
      });

      // Registrar movimiento de COMPRA
      const movement = await tx.inventoryMovement.create({
        data: {
          tenantId: dto.tenantId,
          productId: product.id,
          movementType: "COMPRA",
          quantityChanged: new Prisma.Decimal(boughtUnits),
          stockAfter: new Prisma.Decimal(newStock),
          unitCost: new Prisma.Decimal(unitCost),
          totalAmount: new Prisma.Decimal(totalCost),
          packageInfo: packageInfoStr,
          packageName: dto.package?.packageName,
          unitsPerPackage: dto.package ? new Prisma.Decimal(dto.package.unitsCount) : null,
          packagesQty: dto.package ? new Prisma.Decimal(dto.package.packagesQty) : null,
          packageCost: dto.package ? new Prisma.Decimal(dto.package.packageCost) : null,
          supplierId: supplier.id,
          supplierNameSnapshot: supplier.name,
          notes: dto.notes,
          userId: dto.userId,
          username: dto.username,
        },
      });

      // Auditoría
      await AuditService.log(
        {
          tenantId: dto.tenantId,
          userId: dto.userId,
          username: dto.username || "sistema",
          action: "RECORD_PURCHASE",
          entity: "inventory_movement",
          entityId: movement.id,
          details: `Compra registrada de ${boughtUnits} unidades de "${product.name}" al proveedor "${supplier.name}"`,
          oldValues: { stock: prevStock, costPrice: prevCost },
          newValues: { stock: newStock, costPrice: newWeightedCost, purchaseCost: unitCost },
        },
        tx
      );

      return movement;
    });
  }

  /**
   * Registrar CONSUMO interno de restaurante (cocina / preparación de platos)
   * Se descuenta al costo promedio ponderado actual, con utilidad = 0.
   */
  static async recordConsumption(dto: RecordConsumptionDTO) {
    return await prisma.$transaction(async (tx) => {
      const product = await tx.product.findFirst({
        where: { id: dto.productId, tenantId: dto.tenantId },
      });
      if (!product) throw new Error("Producto no encontrado");

      const prevStock = Number(product.currentStock);
      const { newStock, unitCost, totalAmount } = calculateConsumptionValuationDomain({
        currentStock: prevStock,
        currentCostPrice: Number(product.costPrice),
        quantity: dto.quantity,
      });

      // Descontar stock
      await tx.product.update({
        where: { id: product.id },
        data: {
          currentStock: new Prisma.Decimal(newStock),
        },
      });

      // Kardex: CONSUMO sale al costo exacto, utilidad 0
      const movement = await tx.inventoryMovement.create({
        data: {
          tenantId: dto.tenantId,
          productId: product.id,
          movementType: "CONSUMO",
          quantityChanged: new Prisma.Decimal(-dto.quantity),
          stockAfter: new Prisma.Decimal(newStock),
          unitCost: new Prisma.Decimal(unitCost),
          unitPrice: new Prisma.Decimal(unitCost), // Sale al mismo costo
          totalAmount: new Prisma.Decimal(totalAmount),
          grossProfit: new Prisma.Decimal(0), // Utilidad cero en consumo
          referenceId: dto.referenceId,
          notes: dto.notes || "Consumo en cocina / preparación",
          userId: dto.userId,
          username: dto.username,
        },
      });

      // Auditoría
      await AuditService.log(
        {
          tenantId: dto.tenantId,
          userId: dto.userId,
          username: dto.username || "sistema",
          action: "RECORD_CONSUMPTION",
          entity: "inventory_movement",
          entityId: movement.id,
          details: `Consumo interno en cocina de ${dto.quantity} unidades de "${product.name}"`,
          oldValues: { stock: prevStock },
          newValues: { stock: newStock },
        },
        tx
      );

      return movement;
    });
  }

  /**
   * Cambiar proveedor principal (ej: el pollo subió y nos cambiamos a uno más barato).
   * Los movimientos pasados NO cambian (preservan su supplierNameSnapshot).
   */
  static async changePrimarySupplier(tenantId: string, productId: string, newPrimarySupplierId: string) {
    return await prisma.$transaction(async (tx) => {
      // 1. Quitar isPrimary a los demás
      await tx.productSupplier.updateMany({
        where: { productId },
        data: { isPrimary: false },
      });

      // 2. Establecer el nuevo principal
      const updated = await tx.productSupplier.upsert({
        where: {
          productId_supplierId: { productId, supplierId: newPrimarySupplierId },
        },
        update: { isPrimary: true },
        create: {
          productId,
          supplierId: newPrimarySupplierId,
          isPrimary: true,
        },
      });

      return updated;
    });
  }

  /**
   * Listar productos del tenant con empaques y proveedores
   */
  static async listProducts(tenantId: string, search?: string) {
    return await prisma.product.findMany({
      where: {
        tenantId,
        isActive: true,
        ...(search
          ? {
              OR: [
                { name: { contains: search.trim() } },
                { systemCode: { contains: search.trim() } },
                { barcode: { contains: search.trim() } },
              ],
            }
          : {}),
      },
      orderBy: { name: "asc" },
      include: {
        category: { select: { id: true, name: true, businessCode: true } },
        packages: true,
        suppliers: {
          include: {
            supplier: {
              select: { id: true, name: true, phone: true, contactName: true },
            },
          },
        },
      },
    });
  }

  /**
   * Detalle completo de un producto
   */
  static async getProductById(tenantId: string, id: string) {
    const product = await prisma.product.findFirst({
      where: { id, tenantId },
      include: {
        category: { select: { id: true, name: true, businessCode: true } },
        packages: true,
        suppliers: {
          include: {
            supplier: {
              select: { id: true, name: true, phone: true, contactName: true, email: true },
            },
          },
        },
      },
    });

    if (!product) {
      throw new Error("Producto no encontrado");
    }

    return product;
  }

  /**
   * Actualizar datos descriptivos del producto
   */
  static async updateProduct(
    tenantId: string,
    id: string,
    dto: {
      userId?: string;
      username?: string;
      name?: string;
      description?: string;
      barcode?: string;
      categoryId?: string;
      baseUnit?: string;
      salePrice?: number;
      minStockAlert?: number;
      imageBase64?: string;
    }
  ) {
    const existing = await prisma.product.findFirst({
      where: { id, tenantId },
    });
    if (!existing) {
      throw new Error("Producto no encontrado");
    }

    const updateData: any = {};
    if (dto.name !== undefined) updateData.name = dto.name.trim();
    if (dto.description !== undefined) updateData.description = dto.description.trim() || null;
    if (dto.barcode !== undefined) updateData.barcode = dto.barcode.trim() || null;
    if (dto.categoryId !== undefined) updateData.categoryId = dto.categoryId;
    if (dto.baseUnit !== undefined) updateData.baseUnit = dto.baseUnit.trim();
    if (dto.minStockAlert !== undefined) updateData.minStockAlert = new Prisma.Decimal(dto.minStockAlert);
    if (dto.imageBase64 !== undefined) updateData.imageBase64 = dto.imageBase64;

    // Si se modifica manualmente el precio de venta, se desactiva el seguimiento automático
    if (dto.salePrice !== undefined) {
      updateData.salePrice = new Prisma.Decimal(dto.salePrice);
      updateData.salePriceFollowsCost = false;
    }

    const updated = await prisma.product.update({
      where: { id },
      data: updateData,
    });

    // Auditoría de cambios (previene fraudes / modificaciones ocultas)
    await AuditService.log({
      tenantId,
      userId: dto.userId,
      username: dto.username || "sistema",
      action: "UPDATE_PRODUCT",
      entity: "product",
      entityId: id,
      details: `Modificación de datos del producto "${existing.name}" (${existing.systemCode})`,
      oldValues: {
        name: existing.name,
        barcode: existing.barcode,
        salePrice: Number(existing.salePrice),
        minStockAlert: Number(existing.minStockAlert),
      },
      newValues: {
        name: updated.name,
        barcode: updated.barcode,
        salePrice: Number(updated.salePrice),
        minStockAlert: Number(updated.minStockAlert),
      },
    });

    return updated;
  }

  /**
   * Baja lógica de producto (is_active = false)
   */
  static async deleteProduct(tenantId: string, id: string, meta?: { userId?: string; username?: string }) {
    const existing = await prisma.product.findFirst({
      where: { id, tenantId },
    });
    if (!existing) {
      throw new Error("Producto no encontrado");
    }

    const updated = await prisma.product.update({
      where: { id },
      data: { isActive: false },
    });

    // Auditoría de baja lógica
    await AuditService.log({
      tenantId,
      userId: meta?.userId,
      username: meta?.username || "sistema",
      action: "DELETE_PRODUCT",
      entity: "product",
      entityId: id,
      details: `Baja lógica (eliminación) del producto "${existing.name}" (${existing.systemCode})`,
    });

    return updated;
  }

  /**
   * Vincular proveedor secundario a un producto existente con empaque o costo propio
   */
  static async linkSupplier(
    tenantId: string,
    productId: string,
    dto: {
      supplierId: string;
      setAsPrimary?: boolean;
      lastUnitCost?: number;
      packageDescription?: string;
      supplierProductCode?: string;
      notes?: string;
    }
  ) {
    const product = await prisma.product.findFirst({
      where: { id: productId, tenantId },
    });
    if (!product) throw new Error("Producto no encontrado");

    const supplier = await prisma.supplier.findFirst({
      where: { id: dto.supplierId, tenantId },
    });
    if (!supplier) throw new Error("Proveedor no encontrado");

    return await prisma.$transaction(async (tx) => {
      const hasPrimary = await tx.productSupplier.findFirst({
        where: { productId, isPrimary: true },
      });

      const shouldBePrimary = Boolean(dto.setAsPrimary) || !hasPrimary;

      if (shouldBePrimary) {
        await tx.productSupplier.updateMany({
          where: { productId },
          data: { isPrimary: false },
        });
      }

      return await tx.productSupplier.upsert({
        where: {
          productId_supplierId: { productId, supplierId: dto.supplierId },
        },
        update: {
          ...(shouldBePrimary ? { isPrimary: true } : {}),
          lastUnitCost:
            dto.lastUnitCost !== undefined ? new Prisma.Decimal(dto.lastUnitCost) : undefined,
          packageDescription: dto.packageDescription?.trim() || undefined,
          supplierProductCode: dto.supplierProductCode?.trim() || undefined,
          notes: dto.notes?.trim() || undefined,
        },
        create: {
          productId,
          supplierId: dto.supplierId,
          isPrimary: shouldBePrimary,
          lastUnitCost:
            dto.lastUnitCost !== undefined ? new Prisma.Decimal(dto.lastUnitCost) : null,
          packageDescription: dto.packageDescription?.trim() || null,
          supplierProductCode: dto.supplierProductCode?.trim() || null,
          notes: dto.notes?.trim() || null,
        },
      });
    });
  }

  /**
   * Desvincular proveedor secundario de un producto
   */
  static async unlinkSupplier(tenantId: string, productId: string, supplierId: string) {
    const link = await prisma.productSupplier.findUnique({
      where: {
        productId_supplierId: { productId, supplierId },
      },
    });
    if (!link) {
      throw new Error("El proveedor no está vinculado a este producto");
    }

    if (link.isPrimary) {
      throw new Error(
        "No puedes desvincular el proveedor principal. Asigna primero otro proveedor como principal."
      );
    }

    return await prisma.productSupplier.delete({
      where: {
        productId_supplierId: { productId, supplierId },
      },
    });
  }

  /**
   * Obtener movimientos de Kardex con filtros
   */
  static async getKardexMovements(
    tenantId: string,
    filters: {
      productId?: string;
      movementType?: any;
      startDate?: Date | string;
      endDate?: Date | string;
      limit?: number;
    }
  ) {
    return await prisma.inventoryMovement.findMany({
      where: {
        tenantId,
        ...(filters.productId ? { productId: filters.productId } : {}),
        ...(filters.movementType ? { movementType: filters.movementType } : {}),
        ...(filters.startDate || filters.endDate
          ? {
              createdAt: {
                ...(filters.startDate ? { gte: new Date(filters.startDate) } : {}),
                ...(filters.endDate ? { lte: new Date(filters.endDate) } : {}),
              },
            }
          : {}),
      },
      orderBy: { createdAt: "desc" },
      take: filters.limit ? Number(filters.limit) : 100,
      include: {
        product: { select: { id: true, name: true, systemCode: true, baseUnit: true } },
        supplier: { select: { id: true, name: true } },
        user: { select: { id: true, name: true, username: true } },
      },
    });
  }
}

