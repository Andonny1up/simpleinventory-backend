import crypto from "crypto";
import { prisma } from "../infrastructure/database/prisma-client";
import { Prisma } from "@prisma/client";
import { AuditService } from "./audit-service";
import {
  calculatePurchaseValuation,
  calculateWeightedAverageCostDomain,
  calculateConsumptionValuationDomain,
  validateMovementReversalDomain,
  resolvePositiveEntryValuation,
  distributeBatchDiscount,
  round4,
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
   * Genera un código de sistema único no colisionante (ej: POL-0001 o GEN-0001).
   * Se filtra el prefijo en memoria sobre los códigos del tenant para evitar el operador SQL `LIKE ... COLLATE utf8mb4_bin`
   * de Prisma 7 que causa el error MySQL 1267 (Illegal mix of collations) en servidores MariaDB/Hostinger.
   */
  private static async generateSystemCode(tx: Prisma.TransactionClient, tenantId: string, name: string): Promise<string> {
    const cleanPrefix =
      name
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .substring(0, 3)
        .toUpperCase()
        .replace(/[^A-Z]/g, "I")
        .padEnd(3, "X") || "ITM";

    const existingCodes = await tx.product.findMany({
      where: { tenantId },
      select: { systemCode: true },
    });

    const prefixWithDash = `${cleanPrefix}-`;
    let maxNumber = 0;

    for (const item of existingCodes) {
      if (item.systemCode && item.systemCode.toUpperCase().startsWith(prefixWithDash)) {
        const match = item.systemCode.match(/-(\d+)$/);
        if (match && match[1]) {
          const num = parseInt(match[1], 10);
          if (!isNaN(num) && num > maxNumber) {
            maxNumber = num;
          }
        }
      }
    }

    const nextNumber = maxNumber + 1;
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
      await this.lockProductRows(tx, dto.tenantId, [dto.productId]);
      const product = await tx.product.findFirst({
        where: { id: dto.productId, tenantId: dto.tenantId, isActive: true },
      });
      if (!product) throw new Error("Producto no encontrado o inactivo");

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
          packagesQty:
            dto.package && dto.package.packagesQty != null
              ? new Prisma.Decimal(dto.package.packagesQty)
              : null,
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
      await this.lockProductRows(tx, dto.tenantId, [dto.productId]);
      const product = await tx.product.findFirst({
        where: { id: dto.productId, tenantId: dto.tenantId, isActive: true },
      });
      if (!product) throw new Error("Producto no encontrado o inactivo");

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
    const products = await prisma.product.findMany({
      where: {
        tenantId,
        isActive: true,
      },
      orderBy: { createdAt: "desc" },
      include: {
        category: { select: { id: true, name: true, businessCode: true } },
        packages: { orderBy: { createdAt: "asc" } },
        suppliers: {
          include: {
            supplier: {
              select: { id: true, name: true, phone: true, contactName: true },
            },
          },
        },
      },
    });

    if (!search || !search.trim()) return products;
    const q = search.trim().toLowerCase();
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.systemCode.toLowerCase().includes(q) ||
        Boolean(p.barcode && p.barcode.toLowerCase().includes(q))
    );
  }

  /**
   * Detalle completo de un producto
   */
  static async getProductById(tenantId: string, id: string) {
    const product = await prisma.product.findFirst({
      where: { id, tenantId },
      include: {
        category: { select: { id: true, name: true, businessCode: true } },
        packages: { orderBy: { createdAt: "asc" } },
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
   * Actualizar datos descriptivos del producto, alerta de stock, categoría y empaques/grupos.
   * El código único (systemCode) JAMÁS cambia aunque cambie la categoría o el nombre.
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
      costPrice?: number;
      salePrice?: number;
      minStockAlert?: number;
      imageBase64?: string;
      packages?: Array<{
        packageName: string;
        unitsCount: number;
        packageCost?: number;
      }>;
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
    if (dto.categoryId !== undefined && dto.categoryId) updateData.categoryId = dto.categoryId;
    if (dto.baseUnit !== undefined) updateData.baseUnit = dto.baseUnit.trim();
    if (dto.minStockAlert !== undefined)
      updateData.minStockAlert = new Prisma.Decimal(dto.minStockAlert);
    if (dto.costPrice !== undefined) {
      const parsedCost = Number(dto.costPrice);
      if (isNaN(parsedCost) || parsedCost < 0) {
        throw new Error("El costo promedio (CPP) debe ser un número mayor o igual a 0");
      }
      const isChangingCost = Math.abs(parsedCost - Number(existing.costPrice)) > 0.00001;
      if (isChangingCost) {
        if (Number(existing.currentStock) > 0) {
          throw new Error(
            "No se puede modificar el costo promedio (CPP) manualmente mientras el producto tenga stock en bodega. Anula la entrada errónea en el Kardex y regístrala nuevamente."
          );
        }
        updateData.costPrice = new Prisma.Decimal(parsedCost);
        if (existing.salePriceFollowsCost && dto.salePrice === undefined) {
          updateData.salePrice = new Prisma.Decimal(parsedCost);
        }
      }
    }
    if (dto.imageBase64 !== undefined) updateData.imageBase64 = dto.imageBase64;

    // Si se modifica manualmente el precio de venta, se desactiva el seguimiento automático
    if (dto.salePrice !== undefined) {
      updateData.salePrice = new Prisma.Decimal(dto.salePrice);
      updateData.salePriceFollowsCost = false;
    }

    const updated = await prisma.$transaction(async (tx) => {
      const prod = await tx.product.update({
        where: { id },
        data: updateData,
      });

      // Si se enviaron empaques/grupos (ej. Caja de 20 unidades por $4,000), sincronizarlos
      // El primer empaque del arreglo queda como el empaque por defecto (createdAt secuencial)
      if (Array.isArray(dto.packages)) {
        await tx.productPackage.deleteMany({
          where: { productId: id },
        });

        const baseTime = Date.now();
        for (let idx = 0; idx < dto.packages.length; idx++) {
          const pkg = dto.packages[idx];
          if (pkg && pkg.packageName && Number(pkg.unitsCount) > 0) {
            await tx.productPackage.create({
              data: {
                productId: id,
                packageName: pkg.packageName.trim(),
                unitsCount: new Prisma.Decimal(pkg.unitsCount),
                packageCost: new Prisma.Decimal(pkg.packageCost || 0),
                packageSalePrice: new Prisma.Decimal(pkg.packageCost || 0),
                createdAt: new Date(baseTime + idx * 1000),
              },
            });
          }
        }
      }

      return prod;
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
        categoryId: existing.categoryId,
        barcode: existing.barcode,
        costPrice: Number(existing.costPrice),
        salePrice: Number(existing.salePrice),
        minStockAlert: Number(existing.minStockAlert),
      },
      newValues: {
        name: updated.name,
        categoryId: updated.categoryId,
        barcode: updated.barcode,
        costPrice: Number(updated.costPrice),
        salePrice: Number(updated.salePrice),
        minStockAlert: Number(updated.minStockAlert),
      },
    });

    return await this.getProductById(tenantId, id);
  }

  /**
   * Baja lógica de producto (is_active = false).
   * Solo se permite si el stock actual es 0 y no existen movimientos vigentes (no anulados) en el Kardex.
   */
  static async deleteProduct(tenantId: string, id: string, meta?: { userId?: string; username?: string }) {
    const existing = await prisma.product.findFirst({
      where: { id, tenantId, isActive: true },
    });
    if (!existing) {
      throw new Error("Producto no encontrado");
    }

    const currentStock = Number(existing.currentStock || 0);
    if (currentStock > 0) {
      throw new Error(
        `No se puede eliminar "${existing.name}" porque aún tiene stock disponible (${currentStock} ${existing.baseUnit}s). Anula las entradas o ajusta el stock a 0 primero.`
      );
    }

    const movements = await prisma.inventoryMovement.findMany({
      where: { tenantId, productId: id },
      select: { id: true, notes: true, referenceId: true },
    });

    const activeMovementsCount = movements.filter((m) => {
      const isVoided = Boolean(m.notes && m.notes.includes("[ANULADO]"));
      const isCounterEntry = Boolean(m.referenceId && m.referenceId.startsWith("ANULACION:"));
      return !isVoided && !isCounterEntry;
    }).length;

    if (activeMovementsCount > 0) {
      throw new Error(
        `No se puede eliminar "${existing.name}" porque tiene ${activeMovementsCount} movimiento(s) activo(s) en el Kardex. Anula primero los movimientos erróneos.`
      );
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
   * Bloqueo pesimista a nivel de fila (SELECT ... FOR UPDATE) ordenado por ID
   * para evitar Lost Updates en consumos/compras simultáneas sin riesgo de deadlocks.
   */
  private static async lockProductRows(
    tx: Prisma.TransactionClient,
    tenantId: string,
    productIds: string[]
  ): Promise<void> {
    const sortedIds = Array.from(new Set(productIds.filter(Boolean))).sort();
    if (sortedIds.length === 0) return;
    await tx.$queryRaw(
      Prisma.sql`SELECT id FROM products WHERE tenant_id = ${tenantId} AND id IN (${Prisma.join(
        sortedIds
      )}) FOR UPDATE`
    );
  }

  private static parseFilterDate(raw: Date | string, boundary: "start" | "end"): Date {
    if (raw instanceof Date) return raw;
    const str = String(raw);
    if (str.includes("T")) return new Date(str);
    return boundary === "start" ? new Date(`${str}T00:00:00.000`) : new Date(`${str}T23:59:59.999`);
  }

  /**
   * Enriquecer los movimientos de la página actual con:
   * - `voidStatus`: evaluación real contra la BD completa usando MAX(created_at) por producto.
   * - `counterEntry`: contra-asiento ANULACION:<id> vinculado cuando está anulado.
   */
  private static async enrichMovementsWithVoidMetadata(tenantId: string, rows: any[]) {
    if (rows.length === 0) return [];

    const productIds = Array.from(new Set(rows.map((r) => r.productId).filter(Boolean)));
    const latestActiveByProduct = new Map<string, number>();

    if (productIds.length > 0) {
      const latestRows = await prisma.$queryRaw<
        Array<{ productId: string; maxCreatedAt: Date | string | null }>
      >(Prisma.sql`
        SELECT
          m.product_id AS productId,
          MAX(m.created_at) AS maxCreatedAt
        FROM inventory_movements m
        WHERE m.tenant_id = ${tenantId}
          AND m.product_id IN (${Prisma.join(productIds)})
          AND (m.notes IS NULL OR m.notes NOT LIKE '%[ANULADO]%')
          AND (m.reference_id IS NULL OR m.reference_id NOT LIKE 'ANULACION:%')
        GROUP BY m.product_id
      `);
      for (const lr of latestRows) {
        if (lr.maxCreatedAt) {
          latestActiveByProduct.set(lr.productId, new Date(lr.maxCreatedAt).getTime());
        }
      }
    }

    const voidedIds = rows
      .filter((r) => Boolean(r.notes && String(r.notes).includes("[ANULADO]")))
      .map((r) => r.id);

    const counterByOriginalId = new Map<string, any>();
    if (voidedIds.length > 0) {
      const refIds = voidedIds.flatMap((id) => [`ANULACION:${id}`, `ANULACION:${id} `]);
      const counters = await prisma.inventoryMovement.findMany({
        where: { tenantId, referenceId: { in: refIds } },
        include: {
          product: { select: { id: true, name: true, systemCode: true, baseUnit: true } },
          supplier: { select: { id: true, name: true } },
          event: { select: { id: true, name: true, eventDate: true, status: true } },
          user: { select: { id: true, name: true, username: true } },
        },
      });
      for (const c of counters) {
        if (c.referenceId?.startsWith("ANULACION:")) {
          counterByOriginalId.set(c.referenceId.slice("ANULACION:".length).trim(), c);
        }
      }
    }

    return rows.map((row) => {
      const notes = row.notes || "";
      const refId = row.referenceId || "";
      const isAlreadyVoided = notes.includes("[ANULADO]");
      const isCounterEntry = refId.startsWith("ANULACION:");
      const qtyChanged = Number(row.quantityChanged);
      const currentStock = Number(row.product?.currentStock ?? 0);
      const rowTime = new Date(row.createdAt).getTime();
      const maxActiveTime = latestActiveByProduct.get(row.productId);

      let canVoid = false;
      let lockReason: string | null = null;

      if (isAlreadyVoided) {
        lockReason = "Este movimiento ya fue anulado.";
      } else if (isCounterEntry) {
        lockReason = "Es un contra-asiento de anulación inmutable.";
      } else if (maxActiveTime !== undefined && maxActiveTime > rowTime) {
        lockReason =
          "Este insumo ya tuvo movimientos o consumos posteriores. Usa 'Ajuste de Inventario' por la diferencia.";
      } else if (qtyChanged > 0 && round4(currentStock) < round4(qtyChanged)) {
        lockReason =
          "Parte de este stock ya fue consumido. Usa 'Ajuste de Inventario' por la diferencia.";
      } else {
        canVoid = true;
      }

      return {
        ...row,
        voidStatus: {
          canVoid,
          isAlreadyVoided,
          isCounterEntry,
          lockReason,
        },
        counterEntry: isAlreadyVoided ? counterByOriginalId.get(row.id) || null : null,
      };
    });
  }

  /**
   * Obtener movimientos de Kardex (modo legacy compatible con Reportes y Dashboard).
   */
  static async getKardexMovements(
    tenantId: string,
    filters: {
      productId?: string;
      supplierId?: string;
      movementType?: any;
      startDate?: Date | string;
      endDate?: Date | string;
      limit?: number;
      includeEvents?: boolean;
    }
  ) {
    const includeEvents = filters.includeEvents !== false;
    const parsedStartDate = filters.startDate
      ? this.parseFilterDate(filters.startDate, "start")
      : undefined;
    const parsedEndDate = filters.endDate
      ? this.parseFilterDate(filters.endDate, "end")
      : undefined;

    const rows = await prisma.inventoryMovement.findMany({
      where: {
        tenantId,
        ...(filters.productId ? { productId: filters.productId } : {}),
        ...(filters.supplierId ? { supplierId: filters.supplierId } : {}),
        ...(filters.movementType ? { movementType: filters.movementType } : {}),
        ...(parsedStartDate || parsedEndDate
          ? {
            createdAt: {
              ...(parsedStartDate ? { gte: parsedStartDate } : {}),
              ...(parsedEndDate ? { lte: parsedEndDate } : {}),
            },
          }
          : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: filters.limit ? Number(filters.limit) : 100,
      include: {
        product: {
          select: { id: true, name: true, systemCode: true, baseUnit: true, currentStock: true },
        },
        supplier: { select: { id: true, name: true } },
        ...(includeEvents
          ? { event: { select: { id: true, name: true, eventDate: true, status: true } } }
          : {}),
        user: { select: { id: true, name: true, username: true } },
      },
    });

    if (includeEvents) return rows;
    return rows.map((r: any) => ({ ...r, eventId: null, event: null }));
  }

  /**
   * Consulta de Kardex con filtros reales en SQL y paginación desde el servidor
   * (soporta vista detallada y vista agrupada por lotes, siempre ordenando lo último agregado primero).
   * Usa SQL parametrizado sin `COLLATE utf8mb4_bin` para máxima compatibilidad con MariaDB.
   */
  static async getKardexMovementsPaginated(
    tenantId: string,
    filters: {
      productId?: string;
      supplierId?: string;
      supplierName?: string;
      eventId?: string;
      includeEvents?: boolean;
      movementType?: string;
      direction?: "in" | "out";
      search?: string;
      startDate?: Date | string;
      endDate?: Date | string;
      onlyPositive?: boolean;
      view?: "detailed" | "batches";
      page?: number;
      pageSize?: number;
    }
  ) {
    const includeEvents = filters.includeEvents !== false;
    const view = filters.view === "batches" ? "batches" : "detailed";
    const pageSize = Math.min(500, Math.max(1, Number(filters.pageSize) || 20));
    const requestedPage = Math.max(1, Number(filters.page) || 1);

    const parsedStartDate = filters.startDate
      ? this.parseFilterDate(filters.startDate, "start")
      : undefined;
    const parsedEndDate = filters.endDate
      ? this.parseFilterDate(filters.endDate, "end")
      : undefined;

    const conditions: Prisma.Sql[] = [Prisma.sql`m.tenant_id = ${tenantId}`];

    if (filters.productId) {
      conditions.push(Prisma.sql`m.product_id = ${filters.productId}`);
    }
    if (filters.supplierId) {
      conditions.push(Prisma.sql`m.supplier_id = ${filters.supplierId}`);
    }
    if (includeEvents && filters.eventId && filters.eventId !== "all") {
      if (filters.eventId === "__none__") {
        conditions.push(Prisma.sql`m.event_id IS NULL`);
      } else {
        conditions.push(Prisma.sql`m.event_id = ${filters.eventId}`);
      }
    }
    if (filters.supplierName && filters.supplierName !== "all") {
      if (filters.supplierName === "__none__" || filters.supplierName === "Compra Directa / Sin Proveedor") {
        conditions.push(
          Prisma.sql`(m.supplier_name_snapshot IS NULL OR TRIM(m.supplier_name_snapshot) = '')`
        );
      } else {
        conditions.push(
          Prisma.sql`TRIM(m.supplier_name_snapshot) = ${filters.supplierName.trim()}`
        );
      }
    }
    if (filters.onlyPositive || filters.direction === "in") {
      conditions.push(Prisma.sql`m.quantity_changed > 0`);
    } else if (filters.direction === "out") {
      conditions.push(Prisma.sql`m.quantity_changed < 0`);
    }
    if (parsedStartDate) {
      conditions.push(Prisma.sql`m.created_at >= ${parsedStartDate}`);
    }
    if (parsedEndDate) {
      conditions.push(Prisma.sql`m.created_at <= ${parsedEndDate}`);
    }

    const rawType = (filters.movementType || "ALL").toUpperCase();
    const validDbTypes = new Set(["COMPRA", "CONSUMO", "MERMA", "AJUSTE", "VENTA"]);
    if (rawType === "VOIDED") {
      conditions.push(Prisma.sql`m.notes LIKE '%[ANULADO]%'`);
    } else {
      conditions.push(Prisma.sql`(m.notes IS NULL OR m.notes NOT LIKE '%[ANULADO]%')`);
      conditions.push(
        Prisma.sql`(m.reference_id IS NULL OR m.reference_id NOT LIKE 'ANULACION:%')`
      );
      if (validDbTypes.has(rawType)) {
        conditions.push(Prisma.sql`m.movement_type = ${rawType}`);
      }
    }

    const cleanSearch = filters.search?.trim();
    if (cleanSearch) {
      const likePattern = `%${cleanSearch}%`;
      if (includeEvents) {
        conditions.push(Prisma.sql`(
          p.name LIKE ${likePattern}
          OR p.system_code LIKE ${likePattern}
          OR m.notes LIKE ${likePattern}
          OR m.reference_id LIKE ${likePattern}
          OR m.source_batch_code LIKE ${likePattern}
          OR m.supplier_name_snapshot LIKE ${likePattern}
          OR m.package_info LIKE ${likePattern}
          OR ev.name LIKE ${likePattern}
        )`);
      } else {
        conditions.push(Prisma.sql`(
          p.name LIKE ${likePattern}
          OR p.system_code LIKE ${likePattern}
          OR m.notes LIKE ${likePattern}
          OR m.reference_id LIKE ${likePattern}
          OR m.source_batch_code LIKE ${likePattern}
          OR m.supplier_name_snapshot LIKE ${likePattern}
          OR m.package_info LIKE ${likePattern}
        )`);
      }
    }

    const whereClause = Prisma.join(conditions, " AND ");

    // Contador real de anulados (para el badge de pestaña Anulados)
    const voidedConditions: Prisma.Sql[] = [
      Prisma.sql`m.tenant_id = ${tenantId}`,
      Prisma.sql`m.notes LIKE '%[ANULADO]%'`,
    ];
    if (filters.productId) {
      voidedConditions.push(Prisma.sql`m.product_id = ${filters.productId}`);
    }
    if (filters.supplierId) {
      voidedConditions.push(Prisma.sql`m.supplier_id = ${filters.supplierId}`);
    }
    const voidedWhereClause = Prisma.join(voidedConditions, " AND ");

    const [voidedCountRow] = await prisma.$queryRaw<Array<{ cnt: bigint | number }>>(Prisma.sql`
      SELECT COUNT(*) AS cnt
      FROM inventory_movements m
      WHERE ${voidedWhereClause}
    `);
    const voidedCount = Number(voidedCountRow?.cnt || 0);

    if (view === "detailed") {
      const [aggRow] = await prisma.$queryRaw<
        Array<{ total: bigint | number; totalAmount: any; totalDiscount: any }>
      >(Prisma.sql`
        SELECT
          COUNT(*) AS total,
          COALESCE(SUM(m.total_amount), 0) AS totalAmount,
          COALESCE(SUM(COALESCE(m.discount_amount, 0)), 0) AS totalDiscount
        FROM inventory_movements m
        LEFT JOIN products p ON p.id = m.product_id
        LEFT JOIN inventory_events ev ON ev.id = m.event_id
        WHERE ${whereClause}
      `);

      const total = Number(aggRow?.total || 0);
      const totalAmount = round4(Number(aggRow?.totalAmount || 0));
      const totalDiscount = round4(Number(aggRow?.totalDiscount || 0));
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const page = Math.min(requestedPage, totalPages);
      const offset = (page - 1) * pageSize;

      const idRows = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        SELECT m.id
        FROM inventory_movements m
        LEFT JOIN products p ON p.id = m.product_id
        LEFT JOIN inventory_events ev ON ev.id = m.event_id
        WHERE ${whereClause}
        ORDER BY m.created_at DESC, m.id DESC
        LIMIT ${pageSize} OFFSET ${offset}
      `);

      const orderedIds = idRows.map((r) => r.id);
      let enriched: any[] = [];
      if (orderedIds.length > 0) {
        const hydrated = await prisma.inventoryMovement.findMany({
          where: { id: { in: orderedIds } },
          include: {
            product: {
              select: { id: true, name: true, systemCode: true, baseUnit: true, currentStock: true },
            },
            supplier: { select: { id: true, name: true } },
            event: { select: { id: true, name: true, eventDate: true, status: true } },
            user: { select: { id: true, name: true, username: true } },
          },
        });
        const byId = new Map(hydrated.map((h) => [h.id, h]));
        const ordered = orderedIds.map((id) => byId.get(id)).filter(Boolean);
        const enrichedRaw = await this.enrichMovementsWithVoidMetadata(tenantId, ordered);
        enriched = includeEvents
          ? enrichedRaw
          : enrichedRaw.map((m: any) => ({ ...m, eventId: null, event: null }));
      }

      return {
        items: enriched,
        batches: [],
        meta: {
          view: "detailed" as const,
          total,
          page,
          pageSize,
          totalPages,
          voidedCount,
          totalAmount,
          totalDiscount,
        },
      };
    }

    // Vista agrupada por lotes: paginación real por lote en SQL
    const batchKeyExpr = Prisma.sql`CASE WHEN m.reference_id LIKE 'LOTE-%' THEN m.reference_id ELSE CONCAT('SINGLE-', m.id) END`;

    const [batchAggRow] = await prisma.$queryRaw<
      Array<{ total: bigint | number; totalAmount: any; totalDiscount: any }>
    >(Prisma.sql`
      SELECT
        COUNT(DISTINCT ${batchKeyExpr}) AS total,
        COALESCE(SUM(m.total_amount), 0) AS totalAmount,
        COALESCE(SUM(COALESCE(m.discount_amount, 0)), 0) AS totalDiscount
      FROM inventory_movements m
      LEFT JOIN products p ON p.id = m.product_id
      LEFT JOIN inventory_events ev ON ev.id = m.event_id
      WHERE ${whereClause}
    `);

    const total = Number(batchAggRow?.total || 0);
    const totalAmount = round4(Number(batchAggRow?.totalAmount || 0));
    const totalDiscount = round4(Number(batchAggRow?.totalDiscount || 0));
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(requestedPage, totalPages);
    const offset = (page - 1) * pageSize;

    const batchKeyRows = await prisma.$queryRaw<
      Array<{ batchKey: string; latestAt: Date | string }>
    >(Prisma.sql`
      SELECT
        ${batchKeyExpr} AS batchKey,
        MAX(m.created_at) AS latestAt
      FROM inventory_movements m
      LEFT JOIN products p ON p.id = m.product_id
      LEFT JOIN inventory_events ev ON ev.id = m.event_id
      WHERE ${whereClause}
      GROUP BY batchKey
      ORDER BY latestAt DESC, batchKey DESC
      LIMIT ${pageSize} OFFSET ${offset}
    `);

    const pageBatchKeys = batchKeyRows.map((r) => r.batchKey);
    if (pageBatchKeys.length === 0) {
      return {
        items: [],
        batches: [],
        meta: {
          view: "batches" as const,
          total,
          page,
          pageSize,
          totalPages,
          voidedCount,
          totalAmount,
          totalDiscount,
        },
      };
    }

    const batchMemberIdRows = await prisma.$queryRaw<Array<{ id: string; batchKey: string }>>(
      Prisma.sql`
        SELECT
          m.id,
          ${batchKeyExpr} AS batchKey
        FROM inventory_movements m
        LEFT JOIN products p ON p.id = m.product_id
        LEFT JOIN inventory_events ev ON ev.id = m.event_id
        WHERE ${whereClause}
          AND (${batchKeyExpr}) IN (${Prisma.join(pageBatchKeys)})
        ORDER BY m.created_at DESC, m.id DESC
      `
    );

    const memberIds = batchMemberIdRows.map((r) => r.id);
    const hydratedMembers = await prisma.inventoryMovement.findMany({
      where: { id: { in: memberIds } },
      include: {
        product: {
          select: { id: true, name: true, systemCode: true, baseUnit: true, currentStock: true },
        },
        supplier: { select: { id: true, name: true } },
        event: { select: { id: true, name: true, eventDate: true, status: true } },
        user: { select: { id: true, name: true, username: true } },
      },
    });
    const hydratedById = new Map(hydratedMembers.map((h) => [h.id, h]));
    const orderedMembers = memberIds.map((id) => hydratedById.get(id)).filter(Boolean);
    const enrichedMembersRaw = await this.enrichMovementsWithVoidMetadata(tenantId, orderedMembers);
    const enrichedMembers = includeEvents
      ? enrichedMembersRaw
      : enrichedMembersRaw.map((m: any) => ({ ...m, eventId: null, event: null }));
    const enrichedById = new Map(enrichedMembers.map((m) => [m.id, m]));

    const groupedMap = new Map<string, any>();
    for (const key of pageBatchKeys) {
      groupedMap.set(key, null);
    }

    for (const row of batchMemberIdRows) {
      const m = enrichedById.get(row.id);
      if (!m) continue;
      const rawRef = m.referenceId?.trim() || "";
      const isBatchRef = rawRef.startsWith("LOTE-");
      const parts = rawRef.split("|").map((s: string) => s.trim());
      const batchCode = isBatchRef ? parts[0] : `MOV-${m.id.substring(0, 6).toUpperCase()}`;
      const externalRef =
        parts.length > 1 ? parts.slice(1).join(" | ") : !isBatchRef && rawRef ? rawRef : null;

      const existing = groupedMap.get(row.batchKey);
      const itemDiscount = round4(Number(m.discountAmount) || 0);
      const itemBatchDiscount = round4(Number(m.batchDiscountTotal) || 0);
      if (existing) {
        existing.items.push(m);
        existing.totalAmount = round4(existing.totalAmount + (Number(m.totalAmount) || 0));
        existing.totalDiscount = round4(existing.totalDiscount + itemDiscount);
        existing.netAmount = round4(existing.totalAmount - existing.totalDiscount);
        if (itemBatchDiscount > existing.batchDiscountTotal) {
          existing.batchDiscountTotal = itemBatchDiscount;
        }
      } else {
        const gross = round4(Number(m.totalAmount) || 0);
        groupedMap.set(row.batchKey, {
          batchKey: row.batchKey,
          isBatch: isBatchRef,
          batchCode,
          externalRef,
          movementType: m.movementType,
          supplierName: m.supplierNameSnapshot || m.supplier?.name || null,
          eventId: includeEvents ? m.event?.id || m.eventId || null : null,
          eventName: includeEvents ? m.event?.name || null : null,
          eventStatus: includeEvents ? m.event?.status || null : null,
          sourceBatchCode: m.sourceBatchCode || null,
          dispatchedExitBatchCode: null as string | null,
          createdAt: m.createdAt,
          userName: m.user?.name || m.user?.username || m.username || null,
          totalAmount: gross,
          totalDiscount: itemDiscount,
          batchDiscountTotal: itemBatchDiscount,
          netAmount: round4(gross - itemDiscount),
          items: [m],
        });
      }
    }

    const batches = pageBatchKeys.map((k) => groupedMap.get(k)).filter(Boolean);

    // Detectar qué lotes de entrada de esta página ya tienen una salida por lote activa (evita doble salida)
    const entryBatchCodes = batches
      .filter((b: any) => b.items.some((it: any) => Number(it.quantityChanged) > 0))
      .map((b: any) => b.batchCode)
      .filter(Boolean);

    if (entryBatchCodes.length > 0) {
      const dispatchedRows = await prisma.$queryRaw<
        Array<{ sourceBatchCode: string; exitRef: string | null; exitId: string }>
      >(Prisma.sql`
        SELECT
          m.source_batch_code AS sourceBatchCode,
          m.reference_id AS exitRef,
          m.id AS exitId
        FROM inventory_movements m
        WHERE m.tenant_id = ${tenantId}
          AND m.source_batch_code IN (${Prisma.join(entryBatchCodes)})
          AND (m.notes IS NULL OR m.notes NOT LIKE '%[ANULADO]%')
          AND (m.reference_id IS NULL OR m.reference_id NOT LIKE 'ANULACION:%')
        ORDER BY m.created_at DESC
      `);

      const dispatchBySource = new Map<string, string>();
      for (const dr of dispatchedRows) {
        if (!dr.sourceBatchCode || dispatchBySource.has(dr.sourceBatchCode)) continue;
        const exitCode = dr.exitRef
          ? dr.exitRef.split("|")[0]!.trim()
          : `MOV-${dr.exitId.substring(0, 6).toUpperCase()}`;
        dispatchBySource.set(dr.sourceBatchCode, exitCode);
      }

      for (const b of batches) {
        if (dispatchBySource.has(b.batchCode)) {
          b.dispatchedExitBatchCode = dispatchBySource.get(b.batchCode) || null;
        }
      }
    }

    return {
      items: enrichedMembers,
      batches,
      meta: {
        view: "batches" as const,
        total,
        page,
        pageSize,
        totalPages,
        voidedCount,
        totalAmount,
        totalDiscount,
      },
    };
  }

  /**
   * Conteo rápido total de movimientos activos (para Dashboard sin límite de 250).
   */
  static async countKardexMovements(tenantId: string): Promise<number> {
    const [row] = await prisma.$queryRaw<Array<{ cnt: bigint | number }>>(Prisma.sql`
      SELECT COUNT(*) AS cnt
      FROM inventory_movements m
      WHERE m.tenant_id = ${tenantId}
        AND (m.notes IS NULL OR m.notes NOT LIKE '%[ANULADO]%')
        AND (m.reference_id IS NULL OR m.reference_id NOT LIKE 'ANULACION:%')
    `);
    return Number(row?.cnt || 0);
  }

  // ─────────────────────────────────────────────────────────────
  // CATEGORÍAS DE PRODUCTOS (El systemCode del producto nunca depende de la categoría)
  // ─────────────────────────────────────────────────────────────

  static async listCategories(tenantId: string) {
    // Garantizar que exista siempre la categoría General
    let generalCat = await prisma.category.findFirst({
      where: { tenantId, businessCode: "GEN" },
    });
    if (!generalCat) {
      generalCat = await prisma.category.create({
        data: { tenantId, name: "General", businessCode: "GEN" },
      });
    }

    return await prisma.category.findMany({
      where: { tenantId },
      orderBy: { name: "asc" },
      include: {
        _count: {
          select: { products: { where: { isActive: true } } },
        },
      },
    });
  }

  static async createCategory(
    tenantId: string,
    dto: { name: string; businessCode?: string; userId?: string; username?: string }
  ) {
    const cleanName = dto.name?.trim();
    if (!cleanName) throw new Error("El nombre de la categoría es obligatorio");

    const existingName = await prisma.category.findFirst({
      where: { tenantId, name: cleanName },
    });
    if (existingName) {
      throw new Error(`Ya existe una categoría llamada "${cleanName}"`);
    }

    const baseCode =
      dto.businessCode?.trim().toUpperCase() ||
      cleanName
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-zA-Z0-9]/g, "")
        .substring(0, 4)
        .toUpperCase() ||
      "CAT";

    const code = `${baseCode}-${Math.floor(100 + Math.random() * 900)}`;

    const created = await prisma.category.create({
      data: {
        tenantId,
        name: cleanName,
        businessCode: code,
      },
      include: {
        _count: {
          select: { products: { where: { isActive: true } } },
        },
      },
    });

    await AuditService.log({
      tenantId,
      userId: dto.userId,
      username: dto.username || "sistema",
      action: "CREATE_CATEGORY",
      entity: "category",
      entityId: created.id,
      details: `Creación de categoría de inventario "${created.name}"`,
    });

    return created;
  }

  static async updateCategory(
    tenantId: string,
    categoryId: string,
    dto: { name: string; userId?: string; username?: string }
  ) {
    const cleanName = dto.name?.trim();
    if (!cleanName) throw new Error("El nombre de la categoría es obligatorio");

    const cat = await prisma.category.findFirst({
      where: { id: categoryId, tenantId },
    });
    if (!cat) throw new Error("Categoría no encontrada");

    const updated = await prisma.category.update({
      where: { id: categoryId },
      data: { name: cleanName },
      include: {
        _count: {
          select: { products: { where: { isActive: true } } },
        },
      },
    });

    return updated;
  }

  static async deleteCategory(tenantId: string, categoryId: string) {
    const cat = await prisma.category.findFirst({
      where: { id: categoryId, tenantId },
    });
    if (!cat) throw new Error("Categoría no encontrada");
    if (cat.businessCode === "GEN") {
      throw new Error("La categoría General por defecto no se puede eliminar.");
    }

    let generalCat = await prisma.category.findFirst({
      where: { tenantId, businessCode: "GEN" },
    });
    if (!generalCat) {
      generalCat = await prisma.category.create({
        data: { tenantId, name: "General", businessCode: "GEN" },
      });
    }

    await prisma.$transaction([
      prisma.product.updateMany({
        where: { tenantId, categoryId },
        data: { categoryId: generalCat.id },
      }),
      prisma.category.delete({
        where: { id: categoryId },
      }),
    ]);

    return { message: "Categoría eliminada y productos reasignados a General" };
  }

  // ─────────────────────────────────────────────────────────────
  // MOVIMIENTOS EN LOTE (HOJA TIPO EXCEL) + ANULACIÓN CON CANDADO
  // ─────────────────────────────────────────────────────────────

  private static resolveMovementDateTime(movementDate?: string): Date {
    const now = new Date();
    if (!movementDate) return now;
    const rawStr = String(movementDate).trim();
    if (!rawStr) return now;

    // Si el frontend envía un timestamp ISO completo con hora/zona (ej. 2026-11-26T21:10:00.000Z),
    // respetamos exactamente ese instante sin mezclar fecha local con hora UTC del servidor.
    if (rawStr.includes("T")) {
      const parsed = new Date(rawStr);
      if (!isNaN(parsed.getTime())) return parsed;
    }

    // Si solo viene "YYYY-MM-DD", usar mediodía UTC (12:00:00Z) evita corrimientos de día
    // entre servidores UTC y restaurantes en América (UTC-8 a UTC-3).
    const [y, m, d] = rawStr.split("-").map(Number);
    if (!y || !m || !d) return now;
    return new Date(Date.UTC(y, m - 1, d, 12, 0, 0, 0));
  }

  private static buildBatchCode(prefix: "ENT" | "SAL"): string {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(
      now.getHours()
    )}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const suffix = crypto.randomBytes(2).toString("hex").toUpperCase();
    return `LOTE-${prefix}-${stamp}-${suffix}`;
  }

  /**
   * Registrar un lote de ENTRADAS (Compras a proveedor o Ajustes positivos) en una sola transacción atómica
   */
  static async recordBatchEntry(dto: {
    tenantId: string;
    userId?: string;
    username?: string;
    supplierId?: string;
    eventId?: string;
    movementType?: "COMPRA" | "AJUSTE";
    movementDate?: string;
    referenceCode?: string;
    notes?: string;
    totalDiscount?: number;
    items: Array<{
      productId: string;
      package?: PackageInput;
      updatePackageTemplate?: boolean;
      directQuantity?: number;
      directUnitCost?: number;
      notes?: string;
    }>;
  }) {
    if (!Array.isArray(dto.items) || dto.items.length === 0) {
      throw new Error("Debes agregar al menos un producto en la hoja de entrada.");
    }

    const seenEntryIds = new Set<string>();
    for (const it of dto.items) {
      if (seenEntryIds.has(it.productId)) {
        throw new Error(
          "No puedes repetir el mismo producto varias veces en una misma hoja de entrada. Unifica la cantidad en una sola fila."
        );
      }
      seenEntryIds.add(it.productId);
    }

    const movType = dto.movementType === "AJUSTE" ? "AJUSTE" : "COMPRA";
    const effectiveCreatedAt = this.resolveMovementDateTime(dto.movementDate);
    const batchCode = this.buildBatchCode("ENT");
    const finalReferenceId = dto.referenceCode?.trim()
      ? `${batchCode} | ${dto.referenceCode.trim()}`
      : batchCode;

    return await prisma.$transaction(async (tx) => {
      // Bloqueo pesimista ordenado por productId para prevenir race conditions y deadlocks
      await this.lockProductRows(
        tx,
        dto.tenantId,
        dto.items.map((it) => it.productId)
      );

      let supplier: any = null;
      if (dto.supplierId) {
        supplier = await tx.supplier.findFirst({
          where: { id: dto.supplierId, tenantId: dto.tenantId },
        });
        if (!supplier && movType === "COMPRA") {
          throw new Error("Proveedor seleccionado no válido");
        }
      } else if (movType === "COMPRA") {
        throw new Error("Debes seleccionar un proveedor para registrar una compra.");
      }

      let linkedEvent: { id: string; name: string } | null = null;
      if (dto.eventId && dto.eventId.trim()) {
        linkedEvent = await tx.inventoryEvent.findFirst({
          where: { id: dto.eventId.trim(), tenantId: dto.tenantId, isActive: true },
          select: { id: true, name: true },
        });
        if (!linkedEvent) {
          throw new Error("El evento seleccionado no es válido o fue eliminado.");
        }
      }

      const createdMovements: any[] = [];

      // Fase 1: cargar y valorar todos los ítems antes de aplicar el reparto de descuento del lote
      const preparedItems: Array<{
        item: (typeof dto.items)[number];
        product: any;
        boughtUnits: number;
        packageInfoStr: string;
        prevStock: number;
        prevCost: number;
        effectiveUnitCost: number;
        effectiveTotalMoney: number;
      }> = [];

      for (const item of dto.items) {
        const product = await tx.product.findFirst({
          where: { id: item.productId, tenantId: dto.tenantId, isActive: true },
        });
        if (!product) {
          throw new Error(`Producto no encontrado o inactivo (${item.productId})`);
        }

        const {
          totalUnits: boughtUnits,
          totalMoney: rawTotalCost,
          unitCost: rawUnitCost,
          packageInfoStr,
        } = calculatePurchaseValuation({
          package: item.package,
          directQuantity: item.directQuantity,
          directUnitCost: item.directUnitCost,
        });

        if (boughtUnits <= 0) {
          throw new Error(`La cantidad de entrada para "${product.name}" debe ser mayor a 0.`);
        }

        const prevStock = Number(product.currentStock);
        const prevCost = Number(product.costPrice);

        const { effectiveUnitCost, effectiveTotalMoney } = resolvePositiveEntryValuation({
          movementType: movType,
          boughtUnits,
          unitCost: rawUnitCost,
          totalMoney: rawTotalCost,
          previousCostPrice: prevCost,
        });

        preparedItems.push({
          item,
          product,
          boughtUnits,
          packageInfoStr,
          prevStock,
          prevCost,
          effectiveUnitCost,
          effectiveTotalMoney,
        });
      }

      // Calcular reparto equitativo del descuento total (solo en COMPRA; se refleja en el CPP neto del inventario,
      // manteniendo precios de lista/empaque/proveedor en bruto para futuras compras)
      const requestedBatchDiscount =
        movType === "COMPRA" ? round4(Number(dto.totalDiscount ?? 0)) : 0;
      const itemDiscounts = distributeBatchDiscount(
        preparedItems.map((p) => p.effectiveTotalMoney),
        requestedBatchDiscount
      );

      // Fase 2: persistir actualización de stock/CPP (a costo neto tras descuento) y movimientos con trazabilidad bruto/descuento
      for (let idx = 0; idx < preparedItems.length; idx++) {
        const {
          item,
          product,
          boughtUnits,
          packageInfoStr,
          prevStock,
          prevCost,
          effectiveUnitCost,
          effectiveTotalMoney,
        } = preparedItems[idx]!;
        const lineDiscount = itemDiscounts[idx] ?? 0;
        const netTotalForCpp =
          movType === "COMPRA"
            ? round4(Math.max(0, effectiveTotalMoney - lineDiscount))
            : effectiveTotalMoney;
        const netUnitCostForCpp =
          boughtUnits > 0 ? round4(netTotalForCpp / boughtUnits) : effectiveUnitCost;

        const { newStock, newWeightedCost } = calculateWeightedAverageCostDomain({
          previousStock: prevStock,
          previousCostPrice: prevCost,
          boughtUnits,
          totalPurchaseCost: netTotalForCpp,
          purchaseUnitCost: netUnitCostForCpp,
        });

        const updateData: any = {
          currentStock: new Prisma.Decimal(newStock),
          costPrice: new Prisma.Decimal(newWeightedCost),
        };
        if (movType === "COMPRA") {
          updateData.lastPurchaseCost = new Prisma.Decimal(
            effectiveUnitCost > 0 ? effectiveUnitCost : prevCost
          );
          if (product.salePriceFollowsCost && effectiveUnitCost > 0) {
            updateData.salePrice = new Prisma.Decimal(effectiveUnitCost);
          }
        }

        await tx.product.update({
          where: { id: product.id },
          data: updateData,
        });

        // Solo crear/actualizar plantilla de empaque si el usuario lo solicitó explícitamente
        // o si el producto todavía no tenía ningún empaque guardado (evita mutaciones silenciosas).
        if (item.package && item.package.packageName && Number(item.package.unitsCount) > 0) {
          const existingPackagesCount = await tx.productPackage.count({
            where: { productId: product.id },
          });
          const shouldSyncTemplate =
            Boolean(item.updatePackageTemplate) || existingPackagesCount === 0;

          if (shouldSyncTemplate) {
            const existingPkg = await tx.productPackage.findFirst({
              where: { productId: product.id, packageName: item.package.packageName.trim() },
            });
            if (existingPkg) {
              await tx.productPackage.update({
                where: { id: existingPkg.id },
                data: {
                  unitsCount: new Prisma.Decimal(item.package.unitsCount),
                  packageCost: new Prisma.Decimal(item.package.packageCost || 0),
                },
              });
            } else {
              await tx.productPackage.create({
                data: {
                  productId: product.id,
                  packageName: item.package.packageName.trim(),
                  unitsCount: new Prisma.Decimal(item.package.unitsCount),
                  packageCost: new Prisma.Decimal(item.package.packageCost || 0),
                  packageSalePrice: new Prisma.Decimal(item.package.packageCost || 0),
                },
              });
            }
          }
        }

        if (supplier) {
          await tx.productSupplier.upsert({
            where: {
              productId_supplierId: { productId: product.id, supplierId: supplier.id },
            },
            update: {
              lastUnitCost: new Prisma.Decimal(effectiveUnitCost > 0 ? effectiveUnitCost : prevCost),
              ...(item.package?.packageName
                ? { packageDescription: item.package.packageName.trim() }
                : {}),
            },
            create: {
              productId: product.id,
              supplierId: supplier.id,
              isPrimary: false,
              lastUnitCost: new Prisma.Decimal(effectiveUnitCost > 0 ? effectiveUnitCost : prevCost),
              packageDescription: item.package?.packageName?.trim() || null,
            },
          });
        }

        const movement = await tx.inventoryMovement.create({
          data: {
            tenantId: dto.tenantId,
            productId: product.id,
            movementType: movType,
            quantityChanged: new Prisma.Decimal(boughtUnits),
            stockAfter: new Prisma.Decimal(newStock),
            unitCost: new Prisma.Decimal(effectiveUnitCost),
            totalAmount: new Prisma.Decimal(effectiveTotalMoney),
            discountAmount: new Prisma.Decimal(lineDiscount),
            batchDiscountTotal: new Prisma.Decimal(requestedBatchDiscount),
            packageInfo: packageInfoStr,
            packageName: item.package?.packageName,
            unitsPerPackage: item.package ? new Prisma.Decimal(item.package.unitsCount) : null,
            packagesQty:
              item.package && item.package.packagesQty
                ? new Prisma.Decimal(item.package.packagesQty)
                : null,
            packageCost: item.package ? new Prisma.Decimal(item.package.packageCost) : null,
            supplierId: supplier?.id || null,
            supplierNameSnapshot: supplier?.name || null,
            eventId: linkedEvent?.id || null,
            referenceId: finalReferenceId,
            notes: item.notes?.trim() || dto.notes?.trim() || `Entrada en lote (${batchCode})`,
            userId: dto.userId,
            username: dto.username || "sistema",
            createdAt: effectiveCreatedAt,
          },
        });

        createdMovements.push(movement);
      }

      await AuditService.log(
        {
          tenantId: dto.tenantId,
          userId: dto.userId,
          username: dto.username || "sistema",
          action: "RECORD_BATCH_ENTRY",
          entity: "inventory_movement",
          entityId: createdMovements[0]?.id,
          details: `Registro de lote de entrada ${batchCode} con ${createdMovements.length} producto(s)${supplier ? ` del proveedor "${supplier.name}"` : ""
        }${ linkedEvent? ` [Evento: ${linkedEvent.name}]` : ""}`,
        },
        tx
      );

      return {
        batchCode,
        referenceId: finalReferenceId,
        count: createdMovements.length,
        movements: createdMovements,
      };
    });
  }

  /**
   * Obtener el detalle en vivo de un lote de entrada para pre-cargar "Salida por Lote"
   * (verifica si ya fue descargado previamente y trae el stock real actual de cada producto).
   */
  static async getEntryBatchForExit(tenantId: string, rawBatchCode: string) {
    const cleanCode = String(rawBatchCode || "").trim().split("|")[0]?.trim() || "";
    if (!cleanCode) {
      throw new Error("Código de lote requerido.");
    }

    const likePrefix = `${cleanCode} | %`;
    const matchedIds = await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT m.id
      FROM inventory_movements m
      WHERE m.tenant_id = ${ tenantId }
        AND m.quantity_changed > 0
        AND(m.notes IS NULL OR m.notes NOT LIKE '%[ANULADO]%')
        AND(m.reference_id IS NULL OR m.reference_id NOT LIKE 'ANULACION:%')
        AND(m.reference_id = ${ cleanCode } OR m.reference_id LIKE ${ likePrefix })
      ORDER BY m.created_at ASC, m.id ASC
      `);

    if (matchedIds.length === 0) {
      throw new Error(`No se encontró un lote de entrada activo con código "${cleanCode}".`);
    }

    const movs = await prisma.inventoryMovement.findMany({
      where: { id: { in: matchedIds.map((r) => r.id) } },
      include: {
        product: {
          select: {
            id: true,
            name: true,
            systemCode: true,
            baseUnit: true,
            currentStock: true,
            costPrice: true,
            salePrice: true,
            isActive: true,
          },
        },
        event: { select: { id: true, name: true, eventDate: true, status: true } },
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });

    // Verificar si ya existe una salida activa generada desde este lote
    const existingDispatches = await prisma.$queryRaw<
      Array<{ exitRef: string | null; exitId: string }>
    >(Prisma.sql`
      SELECT m.reference_id AS exitRef, m.id AS exitId
      FROM inventory_movements m
      WHERE m.tenant_id = ${ tenantId }
        AND m.source_batch_code = ${ cleanCode }
        AND(m.notes IS NULL OR m.notes NOT LIKE '%[ANULADO]%')
        AND(m.reference_id IS NULL OR m.reference_id NOT LIKE 'ANULACION:%')
      ORDER BY m.created_at DESC
      LIMIT 1
      `);

    const dispatchedRow = existingDispatches[0];
    const dispatchedExitBatchCode = dispatchedRow
      ? dispatchedRow.exitRef
        ? dispatchedRow.exitRef.split("|")[0]!.trim()
        : `MOV-${dispatchedRow.exitId.substring(0, 6).toUpperCase()}`
      : null;

    const first = movs[0]!;
    const rawRef = first.referenceId?.trim() || "";
    const refParts = rawRef.split("|").map((s) => s.trim());
    const externalRef = refParts.length > 1 ? refParts.slice(1).join(" | ") : null;

    // Agrupar por productId por seguridad (un lote normal ya tiene 1 fila por producto)
    const itemsByProduct = new Map<
      string,
      {
        productId: string;
        productName: string;
        systemCode: string;
        baseUnit: string;
        quantity: number;
        currentStock: number;
        costPrice: number;
        salePrice: number;
        isActive: boolean;
        hasEnoughStock: boolean;
      }
    >();

    for (const m of movs) {
      const p = m.product;
      if (!p) continue;
      const qty = round4(Number(m.quantityChanged));
      const existing = itemsByProduct.get(p.id);
      if (existing) {
        existing.quantity = round4(existing.quantity + qty);
        existing.hasEnoughStock = existing.currentStock >= existing.quantity - 0.00001;
      } else {
        const currStock = round4(Number(p.currentStock));
        itemsByProduct.set(p.id, {
          productId: p.id,
          productName: p.name,
          systemCode: p.systemCode,
          baseUnit: p.baseUnit,
          quantity: qty,
          currentStock: currStock,
          costPrice: round4(Number(p.costPrice)),
          salePrice: round4(Number(p.salePrice)),
          isActive: p.isActive,
          hasEnoughStock: currStock >= qty - 0.00001,
        });
      }
    }

    const items = Array.from(itemsByProduct.values());

    return {
      batchCode: cleanCode,
      externalRef,
      supplierName: first.supplierNameSnapshot || null,
      eventId: first.event?.id || first.eventId || null,
      eventName: first.event?.name || null,
      createdAt: first.createdAt,
      dispatchedExitBatchCode,
      allItemsHaveEnoughStock: items.every((i) => i.isActive && i.hasEnoughStock),
      items,
    };
  }

  /**
   * Registrar un lote de SALIDAS (Consumo por defecto, Merma, Ajuste de salida o Venta)
   */
  static async recordBatchExit(dto: {
    tenantId: string;
    userId?: string;
    username?: string;
    eventId?: string;
    sourceBatchCode?: string;
    movementType?: "CONSUMO" | "MERMA" | "AJUSTE" | "VENTA";
    movementDate?: string;
    referenceCode?: string;
    notes?: string;
    items: Array<{
      productId: string;
      quantity: number;
      unitPrice?: number;
      notes?: string;
    }>;
  }) {
    if (!Array.isArray(dto.items) || dto.items.length === 0) {
      throw new Error("Debes agregar al menos un producto en la hoja de salida.");
    }

    const seenExitIds = new Set<string>();
    for (const it of dto.items) {
      if (seenExitIds.has(it.productId)) {
        throw new Error(
          "No puedes repetir el mismo producto varias veces en una misma hoja de salida. Unifica la cantidad en una sola fila."
        );
      }
      seenExitIds.add(it.productId);
    }

    const allowedTypes = ["CONSUMO", "MERMA", "AJUSTE", "VENTA"] as const;
    const movType = allowedTypes.includes(dto.movementType as any)
      ? (dto.movementType as "CONSUMO" | "MERMA" | "AJUSTE" | "VENTA")
      : "CONSUMO";

    const effectiveCreatedAt = this.resolveMovementDateTime(dto.movementDate);
    const batchCode = this.buildBatchCode("SAL");
    const finalReferenceId = dto.referenceCode?.trim()
      ? `${ batchCode } | ${ dto.referenceCode.trim() }`
      : batchCode;

    return await prisma.$transaction(async (tx) => {
      // Bloqueo pesimista ordenado por productId para prevenir Lost Updates en salidas simultáneas
      await this.lockProductRows(
        tx,
        dto.tenantId,
        dto.items.map((it) => it.productId)
      );

      // Si es una Salida por Lote, verificar estrictamente que ese lote no haya sido descargado antes
      const cleanSourceBatch = dto.sourceBatchCode?.trim()
        ? dto.sourceBatchCode.trim().split("|")[0]!.trim()
        : null;
      let resolvedEventId = dto.eventId?.trim() || null;

      if (cleanSourceBatch) {
        const existingDispatches = await tx.$queryRaw<Array<{ id: string; referenceId: string | null }>>(
          Prisma.sql`
            SELECT m.id, m.reference_id AS referenceId
            FROM inventory_movements m
            WHERE m.tenant_id = ${ dto.tenantId }
              AND m.source_batch_code = ${ cleanSourceBatch }
              AND(m.notes IS NULL OR m.notes NOT LIKE '%[ANULADO]%')
              AND(m.reference_id IS NULL OR m.reference_id NOT LIKE 'ANULACION:%')
            LIMIT 1
      `
        );
        if (existingDispatches.length > 0) {
          const prevExitCode = existingDispatches[0]!.referenceId
            ? existingDispatches[0]!.referenceId.split("|")[0]!.trim()
            : existingDispatches[0]!.id.substring(0, 6).toUpperCase();
          throw new Error(
            `Ya se realizó la salida del lote ${cleanSourceBatch} (registrada en ${prevExitCode}). No se puede volver a dar salida al mismo lote.`
          );
        }

        // Heredar automáticamente el eventId del lote de origen si no se envió uno explícito
        if (!resolvedEventId) {
          const likePrefix = `${cleanSourceBatch} | %`;
          const sourceEvRows = await tx.$queryRaw<Array<{ eventId: string | null }>>(Prisma.sql`
            SELECT m.event_id AS eventId
            FROM inventory_movements m
            WHERE m.tenant_id = ${ dto.tenantId }
              AND m.event_id IS NOT NULL
              AND (m.reference_id = ${ cleanSourceBatch } OR m.reference_id LIKE ${ likePrefix })
            LIMIT 1
          `);
          if (sourceEvRows[0]?.eventId) {
            resolvedEventId = sourceEvRows[0].eventId;
          }
        }
      }

      let linkedEvent: { id: string; name: string } | null = null;
      if (resolvedEventId) {
        linkedEvent = await tx.inventoryEvent.findFirst({
          where: { id: resolvedEventId, tenantId: dto.tenantId, isActive: true },
          select: { id: true, name: true },
        });
        if (!linkedEvent) {
          throw new Error("El evento seleccionado no es válido o fue eliminado.");
        }
      }

      const createdMovements: any[] = [];

      for (const item of dto.items) {
        const product = await tx.product.findFirst({
          where: { id: item.productId, tenantId: dto.tenantId, isActive: true },
        });
        if (!product) {
          throw new Error(`Producto no encontrado o inactivo(${ item.productId })`);
        }

        const qty = Number(item.quantity);
        if (!Number.isFinite(qty) || qty <= 0) {
          throw new Error(`La cantidad a retirar de "${product.name}" debe ser mayor a 0.`);
        }

        const prevStock = Number(product.currentStock);
        const currentCpp = Number(product.costPrice);

        const { newStock, unitCost, totalAmount } = calculateConsumptionValuationDomain({
          currentStock: prevStock,
          currentCostPrice: currentCpp,
          quantity: qty,
        });

        const isSale = movType === "VENTA";
        const effectiveUnitPrice = isSale
          ? Number(item.unitPrice ?? product.salePrice ?? unitCost)
          : unitCost;
        if (!Number.isFinite(effectiveUnitPrice) || effectiveUnitPrice < 0) {
          throw new Error(`El precio unitario de venta para "${product.name}" no puede ser negativo.`);
        }
        const effectiveTotalAmount = isSale ? round4(qty * effectiveUnitPrice) : totalAmount;
        const effectiveGrossProfit = isSale ? round4((effectiveUnitPrice - unitCost) * qty) : 0;

        await tx.product.update({
          where: { id: product.id },
          data: {
            currentStock: new Prisma.Decimal(newStock),
          },
        });

        const defaultNoteByType: Record<string, string> = {
          CONSUMO: "Consumo interno en cocina",
          MERMA: "Baja por merma / desperdicio",
          AJUSTE: "Ajuste negativo de inventario",
          VENTA: "Salida por venta directa",
        };

        const movement = await tx.inventoryMovement.create({
          data: {
            tenantId: dto.tenantId,
            productId: product.id,
            movementType: movType,
            quantityChanged: new Prisma.Decimal(-qty),
            stockAfter: new Prisma.Decimal(newStock),
            unitCost: new Prisma.Decimal(unitCost),
            unitPrice: new Prisma.Decimal(effectiveUnitPrice),
            totalAmount: new Prisma.Decimal(effectiveTotalAmount),
            grossProfit: new Prisma.Decimal(effectiveGrossProfit),
            eventId: linkedEvent?.id || null,
            sourceBatchCode: cleanSourceBatch,
            referenceId: finalReferenceId,
            notes:
              item.notes?.trim() ||
              dto.notes?.trim() ||
              (cleanSourceBatch
                ? `Salida rápida del lote ${ cleanSourceBatch }`
                : defaultNoteByType[movType]),
            userId: dto.userId,
            username: dto.username || "sistema",
            createdAt: effectiveCreatedAt,
          },
        });

        createdMovements.push(movement);
      }

      await AuditService.log(
        {
          tenantId: dto.tenantId,
          userId: dto.userId,
          username: dto.username || "sistema",
          action: "RECORD_BATCH_EXIT",
          entity: "inventory_movement",
          entityId: createdMovements[0]?.id,
          details: `Registro de lote de salida(${ movType }) ${ batchCode } con ${ createdMovements.length } producto(s)${
      cleanSourceBatch? ` desde lote origen ${cleanSourceBatch}` : ""
          }${ linkedEvent ? ` [Evento: ${linkedEvent.name}]` : "" } `,
        },
        tx
      );

      return {
        batchCode,
        referenceId: finalReferenceId,
        count: createdMovements.length,
        movements: createdMovements,
      };
    });
  }

  /**
   * Anular un movimiento individual mediante Contra-Asiento Automático con Candado de Stock
   */
  static async voidMovement(
    tenantId: string,
    movementId: string,
    dto: { reason: string; userId?: string; username?: string }
  ) {
    const cleanReason = dto.reason?.trim() || "Corrección de error de registro";

    return await prisma.$transaction(async (tx) => {
      const targetMeta = await tx.inventoryMovement.findFirst({
        where: { id: movementId, tenantId },
        select: { id: true, productId: true },
      });

      if (!targetMeta) {
        throw new Error("Movimiento de Kardex no encontrado");
      }

      // Bloquear fila del producto antes de re-leer estado actual y revertir stock/CPP
      await this.lockProductRows(tx, tenantId, [targetMeta.productId]);

      const target = await tx.inventoryMovement.findFirst({
        where: { id: movementId, tenantId },
        include: { product: true },
      });

      if (!target || !target.product) {
        throw new Error("Movimiento de Kardex no encontrado");
      }

      // Verificar si existen movimientos ACTIVOS posteriores de este mismo producto que dependan de este saldo/CPP
      // (Se ignoran movimientos [ANULADO] y contra-asientos ANULACION: para permitir anular en cadena de atrás hacia adelante)
      const subsequentMovements = await tx.inventoryMovement.findMany({
        where: {
          tenantId,
          productId: target.productId,
          id: { not: target.id },
          createdAt: { gt: target.createdAt },
        },
        select: { id: true, notes: true, referenceId: true },
      });

      const subsequentCount = subsequentMovements.filter((m) => {
        const isVoided = Boolean(m.notes && m.notes.includes("[ANULADO]"));
        const isCounter = Boolean(m.referenceId && m.referenceId.startsWith("ANULACION:"));
        return !isVoided && !isCounter;
      }).length;

      const targetEffectiveTotalForCpp =
        target.movementType === "COMPRA"
          ? round4(Math.max(0, Number(target.totalAmount || 0) - Number(target.discountAmount || 0)))
          : Number(target.totalAmount || 0);

      const { reversalQuantity, restoredStock, restoredCostPrice } =
        validateMovementReversalDomain({
          movementType: target.movementType,
          quantityChanged: Number(target.quantityChanged),
          stockAfter: Number(target.stockAfter),
          unitCost: Number(target.unitCost),
          totalAmount: targetEffectiveTotalForCpp,
          notes: target.notes,
          referenceId: target.referenceId,
          hasSubsequentMovements: subsequentCount > 0,
          currentProductStock: Number(target.product.currentStock),
          currentProductCostPrice: Number(target.product.costPrice),
        });

      // 1. Marcar el movimiento original como [ANULADO] sin borrarlo del libro mayor
      const updatedOriginalNotes = `[ANULADO] ${ target.notes || "" } (Motivo: ${ cleanReason })`.substring(
        0,
        250
      );
      await tx.inventoryMovement.update({
        where: { id: target.id },
        data: {
          notes: updatedOriginalNotes,
        },
      });

      // 2. Restaurar el stock, el Costo Promedio Ponderado y (si corresponde) lastPurchaseCost
      let finalRestoredCostPrice = restoredCostPrice;
      const productUpdateData: any = {
        currentStock: new Prisma.Decimal(restoredStock),
      };

      const wasPositiveEntry =
        (target.movementType === "COMPRA" || target.movementType === "AJUSTE") &&
        Number(target.quantityChanged) > 0;

      if (wasPositiveEntry) {
        const previousPurchases = await tx.inventoryMovement.findMany({
          where: {
            tenantId,
            productId: target.productId,
            id: { not: target.id },
            movementType: "COMPRA",
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: 25,
          select: {
            id: true,
            unitCost: true,
            totalAmount: true,
            discountAmount: true,
            quantityChanged: true,
            notes: true,
            referenceId: true,
          },
        });
        const prevActivePurchase = previousPurchases.find((m) => {
          const isVoided = Boolean(m.notes && m.notes.includes("[ANULADO]"));
          const isCounter = Boolean(m.referenceId && m.referenceId.startsWith("ANULACION:"));
          return !isVoided && !isCounter;
        });

        const prevPurchaseNetUnitCost = prevActivePurchase
          ? (() => {
              const q = Number(prevActivePurchase.quantityChanged || 0);
              const netAmt = round4(
                Math.max(
                  0,
                  Number(prevActivePurchase.totalAmount || 0) -
                    Number(prevActivePurchase.discountAmount || 0)
                )
              );
              return q > 0 ? round4(netAmt / q) : round4(Number(prevActivePurchase.unitCost));
            })()
          : 0;

        if (restoredStock === 0) {
          // Si al anular la única compra/entrada el stock vuelve a 0, no dejar el precio erróneo congelado
          finalRestoredCostPrice = prevActivePurchase ? prevPurchaseNetUnitCost : 0;
          productUpdateData.lastPurchaseCost = new Prisma.Decimal(
            prevActivePurchase ? round4(Number(prevActivePurchase.unitCost)) : 0
          );
        } else if (target.movementType === "COMPRA") {
          productUpdateData.lastPurchaseCost = new Prisma.Decimal(
            prevActivePurchase ? round4(Number(prevActivePurchase.unitCost)) : finalRestoredCostPrice
          );
        }

        if (target.product.salePriceFollowsCost) {
          productUpdateData.salePrice = new Prisma.Decimal(finalRestoredCostPrice);
        }
      }

      productUpdateData.costPrice = new Prisma.Decimal(finalRestoredCostPrice);

      await tx.product.update({
        where: { id: target.productId },
        data: productUpdateData,
      });

      // 3. Crear el Contra-Asiento inmutable en el Kardex
      const counterMovement = await tx.inventoryMovement.create({
        data: {
          tenantId,
          productId: target.productId,
          movementType: "AJUSTE",
          quantityChanged: new Prisma.Decimal(reversalQuantity),
          stockAfter: new Prisma.Decimal(restoredStock),
          unitCost: new Prisma.Decimal(Number(target.unitCost)),
          totalAmount: new Prisma.Decimal(Number(target.totalAmount || 0)),
          discountAmount: new Prisma.Decimal(Number(target.discountAmount || 0)),
          batchDiscountTotal: new Prisma.Decimal(Number(target.batchDiscountTotal || 0)),
          grossProfit: new Prisma.Decimal(0),
          supplierId: target.supplierId,
          supplierNameSnapshot: target.supplierNameSnapshot,
          eventId: target.eventId,
          sourceBatchCode: target.sourceBatchCode,
          packageInfo: target.packageInfo ? `Anulación: ${target.packageInfo}` : null,
          referenceId: `ANULACION:${target.id}`,
          notes: `Contra-asiento por anulación de ${target.movementType}: ${cleanReason}`.substring(
            0,
            250
          ),
          userId: dto.userId,
          username: dto.username || "sistema",
        },
      });

      await AuditService.log(
        {
          tenantId,
          userId: dto.userId,
          username: dto.username || "sistema",
          action: "VOID_MOVEMENT",
          entity: "inventory_movement",
          entityId: target.id,
          details: `Anulación por contra-asiento del movimiento ${target.id} del producto "${target.product.name}". Motivo: ${cleanReason}`,
          oldValues: {
            stock: Number(target.product.currentStock),
            costPrice: Number(target.product.costPrice),
          },
          newValues: { stock: restoredStock, costPrice: finalRestoredCostPrice },
        },
        tx
      );

      return {
        voidedMovementId: target.id,
        counterMovement,
        restoredStock,
        restoredCostPrice: finalRestoredCostPrice,
      };
    });
  }
}

