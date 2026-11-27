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
 * Redondeo determinista a 4 decimales (alineado con DECIMAL(16,4) en BD)
 * para evitar residuos IEEE-754 como 1.38e-16 o 0.09999999999999998.
 */
export function round4(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Number(value.toFixed(4));
}

/**
 * Regla de Dominio: Calcula las unidades base, el desembolso total y el costo unitario
 * tanto para compras por empaque (ej. 24 cajas x 10 a $2,000) como por unidades sueltas.
 * Rechaza costos negativos o dimensiones inválidas de empaque.
 */
export function calculatePurchaseValuation(params: {
  package?: PackageCalculationInput;
  directQuantity?: number;
  directUnitCost?: number;
}): PurchaseValuationResult {
  const { package: pkg, directQuantity, directUnitCost } = params;

  if (pkg) {
    const unitsCount = Number(pkg.unitsCount);
    const packagesQty = Number(pkg.packagesQty ?? 0);
    const packageCost = Number(pkg.packageCost ?? 0);

    if (!Number.isFinite(unitsCount) || unitsCount <= 0) {
      throw new Error("Las unidades por empaque deben ser mayores a 0.");
    }
    if (!Number.isFinite(packagesQty) || packagesQty <= 0) {
      throw new Error("La cantidad de empaques debe ser mayor a 0.");
    }
    if (!Number.isFinite(packageCost) || packageCost < 0) {
      throw new Error("El costo del empaque no puede ser negativo.");
    }

    const totalUnits = round4(unitsCount * packagesQty);
    const totalMoney = round4(packageCost * packagesQty);
    const unitCost = totalUnits > 0 ? round4(totalMoney / totalUnits) : 0;
    const packageInfoStr = `${packagesQty} ${pkg.packageName} (x${unitsCount})`;
    return { totalUnits, totalMoney, unitCost, packageInfoStr };
  }

  const totalUnits = round4(Number(directQuantity ?? 0));
  const unitCost = round4(Number(directUnitCost ?? 0));

  if (!Number.isFinite(totalUnits) || totalUnits < 0) {
    throw new Error("La cantidad de entrada no puede ser negativa.");
  }
  if (!Number.isFinite(unitCost) || unitCost < 0) {
    throw new Error("El costo unitario no puede ser negativo.");
  }

  const totalMoney = round4(totalUnits * unitCost);
  const packageInfoStr = `${totalUnits} unidades sueltas`;
  return { totalUnits, totalMoney, unitCost, packageInfoStr };
}

/**
 * Regla de Dominio: Normaliza la valoración de una entrada positiva (COMPRA o AJUSTE).
 * - Si es AJUSTE positivo y el usuario dejó costo $0 existiendo un CPP previo > 0,
 *   valora el ajuste al CPP actual para NO diluir el costo real ni guardar totalAmount=0 con unitCost>0.
 * - Si es COMPRA con costo $0 (bonificación/muestra), mantiene unitCost=0 y totalMoney=0 coherentemente.
 */
export function resolvePositiveEntryValuation(params: {
  movementType: "COMPRA" | "AJUSTE";
  boughtUnits: number;
  unitCost: number;
  totalMoney: number;
  previousCostPrice: number;
}): { effectiveUnitCost: number; effectiveTotalMoney: number } {
  const { movementType, boughtUnits, unitCost, totalMoney, previousCostPrice } = params;

  if (movementType === "AJUSTE" && unitCost === 0 && previousCostPrice > 0) {
    const effectiveUnitCost = round4(previousCostPrice);
    const effectiveTotalMoney = round4(boughtUnits * effectiveUnitCost);
    return { effectiveUnitCost, effectiveTotalMoney };
  }

  return {
    effectiveUnitCost: round4(unitCost),
    effectiveTotalMoney: round4(totalMoney),
  };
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
  if (!Number.isFinite(boughtUnits) || boughtUnits <= 0) {
    throw new Error("Las unidades compradas deben ser mayores a 0.");
  }
  if (!Number.isFinite(totalPurchaseCost) || totalPurchaseCost < 0) {
    throw new Error("El monto total de compra no puede ser negativo.");
  }
  if (!Number.isFinite(purchaseUnitCost) || purchaseUnitCost < 0) {
    throw new Error("El costo unitario de compra no puede ser negativo.");
  }

  const safePrevStock = Math.max(0, round4(previousStock));
  const safePrevCost = Math.max(0, round4(previousCostPrice));
  const newStock = round4(safePrevStock + boughtUnits);
  const newWeightedCost =
    newStock > 0
      ? round4((safePrevStock * safePrevCost + totalPurchaseCost) / newStock)
      : round4(purchaseUnitCost);

  return { newStock, newWeightedCost: Math.max(0, newWeightedCost) };
}

/**
 * Regla de Dominio: Calcula el consumo interno en cocina (o merma / ajuste de salida)
 * al costo promedio ponderado actual con utilidad $0.00.
 * Usa redondeo a 4 decimales para evitar falsos "Stock insuficiente" por IEEE-754.
 */
export function calculateConsumptionValuationDomain(params: {
  currentStock: number;
  currentCostPrice: number;
  quantity: number;
}): { newStock: number; unitCost: number; totalAmount: number; grossProfit: number } {
  const safeCurrentStock = round4(Number(params.currentStock));
  const safeUnitCost = Math.max(0, round4(Number(params.currentCostPrice)));
  const safeQuantity = round4(Number(params.quantity));

  if (!Number.isFinite(safeQuantity) || safeQuantity <= 0) {
    throw new Error("La cantidad a retirar debe ser mayor a 0.");
  }

  if (safeCurrentStock < safeQuantity) {
    throw new Error(
      `Stock insuficiente. Stock actual: ${safeCurrentStock}, requerido: ${safeQuantity}`
    );
  }

  const newStock = Math.max(0, round4(safeCurrentStock - safeQuantity));
  const totalAmount = round4(safeQuantity * safeUnitCost);
  return {
    newStock,
    unitCost: safeUnitCost,
    totalAmount,
    grossProfit: 0,
  };
}

