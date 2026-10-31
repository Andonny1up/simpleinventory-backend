# 📜 Reglas de Negocio: SimpleInventory Backend

Este documento detalla las reglas de negocio y algoritmos contables del sistema para asegurar uniformidad entre **SimpleInventory Web App** y **SimpleInventory Desktop**.

---

## Regla 1: Flujo "Proveedor Primero" y Alta de Compras

En el flujo operativo de un restaurante o comercio, el encargado va a surtir mercadería y regresa con notas de compra o facturas. Para evitar fricciones y duplicidad de pasos:

1. **Punto de Partida**: El usuario entra al módulo de **Proveedores** y selecciona o registra al proveedor que le vendió (ej: *"Distribuidora Avícola San Juan"*).
2. **Entrada de Mercancía Dinámica (Búsqueda o Creación)**:
   * **Caso A (Producto Nuevo)**: Si el producto nunca antes existió en el catálogo del negocio, se introduce el nombre (ej: *"Pollo Fresco Entero"*), la cantidad de paquetes, unidades por paquete y costo total. En **una sola transacción atómica**:
     1. Se crea el registro del Producto.
     2. Se asocia al proveedor como **Proveedor Principal** (`isPrimary = true`).
     3. Se registra la plantilla de empaque en `ProductPackage`.
     4. Se emite el movimiento de `COMPRA` en el Kardex.
   * **Caso B (Producto Ya Existente)**: Si el producto ya existía previamente en el catálogo (buscado vía selector/Select2), el sistema no crea un producto nuevo sino que:
     1. Registra el movimiento de `COMPRA` al producto existente.
     2. Recalcula su Costo Promedio Ponderado y suma el stock.
     3. Actualiza el costo de referencia y empaque en su relación `ProductSupplier`.

---

## Regla 2: Multi-Empaque y Factor de Conversión de Unidades

Los proveedores suelen vender por cajas, costales, fardos o galones, mientras que la cocina o el comercio vende y consume por piezas, gramos o kilogramos:

### Algoritmo de Conversión:
$$\text{Unidades Totales Base} = \text{Cantidad de Paquetes} \times \text{Unidades por Paquete}$$
$$\text{Costo Total Desembolsado} = \text{Cantidad de Paquetes} \times \text{Costo por Paquete}$$
$$\text{Costo Unitario Base} = \frac{\text{Costo Total Desembolsado}}{\text{Unidades Totales Base}} = \frac{\text{Costo por Paquete}}{\text{Unidades por Paquete}}$$

### Ejemplo Práctico:
* Compra: **24 cajas** de pollo.
* Cada caja contiene: **10 unidades**.
* Costo por caja: **$2,000.00**.
* **Resultado**:
  * Unidades base que ingresan al stock: $24 \times 10 = \mathbf{240\text{ unidades}}$.
  * Desembolso total: $24 \times \$2,000.00 = \mathbf{\$48,000.00}$.
  * Costo unitario base: $\frac{\$2,000.00}{10} = \mathbf{\$200.00\text{ c/u}}$.

---

## Regla 3: Costo Promedio Ponderado (CPP)

El sistema utiliza el método contable de **Costo Promedio Ponderado (CPP)** continuo para valuar el inventario y calcular el costo de los insumos consumidos.

### Fórmula Matemática:
$$\text{Nuevo Costo Promedio} = \frac{(\text{Stock Previo} \times \text{Costo Previo}) + (\text{Unidades Compradas} \times \text{Costo Unitario de Compra})}{\text{Stock Previo} + \text{Unidades Compradas}}$$

### Demostración Paso a Paso:
1. **Primera Compra**: Se compran 10 pollos a un costo de $240.00 c/u.
   * Stock = 10 unidades.
   * Costo Promedio = $240.00.
   * Valor en Almacén = $2,400.00.
2. **Segunda Compra**: Se compran 10 pollos a un costo de $220.00 c/u.
   * Inversión nueva = $10 \times \$220.00 = \$2,200.00$.
   * Nuevo Stock = $10 + 10 = \mathbf{20\text{ unidades}}$.
   * Valor total acumulado = $\$2,400.00 + \$2,200.00 = \mathbf{\$4,600.00}$.
   * **Nuevo Costo Promedio Ponderado**: $\frac{\$4,600.00}{20} = \mathbf{\$230.00\text{ por pollo}}$.
