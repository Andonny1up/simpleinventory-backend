import { Prisma } from "@prisma/client";
import { prisma } from "../infrastructure/database/prisma-client";
import { round4 } from "../domain/inventory-rules";

export interface ChartSliceDTO {
  id: string;
  label: string;
  value: number;
  percentage: number;
  color: string;
  count: number;
  sublabel?: string;
  grossValue?: number;
  discountAmount?: number;
}

const CHART_PALETTE = [
  "#2563eb",
  "#10b981",
  "#f59e0b",
  "#ef4444",
  "#8b5cf6",
  "#06b6d4",
  "#ec4899",
  "#64748b",
];

const getChartColor = (idx: number): string =>
  CHART_PALETTE[idx % CHART_PALETTE.length] ?? "#2563eb";

const MONTH_NAMES = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
];

export interface ReportOverviewParams {
  startDate?: string;
  endDate?: string;
  year?: number;
  /** Resultado de `new Date().getTimezoneOffset()` en el navegador (ej. 240 para UTC-4) */
  tzOffsetMinutes?: number;
  // Filtros opcionales para la pestaña Movimientos (Consolidado + Mensual + Resumen)
  movProductId?: string;
  movDirection?: "all" | "in" | "out";
  movType?: string;
  movSupplierName?: string;
  movSearch?: string;
}

export class ReportService {
  private static parseBoundaryDate(raw: string | undefined, boundary: "start" | "end"): Date | undefined {
    if (!raw) return undefined;
    const str = String(raw).trim();
    if (!str) return undefined;
    if (str.includes("T")) {
      const d = new Date(str);
      return isNaN(d.getTime()) ? undefined : d;
    }
    const d =
      boundary === "start" ? new Date(`${str}T00:00:00.000Z`) : new Date(`${str}T23:59:59.999Z`);
    return isNaN(d.getTime()) ? undefined : d;
  }

  /**
   * Construye la cláusula WHERE SQL parametrizada para movimientos contables activos
   * (excluye [ANULADO] y contra-asientos ANULACION: sin usar COLLATE utf8mb4_bin).
   */
  private static buildActiveMovementWhere(
    tenantId: string,
    opts: {
      startDate?: Date;
      endDate?: Date;
      productId?: string;
      direction?: "all" | "in" | "out";
      movementType?: string;
      supplierName?: string;
      search?: string;
    }
  ): Prisma.Sql {
    const conditions: Prisma.Sql[] = [
      Prisma.sql`m.tenant_id = ${tenantId}`,
      Prisma.sql`(m.notes IS NULL OR m.notes NOT LIKE '%[ANULADO]%')`,
      Prisma.sql`(m.reference_id IS NULL OR m.reference_id NOT LIKE 'ANULACION:%')`,
    ];

    if (opts.startDate) {
      conditions.push(Prisma.sql`m.created_at >= ${opts.startDate}`);
    }
    if (opts.endDate) {
      conditions.push(Prisma.sql`m.created_at <= ${opts.endDate}`);
    }
    if (opts.productId && opts.productId !== "all") {
      conditions.push(Prisma.sql`m.product_id = ${opts.productId}`);
    }
    if (opts.direction === "in") {
      conditions.push(Prisma.sql`m.quantity_changed > 0`);
    } else if (opts.direction === "out") {
      conditions.push(Prisma.sql`m.quantity_changed < 0`);
    }
    if (opts.movementType && opts.movementType !== "all") {
      const normalizedType = opts.movementType.trim().toUpperCase();
      if (["COMPRA", "AJUSTE", "CONSUMO", "MERMA", "VENTA"].includes(normalizedType)) {
        conditions.push(Prisma.sql`m.movement_type = ${normalizedType}`);
      }
    }
    if (opts.supplierName && opts.supplierName !== "all") {
      if (opts.supplierName === "__none__") {
        conditions.push(
          Prisma.sql`(m.supplier_name_snapshot IS NULL OR TRIM(m.supplier_name_snapshot) = '')`
        );
      } else {
        conditions.push(Prisma.sql`TRIM(m.supplier_name_snapshot) = ${opts.supplierName.trim()}`);
      }
    }
    const q = opts.search?.trim();
    if (q) {
      const like = `%${q}%`;
      conditions.push(Prisma.sql`(
        p.name LIKE ${like}
        OR p.system_code LIKE ${like}
        OR m.supplier_name_snapshot LIKE ${like}
        OR m.notes LIKE ${like}
        OR m.reference_id LIKE ${like}
        OR m.package_info LIKE ${like}
      )`);
    }

    return Prisma.join(conditions, " AND ");
  }

