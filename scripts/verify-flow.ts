import { prisma } from "../src/infrastructure/database/prisma-client";
import { TenantService } from "../src/services/tenant-service";
import { SupplierService } from "../src/services/supplier-service";
import { InventoryService } from "../src/services/inventory-service";
import { ScoutService } from "../src/services/scout-service";
import { AuditService } from "../src/services/audit-service";

async function verifyFlow() {
  console.log("==================================================");
  console.log("🧪 INICIANDO VERIFICACIÓN END-TO-END DE SIMPLEINVENTORY");
  console.log("==================================================");

  // 1. Crear Tenant de prueba
  const timestamp = Date.now();
  const slug = `restaurante-test-${timestamp}`;
  console.log(`\n🏢 1. Creando Tenant de prueba [${slug}]...`);

  const { tenant, owner } = await TenantService.createTenantWithAdmin({
    name: "Restaurante El Pollo Dorado",
    slug,
    businessProfile: "RESTAURANT",
    ownerName: "Administradora María",
    ownerUsername: `maria_${timestamp}`,
    ownerEmail: `maria_${timestamp}@pollodorado.com`,
    ownerPassword: "Password123!",
  });
  console.log(`✅ Tenant creado: ${tenant.name} (ID: ${tenant.id})`);
  console.log(`✅ Usuario Dueño: ${owner.name} (${owner.username})`);

  // 2. Registrar Proveedor Oficial ("Proveedor Primero")
  console.log(`\n🚚 2. Registrando Proveedor Oficial ("Distribuidora Avícola San Juan")...`);
  const supplier = await SupplierService.createSupplier(tenant.id, {
    name: "Distribuidora Avícola San Juan",
    contactName: "Don Juan",
    phone: "+58 412 555-1234",
    notes: "Despacha los lunes y jueves",
  });
  console.log(`✅ Proveedor registrado: ${supplier.name} (ID: ${supplier.id})`);

  // 3. Flujo estrella: Compra Inicial de 24 Cajas de Pollo (x10 unidades a $2,000 c/u)
  console.log(`\n📦 3. Registrando Producto Nuevo con Compra Inicial de 24 Cajas x 10 a $2,000 c/u...`);
  const purchaseResult = await InventoryService.createProductWithInitialPurchase({
    tenantId: tenant.id,
    userId: owner.id,
    username: owner.username,
    supplierId: supplier.id,
    name: "Pollo Fresco Entero",
    baseUnit: "unidad",
    package: {
      packageName: "Caja x 10",
      unitsCount: 10,
      packageCost: 2000,
      packagesQty: 24,
    },
    notes: "Surtido inicial de fin de semana",
  });

  const product = purchaseResult.product;
  console.log(`✅ Producto creado: ${product.name} (Código: ${product.systemCode})`);
  console.log(`📊 Stock actual registrado: ${purchaseResult.movement.quantityChanged} unidades`);
  console.log(`💰 Costo unitario calculado: $${purchaseResult.movement.unitCost} c/u`);
  console.log(`💵 Desembolso total: $${purchaseResult.movement.totalAmount}`);

  if (Number(purchaseResult.movement.quantityChanged) !== 240) {
    throw new Error(`Esperado 240 unidades, recibido: ${purchaseResult.movement.quantityChanged}`);
  }
  if (Number(purchaseResult.movement.unitCost) !== 200) {
    throw new Error(`Esperado $200 unitario, recibido: ${purchaseResult.movement.unitCost}`);
  }

  // 4. Segunda Compra con Costo Promedio Ponderado (CPP)
  // Ejemplo: se compran 10 pollos adicionales sueltos a $220 c/u
  console.log(`\n📈 4. Registrando segunda compra: 10 pollos a $220 c/u para verificar CPP...`);
  const secondPurchase = await InventoryService.recordPurchase({
    tenantId: tenant.id,
    userId: owner.id,
    username: owner.username,
    productId: product.id,
    supplierId: supplier.id,
    directQuantity: 10,
    directUnitCost: 220,
    notes: "Compra de emergencia de 10 unidades a $220",
  });

  const updatedProduct = await InventoryService.getProductById(tenant.id, product.id);
  console.log(`📊 Nuevo stock acumulado: ${updatedProduct.currentStock} unidades`);
  console.log(`💰 Nuevo Costo Promedio Ponderado (CPP): $${updatedProduct.costPrice} c/u`);
  console.log(`🏷️ Último costo de compra: $${updatedProduct.lastPurchaseCost} c/u`);

  // Cálculo esperado: (240 * 200 + 10 * 220) / 250 = (48000 + 2200) / 250 = 50200 / 250 = 200.80
  const expectedCost = 200.8;
  if (Math.abs(Number(updatedProduct.costPrice) - expectedCost) > 0.01) {
    throw new Error(`CPP esperado ${expectedCost}, obtenido: ${updatedProduct.costPrice}`);
  }
  console.log(`✅ CPP verificado correctamente: $${updatedProduct.costPrice}`);

  // 5. Consumo Interno en Cocina
  console.log(`\n🍳 5. Registrando consumo interno en cocina de 20 pollos...`);
  const consumptionMovement = await InventoryService.recordConsumption({
    tenantId: tenant.id,
    userId: owner.id,
    username: owner.username,
    productId: product.id,
    quantity: 20,
    notes: "Preparación de 20 platos ejecutivos",
    referenceId: "TURNO-MANANA-001",
  });

  const productAfterConsumption = await InventoryService.getProductById(tenant.id, product.id);
  console.log(`📊 Stock tras consumo en cocina: ${productAfterConsumption.currentStock} unidades`);
  console.log(`💵 Utilidad contable del consumo: $${consumptionMovement.grossProfit} (debe ser $0.00)`);
  if (Number(consumptionMovement.grossProfit) !== 0) {
    throw new Error("El consumo interno debe tener utilidad contable $0.00");
  }
  if (Number(productAfterConsumption.currentStock) !== 230) {
    throw new Error(`Esperado 230 unidades, obtenido: ${productAfterConsumption.currentStock}`);
  }
  console.log(`✅ Consumo en cocina registrado sin alterar ventas.`);

  // 6. Módulo Móvil de Notas Rápidas / Comparador en Campo
  console.log(`\n📱 6. Probando Módulo Móvil de Notas Rápidas y Comparador de Precios...`);

  // Proveedor 1 en calle
  const place1 = await ScoutService.createPlace({
    tenantId: tenant.id,
    name: "La Tienda Tanto",
    address: "Calle Comercio #10",
  });
  console.log(`🏪 Proveedor calle 1 creado: ${place1.name}`);

  // Nota en Proveedor 1: Pollo a 99 por 0.5 kg
  const note1 = await ScoutService.createNote({
    tenantId: tenant.id,
    placeId: place1.id,
    userId: owner.id,
    productName: "Pollo",
    presentation: "kilogramo",
    quantity: 0.5,
    price: 99,
    observations: "El pollo es más chico o caduca más rápido",
  });
  console.log(`📝 Nota 1 registrada: 0.5 kg a $99.00 -> Precio unitario normalizado: $${note1.normalizedUnitPrice}/kg`);

  // Proveedor 2 en calle
  const place2 = await ScoutService.createPlace({
    tenantId: tenant.id,
    name: "Carnicería El Buen Corte",
    address: "Av. Mercado Local 4",
  });
  console.log(`🏪 Proveedor calle 2 creado: ${place2.name}`);

  // Autosugerencia de productos para la pantalla móvil
  console.log(`🔍 Consultando productos sugeridos para autocompletar en el móvil...`);
  const suggestions = await ScoutService.listSurveyedProducts(tenant.id, "pol");
  console.log(`💡 Sugerencias encontradas:`, suggestions.map((s) => s.productName));
  if (suggestions.length === 0 || suggestions[0].productKey !== "pollo") {
    throw new Error("No se sugirió el producto 'Pollo' previamente cotizado");
  }

  // Nota en Proveedor 2: Selecciona la sugerencia 'Pollo' -> 1 kg a 180
  const note2 = await ScoutService.createNote({
    tenantId: tenant.id,
    placeId: place2.id,
    userId: owner.id,
    productName: suggestions[0].productName, // Reutiliza la sugerencia
    presentation: "kilogramo",
    quantity: 1,
    price: 180,
    observations: "Fresco del día, tamaño estándar",
  });
  console.log(`📝 Nota 2 registrada: 1 kg a $180.00 -> Precio unitario normalizado: $${note2.normalizedUnitPrice}/kg`);

  // 7. Consulta de Tabla Comparativa
  console.log(`\n⚖️ 7. Generando Tabla Comparativa para 'Pollo'...`);
  const comparison = await ScoutService.getComparison(tenant.id, "pollo");

  console.log(`🥇 Mejor oferta destacada: ${comparison.bestDeal?.placeName} a $${comparison.bestDeal?.normalizedUnitPrice}/kg`);
  console.log(`📋 Detalle de comparativa ordenado:`);
  comparison.comparisons.forEach((c, idx) => {
    console.log(
      `   ${idx + 1}. [${c.placeName}] Anotó: ${c.quantity} ${c.presentation} por $${c.price} -> Unitario: $${c.normalizedUnitPrice}/kg (Obs: "${c.observations}")`
    );
  });

  if (comparison.bestDeal?.placeName !== "Carnicería El Buen Corte") {
    throw new Error("El comparador debió elegir a Carnicería El Buen Corte ($180/kg) sobre La Tienda Tanto ($198/kg)");
  }

  // 8. Verificación de Auditoría y Trazabilidad Antifraude
  console.log(`\n🛡️ 8. Verificando Logs de Auditoría para trazabilidad y prevención de fraudes...`);
  const logs = await AuditService.listLogs(tenant.id);
  console.log(`📜 Total de eventos de auditoría registrados: ${logs.length}`);
  logs.forEach((log, idx) => {
    console.log(`   ${idx + 1}. [${log.action}] (${log.entity}): ${log.details} [Usuario: ${log.username}]`);
  });

  const actions = logs.map((l) => l.action);
  if (
    !actions.includes("CREATE_PRODUCT") ||
    !actions.includes("RECORD_PURCHASE") ||
    !actions.includes("RECORD_CONSUMPTION")
  ) {
    throw new Error("Faltan eventos críticos en la auditoría");
  }
  console.log(`✅ Auditoría verificada: Trazabilidad total de altas, compras y consumos.`);

  console.log("\n==================================================");
  console.log("🎉 ¡TODAS LAS PRUEBAS Y REGLAS DE NEGOCIO PASARON AL 100%!");
  console.log("==================================================");
}

verifyFlow()
  .catch((err) => {
    console.error("❌ Error en la verificación:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
