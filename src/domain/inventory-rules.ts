export interface PackageCalculationInput {
  packageName: string;
  unitsCount: number;
  packageCost: number;
  packagesQty?: number;
}

export interface PurchaseValuationResult {
  totalUnits: number;
  totalMoney: number;
  unitCost: number;
  packageInfoStr: string;
}

/**
 * Regla de Dominio: Calcula las unidades base, el desembolso total y el costo unitario
 * tanto para compras por empaque (ej. 24 cajas x 10 a $2,000) como por unidades sueltas.
 */
export function calculatePurchaseValuation(params: {
  package?: PackageCalculationInput;
  directQuantity?: number;
  directUnitCost?: number;
}): PurchaseValuationResult {
  const { package: pkg, directQuantity, directUnitCost } = params;

  if (pkg && pkg.unitsCount > 0 && (pkg.packagesQty ?? 0) > 0) {
    const packagesQty = pkg.packagesQty as number;
    const totalUnits = pkg.unitsCount * packagesQty;
    const totalMoney = pkg.packageCost * packagesQty;
    const unitCost = totalUnits > 0 ? totalMoney / totalUnits : 0;
    const packageInfoStr = `${packagesQty} ${pkg.packageName} (x${pkg.unitsCount})`;
    return { totalUnits, totalMoney, unitCost, packageInfoStr };
  }

  const totalUnits = directQuantity || 0;
  const unitCost = directUnitCost || 0;
  const totalMoney = totalUnits * unitCost;
  const packageInfoStr = `${totalUnits} unidades sueltas`;
  return { totalUnits, totalMoney, unitCost, packageInfoStr };
}

/**
 * Regla de Dominio: Calcula el Costo Promedio Ponderado (CPP) tras una nueva entrada.
 */
export function calculateWeightedAverageCostDomain(params: {
  previousStock: number;
  previousCostPrice: number;
  boughtUnits: number;
  totalPurchaseCost: number;
  purchaseUnitCost: number;
}): { newStock: number; newWeightedCost: number } {
  const { previousStock, previousCostPrice, boughtUnits, totalPurchaseCost, purchaseUnitCost } =
    params;
  const safePrevStock = Math.max(0, previousStock);
  const newStock = safePrevStock + boughtUnits;
  const newWeightedCost =
    newStock > 0
      ? (safePrevStock * previousCostPrice + totalPurchaseCost) / newStock
      : purchaseUnitCost;

  return { newStock, newWeightedCost };
}

/**
 * Regla de Dominio: Calcula el consumo interno en cocina (o merma / ajuste de salida)
 * al costo promedio ponderado actual con utilidad $0.00.
 */
export function calculateConsumptionValuationDomain(params: {
  currentStock: number;
  currentCostPrice: number;
  quantity: number;
}): { newStock: number; unitCost: number; totalAmount: number; grossProfit: number } {
  const { currentStock, currentCostPrice, quantity } = params;
  if (currentStock < quantity) {
    throw new Error(`Stock insuficiente. Stock actual: ${currentStock}, requerido: ${quantity}`);
  }
  const newStock = currentStock - quantity;
  const unitCost = currentCostPrice;
  const totalAmount = quantity * unitCost;
  return {
    newStock,
    unitCost,
    totalAmount,
    grossProfit: 0,
  };
}

/**
 * Regla de Dominio: Candado de Seguridad para Anulación de Movimientos por Contra-Asiento.
 * Impide anular un movimiento si ya hubo consumos/movimientos posteriores de ese producto
 * o si al revertir una entrada el stock quedaría en negativo.
 */
export function validateMovementReversalDomain(params: {
  movementType: string;
  quantityChanged: number;
  stockAfter: number;
  unitCost: number;
  totalAmount: number;
  notes?: string | null;
  referenceId?: string | null;
  hasSubsequentMovements: boolean;
  currentProductStock: number;
  currentProductCostPrice: number;
}): {
  reversalQuantity: number;
  restoredStock: number;
  restoredCostPrice: number;
} {
  const {
    movementType,
    quantityChanged,
    stockAfter,
    totalAmount,
    notes,
    referenceId,
    hasSubsequentMovements,
    currentProductStock,
    currentProductCostPrice,
  } = params;

  if (notes?.includes("[ANULADO]")) {
    throw new Error("Este movimiento ya fue anulado anteriormente.");
  }

  if (referenceId?.startsWith("ANULACION:")) {
    throw new Error("No se puede anular un contra-asiento de anulación.");
  }

  if (hasSubsequentMovements) {
    throw new Error(
      "No se puede anular este movimiento porque el producto ya registró movimientos o consumos posteriores. Para corregir el inventario sin descuadrar costos históricos, realiza un Ajuste de Inventario por la diferencia."
    );
  }

  const reversalQuantity = -quantityChanged;
  const restoredStock = Number((currentProductStock + reversalQuantity).toFixed(4));

  if (restoredStock < 0) {
    throw new Error(
      `No se puede anular esta entrada porque parte del stock ya fue consumido (Stock actual: ${currentProductStock}). Realiza un Ajuste de Inventario.`
    );
  }

  // Si se anula una COMPRA que era el último movimiento del producto, restauramos también el CPP previo
  let restoredCostPrice = currentProductCostPrice;
  if (movementType === "COMPRA" && quantityChanged > 0) {
    const prevStock = stockAfter - quantityChanged;
    if (prevStock > 0) {
      const prevTotalValue = stockAfter * currentProductCostPrice - totalAmount;
      restoredCostPrice = Math.max(0, Number((prevTotalValue / prevStock).toFixed(4)));
    } else {
      restoredCostPrice = currentProductCostPrice;
    }
  }

  return {
    reversalQuantity,
    restoredStock,
    restoredCostPrice,
  };
}