  /**
   * 1. Valorización de Stock en vivo con atribución real PEPS/FIFO por Proveedor
   * calculada en el servidor sobre el historial real de compras (sin límite arbitrario de 2,000 filas).
   */
  static async computeInventoryValuation(tenantId: string) {
    const products = await prisma.product.findMany({
      where: { tenantId, isActive: true },
      orderBy: { createdAt: "desc" },
      include: {
        category: { select: { id: true, name: true } },
        suppliers: {
          where: { isPrimary: true },
          include: { supplier: { select: { id: true, name: true } } },
        },
      },
    });

    const stockedProductIds = products
      .filter((p) => Number(p.currentStock) > 0)
      .map((p) => p.id);

    // Traer solo las compras activas necesarias (ordenadas de más reciente a más antigua)
    // agrupadas por productId para asignar FIFO exacto al stock en bodega.
    const purchasesByProduct = new Map<
      string,
      Array<{ qty: number; supplierName: string }>
    >();

    if (stockedProductIds.length > 0) {
      const purchaseRows = await prisma.$queryRaw<
        Array<{ productId: string; qty: any; supplierName: string | null }>
      >(Prisma.sql`
        SELECT
          m.product_id AS productId,
          m.quantity_changed AS qty,
          m.supplier_name_snapshot AS supplierName
        FROM inventory_movements m
        WHERE m.tenant_id = ${tenantId}
          AND m.product_id IN (${Prisma.join(stockedProductIds)})
          AND m.movement_type = 'COMPRA'
          AND m.quantity_changed > 0
          AND (m.notes IS NULL OR m.notes NOT LIKE '%[ANULADO]%')
          AND (m.reference_id IS NULL OR m.reference_id NOT LIKE 'ANULACION:%')
        ORDER BY m.created_at DESC, m.id DESC
      `);

      // Optimización: guardar solo hasta cubrir el stock actual de cada producto
      const remainingNeedByProduct = new Map<string, number>();
      for (const p of products) {
        const s = Number(p.currentStock) || 0;
        if (s > 0) remainingNeedByProduct.set(p.id, s);
      }

      for (const row of purchaseRows) {
        const need = remainingNeedByProduct.get(row.productId) ?? 0;
        if (need <= 0) continue;
        const qty = Number(row.qty) || 0;
        if (qty <= 0) continue;
        const list = purchasesByProduct.get(row.productId) || [];
        list.push({
          qty,
          supplierName: (row.supplierName || "").trim(),
        });
        purchasesByProduct.set(row.productId, list);
        remainingNeedByProduct.set(row.productId, round4(need - qty));
      }
    }

    let totalInventoryValue = 0;
    let optimalCount = 0;
    let lowStockCount = 0;
    let outOfStockCount = 0;

    const categoryMap = new Map<string, { value: number; count: number }>();
    const supplierMap = new Map<string, { value: number; count: number }>();
    const supplierCategoryMap = new Map<string, Map<string, { value: number; count: number }>>();

    const addSupplierShare = (supName: string, catName: string, shareValue: number) => {
      const prevSup = supplierMap.get(supName) || { value: 0, count: 0 };
      supplierMap.set(supName, {
        value: round4(prevSup.value + shareValue),
        count: prevSup.count + 1,
      });

      let catMap = supplierCategoryMap.get(supName);
      if (!catMap) {
        catMap = new Map();
        supplierCategoryMap.set(supName, catMap);
      }
      const prevCat = catMap.get(catName) || { value: 0, count: 0 };
      catMap.set(catName, {
        value: round4(prevCat.value + shareValue),
        count: prevCat.count + 1,
      });
    };

    const enrichedRaw = products.map((p) => {
      const stock = Number(p.currentStock) || 0;
      const cost = Math.max(0, Number(p.costPrice) || 0);
      const minAlert = Number(p.minStockAlert) || 0;
      const totalValue = round4(Math.max(0, stock) * cost);
      totalInventoryValue += totalValue;

      let stockStatus: "optimal" | "low_stock" | "out_of_stock" = "optimal";
      if (stock <= 0) {
        stockStatus = "out_of_stock";
        outOfStockCount++;
      } else if (minAlert > 0 && stock <= minAlert) {
        stockStatus = "low_stock";
        lowStockCount++;
      } else {
        optimalCount++;
      }

      const catName = (p.category?.name || "General").trim() || "General";
      const prevCat = categoryMap.get(catName) || { value: 0, count: 0 };
      categoryMap.set(catName, {
        value: round4(prevCat.value + totalValue),
        count: prevCat.count + 1,
      });

      const primarySup = p.suppliers[0]?.supplier || null;
      const fallbackSupName =
        (primarySup?.name || "Sin Proveedor Principal").trim() || "Sin Proveedor Principal";
      const productPurchases = purchasesByProduct.get(p.id);
      const supplierShares: Array<{ supplierName: string; value: number; units: number }> = [];

      if (stock > 0 && productPurchases && productPurchases.length > 0) {
        let remaining = stock;
        const perSupplierUnits = new Map<string, number>();
        for (const purch of productPurchases) {
          if (remaining <= 0) break;
          const take = Math.min(remaining, purch.qty);
          const sName = purch.supplierName || fallbackSupName;
          perSupplierUnits.set(sName, round4((perSupplierUnits.get(sName) || 0) + take));
          remaining = round4(remaining - take);
        }
        if (remaining > 0.00001) {
          perSupplierUnits.set(
            fallbackSupName,
            round4((perSupplierUnits.get(fallbackSupName) || 0) + remaining)
          );
        }
        for (const [sName, units] of perSupplierUnits.entries()) {
          const shareVal = round4(units * cost);
          supplierShares.push({ supplierName: sName, value: shareVal, units });
          addSupplierShare(sName, catName, shareVal);
        }
      } else {
        supplierShares.push({ supplierName: fallbackSupName, value: totalValue, units: stock });
        addSupplierShare(fallbackSupName, catName, totalValue);
      }

      return {
        id: p.id,
        categoryId: p.categoryId,
        systemCode: p.systemCode,
        name: p.name,
        barcode: p.barcode,
        baseUnit: p.baseUnit,
        currentStock: stock,
        costPrice: cost,
        lastPurchaseCost: p.lastPurchaseCost !== null ? Number(p.lastPurchaseCost) : null,
        sellingPrice: Number(p.salePrice || p.costPrice),
        minStockAlert: minAlert,
        categoryName: catName,
        createdAt: p.createdAt.toISOString(),
        primarySupplier: primarySup ? { id: primarySup.id, name: primarySup.name } : null,
        totalValue,
        stockStatus,
        supplierShares,
      };
    });

    totalInventoryValue = round4(totalInventoryValue);

    const enrichedProducts = enrichedRaw.map((p) => ({
      ...p,
      sharePercentage:
        totalInventoryValue > 0
          ? Number(((p.totalValue / totalInventoryValue) * 100).toFixed(1))
          : 0,
    }));

    const categorySlices: ChartSliceDTO[] = Array.from(categoryMap.entries())
      .sort((a, b) => b[1].value - a[1].value)
      .map(([label, data], idx) => ({
        id: `cat-${idx}`,
        label,
        value: data.value,
        count: data.count,
        percentage:
          totalInventoryValue > 0
            ? Number(((data.value / totalInventoryValue) * 100).toFixed(1))
            : 0,
        color: getChartColor(idx),
        sublabel: `${data.count} producto(s)`,
      }));

    const supplierSlices: ChartSliceDTO[] = Array.from(supplierMap.entries())
      .sort((a, b) => b[1].value - a[1].value)
      .map(([label, data], idx) => ({
        id: `sup-inv-${idx}`,
        label,
        value: data.value,
        count: data.count,
        percentage:
          totalInventoryValue > 0
            ? Number(((data.value / totalInventoryValue) * 100).toFixed(1))
            : 0,
        color: getChartColor(idx),
        sublabel: `${data.count} producto(s)`,
      }));

    const categorySlicesBySupplier: Record<string, ChartSliceDTO[]> = {};
    for (const [supName, catMap] of supplierCategoryMap.entries()) {
      const supTotal = supplierMap.get(supName)?.value || 0;
      categorySlicesBySupplier[supName] = Array.from(catMap.entries())
        .sort((a, b) => b[1].value - a[1].value)
        .map(([label, data], idx) => ({
          id: `sup-cat-${idx}`,
          label,
          value: data.value,
          count: data.count,
          percentage: supTotal > 0 ? Number(((data.value / supTotal) * 100).toFixed(1)) : 0,
          color: getChartColor(idx),
          sublabel: `${data.count} producto(s)`,
        }));
    }

    const totalSkus = products.length;
    const stockHealthSlices: ChartSliceDTO[] = [
      {
        id: "health-optimal",
        label: "Stock Óptimo",
        value: optimalCount,
        count: optimalCount,
        percentage: totalSkus > 0 ? Number(((optimalCount / totalSkus) * 100).toFixed(1)) : 0,
        color: "#10b981",
        sublabel: "Abastecimiento saludable",
      },
      {
        id: "health-low",
        label: "Stock Bajo (Alerta)",
        value: lowStockCount,
        count: lowStockCount,
        percentage: totalSkus > 0 ? Number(((lowStockCount / totalSkus) * 100).toFixed(1)) : 0,
        color: "#f59e0b",
        sublabel: "Requiere reposición pronto",
      },
      {
        id: "health-out",
        label: "Agotado (Sin Stock)",
        value: outOfStockCount,
        count: outOfStockCount,
        percentage: totalSkus > 0 ? Number(((outOfStockCount / totalSkus) * 100).toFixed(1)) : 0,
        color: "#ef4444",
        sublabel: "Existencia en cero",
      },
    ].filter((s) => s.value > 0);

    const topProductsByValue = [...enrichedProducts]
      .sort((a, b) => b.totalValue - a.totalValue)
      .slice(0, 8);

    return {
      totalInventoryValue,
      totalSkus,
      stockHealth: {
        optimalCount,
        lowStockCount,
        outOfStockCount,
      },
      stockHealthSlices,
      categorySlices,
      supplierSlices,
      categorySlicesBySupplier,
      topProductsByValue,
      enrichedProducts,
    };
  }

