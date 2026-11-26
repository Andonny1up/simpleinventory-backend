import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  calculatePurchaseValuation,
  resolvePositiveEntryValuation,
  calculateWeightedAverageCostDomain,
  calculateConsumptionValuationDomain,
  validateMovementReversalDomain,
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
});