3. **Consumo de 20 pollos**:
   * Salen 20 pollos valorados al costo promedio actual ($20 \times \$230.00 = \mathbf{\$4,600.00}$).
   * El almacén queda en 0 unidades con $0.00 de saldo contable. Se preserva exactamente la suma real de las dos facturas de compra.

---

## Regla 4: Consumo Interno de Cocina / Restaurante

En un restaurante o establecimiento gastronómico, los insumos no se "venden" de forma directa al público; se transforman o se gastan en la preparación de platillos:
* **Tipo de Movimiento**: `CONSUMO`.
* **Valuación**: Descuenta del stock a razón del **Costo Promedio Ponderado actual** del insumo.
* **Margen Contable**: `grossProfit = 0.00` (utilidad bruta cero). Esto asegura que no se distorsionen los reportes financieros de ventas ni el ticket promedio del restaurante.
* **Control de Existencias**: Si se intenta consumir una cantidad mayor a `currentStock`, la API rechaza la operación con código HTTP 400 y mensaje de stock insuficiente.

---

## Regla 5: Proveedor Principal vs Proveedores Secundarios (N:M)

1. **Un solo Producto en Catálogo**: El producto "Pollo" es único en la base de datos para todo el tenant. No se crean duplicados por proveedor.
2. **Relación Muchos a Muchos**: Un producto puede ser surtido por múltiples proveedores (ej: *"Avícola San Juan"* y *"Mercado Central"*).
3. **Proveedor Principal (`isPrimary`)**:
   * Exactamente un proveedor por producto tiene el rol de principal.
   * Al crear el producto en el flujo "Proveedor Primero", el proveedor seleccionado se convierte automáticamente en el principal.
   * Si más adelante el precio sube o se negocian mejores condiciones con otro proveedor, el usuario puede cambiar el proveedor principal desde la pantalla de Productos mediante un solo click/llamada.
4. **Inmutabilidad del Kardex**:
   * Cambiar el proveedor principal **nunca modifica** los movimientos de compras pasadas.
   * El Kardex guarda `supplierNameSnapshot` para auditoría fiscal histórica independiente de cómo evolucione la relación con los proveedores.

---

## Regla 6: Notas Rápidas y Comparador de Precios en Campo (Móvil)

Diseñado para la persona que sale a cotizar precios con su teléfono antes de decidir dónde comprar:
1. **Desacoplamiento Total**: Los lugares (`PriceScoutPlace`) y notas de precios (`PriceScoutNote`) viven en tablas independientes para no contaminar el catálogo formal del negocio.
2. **Cantidades Fraccionarias**: Permite registrar cantidades con decimales (ej: `0.5 kilogramos`, `1.5 litros`, `0.25 galones`).
3. **Normalización Automática de Precios**:
   * Calcula automáticamente:
     $$\text{Precio Unitario Normalizado} = \frac{\text{Precio Reportado}}{\text{Cantidad Muestreada}}$$
   * *Ejemplo*: Si la Tienda A vende 0.5 kg de pollo a $99.00 ($\$198.00/\text{kg}$) y la Tienda B vende 1 kg a $180.00, el comparador ordena y destaca objetivamente que la Tienda B es la opción más económica por unidad de peso.
4. **Agrupación por `productKey`**: Normaliza nombres (eliminando mayúsculas, espacios y acentos) para que "Pollo", "pollo " y "POLLO" se comparen automáticamente juntos en la misma vista comparativa.
5. **Autosugerencia de Productos Relevados**:
   * Cuando la persona cotiza en un segundo proveedor (ej: Tienda 2), el sistema le sugiere los productos previamente relevados (ej: "Pollo") mediante `GET /api/scout/products` junto con su presentación sugerida.
   * Esto previene que se creen entradas fragmentadas o duplicadas por errores tipográficos y garantiza una comparación 100% limpia.
6. **Terminología de Proveedor en Campo**:
   * En este módulo, a cada lugar o tienda relevada se le denomina coloquialmente "Proveedor" (disponible bajo `/api/scout/suppliers`), manteniéndose totalmente aislado del catálogo contable oficial de proveedores del negocio.