  /**
   * 2. Reporte Completo Agregado en SQL (Resumen Ejecutivo + Consolidado por Producto + Mensual 12m)
   * Sin NINGÚN límite de filas (opera sobre el 100% de los movimientos del rango).
   */
  static async getReportsOverview(tenantId: string, params: ReportOverviewParams) {
    const startDate = this.parseBoundaryDate(params.startDate, "start");
    const endDate = this.parseBoundaryDate(params.endDate, "end");
    const targetYear = Number(params.year) || new Date().getFullYear();
    // JS getTimezoneOffset() retorna minutos a RESTAR de UTC para obtener hora local (ej. UTC-4 => +240)
    const tzOffsetMinutes = Number.isFinite(Number(params.tzOffsetMinutes))
      ? Math.max(-840, Math.min(840, Math.trunc(Number(params.tzOffsetMinutes))))
      : 0;

    const periodWhere = this.buildActiveMovementWhere(tenantId, { startDate, endDate });
    const filteredMovWhere = this.buildActiveMovementWhere(tenantId, {
      startDate,
      endDate,
      productId: params.movProductId,
      direction: params.movDirection,
      movementType: params.movType,
      supplierName: params.movSupplierName,
      search: params.movSearch,
    });

    // Expresión SQL para fecha local ajustada al navegador del usuario
    const localTimestampExpr = Prisma.sql`DATE_SUB(m.created_at, INTERVAL ${tzOffsetMinutes} MINUTE)`;

    const [
      inventoryReport,
      typeTotalsRows,
      supplierPurchaseRows,
      purchasedProductRows,
      consumedProductRows,
      dailyCashflowRows,
      filteredSummaryRow,
      consolidationRows,
      monthlyRows,
    ] = await Promise.all([
      this.computeInventoryValuation(tenantId),

      // A) Totales del periodo por tipo de movimiento y dirección (incluye costo real de inventario para VENTA)
      prisma.$queryRaw<
        Array<{
          movementType: string;
          isPositive: number;
          cnt: bigint | number;
          totalAmt: any;
          totalCostAmt: any;
          totalDiscount: any;
          totalProfit: any;
        }>
      >(Prisma.sql`
        SELECT
          m.movement_type AS movementType,
          CASE WHEN m.quantity_changed >= 0 THEN 1 ELSE 0 END AS isPositive,
          COUNT(*) AS cnt,
          COALESCE(SUM(ABS(m.total_amount)), 0) AS totalAmt,
          COALESCE(SUM(CASE
            WHEN m.movement_type = 'VENTA' THEN ABS(m.quantity_changed) * COALESCE(m.unit_cost, 0)
            ELSE ABS(m.total_amount)
          END), 0) AS totalCostAmt,
          COALESCE(SUM(COALESCE(m.discount_amount, 0)), 0) AS totalDiscount,
          COALESCE(SUM(COALESCE(m.gross_profit, 0)), 0) AS totalProfit
        FROM inventory_movements m
        WHERE ${periodWhere}
        GROUP BY m.movement_type, CASE WHEN m.quantity_changed >= 0 THEN 1 ELSE 0 END
      `),

      // B) Compras agrupadas por proveedor
      prisma.$queryRaw<
        Array<{
          supplierName: string;
          totalAmt: any;
          totalDiscount: any;
          totalUnits: any;
          cnt: bigint | number;
        }>
      >(Prisma.sql`
        SELECT
          COALESCE(NULLIF(TRIM(m.supplier_name_snapshot), ''), 'Compra Directa / Sin Proveedor') AS supplierName,
          COALESCE(SUM(ABS(m.total_amount)), 0) AS totalAmt,
          COALESCE(SUM(COALESCE(m.discount_amount, 0)), 0) AS totalDiscount,
          COALESCE(SUM(ABS(m.quantity_changed)), 0) AS totalUnits,
          COUNT(*) AS cnt
        FROM inventory_movements m
        WHERE ${periodWhere}
          AND m.movement_type = 'COMPRA'
        GROUP BY supplierName
        ORDER BY totalAmt DESC
      `),

      // C) Top productos comprados
      prisma.$queryRaw<
        Array<{
          productId: string;
          name: string;
          unit: string;
          totalAmt: any;
          totalUnits: any;
          cnt: bigint | number;
        }>
      >(Prisma.sql`
        SELECT
          m.product_id AS productId,
          COALESCE(p.name, 'Insumo') AS name,
          COALESCE(p.base_unit, 'unid.') AS unit,
          COALESCE(SUM(ABS(m.total_amount)), 0) AS totalAmt,
          COALESCE(SUM(ABS(m.quantity_changed)), 0) AS totalUnits,
          COUNT(*) AS cnt
        FROM inventory_movements m
        LEFT JOIN products p ON p.id = m.product_id
        WHERE ${periodWhere}
          AND m.movement_type = 'COMPRA'
        GROUP BY m.product_id, p.name, p.base_unit
        ORDER BY totalAmt DESC
      `),

      // D) Top productos consumidos + mermados
      prisma.$queryRaw<
        Array<{
          productId: string;
          name: string;
          unit: string;
          consumptionAmt: any;
          wasteAmt: any;
          totalAmt: any;
          totalUnits: any;
          cnt: bigint | number;
        }>
      >(Prisma.sql`
        SELECT
          m.product_id AS productId,
          COALESCE(p.name, 'Insumo') AS name,
          COALESCE(p.base_unit, 'unid.') AS unit,
          COALESCE(SUM(CASE WHEN m.movement_type = 'CONSUMO' THEN ABS(m.total_amount) ELSE 0 END), 0) AS consumptionAmt,
          COALESCE(SUM(CASE WHEN m.movement_type = 'MERMA' THEN ABS(m.total_amount) ELSE 0 END), 0) AS wasteAmt,
          COALESCE(SUM(ABS(m.total_amount)), 0) AS totalAmt,
          COALESCE(SUM(ABS(m.quantity_changed)), 0) AS totalUnits,
          COUNT(*) AS cnt
        FROM inventory_movements m
        LEFT JOIN products p ON p.id = m.product_id
        WHERE ${periodWhere}
          AND m.movement_type IN ('CONSUMO', 'MERMA')
        GROUP BY m.product_id, p.name, p.base_unit
        ORDER BY totalAmt DESC
      `),

      // E) Serie diaria de flujo a costo neto de inventario (últimos 14 días con actividad en el periodo)
      prisma.$queryRaw<
        Array<{ dateKey: string; purchasesAmount: any; exitsAmount: any }>
      >(Prisma.sql`
        SELECT * FROM (
          SELECT
            DATE_FORMAT(${localTimestampExpr}, '%Y-%m-%d') AS dateKey,
            COALESCE(SUM(CASE
              WHEN m.quantity_changed > 0 THEN GREATEST(0, ABS(m.total_amount) - COALESCE(m.discount_amount, 0))
              ELSE 0 END), 0) AS purchasesAmount,
            COALESCE(SUM(CASE
              WHEN m.movement_type = 'VENTA' THEN ABS(m.quantity_changed) * COALESCE(m.unit_cost, 0)
              WHEN m.movement_type IN ('CONSUMO', 'MERMA')
                OR (m.movement_type = 'AJUSTE' AND m.quantity_changed < 0)
              THEN ABS(m.total_amount) ELSE 0 END), 0) AS exitsAmount
          FROM inventory_movements m
          WHERE ${periodWhere}
          GROUP BY dateKey
          ORDER BY dateKey DESC
          LIMIT 14
        ) sub
        ORDER BY sub.dateKey ASC
      `),

      // F) Resumen exacto de la pestaña Movimientos (a costo neto para que Entradas - Salidas cuadre con Stock)
      prisma.$queryRaw<
        Array<{
          entriesCount: bigint | number;
          entriesUnits: any;
          entriesAmount: any;
          entriesDiscount: any;
          exitsCount: bigint | number;
          exitsUnits: any;
          exitsAmount: any;
          exitsBilledAmount: any;
          salesProfit: any;
        }>
      >(Prisma.sql`
        SELECT
          SUM(CASE WHEN m.quantity_changed >= 0 THEN 1 ELSE 0 END) AS entriesCount,
          COALESCE(SUM(CASE WHEN m.quantity_changed >= 0 THEN m.quantity_changed ELSE 0 END), 0) AS entriesUnits,
          COALESCE(SUM(CASE WHEN m.quantity_changed >= 0 THEN ABS(m.total_amount) ELSE 0 END), 0) AS entriesAmount,
          COALESCE(SUM(CASE WHEN m.quantity_changed >= 0 THEN COALESCE(m.discount_amount, 0) ELSE 0 END), 0) AS entriesDiscount,
          SUM(CASE WHEN m.quantity_changed < 0 THEN 1 ELSE 0 END) AS exitsCount,
          COALESCE(SUM(CASE WHEN m.quantity_changed < 0 THEN ABS(m.quantity_changed) ELSE 0 END), 0) AS exitsUnits,
          COALESCE(SUM(CASE
            WHEN m.quantity_changed < 0 AND m.movement_type = 'VENTA' THEN ABS(m.quantity_changed) * COALESCE(m.unit_cost, 0)
            WHEN m.quantity_changed < 0 THEN ABS(m.total_amount)
            ELSE 0 END), 0) AS exitsAmount,
          COALESCE(SUM(CASE WHEN m.quantity_changed < 0 THEN ABS(m.total_amount) ELSE 0 END), 0) AS exitsBilledAmount,
          COALESCE(SUM(CASE WHEN m.movement_type = 'VENTA' THEN COALESCE(m.gross_profit, 0) ELSE 0 END), 0) AS salesProfit
        FROM inventory_movements m
        LEFT JOIN products p ON p.id = m.product_id
        WHERE ${filteredMovWhere}
      `),

      // G) Consolidado por producto (Entradas netas vs Salidas a costo para cuadrar con Stock)
      prisma.$queryRaw<
        Array<{
          productId: string;
          productName: string;
          systemCode: string;
          baseUnit: string;
          entriesCount: bigint | number;
          entriesUnits: any;
          entriesAmount: any;
          exitsCount: bigint | number;
          exitsUnits: any;
          exitsAmount: any;
          totalMovementsCount: bigint | number;
        }>
      >(Prisma.sql`
        SELECT
          m.product_id AS productId,
          COALESCE(p.name, 'Insumo') AS productName,
          COALESCE(p.system_code, '') AS systemCode,
          COALESCE(p.base_unit, '') AS baseUnit,
          SUM(CASE WHEN m.quantity_changed >= 0 THEN 1 ELSE 0 END) AS entriesCount,
          COALESCE(SUM(CASE WHEN m.quantity_changed >= 0 THEN m.quantity_changed ELSE 0 END), 0) AS entriesUnits,
          COALESCE(SUM(CASE WHEN m.quantity_changed >= 0 THEN GREATEST(0, ABS(m.total_amount) - COALESCE(m.discount_amount, 0)) ELSE 0 END), 0) AS entriesAmount,
          SUM(CASE WHEN m.quantity_changed < 0 THEN 1 ELSE 0 END) AS exitsCount,
          COALESCE(SUM(CASE WHEN m.quantity_changed < 0 THEN ABS(m.quantity_changed) ELSE 0 END), 0) AS exitsUnits,
          COALESCE(SUM(CASE
            WHEN m.quantity_changed < 0 AND m.movement_type = 'VENTA' THEN ABS(m.quantity_changed) * COALESCE(m.unit_cost, 0)
            WHEN m.quantity_changed < 0 THEN ABS(m.total_amount)
            ELSE 0 END), 0) AS exitsAmount,
          COUNT(*) AS totalMovementsCount
        FROM inventory_movements m
        LEFT JOIN products p ON p.id = m.product_id
        WHERE ${filteredMovWhere}
        GROUP BY m.product_id, p.name, p.system_code, p.base_unit
        ORDER BY (COALESCE(SUM(ABS(m.total_amount)), 0)) DESC
      `),

      // H) Desglose mensual 1..12 del año seleccionado (Entradas netas vs Salidas a costo)
      prisma.$queryRaw<
        Array<{
          monthNum: number;
          entriesCount: bigint | number;
          entriesUnits: any;
          entriesAmount: any;
          exitsCount: bigint | number;
          exitsUnits: any;
          exitsAmount: any;
        }>
      >(Prisma.sql`
        SELECT
          MONTH(${localTimestampExpr}) AS monthNum,
          SUM(CASE WHEN m.quantity_changed >= 0 THEN 1 ELSE 0 END) AS entriesCount,
          COALESCE(SUM(CASE WHEN m.quantity_changed >= 0 THEN m.quantity_changed ELSE 0 END), 0) AS entriesUnits,
          COALESCE(SUM(CASE WHEN m.quantity_changed >= 0 THEN GREATEST(0, ABS(m.total_amount) - COALESCE(m.discount_amount, 0)) ELSE 0 END), 0) AS entriesAmount,
          SUM(CASE WHEN m.quantity_changed < 0 THEN 1 ELSE 0 END) AS exitsCount,
          COALESCE(SUM(CASE WHEN m.quantity_changed < 0 THEN ABS(m.quantity_changed) ELSE 0 END), 0) AS exitsUnits,
          COALESCE(SUM(CASE
            WHEN m.quantity_changed < 0 AND m.movement_type = 'VENTA' THEN ABS(m.quantity_changed) * COALESCE(m.unit_cost, 0)
            WHEN m.quantity_changed < 0 THEN ABS(m.total_amount)
            ELSE 0 END), 0) AS exitsAmount
        FROM inventory_movements m
        LEFT JOIN products p ON p.id = m.product_id
        WHERE ${filteredMovWhere}
          AND YEAR(${localTimestampExpr}) = ${targetYear}
        GROUP BY monthNum
        ORDER BY monthNum ASC
      `),
    ]);

    // Ensamblar movementsReport exactamente compatible con el frontend
    let totalPurchasesAmount = 0;
    let totalPurchasesDiscount = 0;
    let totalConsumptionAmount = 0;
    let totalWasteAmount = 0;
    let totalSalesAmount = 0;
    let totalSalesCostAmount = 0;
    let totalSalesProfit = 0;
    let totalPositiveAdjustmentsAmount = 0;
    let totalNegativeAdjustmentsAmount = 0;

    let purchasesCount = 0;
    let consumptionCount = 0;
    let wasteCount = 0;
    let salesCount = 0;
    let positiveAdjustmentsCount = 0;
    let negativeAdjustmentsCount = 0;
    let activeMovementsCount = 0;

    for (const row of typeTotalsRows) {
      const cnt = Number(row.cnt || 0);
      const amt = round4(Number(row.totalAmt || 0));
      const costAmt = round4(Number(row.totalCostAmt ?? row.totalAmt ?? 0));
      const disc = round4(Number(row.totalDiscount || 0));
      const profit = round4(Number(row.totalProfit || 0));
      activeMovementsCount += cnt;

      if (row.movementType === "COMPRA") {
        totalPurchasesAmount = round4(totalPurchasesAmount + amt);
        totalPurchasesDiscount = round4(totalPurchasesDiscount + disc);
        purchasesCount += cnt;
      } else if (row.movementType === "CONSUMO") {
        totalConsumptionAmount = round4(totalConsumptionAmount + amt);
        consumptionCount += cnt;
      } else if (row.movementType === "MERMA") {
        totalWasteAmount = round4(totalWasteAmount + amt);
        wasteCount += cnt;
      } else if (row.movementType === "VENTA") {
        totalSalesAmount = round4(totalSalesAmount + amt);
        totalSalesCostAmount = round4(totalSalesCostAmount + costAmt);
        totalSalesProfit = round4(totalSalesProfit + profit);
        salesCount += cnt;
      } else if (row.movementType === "AJUSTE") {
        if (Number(row.isPositive) === 1) {
          totalPositiveAdjustmentsAmount = round4(totalPositiveAdjustmentsAmount + amt);
          positiveAdjustmentsCount += cnt;
        } else {
          totalNegativeAdjustmentsAmount = round4(totalNegativeAdjustmentsAmount + amt);
          negativeAdjustmentsCount += cnt;
        }
      }
    }

    const totalPurchasesNetAmount = round4(Math.max(0, totalPurchasesAmount - totalPurchasesDiscount));
    const totalEntriesNetAmount = round4(totalPurchasesNetAmount + totalPositiveAdjustmentsAmount);

    // Salidas valorizadas 100% a COSTO de inventario (sin mezclar ganancia de ventas)
    const totalExitsValue = round4(
      totalConsumptionAmount + totalWasteAmount + totalSalesCostAmount + totalNegativeAdjustmentsAmount
    );
    const totalExitsBilledAmount = round4(
      totalConsumptionAmount + totalWasteAmount + totalSalesAmount + totalNegativeAdjustmentsAmount
    );
    const totalConsumedAndWaste = round4(totalConsumptionAmount + totalWasteAmount);
    const wasteRatioPercentage =
      totalConsumedAndWaste > 0
        ? Number(((totalWasteAmount / totalConsumedAndWaste) * 100).toFixed(1))
        : 0;

    const supplierPurchaseSlices: ChartSliceDTO[] = supplierPurchaseRows
      .map((s) => {
        const grossValue = round4(Number(s.totalAmt || 0));
        const discountAmount = round4(Number(s.totalDiscount || 0));
        const netValue = round4(Math.max(0, grossValue - discountAmount));
        const units = round4(Number(s.totalUnits || 0));
        const count = Number(s.cnt || 0);
        return {
          supplierName: s.supplierName,
          grossValue,
          discountAmount,
          netValue,
          units,
          count,
        };
      })
      .sort((a, b) => b.netValue - a.netValue || b.grossValue - a.grossValue)
      .map((s, idx) => ({
        id: `sup-${idx}`,
        label: s.supplierName,
        value: s.netValue,
        grossValue: s.grossValue,
        discountAmount: s.discountAmount,
        count: s.count,
        percentage:
          totalPurchasesNetAmount > 0
            ? Number(((s.netValue / totalPurchasesNetAmount) * 100).toFixed(1))
            : totalPurchasesAmount > 0
              ? Number(((s.grossValue / totalPurchasesAmount) * 100).toFixed(1))
              : 0,
        color: getChartColor(idx),
        sublabel:
          s.discountAmount > 0
            ? `${s.count} compra(s) • Bruto: $${s.grossValue.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 })} • Desc: -$${s.discountAmount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`
            : `${s.count} compra(s) • ${s.units} unid.`,
      }));

    const rawExitSlices = [
      {
        id: "exit-consumption",
        label: "Consumo en Cocina",
        value: totalConsumptionAmount,
        count: consumptionCount,
        color: "#2563eb",
        sublabel: "Uso productivo ($0 utilidad)",
      },
      {
        id: "exit-waste",
        label: "Merma / Desperdicio",
        value: totalWasteAmount,
        count: wasteCount,
        color: "#ef4444",
        sublabel: "Pérdida por vencimiento o daño",
      },
      {
        id: "exit-sales",
        label: "Venta Directa (a Costo)",
        value: totalSalesCostAmount,
        count: salesCount,
        color: "#10b981",
        sublabel: `Cobrado: $${totalSalesAmount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 })} • Ganancia: ${totalSalesProfit >= 0 ? "+" : ""}$${totalSalesProfit.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`,
      },
      {
        id: "exit-adjust",
        label: "Ajuste Negativo",
        value: totalNegativeAdjustmentsAmount,
        count: negativeAdjustmentsCount,
        color: "#f59e0b",
        sublabel: `${negativeAdjustmentsCount} cuadre(s) de inventario`,
      },
    ].filter((s) => s.value > 0);

    const exitTypeSlices: ChartSliceDTO[] = rawExitSlices.map((s) => ({
      ...s,
      percentage:
        totalExitsValue > 0 ? Number(((s.value / totalExitsValue) * 100).toFixed(1)) : 0,
    }));

    const flowTotalVolume = round4(totalEntriesNetAmount + totalExitsValue);
    const entriesCountTotal = purchasesCount + positiveAdjustmentsCount;
    const exitsCountTotal =
      consumptionCount + wasteCount + salesCount + negativeAdjustmentsCount;
    const rawFlowSlices = [
      {
        id: "flow-entries",
        label: "Entradas",
        value: totalEntriesNetAmount,
        count: entriesCountTotal,
        color: "#10b981",
        sublabel:
          totalPositiveAdjustmentsAmount > 0
            ? `Compras netas: $${totalPurchasesNetAmount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 })} + Ajustes (+): $${totalPositiveAdjustmentsAmount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`
            : `${purchasesCount} compra(s) netas`,
      },
      {
        id: "flow-exits",
        label: "Salidas",
        value: totalExitsValue,
        count: exitsCountTotal,
        color: "#f43f5e",
        sublabel: `${exitsCountTotal} salida(s) a costo`,
      },
    ].filter((s) => s.value > 0);

    const flowBalanceSlices: ChartSliceDTO[] = rawFlowSlices.map((s) => ({
      ...s,
      percentage:
        flowTotalVolume > 0 ? Number(((s.value / flowTotalVolume) * 100).toFixed(1)) : 0,
    }));

    const topConsumedProducts = consumedProductRows.map((p, idx) => {
      const totalAmount = round4(Number(p.totalAmt || 0));
      return {
        productId: p.productId,
        name: p.name,
        unit: p.unit,
        consumptionAmount: round4(Number(p.consumptionAmt || 0)),
        wasteAmount: round4(Number(p.wasteAmt || 0)),
        totalAmount,
        totalUnits: round4(Number(p.totalUnits || 0)),
        count: Number(p.cnt || 0),
        percentage:
          totalConsumedAndWaste > 0
            ? Number(((totalAmount / totalConsumedAndWaste) * 100).toFixed(1))
            : 0,
        color: getChartColor(idx),
      };
    });

    const consumedProductSlices: ChartSliceDTO[] = topConsumedProducts.slice(0, 6).map((p, idx) => ({
      id: `cons-prod-${idx}`,
      label: p.name,
      value: p.totalAmount,
      count: p.count,
      percentage: p.percentage,
      color: p.color,
      sublabel: `${p.totalUnits} ${p.unit} retirados`,
    }));

    const topPurchasedProducts = purchasedProductRows.map((p, idx) => {
      const totalAmount = round4(Number(p.totalAmt || 0));
      return {
        productId: p.productId,
        name: p.name,
        unit: p.unit,
        totalAmount,
        totalUnits: round4(Number(p.totalUnits || 0)),
        count: Number(p.cnt || 0),
        percentage:
          totalPurchasesAmount > 0
            ? Number(((totalAmount / totalPurchasesAmount) * 100).toFixed(1))
            : 0,
        color: getChartColor(idx),
      };
    });

    const dailyCashflowTimeline = dailyCashflowRows.map((d) => ({
      date: d.dateKey,
      purchasesAmount: round4(Number(d.purchasesAmount || 0)),
      exitsAmount: round4(Number(d.exitsAmount || 0)),
    }));

    const summaryRaw = filteredSummaryRow[0];
    const summaryEntriesAmount = round4(Number(summaryRaw?.entriesAmount || 0));
    const summaryEntriesDiscount = round4(Number(summaryRaw?.entriesDiscount || 0));
    const summaryEntriesNetAmount = round4(Math.max(0, summaryEntriesAmount - summaryEntriesDiscount));
    const generalMovementsSummary = {
      entriesCount: Number(summaryRaw?.entriesCount || 0),
      entriesUnits: round4(Number(summaryRaw?.entriesUnits || 0)),
      entriesAmount: summaryEntriesAmount,
      entriesDiscount: summaryEntriesDiscount,
      entriesNetAmount: summaryEntriesNetAmount,
      exitsCount: Number(summaryRaw?.exitsCount || 0),
      exitsUnits: round4(Number(summaryRaw?.exitsUnits || 0)),
      exitsAmount: round4(Number(summaryRaw?.exitsAmount || 0)),
      exitsBilledAmount: round4(Number(summaryRaw?.exitsBilledAmount || 0)),
      salesProfit: round4(Number(summaryRaw?.salesProfit || 0)),
    };

    const productConsolidations = consolidationRows.map((r) => {
      const entriesUnits = round4(Number(r.entriesUnits || 0));
      const entriesAmount = round4(Number(r.entriesAmount || 0));
      const exitsUnits = round4(Number(r.exitsUnits || 0));
      const exitsAmount = round4(Number(r.exitsAmount || 0));
      return {
        productId: r.productId,
        productName: r.productName,
        systemCode: r.systemCode,
        baseUnit: r.baseUnit,
        entriesCount: Number(r.entriesCount || 0),
        entriesUnits,
        entriesAmount,
        exitsCount: Number(r.exitsCount || 0),
        exitsUnits,
        exitsAmount,
        netUnits: round4(entriesUnits - exitsUnits),
        netAmount: round4(entriesAmount - exitsAmount),
        totalMovementsCount: Number(r.totalMovementsCount || 0),
      };
    });

    const monthlyByNum = new Map<number, (typeof monthlyRows)[number]>();
    for (const r of monthlyRows) {
      monthlyByNum.set(Number(r.monthNum), r);
    }

    const monthlyBreakdowns = MONTH_NAMES.map((monthName, idx) => {
      const row = monthlyByNum.get(idx + 1);
      const entriesUnits = round4(Number(row?.entriesUnits || 0));
      const entriesAmount = round4(Number(row?.entriesAmount || 0));
      const exitsUnits = round4(Number(row?.exitsUnits || 0));
      const exitsAmount = round4(Number(row?.exitsAmount || 0));
      return {
        monthIndex: idx,
        monthName,
        entriesCount: Number(row?.entriesCount || 0),
        entriesUnits,
        entriesAmount,
        exitsCount: Number(row?.exitsCount || 0),
        exitsUnits,
        exitsAmount,
        netUnits: round4(entriesUnits - exitsUnits),
        netAmount: round4(entriesAmount - exitsAmount),
      };
    });

    return {
      inventoryReport,
      movementsReport: {
        activeMovementsCount,
        totalPurchasesAmount,
        totalPurchasesDiscount,
        totalPurchasesNetAmount,
        totalEntriesNetAmount,
        totalConsumptionAmount,
        totalWasteAmount,
        totalSalesAmount,
        totalSalesCostAmount,
        totalSalesProfit,
        totalPositiveAdjustmentsAmount,
        totalNegativeAdjustmentsAmount,
        totalExitsValue,
        totalExitsBilledAmount,
        purchasesCount,
        consumptionCount,
        wasteCount,
        salesCount,
        positiveAdjustmentsCount,
        negativeAdjustmentsCount,
        wasteRatioPercentage,
        supplierPurchaseSlices,
        exitTypeSlices,
        flowBalanceSlices,
        topConsumedProducts,
        consumedProductSlices,
        topPurchasedProducts,
        dailyCashflowTimeline,
      },
      generalMovementsSummary,
      productConsolidations,
      monthlyBreakdowns,
    };
  }

