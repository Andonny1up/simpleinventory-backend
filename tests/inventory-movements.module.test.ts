import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  calculatePurchaseValuation,
  resolvePositiveEntryValuation,
  calculateWeightedAverageCostDomain,
  calculateConsumptionValuationDomain,
  validateMovementReversalDomain,
  distributeBatchDiscount,
  round4,
} from "../src/domain/inventory-rules";

describe("Módulo Movimientos de Inventario: Reglas de Dominio y Casos Límite", () => {
  it("Rechaza costos negativos y dimensiones inválidas de empaque", () => {
    assert.throws(
      () => calculatePurchaseValuation({ directQuantity: 10, directUnitCost: -50 }),
      /no puede ser negativo/
    );
    assert.throws(
      () =>
        calculatePurchaseValuation({
          package: { packageName: "Caja", unitsCount: 10, packageCost: -200, packagesQty: 2 },
        }),
      /no puede ser negativo/
    );
    assert.throws(
      () =>
        calculatePurchaseValuation({
          package: { packageName: "Caja", unitsCount: 0, packageCost: 100, packagesQty: 2 },
        }),
      /unidades por empaque deben ser mayores a 0/
    );
  });

  it("Valora AJUSTE positivo con costo $0 al CPP actual sin diluir el costo y lo revierte limpiamente al anular", () => {
    const prevStock = 10;
    const prevCost = 100;

    const raw = calculatePurchaseValuation({ directQuantity: 5, directUnitCost: 0 });
    const resolved = resolvePositiveEntryValuation({
      movementType: "AJUSTE",
      boughtUnits: raw.totalUnits,
      unitCost: raw.unitCost,
      totalMoney: raw.totalMoney,
      previousCostPrice: prevCost,
    });

    assert.equal(resolved.effectiveUnitCost, 100);
    assert.equal(resolved.effectiveTotalMoney, 500);

    const after = calculateWeightedAverageCostDomain({
      previousStock: prevStock,
      previousCostPrice: prevCost,
      boughtUnits: raw.totalUnits,
      totalPurchaseCost: resolved.effectiveTotalMoney,
      purchaseUnitCost: resolved.effectiveUnitCost,
    });
    assert.equal(after.newStock, 15);
    assert.equal(after.newWeightedCost, 100);

    // Anular un AJUSTE positivo con precio diferente también restaura el CPP previo
    const customAdj = calculateWeightedAverageCostDomain({
      previousStock: 10,
      previousCostPrice: 100,
      boughtUnits: 5,
      totalPurchaseCost: 200, // $40/u -> baja CPP exacto a $80.00
      purchaseUnitCost: 40,
    });
    assert.equal(customAdj.newWeightedCost, 80);

    const rev = validateMovementReversalDomain({
      movementType: "AJUSTE",
      quantityChanged: 5,
      stockAfter: customAdj.newStock,
      unitCost: 40,
      totalAmount: 200,
      hasSubsequentMovements: false,
      currentProductStock: customAdj.newStock,
      currentProductCostPrice: customAdj.newWeightedCost,
    });
    assert.equal(rev.restoredStock, 10);
    assert.equal(rev.restoredCostPrice, 100);
  });

  it("Restaura correctamente el CPP tras compras con fecha retroactiva (usa currentProductStock y no stockAfter)", () => {
    // Día 26: 10 @ $100 (stockAfter=10). Luego retrofecha Día 20: 10 @ $140 -> stock=20, CPP=$120.
    // Si se anula la compra del Día 26 (10 @ $100), deben quedar 10 @ $140 exactos.
    const rev = validateMovementReversalDomain({
      movementType: "COMPRA",
      quantityChanged: 10,
      stockAfter: 10, // snapshot histórico antes de la retrofecha
      unitCost: 100,
      totalAmount: 1000,
      hasSubsequentMovements: false,
      currentProductStock: 20,
      currentProductCostPrice: 120,
    });

    assert.equal(rev.restoredStock, 10);
    assert.equal(rev.restoredCostPrice, 140);
  });

  it("Evita falsos 'Stock insuficiente' por deriva IEEE-754 en consumos fraccionarios repetidos (0.3 - 0.1 x 3)", () => {
    let stock = 0.3;
    for (let i = 0; i < 3; i++) {
      const res = calculateConsumptionValuationDomain({
        currentStock: stock,
        currentCostPrice: 250,
        quantity: 0.1,
      });
      stock = res.newStock;
    }
    assert.equal(stock, 0);
    assert.equal(round4(0.1 + 0.2), 0.3);
  });

  it("Reparte descuento total de lote equitativamente a 4 decimales (caso SAMS 122.65/20 y ajuste de residuo 100/3)", () => {
    // Caso real SAMS: 20 productos, descuento total $122.6500 -> $6.1325 exacto c/u
    const samsGross = Array.from({ length: 20 }, () => 250);
    const samsDiscounts = distributeBatchDiscount(samsGross, 122.65);
    assert.equal(samsDiscounts.length, 20);
    assert.ok(samsDiscounts.every((d) => d === 6.1325));
    assert.equal(
      round4(samsDiscounts.reduce((acc, d) => acc + d, 0)),
      122.65
    );

    // División periódica: $100 entre 3 productos -> 33.3333 + 33.3333 + 33.3334 = 100.0000
    const threeWay = distributeBatchDiscount([500, 500, 500], 100);
    assert.deepEqual(threeWay, [33.3333, 33.3333, 33.3334]);
    assert.equal(round4(threeWay.reduce((a, b) => a + b, 0)), 100);

    // Caso límite: un producto cuesta menos que su cuota equitativa -> se topa en su subtotal y se redistribuye el resto
    // Cuota inicial = 120 / 3 = 40; ítem 0 cuesta $10 -> se topa en $10; quedan $110 entre 2 -> $55 c/u
    const capped = distributeBatchDiscount([10, 200, 300], 120);
    assert.deepEqual(capped, [10, 55, 55]);
    assert.equal(round4(capped.reduce((a, b) => a + b, 0)), 120);

    // Rechaza descuento negativo o mayor al bruto del lote
    assert.throws(() => distributeBatchDiscount([100, 200], -10), /no puede ser negativo/);
    assert.throws(() => distributeBatchDiscount([100, 200], 301), /no puede superar/);
  });

  it("Aplica el descuento al CPP neto y lo revierte exactamente al anular la compra", () => {
    // Stock previo: 10 u @ $100 ($1,000) + Compra: 10 u @ $100 ($1,000) con $100 de descuento ($900 netos -> $90/u)
    // Total: 20 u, valor $1,900 -> CPP neto exacto = $95.0000
    const afterDiscountedPurchase = calculateWeightedAverageCostDomain({
      previousStock: 10,
      previousCostPrice: 100,
      boughtUnits: 10,
      totalPurchaseCost: 900,
      purchaseUnitCost: 90,
    });
    assert.equal(afterDiscountedPurchase.newStock, 20);
    assert.equal(afterDiscountedPurchase.newWeightedCost, 95);

    // Al anular esa compra con su monto neto ($900), el CPP regresa exactamente a $100.0000
    const reversed = validateMovementReversalDomain({
      movementType: "COMPRA",
      quantityChanged: 10,
      stockAfter: 20,
      unitCost: 100,
      totalAmount: 900,
      hasSubsequentMovements: false,
      currentProductStock: 20,
      currentProductCostPrice: afterDiscountedPurchase.newWeightedCost,
    });
    assert.equal(reversed.restoredStock, 10);
    assert.equal(reversed.restoredCostPrice, 100);
  });
});

