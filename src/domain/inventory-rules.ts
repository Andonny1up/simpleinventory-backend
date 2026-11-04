export interface PackageCalculationInput {
  packageName: string;
  unitsCount: number;
  packageCost: number;
  packagesQty: number;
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

  if (pkg && pkg.unitsCount > 0 && pkg.packagesQty > 0) {
    const totalUnits = pkg.unitsCount * pkg.packagesQty;
    const totalMoney = pkg.packageCost * pkg.packagesQty;
    const unitCost = totalMoney / totalUnits;
    const packageInfoStr = `${pkg.packagesQty} ${pkg.packageName} (x${pkg.unitsCount})`;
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
    newStock > 0 ? (safePrevStock * previousCostPrice + totalPurchaseCost) / newStock : purchaseUnitCost;

  return { newStock, newWeightedCost };
}

/**
 * Regla de Dominio: Calcula el consumo interno en cocina al costo promedio ponderado actual con utilidad $0.00.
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