  /**
   * 3. Reporte Dedicado por Evento:
   * Devuelve resumen financiero (Entradas netas, Descuentos, Salidas a costo, Balance y Ganancia Ventas),
   * consolidado por producto y detalle completo de movimientos del evento (filtrable por Todos / Solo Entradas / Solo Salidas).
   */
  static async getEventReport(
    tenantId: string,
    eventId: string,
    opts?: { direction?: "all" | "in" | "out" }
  ) {
    const cleanId = String(eventId || "").trim();
    if (!cleanId) {
      throw new Error("Debes seleccionar un evento.");
    }

    const event = await prisma.inventoryEvent.findFirst({
      where: { id: cleanId, tenantId, isActive: true },
    });
    if (!event) {
      throw new Error("Evento no encontrado.");
    }

    const direction = opts?.direction === "in" || opts?.direction === "out" ? opts.direction : "all";

    const rawMovements = await prisma.inventoryMovement.findMany({
      where: {
        tenantId,
        eventId: event.id,
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      include: {
        product: {
          select: { id: true, name: true, systemCode: true, baseUnit: true },
        },
        supplier: {
          select: { id: true, name: true },
        },
        user: {
          select: { id: true, name: true, username: true },
        },
      },
    });

    // Excluir anulados y contra-asientos + aplicar filtro de dirección
    const activeMovements = rawMovements.filter((m) => {
      const notes = m.notes || "";
      const ref = m.referenceId || "";
      if (notes.includes("[ANULADO]")) return false;
      if (ref.startsWith("ANULACION:")) return false;
      const qty = Number(m.quantityChanged || 0);
      if (direction === "in" && qty <= 0) return false;
      if (direction === "out" && qty >= 0) return false;
      return true;
    });

    const entryBatchKeys = new Set<string>();
    let entriesCount = 0;
    let entriesUnits = 0;
    let entriesGrossAmount = 0;
    let entriesDiscount = 0;
    let entriesNetAmount = 0;

    let exitsCount = 0;
    let exitsUnits = 0;
    let exitsCostAmount = 0;
    let exitsBilledAmount = 0;
    let salesCount = 0;
    let salesAmount = 0;
    let salesCostAmount = 0;
    let salesProfit = 0;

    const consolMap = new Map<
      string,
      {
        productId: string;
        productName: string;
        systemCode: string;
        baseUnit: string;
        entriesCount: number;
        entriesUnits: number;
        entriesGrossAmount: number;
        entriesDiscount: number;
        entriesNetAmount: number;
        exitsCount: number;
        exitsUnits: number;
        exitsCostAmount: number;
        exitsBilledAmount: number;
        salesProfit: number;
        totalMovementsCount: number;
      }
    >();

    const movements = activeMovements.map((m) => {
      const qty = Number(m.quantityChanged || 0);
      const isEntry = qty > 0;
      const absQty = round4(Math.abs(qty));
      const unitCost = round4(Number(m.unitCost || 0));
      const totalAmt = round4(Math.abs(Number(m.totalAmount || 0)));
      const discount = round4(Number(m.discountAmount || 0));
      const netEntry = round4(Math.max(0, totalAmt - discount));
      const isSale = m.movementType === "VENTA";
      const exitCost = isSale ? round4(absQty * unitCost) : totalAmt;
      const profit = isSale ? round4(Number(m.grossProfit ?? totalAmt - exitCost)) : 0;

      const prodId = m.productId;
      const prodName = m.product?.name || "Insumo";
      const sysCode = m.product?.systemCode || "";
      const baseUnit = m.product?.baseUnit || "unid.";

      let c = consolMap.get(prodId);
      if (!c) {
        c = {
          productId: prodId,
          productName: prodName,
          systemCode: sysCode,
          baseUnit,
          entriesCount: 0,
          entriesUnits: 0,
          entriesGrossAmount: 0,
          entriesDiscount: 0,
          entriesNetAmount: 0,
          exitsCount: 0,
          exitsUnits: 0,
          exitsCostAmount: 0,
          exitsBilledAmount: 0,
          salesProfit: 0,
          totalMovementsCount: 0,
        };
        consolMap.set(prodId, c);
      }

      c.totalMovementsCount += 1;

      if (isEntry) {
        const rawRef = m.referenceId?.trim() || "";
        const batchKey = rawRef.startsWith("LOTE-") ? rawRef : `SINGLE-${m.id}`;
        entryBatchKeys.add(batchKey);

        entriesCount += 1;
        entriesUnits = round4(entriesUnits + absQty);
        entriesGrossAmount = round4(entriesGrossAmount + totalAmt);
        entriesDiscount = round4(entriesDiscount + discount);
        entriesNetAmount = round4(entriesNetAmount + netEntry);

        c.entriesCount += 1;
        c.entriesUnits = round4(c.entriesUnits + absQty);
        c.entriesGrossAmount = round4(c.entriesGrossAmount + totalAmt);
        c.entriesDiscount = round4(c.entriesDiscount + discount);
        c.entriesNetAmount = round4(c.entriesNetAmount + netEntry);
      } else {
        exitsCount += 1;
        exitsUnits = round4(exitsUnits + absQty);
        exitsCostAmount = round4(exitsCostAmount + exitCost);
        exitsBilledAmount = round4(exitsBilledAmount + totalAmt);
        if (isSale) {
          salesCount += 1;
          salesAmount = round4(salesAmount + totalAmt);
          salesCostAmount = round4(salesCostAmount + exitCost);
          salesProfit = round4(salesProfit + profit);
        }

        c.exitsCount += 1;
        c.exitsUnits = round4(c.exitsUnits + absQty);
        c.exitsCostAmount = round4(c.exitsCostAmount + exitCost);
        c.exitsBilledAmount = round4(c.exitsBilledAmount + totalAmt);
        c.salesProfit = round4(c.salesProfit + profit);
      }

      return {
        id: m.id,
        productId: prodId,
        productName: prodName,
        systemCode: sysCode,
        baseUnit,
        movementType: m.movementType,
        quantityChanged: qty,
        stockAfter: Number(m.stockAfter || 0),
        unitCost,
        totalAmount: totalAmt,
        discountAmount: discount,
        netEntryAmount: isEntry ? netEntry : 0,
        exitCostAmount: !isEntry ? exitCost : 0,
        grossProfit: profit,
        supplierNameSnapshot: m.supplierNameSnapshot || m.supplier?.name || null,
        packageInfo: m.packageInfo || null,
        referenceId: m.referenceId || null,
        sourceBatchCode: m.sourceBatchCode || null,
        notes: m.notes || null,
        userName: m.user?.name || m.user?.username || m.username || null,
        createdAt: m.createdAt.toISOString(),
      };
    });

    const productConsolidations = Array.from(consolMap.values())
      .map((c) => ({
        ...c,
        netUnits: round4(c.entriesUnits - c.exitsUnits),
        netAmount: round4(c.entriesNetAmount - c.exitsCostAmount),
      }))
      .sort((a, b) => b.entriesNetAmount + b.exitsCostAmount - (a.entriesNetAmount + a.exitsCostAmount));

    const formatDateOnly = (d: Date | null): string | null => {
      if (!d) return null;
      const y = d.getUTCFullYear();
      const mo = String(d.getUTCMonth() + 1).padStart(2, "0");
      const day = String(d.getUTCDate()).padStart(2, "0");
      return `${y}-${mo}-${day}`;
    };

    return {
      event: {
        id: event.id,
        name: event.name,
        eventDate: formatDateOnly(event.eventDate),
        description: event.description || null,
        status: event.status as "ACTIVE" | "CLOSED",
      },
      direction,
      summary: {
        batchesCount: entryBatchKeys.size,
        totalMovementsCount: movements.length,
        entriesCount,
        entriesUnits,
        entriesGrossAmount,
        entriesDiscount,
        entriesNetAmount,
        exitsCount,
        exitsUnits,
        exitsCostAmount,
        exitsBilledAmount,
        salesCount,
        salesAmount,
        salesCostAmount,
        salesProfit,
        netBalance: round4(entriesNetAmount - exitsCostAmount),
      },
      productConsolidations,
      movements,
    };
  }
}