/**
 * Regla de Dominio: Candado de Seguridad para Anulación de Movimientos por Contra-Asiento.
 * Impide anular un movimiento si ya hubo consumos/movimientos posteriores de ese producto
 * o si al revertir una entrada el stock quedaría en negativo.
 * Usa `currentProductStock` (no `stockAfter`) para restaurar correctamente el CPP incluso tras retrofechas,
 * y revierte el CPP tanto en COMPRA como en AJUSTE positivo.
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

  const reversalQuantity = round4(-quantityChanged);
  const restoredStock = round4(currentProductStock + reversalQuantity);

  if (restoredStock < 0) {
    throw new Error(
      `No se puede anular esta entrada porque parte del stock ya fue consumido (Stock actual: ${currentProductStock}). Realiza un Ajuste de Inventario.`
    );
  }

  // Si se anula una entrada positiva (COMPRA o AJUSTE) que era el último movimiento activo,
  // restauramos el CPP usando el stock actual real (evita descuadre por retrofechas).
  let restoredCostPrice = round4(currentProductCostPrice);
  if ((movementType === "COMPRA" || movementType === "AJUSTE") && quantityChanged > 0) {
    const prevStock = restoredStock;
    if (prevStock > 0) {
      const prevTotalValue = currentProductStock * currentProductCostPrice - totalAmount;
      restoredCostPrice = Math.max(0, round4(prevTotalValue / prevStock));
    } else {
      restoredCostPrice = round4(currentProductCostPrice);
    }
  }

  return {
    reversalQuantity,
    restoredStock,
    restoredCostPrice,
  };
}

/**
 * Regla de Dominio: Reparte un descuento total de lote equitativamente entre los N productos
 * del lote respetando precisión de 4 decimales (DECIMAL(16,4)).
 * - Caso límite: si algún producto tiene subtotal menor a su cuota equitativa, se topa a su
 *   subtotal (nunca queda negativo) y el sobrante se redistribuye equitativamente entre los demás.
 * - Ajusta el residuo de redondeo (ej. 0.0001) en el último producto elegible para garantizar
 *   que la suma de descuentos por producto sea exactamente igual a `totalDiscount`.
 */
export function distributeBatchDiscount(
  grossAmounts: number[],
  totalDiscount: number
): number[] {
  const count = grossAmounts.length;
  if (count === 0) return [];

  const safeDiscount = round4(Number(totalDiscount ?? 0));
  if (!Number.isFinite(safeDiscount) || safeDiscount < 0) {
    throw new Error("El descuento total del lote no puede ser negativo.");
  }
  if (safeDiscount === 0) {
    return grossAmounts.map(() => 0);
  }

  const caps = grossAmounts.map((g) => Math.max(0, round4(Number(g) || 0)));
  const totalGross = round4(caps.reduce((acc, v) => acc + v, 0));

  if (safeDiscount > totalGross) {
    throw new Error(
      `El descuento total ($${safeDiscount}) no puede superar el subtotal bruto del lote ($${totalGross}).`
    );
  }

  const assigned = caps.map(() => 0);
  let remainingDiscount = safeDiscount;
  const activeIndices = new Set<number>(
    caps.map((cap, idx) => (cap > 0 ? idx : -1)).filter((idx) => idx >= 0)
  );

  // Fase 1: topar ítems cuyo subtotal restante no alcanza a cubrir la cuota equitativa
  while (remainingDiscount > 0.00001 && activeIndices.size > 0) {
    const share = remainingDiscount / activeIndices.size;
    let cappedAny = false;

    for (const idx of Array.from(activeIndices)) {
      const available = round4(caps[idx]! - assigned[idx]!);
      if (available <= share + 1e-9) {
        assigned[idx] = caps[idx]!;
        remainingDiscount = round4(remainingDiscount - available);
        activeIndices.delete(idx);
        cappedAny = true;
      }
    }

    if (!cappedAny) break;
  }

  // Fase 2: reparto equitativo exacto entre los ítems restantes + ajuste de residuo en el último
  if (remainingDiscount > 0.00001 && activeIndices.size > 0) {
    const ordered = Array.from(activeIndices);
    const baseShare = Math.floor((remainingDiscount / ordered.length) * 10000) / 10000;
    let distributedNow = 0;

    for (let i = 0; i < ordered.length; i++) {
      const idx = ordered[i]!;
      const isLast = i === ordered.length - 1;
      const available = round4(caps[idx]! - assigned[idx]!);
      const add = isLast
        ? Math.min(available, round4(remainingDiscount - distributedNow))
        : Math.min(available, round4(baseShare));
      assigned[idx] = round4(assigned[idx]! + add);
      distributedNow = round4(distributedNow + add);
    }

    // Si por algún tope exacto quedara algún 0.0001 sin asignar, repartirlo al primer ítem con holgura
    let leftover = round4(remainingDiscount - distributedNow);
    for (const idx of ordered) {
      if (leftover <= 0.00001) break;
      const available = round4(caps[idx]! - assigned[idx]!);
      if (available > 0) {
        const extra = Math.min(available, leftover);
        assigned[idx] = round4(assigned[idx]! + extra);
        leftover = round4(leftover - extra);
      }
    }
  }

  return assigned;
}
